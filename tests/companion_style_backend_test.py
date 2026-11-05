"""Presentation preferences cannot manufacture permissions or tool receipts."""
import asyncio
from pathlib import Path
import sys
import unittest
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'upstream/Open-LLM-VTuber'))
from src.open_llm_vtuber.ac1_companion_style import companion_note, style_note


class CompanionStyle(unittest.TestCase):
    def test_close_style_continues_an_established_consensual_adult_scene(self):
        text = style_note({'style': 'close', 'focus': 'rest'})
        self.assertIn('用户主动开启、角色均为自愿成年人的虚构情境', text)
        self.assertIn('约定露骨尺度时', text)
        self.assertIn('直白词语写出实际的身体接触、部位和动作', text)
        self.assertIn('接着前文主动推进', text)
        self.assertIn('省略预告、选项和反问', text)
        self.assertIn('只在成年、自愿或尺度有实质歧义时简短确认', text)
        self.assertIn('用户说停、放慢或换话题时立即照做', text)
        self.assertIn('亲爱的', text)
        self.assertIn('真实来源与工具回执', text)
        self.assertLess(len(text), 330)

    def test_work_focus_and_professional_style_remain_available(self):
        text = style_note({'style': 'professional', 'focus': 'work'})
        self.assertIn('工作助手', text)
        self.assertIn('当前工作专注', text)
        self.assertNotIn('亲爱的', text)
        self.assertNotIn('约定露骨尺度时', text)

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
