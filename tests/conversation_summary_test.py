"""Unit and end-to-end tests for automatic rolling conversation summary."""
import asyncio
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = ROOT / "upstream" / "Open-LLM-VTuber"
BACKEND_SRC = BACKEND_ROOT / "src"
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(BACKEND_ROOT))
sys.path.insert(0, str(BACKEND_SRC))

from open_llm_vtuber import ac1_conversation_summary as cs
from open_llm_vtuber import chat_history_manager as chm
from open_llm_vtuber.ac1_generation import GenerationError, GenerationTurn, turn_scope
from open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
from open_llm_vtuber.agent.input_types import BatchInput, TextData, TextSource
from open_llm_vtuber.agent.stateless_llm.stateless_llm_interface import StatelessLLMInterface
from open_llm_vtuber.config_manager import TTSPreprocessorConfig, TranslatorConfig


class FakeLLM(StatelessLLMInterface):
    def __init__(self, *, fail_summary=False, summary_reply="概要：用户正在学习 Vue 响应式原理，希望用轻松口吻继续讨论。"):
        self.calls = []
        self.fail_summary = fail_summary
        self.summary_reply = summary_reply
        self.runtime = {"num_ctx": 16384, "num_predict": 8192}

    async def chat_completion(self, messages, system=None, tools=None):
        self.calls.append({"messages": list(messages), "system": system, "tools": tools})
        if system == cs.SUMMARY_SYSTEM:
            if self.fail_summary:
                raise RuntimeError("LLM_OFFLINE")
            yield self.summary_reply
            return
        yield "好的，我们接着聊刚才的话题。"


class FakeLive2D:
    emo_map = {}

    def extract_emotion(self, _text):
        return []

    def remove_expression_from_string(self, text):
        return text


def make_agent(llm):
    return BasicMemoryAgent(
        llm=llm,
        system="你是 Astra。",
        live2d_model=FakeLive2D(),
        tts_preprocessor_config=TTSPreprocessorConfig(
            remove_special_char=True,
            translator_config=TranslatorConfig(translate_audio=False, translate_provider="deeplx"),
        ),
        faster_first_response=False,
        segment_method="pysbd",
        use_mcpp=False,
    )


def make_turn(input_tokens=7936, num_ctx=16384, num_predict=8192):
    profile = {
        "think": False,
        "num_ctx": num_ctx,
        "num_predict": num_predict,
        "input_tokens": input_tokens,
        "reserve_tokens": 256,
        "memory_tokens": 384,
        "total_output_tokens": 24576,
        "deadline_seconds": None,
        "mode": "normal",
        "profile_revision": "testrev",
        "max_rounds": 3,
    }
    return GenerationTurn("req_test_0001", "sess_0001", "normal", profile, use_memory=False)


class ConversationSummaryTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self._db_dir = Path(self._tmpdir.name) / "data"
        self._db_dir.mkdir(mode=0o700)
        self._old_env = os.environ.get("AC1_CHAT_HISTORY_PATH")
        os.environ["AC1_CHAT_HISTORY_PATH"] = str(self._db_dir / "chat.sqlite3")

    def tearDown(self):
        if self._old_env is None:
            os.environ.pop("AC1_CHAT_HISTORY_PATH", None)
        else:
            os.environ["AC1_CHAT_HISTORY_PATH"] = self._old_env
        self._tmpdir.cleanup()

    def test_split_and_trigger_by_message_count(self):
        memory = []
        for i in range(12):
            memory.append({"role": "user", "content": f"第{i + 1}轮问题"})
            memory.append({"role": "assistant", "content": f"第{i + 1}轮回答"})
        self.assertEqual(len(memory), cs.MAX_WORKING_MESSAGES)
        self.assertTrue(cs.needs_compaction(memory, input_limit=7936))
        older, recent = cs.split_for_compaction(memory, input_limit=7936)
        self.assertEqual(len(older), 18)  # oldest 9 turns
        self.assertEqual(len(recent), 6)  # newest 3 turns kept verbatim
        self.assertEqual(recent[0]["content"], "第10轮问题")

    def test_split_and_trigger_by_token_budget(self):
        # 5 long turns -> fewer than 24 messages, but exceeds 78% of a 2000-token budget.
        memory = []
        for i in range(5):
            memory.append({"role": "user", "content": f"第{i + 1}轮：" + "长内容" * 120})
            memory.append({"role": "assistant", "content": f"回复{i + 1}：" + "详细解释" * 120})
        self.assertTrue(cs.needs_compaction(memory, input_limit=2000))
        older, recent = cs.split_for_compaction(memory, input_limit=2000)
        self.assertGreaterEqual(len(older), 2)
        self.assertLess(len(recent), len(memory))

    async def test_agent_compacts_persists_and_reloads_cleanly(self):
        conf = "astra_test"
        uid = chm.create_new_history(conf)
        for i in range(12):
            chm.store_message(conf, uid, "human", f"第{i + 1}轮：讨论模块{i + 1}", replay=True)
            chm.store_message(conf, uid, "ai", f"第{i + 1}轮回复：记录了要点{i + 1}", replay=True)

        llm = FakeLLM(summary_reply="概要：前9轮讨论了模块1到9的要点，准备继续讨论模块13。")
        agent = make_agent(llm)
        agent.set_memory_from_history(conf, uid)
        self.assertEqual(len(agent._memory), 24)
        self.assertEqual(agent._conversation_summary, "")

        turn = make_turn()
        stages = []
        orig_stage = turn.stage

        async def record_stage(state, **kwargs):
            stages.append(state)
            await orig_stage(state, **kwargs)

        turn.stage = record_stage
        batch = BatchInput(texts=[TextData(source=TextSource.INPUT, content="继续聊聊模块13")])

        with turn_scope(turn):
            outputs = [item async for item in agent.chat(batch)]
        self.assertTrue(outputs)
        self.assertIn("remembering", stages)
        self.assertEqual(len(llm.calls), 2)
        # First LLM call is the internal summarizer.
        self.assertEqual(llm.calls[0]["system"], cs.SUMMARY_SYSTEM)
        summary_payload = json.loads(llm.calls[0]["messages"][0]["content"])
        self.assertEqual(summary_payload["previous_summary"], "")
        self.assertEqual(len(summary_payload["older_messages"]), 18)

        # Second LLM call is the normal chat reply, carrying <CONVERSATION_SUMMARY> + recent 3 turns + new user msg.
        chat_msgs = llm.calls[1]["messages"]
        self.assertTrue(any("<CONVERSATION_SUMMARY>" in m.get("content", "") and "模块1到9" in m.get("content", "")
                            for m in chat_msgs if m.get("role") == "system"))
        # Only recent 3 turns (6 msgs) + new user msg remain in non-system messages.
        non_sys = [m for m in chat_msgs if m.get("role") != "system"]
        self.assertEqual(len(non_sys), 7)

        # SQLite storage passes check_storage() and persists the rolling summary.
        chm.check_storage()
        chm.store_message(conf, uid, "human", "继续聊聊模块13", replay=True)
        chm.store_message(conf, uid, "ai", "好的，我们接着聊刚才的话题。", replay=True)

        # Reloading in a fresh agent restores the rolling summary + only uncompacted messages (8 msgs = 3 recent + 1 new turn).
        agent2 = make_agent(FakeLLM())
        agent2.set_memory_from_history(conf, uid)
        self.assertIn("模块1到9", agent2._conversation_summary)
        self.assertEqual(len(agent2._memory), 8)
        self.assertEqual(agent2._memory[0]["content"], "第10轮：讨论模块10")
        self.assertEqual(agent2._memory[-2]["content"], "继续聊聊模块13")

        # Switching to a brand new history clears the summary completely.
        uid2 = chm.create_new_history(conf)
        agent2.set_memory_from_history(conf, uid2)
        self.assertEqual(agent2._conversation_summary, "")
        self.assertEqual(agent2._memory, [])

    async def test_summary_failure_never_breaks_chat(self):
        llm = FakeLLM(fail_summary=True)
        agent = make_agent(llm)
        agent._mt1_bundle_fingerprint = "session-memory-off"
        for i in range(12):
            agent._add_message(f"问{i + 1}", "user")
            agent._add_message(f"答{i + 1}", "assistant")

        turn = make_turn()
        batch = BatchInput(texts=[TextData(source=TextSource.INPUT, content="继续")])
        with turn_scope(turn):
            outputs = [item async for item in agent.chat(batch)]
        self.assertTrue(outputs)
        self.assertEqual(agent._conversation_summary, "")
        self.assertEqual(len(llm.calls), 2)

    async def test_second_compaction_merges_previous_summary(self):
        llm = FakeLLM(summary_reply="合并概要：涵盖1-20轮全部重点。")
        agent = make_agent(llm)
        agent._mt1_bundle_fingerprint = "session-memory-off"
        agent._conversation_summary = "旧概要：涵盖1-9轮。"
        for i in range(12):
            agent._add_message(f"第{i + 10}轮问", "user")
            agent._add_message(f"第{i + 10}轮答", "assistant")

        turn = make_turn()
        batch = BatchInput(texts=[TextData(source=TextSource.INPUT, content="下一问")])
        with turn_scope(turn):
            _ = [item async for item in agent.chat(batch)]

        summary_payload = json.loads(llm.calls[0]["messages"][0]["content"])
        self.assertEqual(summary_payload["previous_summary"], "旧概要：涵盖1-9轮。")
        self.assertEqual(agent._conversation_summary, "合并概要：涵盖1-20轮全部重点。")

    async def test_cancelled_parent_turn_propagates(self):
        class CancellingLLM(FakeLLM):
            async def chat_completion(self, messages, system=None, tools=None):
                yield "部分概要"

        turn = make_turn()
        turn.active = False
        turn.cancel_reason = "USER_CANCELLED"
        with self.assertRaises(GenerationError) as ctx:
            await cs.summarize_turns(
                CancellingLLM(),
                turn,
                "",
                [{"role": "user", "content": "你好"}, {"role": "assistant", "content": "你好"}],
            )
        self.assertEqual(ctx.exception.code, "USER_CANCELLED")


if __name__ == "__main__":
    unittest.main()
