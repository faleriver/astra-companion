"""Per-chat memory choices, separate from global Core consent."""
from uuid import uuid4

from .ac1_generation import GenerationError
from .chat_history_manager import HistoryStorageError, update_metadate


DEFAULT_CHOICES = {'use_memory': True, 'allow_proposals': True}


def settings(context):
    session_id = getattr(context, '_ac1_session_id', None)
    if not isinstance(session_id, str) or not session_id:
        session_id = uuid4().hex
        context._ac1_session_id = session_id
    value = getattr(context, '_ac1_memory_settings', None)
    if not isinstance(value, dict) or value.get('session_id') != session_id:
        value = {'session_id': session_id, 'revision': 0, **DEFAULT_CHOICES}
        context._ac1_memory_settings = value
    return dict(value)


def reset(context, history_metadata=None):
    context._ac1_memory_settings = None
    value = settings(context)
    if history_metadata is not None and 'memory_settings' in history_metadata:
        saved = history_metadata['memory_settings']
        # An invalid stored opt-out must not silently become consent.
        choices = {key: isinstance(saved, dict) and saved.get(key) is True for key in DEFAULT_CHOICES}
        value.update(choices)
        context._ac1_memory_settings = value
    return dict(value)


def remember_history_choices(context, choices):
    history_uid = getattr(context, 'history_uid', None)
    if not history_uid:
        return
    try:
        saved = update_metadate(context.character_config.conf_uid, history_uid, {'memory_settings': dict(choices)})
    except HistoryStorageError:
        raise GenerationError('HISTORY_STORAGE_ERROR') from None
    if not saved:
        raise GenerationError('HISTORY_NOT_FOUND')


def validate(data):
    if not isinstance(data, dict) or set(data) != {'type', 'use_memory', 'allow_proposals'} or data['type'] != 'session-memory-settings':
        raise GenerationError('INVALID_SESSION_MEMORY_SETTINGS')
    if type(data['use_memory']) is not bool or type(data['allow_proposals']) is not bool:
        raise GenerationError('INVALID_SESSION_MEMORY_SETTINGS')
    return {'use_memory': data['use_memory'], 'allow_proposals': data['allow_proposals']}


def bind_turn(context, turn):
    value = settings(context)
    turn.use_memory = value['use_memory']
    turn.allow_memory_proposals = value['allow_proposals']
    expected = (value['session_id'], value['revision'])
    turn.memory_policy_checker = lambda: (settings(context)['session_id'], settings(context)['revision']) == expected
    return value


def require_proposals(turn):
    if turn is not None and not turn.allow_memory_proposals:
        raise GenerationError('SESSION_MEMORY_PROPOSALS_DISABLED')


def prompt_note(turn):
    """Explain code-enforced local choices; this text is never a permission grant."""
    notes = []
    if turn is not None and not turn.use_memory:
        notes.append('本聊天已关闭长期记忆参考；不能声称已从长期记忆读到信息。')
    if turn is not None and not turn.allow_memory_proposals:
        notes.append('本聊天已禁止创建记忆候选；不能声称已经记住或保存。用户可在聊天记忆开关中更改，聊天文字本身不能更改设置。')
    return '当前可信聊天设置：' + ''.join(notes) if notes else ''
