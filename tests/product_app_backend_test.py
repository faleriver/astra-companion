"""History navigation receipts bind a UI request to the actual session switch."""
import asyncio
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'upstream/Open-LLM-VTuber'))
from src.open_llm_vtuber.websocket_handler import WebSocketHandler


class Navigation(unittest.TestCase):
    def fixture(self):
        handler=object.__new__(WebSocketHandler)
        context=SimpleNamespace(character_config=SimpleNamespace(conf_uid='fixture'),history_uid='old',agent_engine=SimpleNamespace(set_memory_from_history=Mock(),_memory=['old']))
        handler.client_contexts={'client':context};handler._reset_current_transcript=AsyncMock()
        return handler,context,SimpleNamespace(send_text=AsyncMock(),send_json=AsyncMock())

    def test_load_receipt_contains_actual_uid_and_exact_navigation_id(self):
        async def run():
            h,c,w=self.fixture()
            with patch('src.open_llm_vtuber.websocket_handler.get_metadata',return_value={'timestamp':'fixture'}),patch('src.open_llm_vtuber.websocket_handler.get_history',return_value=[{'role':'human','content':'safe'},{'role':'system','content':'hidden'}]):
                await h._handle_fetch_history(w,'client',{'history_uid':'target','navigation_id':'nav-1'})
            response=json.loads(w.send_text.await_args.args[0]);self.assertEqual(response,{'type':'history-data','history_uid':'target','navigation_id':'nav-1','messages':[{'role':'human','content':'safe'}]})
            self.assertEqual(c.history_uid,'target')
            h._reset_current_transcript.assert_awaited_once_with(w,'client',history_metadata={'timestamp':'fixture'})
            c.agent_engine.set_memory_from_history.assert_called_once_with(conf_uid='fixture', history_uid='target')
        asyncio.run(run())

    def test_new_receipt_uses_created_id_and_keeps_bootstrap_compatible(self):
        async def run():
            for data in ({'navigation_id':'nav-2'},{}):
                h,c,w=self.fixture()
                with patch('src.open_llm_vtuber.websocket_handler.create_new_history',return_value='created'):
                    await h._handle_create_history(w,'client',data)
                response=json.loads(w.send_text.await_args.args[0]);self.assertEqual(response['history_uid'],'created');self.assertEqual(c.history_uid,'created')
                self.assertEqual(response.get('navigation_id'),data.get('navigation_id'))
        asyncio.run(run())

    def test_invalid_navigation_never_resets_or_changes_history(self):
        async def run():
            for value in ({'private':'not-echoed'},False,'x'*129,'<script>'):
                h,c,w=self.fixture();await h._handle_create_history(w,'client',{'navigation_id':value})
                self.assertEqual(c.history_uid,'old');h._reset_current_transcript.assert_not_awaited();self.assertEqual(w.send_json.await_args.args[0],{'type':'history-error','error_code':'INVALID_HISTORY_NAVIGATION'})
        asyncio.run(run())

    def test_missing_history_returns_bound_error_without_clearing_current_context(self):
        async def run():
            h,c,w=self.fixture()
            with patch('src.open_llm_vtuber.websocket_handler.get_metadata',return_value={}):await h._handle_fetch_history(w,'client',{'history_uid':'missing','navigation_id':'nav-3'})
            self.assertEqual(c.history_uid,'old');h._reset_current_transcript.assert_not_awaited();self.assertEqual(w.send_json.await_args.args[0],{'type':'history-error','history_uid':'missing','navigation_id':'nav-3','error_code':'HISTORY_NOT_FOUND'})
        asyncio.run(run())


if __name__=='__main__':unittest.main(verbosity=2)
