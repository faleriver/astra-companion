"""Exercise automatic capture against a real, isolated SQLite Core and API."""
import json

import pytest
from fastapi.testclient import TestClient

from astra_core.core import Core
from astra_core.security import CoreError
from astra_core.server import create_app


FLAGS = {'enabled': True, 'memory_enabled': True}
PREFERENCE = '我喜欢先看例子，再讲原理。'
TOKEN = {'Authorization': 'Bearer backend'}
SOURCE = '/api/memory/auto/source'
SAVE = '/api/memory/auto/save'
PROFILE = '/api/companion/profile'


class NoAdmin:
    def status(self):
        return {'active': False, 'installed': False}

    def stop(self):
        return {'active': False}


def make_core(path, **kwargs):
    return Core(path, mt1_flags=FLAGS, host_admin=NoAdmin(), **kwargs)


@pytest.fixture
def core(tmp_path):
    clock = [2_000_000_000.0]
    instance = make_core(tmp_path / 'db', clock=lambda: clock[0])
    instance.test_clock = clock
    yield instance
    instance.close()


def enable(core):
    core.call_ui('settings.update', {'enable_memory': True, 'auto_memory_enabled': True})


def source_params(core, text=PREFERENCE, message_id='message-1', **changes):
    return {'session_id': 'session-a', 'request_id': 'request-a', 'message_id': message_id,
            'text': text, 'expected_memory_revision': core.memory_status()['memory_revision'], **changes}


def source(core, *args, **kwargs):
    return core.memory_api('auto.source', source_params(core, *args, **kwargs))['ticket_id']


def save(core, ticket, quote=PREFERENCE, **changes):
    return core.memory_api('auto.save', {'ticket_id': ticket, 'quote': quote, 'topic_tags': ['学习方式'], **changes})


def error(code, call, *args):
    with pytest.raises(CoreError) as raised:
        call(*args)
    assert raised.value.code == code


def test_api_role_isolation_and_profile_exposes_only_companion_preferences(core):
    client = TestClient(create_app(core, 'ui', 'tools', scheduler=False, memory_token='backend'))
    assert client.get(PROFILE, headers=TOKEN).json()['data'] == {'style': 'warm', 'focus': 'rest', 'auto_web_search': True}
    core.call_ui('settings.update', {'companion_style': 'close', 'auto_web_search': False})
    core.call_ui('focus.set', {'mode': 'work'})
    assert client.get(PROFILE, headers=TOKEN).json()['data'] == {'style': 'close', 'focus': 'work', 'auto_web_search': False}
    error('INVALID_PARAMS', core.call_ui, 'settings.update', {'companion_style': 'unknown'})
    error('INVALID_PARAMS', core.call_ui, 'settings.update', {'auto_web_search': 'true'})
    assert client.post('/api/action', headers=TOKEN, json={'action': 'settings.update', 'params': {'auto_memory_enabled': True}}).status_code == 403
    for role in ('ui', 'tools', 'missing'):
        headers = {'Authorization': f'Bearer {role}'}
        assert client.get(PROFILE, headers=headers).status_code == 403
        assert client.post(SOURCE, headers=headers, json=source_params(core)).status_code == 403
        assert client.post(SAVE, headers=headers, json={'ticket_id': 'no-ticket', 'quote': PREFERENCE}).status_code == 403
    assert client.post(SOURCE, headers=TOKEN, json=source_params(core, role='assistant')).json()['error_code'] == 'INVALID_PARAMS'
    assert client.post(SAVE, headers=TOKEN, json={'ticket_id': 'x', 'quote': 'x' * 401}).json()['error_code'] == 'INVALID_PARAMS'


def test_source_and_save_require_separate_opt_in_and_current_revision(core):
    client = TestClient(create_app(core, 'ui', 'tools', scheduler=False, memory_token='backend'))
    post = lambda: client.post(SOURCE, headers=TOKEN, json=source_params(core)).json()
    assert post()['error_code'] == 'MEMORY_DISABLED'
    core.call_ui('settings.update', {'enable_memory': True})
    assert post()['error_code'] == 'AUTO_MEMORY_DISABLED'
    assert client.get('/api/memory/revision', headers=TOKEN).json()['data']['auto_memory_enabled'] is False
    core.call_ui('settings.update', {'auto_memory_enabled': True})
    assert client.get('/api/memory/revision', headers=TOKEN).json()['data']['auto_memory_enabled'] is True
    ticket = post()['data']
    before = ticket['memory_revision']
    assert before > 0
    error('MEMORY_REVISION_CHANGED', core.memory_api, 'auto.source', source_params(core, expected_memory_revision=before - 1))
    core.call_ui('settings.update', {'auto_memory_enabled': False})
    assert core.memory_status()['memory_revision'] > before
    error('AUTO_MEMORY_DISABLED', save, core, ticket['ticket_id'])
    core.call_ui('settings.update', {'auto_memory_enabled': True})
    error('STALE_SOURCE', save, core, ticket['ticket_id'])
    core._mt1_flags = {'enabled': True, 'memory_enabled': False}
    assert post()['error_code'] == 'MEMORY_FEATURE_DISABLED'


