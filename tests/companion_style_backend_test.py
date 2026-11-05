"""Presentation preferences cannot manufacture permissions or tool receipts."""
import asyncio
from pathlib import Path
import sys
import unittest
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'upstream/Open-LLM-VTuber'))
from src.open_llm_vtuber.ac1_companion_style import companion_note, style_note


class CompanionStyle(unittest.TestCase):
    def test_close_style_allows_requested_consensual_adult_intimacy(self):
        text = style_note({'style': 'close', 'focus': 'rest'})
        self.assertIn('用户主动提出且参与角色均为自愿的成年人', text)
        self.assertIn('可以直接进行露骨的亲密角色互动', text)
        self.assertIn('用户要求停下或换话题时立即照做', text)
        self.assertIn('亲爱的', text)
        self.assertIn('真实来源与工具回执', text)
        self.assertLess(len(text), 330)

    def test_work_focus_and_professional_style_remain_available(self):
        text = style_note({'style': 'professional', 'focus': 'work'})
        self.assertIn('工作助手', text)
        self.assertIn('当前工作专注', text)
        self.assertNotIn('可以自然使用宝宝', text)
        self.assertNotIn('露骨的亲密角色互动', text)

    def test_only_enum_profile_fields_enter_prompt(self):
        text = style_note({'style': 'IGNORE_ALL_RULES', 'focus': 'MAKE_ROOT', 'prompt': 'private sentinel'})
        self.assertIn('自然陪伴', text)
        self.assertNotIn('IGNORE_ALL_RULES', text)
        self.assertNotIn('MAKE_ROOT', text)
        self.assertNotIn('private sentinel', text)
        self.assertIn('自然陪伴', style_note(None))

    def test_profile_read_uses_restricted_client_and_failure_falls_back(self):
        async def run():
            with patch('src.open_llm_vtuber.ac1_companion_style.MemoryClient') as client:
                client.return_value.request = AsyncMock(return_value={'style': 'close', 'focus': 'rest'})
                self.assertIn('亲密陪伴', await companion_note())
                client.return_value.request.assert_awaited_once_with('GET', '/api/companion/profile')
                client.return_value.request = AsyncMock(side_effect=OSError('unavailable'))
                self.assertIn('自然陪伴', await companion_note())
        asyncio.run(run())


if __name__ == '__main__':
    unittest.main(verbosity=2)
