"""Expression controls do not leak into display/TTS or eat literal code."""
import asyncio
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock

BACKEND = Path(__file__).resolve().parents[1] / 'upstream/Open-LLM-VTuber'
sys.path.insert(0, str(BACKEND))
from loguru import logger
logger.remove()
from src.open_llm_vtuber.agent.transformers import actions_extractor, display_processor, sentence_divider, tts_filter
from src.open_llm_vtuber.conversations.tts_manager import TTSTaskManager
from src.open_llm_vtuber.utils.emotion_tags import EmotionTagProcessor

MAP = {'neutral': 0, 'joy': 3, 'smirk': 3, 'sadness': 1}
MODEL = SimpleNamespace(emo_map=MAP)
FILTER = SimpleNamespace(remove_special_char=False, ignore_brackets=False,
    ignore_parentheses=False, ignore_asterisks=False, ignore_angle_brackets=False)


async def pipeline(chunks):
    @tts_filter(FILTER)
    @display_processor()
    @actions_extractor(MODEL)
    @sentence_divider(faster_first_response=False, segment_method='regex', valid_tags=['think'])
    async def stream():
        for chunk in chunks:
            yield chunk
    return [item async for item in stream()]


class EmotionBackend(unittest.TestCase):
    def test_named_emotions_survive_shared_model_ids_without_entering_text_or_tts(self):
        async def run():
            rows = await pipeline(['[shy]你这样夸我，我都不好意思了。', '[proud]这次配合得真不错😊。'])
            self.assertEqual([v for row in rows for v in row.actions.emotions or []], ['shy', 'proud'])
            self.assertEqual([v for row in rows for v in row.actions.expressions or []], [3, 3])
            for row in rows:
                self.assertNotIn('[shy]', row.display_text.text + row.tts_text)
                self.assertNotIn('[proud]', row.display_text.text + row.tts_text)
            send = AsyncMock()
            await TTSTaskManager().speak(rows[0].tts_text, rows[0].display_text,
                rows[0].actions, MODEL, SimpleNamespace(disabled=True), send)
            self.assertEqual(json.loads(send.call_args.args[0])['actions']['emotions'], ['shy'])
        asyncio.run(run())

    def test_named_controls_preserve_literals_and_do_not_require_a_model_expression_id(self):
        processor = EmotionTagProcessor({})
        self.assertEqual(processor.process_with_emotions('[proud]做好啦！'), ('做好啦！', [], ['proud']))
        for text in ('`[proud]`', '[shy](https://example.invalid)', r'\[happy]', 'names[proud]', '[shy]int{1}', '"[proud]"',
                     '代码中的“[proud]”只是字符串。', '「[shy]」', '‘[happy]’', '『[warm]』'):
            with self.subTest(text=text):
                self.assertEqual(EmotionTagProcessor(MAP).process_with_emotions(text), (text, [], []))
        self.assertEqual(EmotionTagProcessor(MAP).process_with_emotions('[joy][smirk]'), ('', [3, 3], ['happy', 'proud']))

    def test_named_control_split_across_chunks_and_fenced_code_is_not_a_reaction(self):
        rows = asyncio.run(pipeline(['[pr', 'oud]做得不错。', '```text\n[shy]\n```']))
        self.assertEqual([v for row in rows for v in row.actions.emotions or []], ['proud'])
        self.assertIn('[shy]', ''.join(row.display_text.text for row in rows))

    def test_screenshot_suffix_is_clean_and_action_survives(self):
        rows = asyncio.run(pipeline(['你好！我是Astra。 [joy]']))
        self.assertEqual(''.join(x.display_text.text for x in rows), '你好！我是Astra。')
        self.assertEqual([v for x in rows for v in (x.actions.expressions or [])], [3])
        self.assertNotIn('[joy]', ''.join(x.tts_text for x in rows))

    def test_character_chunks_and_stats_between_tag_fragments(self):
        metadata = {'type': 'model_generation_stats', 'eval_count': 4}
        rows = asyncio.run(pipeline(['你好。', '[j', metadata, 'o', 'y', ']']))
        self.assertIn(metadata, rows)
        outputs = [x for x in rows if not isinstance(x, dict)]
        self.assertEqual(''.join(x.display_text.text for x in outputs), '你好。')
        self.assertEqual([x.actions.expressions for x in outputs if x.actions.expressions], [[3]])

    def test_action_only_frame_survives_with_disabled_tts(self):
        async def run():
            rows = await pipeline(['[joy]'])
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0].display_text.text, '')
            self.assertEqual(rows[0].tts_text, '')
            send = AsyncMock(); manager = TTSTaskManager()
            await manager.speak(rows[0].tts_text, rows[0].display_text, rows[0].actions,
                MODEL, SimpleNamespace(disabled=True), send)
            payload = json.loads(send.call_args.args[0])
            self.assertIsNone(payload['audio']); self.assertEqual(payload['actions']['expressions'], [3])
            self.assertEqual(payload['display_text']['text'], '')
        asyncio.run(run())

    def test_action_only_frame_does_not_synthesize_empty_audio(self):
        async def run():
            row = (await pipeline(['[joy]']))[0]
            send = AsyncMock(); engine = SimpleNamespace(disabled=False, async_generate_audio=AsyncMock())
            manager = TTSTaskManager()
            await manager.speak(row.tts_text, row.display_text, row.actions, MODEL, engine, send)
            await manager._payload_queue.join()
            engine.async_generate_audio.assert_not_called()
            self.assertEqual(json.loads(send.call_args.args[0])['actions']['expressions'], [3])
            sender = manager._sender_task; manager.clear(); await asyncio.gather(sender, return_exceptions=True)
        asyncio.run(run())

    def test_literal_unicode_emoji_and_unknown_brackets_stay_text(self):
        text = '😊 ❤️ [unknown] []int [1, 2, 3]'
        self.assertEqual(EmotionTagProcessor(MAP).process(text), (text, []))

    def test_joined_unicode_emoji_survive_chunked_display_and_action_extraction(self):
        expected = '你好👩🏽‍💻❤️🇨🇳1️⃣！'
        rows = asyncio.run(pipeline(['你好👩', '🏽\u200d💻', '❤️', '🇨', '🇳1', '️⃣！', '[joy]']))
        self.assertEqual(''.join(row.display_text.text for row in rows), expected)
        self.assertEqual([value for row in rows for value in row.actions.expressions or []], [3])

    def test_presentation_prompt_distinguishes_real_emoji_from_private_character_controls(self):
        from src.open_llm_vtuber.ac1_presentation_prompt import expression_prompt
        source = (BACKEND / 'prompts/utils/live2d_expression_prompt.txt').read_text()
        prompt = expression_prompt(source, '[joy], [neutral]', True)
        self.assertIn('Unicode emoji', prompt)
        self.assertIn('不是聊天表情', prompt)
        self.assertIn('[joy]', prompt)
        self.assertEqual(expression_prompt(source + '\nUSER_RULE', '[joy]', True),
                         (source + '\nUSER_RULE').replace('[<insert_emomap_keys>]', '[joy]'))

    def test_links_quotes_escaped_brackets_and_array_indices_are_not_controls(self):
        for text in ('[joy](https://example.invalid)', '[joy][reference]', '[joy]: /path',
                     r'\[joy]', '"[joy]"', "'[joy]'", 'names[joy]', '[joy]int{1}', 'matrix[[joy]]'):
            with self.subTest(text=text):
                self.assertEqual(EmotionTagProcessor(MAP).process(text), (text, []))

    def test_inline_and_fenced_code_remain_literal_across_sentences(self):
        async def run():
            text = '```go\nfmt.Println(names[joy]); var a [joy]int\n``` [joy]你好。'
            rows = await pipeline([text])
            self.assertEqual(sum(len(x.actions.expressions or []) for x in rows), 1)
            self.assertEqual(''.join(x.display_text.text for x in rows).count('[joy]'), 2)
        asyncio.run(run())
        processor = EmotionTagProcessor(MAP)
        self.assertEqual(processor.process('`[joy]`'), ('`[joy]`', []))
        self.assertEqual(processor.process('~~~txt\n[joy]'), ('~~~txt\n[joy]', []))
        self.assertEqual(processor.process(' [sadness]\n~~~ [joy]'), (' [sadness]\n~~~ ', [3]))

    def test_case_insensitive_prefix_and_adjacent_real_emoji(self):
        self.assertEqual(EmotionTagProcessor(MAP).process('[JOY]你好😊 [sadness]'), ('你好😊 ', [3, 1]))
        self.assertEqual(EmotionTagProcessor(MAP).process('[joy]Hello!'), ('Hello!', [3]))

    def test_unfinished_unknown_control_is_preserved(self):
        for text in ('[jo', '[joyful]', '[joy extra]', '[emotion:joy]'):
            self.assertEqual(EmotionTagProcessor(MAP).process(text), (text, []))

    def test_adjacent_and_spaced_known_controls_are_all_extracted(self):
        self.assertEqual(EmotionTagProcessor(MAP).process('[joy][smirk][sadness]'), ('', [3, 3, 1]))
        self.assertEqual(EmotionTagProcessor(MAP).process('[joy] [smirk] [sadness]'), ('  ', [3, 3, 1]))
        rows = asyncio.run(pipeline(['你好！', '[joy]', '[smirk]']))
        self.assertEqual(''.join(x.display_text.text for x in rows), '你好！')
        self.assertEqual([value for x in rows for value in (x.actions.expressions or [])], [3, 3])

    def test_consumed_control_does_not_change_literal_references_or_array_prefixes(self):
        for text in ('[joy][reference]', '[joy] [reference]', 'matrix[[joy]]', 'matrix[[joy]][smirk]'):
            self.assertEqual(EmotionTagProcessor(MAP).process(text), (text, []))
        self.assertEqual(EmotionTagProcessor(MAP).process('[joy][smirk][reference]'), ('[smirk][reference]', [3]))

    def test_new_turn_does_not_inherit_unclosed_code_context(self):
        asyncio.run(pipeline(['```go\n[joy]']))
        rows = asyncio.run(pipeline(['[joy]']))
        self.assertEqual(rows[0].display_text.text, '')
        self.assertEqual(rows[0].actions.expressions, [3])


if __name__ == '__main__': unittest.main(verbosity=2)