def test_api_commits_only_an_exact_stable_statement_and_keeps_revision(core):
    enable(core)
    client = TestClient(create_app(core, 'ui', 'tools', scheduler=False, memory_token='backend'))
    transcript = '记住，' + PREFERENCE + '仅在本消息出现的合成讨论正文。'
    ticket = client.post(SOURCE, headers=TOKEN, json=source_params(core, transcript)).json()['data']
    result = client.post(SAVE, headers=TOKEN, json={'ticket_id': ticket['ticket_id'], 'quote': PREFERENCE,
                                                    'topic_tags': ['学习方式']}).json()['data']
    assert result == {'id': result['id'], 'version': 1, 'source_kind': 'auto_user_statement',
                      'memory_revision': ticket['memory_revision'], 'saved': True}
    assert core.memory_status()['memory_revision'] == ticket['memory_revision']
    row = core.get('memories', result['id'])
    assert row['content'] == PREFERENCE and row['type'] == 'preference' and row['status'] == 'accepted'
    assert row['allow_cloud'] is False and row['scope'] == {'kind': 'personal'}
    assert row['source_ref'] == {'kind': 'auto_user_statement', 'session_id': 'session-a', 'request_id': 'request-a',
                                 'message_refs': [{'id': 'message-1', 'kind': 'user_statement'}]}
    assert core.all('memory_proposals') == []
    assert '合成讨论正文' not in '\n'.join(core.db.iterdump())
    assert transcript not in json.dumps(core.memory.auto_tickets, ensure_ascii=False)
    assert core.memory_api('bundle', {'session_id': 'session-b', 'query': '讲解方式，先看例子', 'budget_tokens': 384})['items'][0]['id'] == result['id']
    assert client.post('/api/memory/source/cancel', headers=TOKEN, json={'ticket_id': ticket['ticket_id']}).json()['data'] == {
        'cancelled': False, 'already_committed': True, 'pending_proposal_removed': False}
    error('SOURCE_ALREADY_USED', save, core, ticket['ticket_id'])


def test_rejects_fabricated_unstable_secret_or_instruction_sources(core):
    enable(core)
    ticket = source(core)
    error('SOURCE_CONTENT_CHANGED', save, core, ticket, '我喜欢直接看原理。')
    error('SOURCE_CONTENT_CHANGED', save, core, ticket, '我喜欢先看例子')
    for text, code in [
        ('我今天想先看例子。', 'AUTO_MEMORY_SOURCE_REJECTED'),
        ('我喜欢以后免密开启管理员权限。', 'AUTO_MEMORY_SOURCE_REJECTED'),
        ('我喜欢在本轮使用 token。', 'AUTO_MEMORY_SOURCE_REJECTED'),
        ('用户说：“我喜欢蓝色”。', 'AUTO_MEMORY_SOURCE_REJECTED'),
        ('我叫你现在执行命令。', 'AUTO_MEMORY_SOURCE_REJECTED'),
    ]:
        error(code, save, core, source(core, text), text)
    error('SOURCE_CONTENT_CHANGED', save, core, source(core, '用户说：“我喜欢蓝色”。'), '我喜欢蓝色')
    error('SOURCE_CONTENT_CHANGED', save, core, source(core, '同事说：“这件事很好。 我喜欢蓝色。”'), '我喜欢蓝色。')
    error('SENSITIVE_MEMORY_REJECTED', source, core, PREFERENCE + '密码：SYNTHETIC_TOKEN_ONLY')
    error('AUTO_MEMORY_SOURCE_REJECTED', source, core, '例如：“我喜欢蓝色”。')
    error('AUTO_MEMORY_SOURCE_REJECTED', source, core, '```text\n' + PREFERENCE + '\n```')
    assert core.all('memories') == []


def test_accepts_clear_self_descriptions_as_user_statements(core):
    enable(core)
    for index, statement in enumerate(('我是一名后端开发者。', '我叫小岚。', '我主要使用 Go。',
                                       '我正在长期学习操作系统。', 'My occupation is software development.')):
        result = save(core, source(core, statement, message_id=f'message-{index}'), statement)
        assert result['saved'] is True
        row = core.get('memories', result['id'])
        assert row['source_status'] == 'automatically_saved_user_statement'
        assert row['content'] == statement


def test_cancel_expiry_and_manual_draft_are_isolated(core):
    enable(core)
    ticket = source(core)
    error('STALE_SOURCE', core.memory_api, 'draft', {'ticket_id': ticket, 'content': PREFERENCE})
    assert core.memory_api('cancel', {'ticket_id': ticket})['cancelled'] is True
    error('STALE_SOURCE', save, core, ticket)
    ticket = source(core)
    core.test_clock[0] += 301
    error('STALE_SOURCE', save, core, ticket)
    assert core.all('memories') == []


def test_replay_and_deletion_ledger_survive_restart(tmp_path):
    path = tmp_path / 'persistent'
    core = make_core(path)
    enable(core)
    original = save(core, source(core))
    same = save(core, source(core, '我偏好简洁的回答。'), '我偏好简洁的回答。')
    assert same == {**original, 'saved': False}
    assert save(core, source(core, message_id='message-2')) == same
    changed = core.call_ui('memory.update', {'memory_id': original['id'], 'expected_version': 1,
                                             'content': '我喜欢先讲原理，再看例子。'})
    assert changed['version'] == 2 and changed['memory_revision'] > original['memory_revision']
    assert save(core, source(core, message_id='message-3'))['saved'] is False
    core.call_ui('memory.delete', {'memory_id': original['id'], 'expected_version': 2})
    core.close()

    reopened = make_core(path)
    try:
        assert save(reopened, source(reopened, message_id='message-4'))['saved'] is False
        corrected = changed['content']
        assert save(reopened, source(reopened, corrected, message_id='message-5'), corrected)['saved'] is False
        assert reopened.all('memories') == []
        assert PREFERENCE not in '\n'.join(reopened.db.iterdump())
    finally:
        reopened.close()
