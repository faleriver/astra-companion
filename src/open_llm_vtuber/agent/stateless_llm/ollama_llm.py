"""AC1 native streaming adapter; settings come only from controlled runtime."""
import json
import re
import time
from copy import deepcopy
from uuid import uuid4
import httpx
from .openai_compatible_llm import AsyncLLM
from ...ac1_model_config import load_runtime
from ...ac1_tool_policy import latest_user_text, turn_policy, tool_allowed
from ...mcpp.types import ToolCallObject


def relevant_tools(tools, messages):
    if not isinstance(tools, list):
        return []
    recent = [m.get('content', '') for m in messages if m.get('role') == 'user'][-3:]
    text = ' '.join(str(item) for item in recent).lower()
    current = latest_user_text(messages).lower()
    policy = turn_policy(messages)
    families = []
    if any(k in text for k in ('代码', '项目', '文件', '搜索', 'java', 'spring', 'redis', 'mysql', 'golang', 'project', 'read', 'search')): families += ['project_']
    busy = any(x in current for x in ('电脑', '计算机', '这台机器', '本机')) and any(x in current for x in ('忙', '负载', '空闲', '卡顿', '卡不卡'))
    if busy or any(k in text for k in ('系统', '显卡', 'gpu', 'cpu', '内存', '磁盘', 'system')): families += ['system_']
    if any(k in text for k in ('服务', '日志', 'service', 'logs')): families += ['service_']
    if any(k in text for k in ('应用', '打开', '启动', 'launch')): families += ['app_']
    if any(k in text for k in ('待办', '任务', 'todo')): families += ['todo_']
    if policy['reminder_intent'] and not policy['deny_side_effects'] and not policy['clarification']: families += ['reminder_']
    if any(k in text for k in ('记住', '偏好', '记忆', 'memory')): families += ['memory_']
    if any(k in text for k in ('学习', '测验', '题', 'quiz', 'study')): families += ['study_']
    if any(k in text for k in ('专注', '休闲', 'focus')): families += ['focus_']
    selected = [t for t in tools if any(f in t.get('function', {}).get('name', '') for f in families)]
    if policy['reminder_intent']:
        permitted_reminder = 'reminder_cancel' if policy.get('reminder_action') == 'cancel' else 'reminder_create'
        selected = [t for t in selected if not t.get('function', {}).get('name', '').startswith('reminder_') or t['function']['name'] == permitted_reminder]
    return [t for t in selected if tool_allowed(t.get('function', {}).get('name', ''), {}, {**policy, 'reminder_intent': False})[0]][:8]


def bounded_messages(messages, system, tools, runtime=None):
    runtime = runtime or load_runtime()
    available = runtime['num_ctx'] - runtime['num_predict']
    # Byte limits are conservative allocation guards, not exact tokenizer counts.
    soft_bytes, hard_bytes = max(3000, available * 4), max(4000, available * 5)
    items, tool_names = [], {}
    for original in messages:
        m = deepcopy(original)
        for call in m.get('tool_calls', []):
            function = call.get('function', {})
            tool_names[call.get('id')] = function.get('name', '')
            if isinstance(function.get('arguments'), str):
                function['arguments'] = json.loads(function['arguments'])
        if m.get('role') == 'tool':
            m['tool_name'] = tool_names.get(m.get('tool_call_id'), '')
        if isinstance(m.get('content'), list):
            m['content'] = '\n'.join(x.get('text', '') for x in m['content'] if x.get('type') == 'text')
        if isinstance(m.get('content'), str):
            limit = 2400 if m.get('role') == 'tool' else 6000
            if len(m['content']) > limit:
                m['content'] = m['content'][:limit] + '\n[TRUNCATED: 请缩小范围重新读取；不能当作完整结果]'
        items.append(m)
    prefix = []
    while items and items[0].get('role') == 'system':
        prefix.append(items.pop(0))
    def size():
        return len(json.dumps([system, tools, prefix, items], ensure_ascii=False).encode())
    while size() > soft_bytes:
        next_user = next((i for i in range(1, len(items)) if items[i].get('role') == 'user'), None)
        if next_user is None:
            break
        items = items[next_user:]
    if size() > hard_bytes:
        raise ValueError('CONTEXT_BUDGET_EXCEEDED: 请缩小问题或读取范围')
    return ([{'role': 'system', 'content': system}] if system else []) + prefix + items


class ToolCallBuffer:
    """Accumulate structured native call fragments; ordinary content is never parsed."""
    def __init__(self):
        self.calls = {}

    def add(self, calls):
        if not isinstance(calls, list):
            raise ValueError('INVALID_TOOL_CALLS')
        for ordinal, call in enumerate(calls):
            function = call.get('function') or {}
            index = call.get('index', function.get('index', ordinal))
            if not isinstance(index, int) or index < 0 or index >= 4:
                raise ValueError('TOOL_CALL_LIMIT')
            state = self.calls.setdefault(index, {'name': '', 'arguments': ''})
            name = function.get('name', '')
            if name and not isinstance(name, str):
                raise ValueError('INVALID_TOOL_NAME')
            if name:
                if not state['name'] or name.startswith(state['name']):
                    state['name'] = name
                elif name != state['name']:
                    state['name'] += name
            args = function.get('arguments')
            if isinstance(args, dict):
                state['arguments'] = deepcopy(args)
            elif isinstance(args, str):
                if isinstance(state['arguments'], dict):
                    raise ValueError('INVALID_TOOL_ARGUMENT_FRAGMENTS')
                state['arguments'] += args
            elif args is not None:
                raise ValueError('INVALID_TOOL_ARGUMENTS')
            if len(json.dumps(state, ensure_ascii=False).encode()) > 65536:
                raise ValueError('TOOL_ARGUMENT_LIMIT')

    def finish(self):
        result = []
        for index, state in sorted(self.calls.items()):
            if not re.fullmatch(r'[A-Za-z0-9_.-]{1,100}', state['name']):
                raise ValueError('INVALID_TOOL_NAME')
            args = state['arguments']
            if isinstance(args, str):
                args = json.loads(args or '{}')
            if not isinstance(args, dict):
                raise ValueError('INVALID_TOOL_ARGUMENTS')
            result.append(ToolCallObject.from_dict({'index': index, 'id': 'ac1_call_' + uuid4().hex,
                'type': 'function', 'function': {'name': state['name'], 'arguments': json.dumps(args, ensure_ascii=False)}}))
        return result


class OllamaLLM(AsyncLLM):
    def __init__(self, model, base_url, llm_api_key='z', organization_id='z', project_id='z', temperature=None, keep_alive=None, unload_at_exit=True):
        self.runtime = load_runtime(verify=True)
        if base_url != self.runtime['base_url'] or model != self.runtime['model']:
            raise ValueError('LOCAL_MODEL_CONFIG_MISMATCH')
        self.base_url, self.model = base_url, model
        self.temperature = self.runtime['temperature']
        self.support_tools = True
        self.keep_alive = self.runtime['keep_alive']
        self.last_generation = None

    async def chat_completion(self, messages, system=None, tools=None):
        selected = relevant_tools(tools, messages)
        cfg = self.runtime
        policy = turn_policy(messages)
        if policy['clarification']:
            yield policy['clarification']
            return
        if policy['context']:
            system = (system or '') + '\n' + policy['context']
        data = {'model': cfg['model'], 'messages': bounded_messages(messages, system, selected, cfg),
                'stream': True, 'think': cfg['think'], 'keep_alive': cfg['keep_alive'],
                'options': {key: cfg[key] for key in ('num_ctx', 'num_predict', 'temperature', 'top_k', 'top_p')}}
        # These optional Ollama fields are validated by the trusted root loader.
        # Legacy profiles omit them and retain their original request defaults.
        for key in ('min_p', 'presence_penalty', 'repeat_penalty'):
            if key in cfg:
                data['options'][key] = cfg[key]
        if selected:
            data['tools'] = selected
        buffer = ToolCallBuffer()
        done = False
        thinking_seen = False
        started = time.monotonic()
        first_content = None
        first_thinking = None
        async with httpx.AsyncClient(trust_env=False, timeout=httpx.Timeout(600, connect=5)) as client:
            async with client.stream('POST', cfg['chat_url'], json=data) as response:
                response.raise_for_status()
                async for line in response.aiter_lines():
                    if not line:
                        continue
                    item = json.loads(line)
                    if 'error' in item:
                        raise RuntimeError('LOCAL_MODEL_ERROR')
                    if item.get('model') and item['model'] != cfg['model']:
                        raise RuntimeError('MODEL_RESPONSE_MISMATCH')
                    msg = item.get('message', {})
                    thinking_seen = thinking_seen or bool(msg.get('thinking'))
                    if msg.get('thinking') and first_thinking is None:
                        first_thinking = time.monotonic() - started
                    if msg.get('content'):
                        if first_content is None:
                            first_content = time.monotonic() - started
                        yield msg['content']
                    if msg.get('tool_calls'):
                        buffer.add(msg['tool_calls'])
                    if item.get('done') is True:
                        done = True
                        self.last_generation = {'type': 'model_generation_stats', 'model': cfg['model'], 'digest': cfg['digest'],
                            'done_reason': item.get('done_reason'), 'thinking_seen': thinking_seen,
                            'tool_calls_buffered': len(buffer.calls),
                            'tool_calls_discarded': bool(buffer.calls and item.get('done_reason') == 'length'),
                            'first_content_seconds': first_content, 'first_thinking_seconds': first_thinking,
                            'duration_seconds': time.monotonic() - started,
                            'request': {'model': data['model'], 'digest': cfg['digest'], 'options': data['options'],
                                'think': data['think'], 'keep_alive': data['keep_alive'],
                                'tools': [tool['function']['name'] for tool in selected]},
                            **{key: item.get(key) for key in ('total_duration', 'load_duration', 'prompt_eval_count', 'prompt_eval_duration', 'eval_count', 'eval_duration')}}
                        yield self.last_generation
                        if item.get('done_reason') == 'length':
                            yield '\n\n（本次回答达到输出上限，尚未完整；可以让我继续。）'
                        elif buffer.calls:
                            yield buffer.finish()
                        break
        if not done:
            raise RuntimeError('LOCAL_STREAM_INCOMPLETE')
