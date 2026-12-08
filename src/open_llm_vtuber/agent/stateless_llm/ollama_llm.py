"""AC1 native streaming adapter; settings come only from controlled runtime."""
import asyncio
from contextlib import nullcontext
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
from ...ac1_generation import current_turn, GenerationError
from ...ac1_budget import fit_messages, BudgetError
from ...ac1_host_tools import HOST_TOOLS, selected_host_names, host_request, wants_project_context
from ...ac1_web_search import native_web_tools, offline_requested, public_query, search_request, search_tools


def relevant_tools(tools, messages):
    if not isinstance(tools, list):
        return []
    turn = current_turn()
    native_web = bool(turn and getattr(turn, 'web_search_enabled', False) and turn.desktop_authorized)
    latest_text = latest_user_text(messages)
    if not native_web:
        query = search_request(latest_text)
        if query is not None:
            return search_tools(tools, query) if turn and turn.desktop_authorized and public_query(query) else []
    current = latest_text.lower()
    policy = turn_policy(messages)
    if native_web and not offline_requested(latest_text):
        policy = {**policy, 'web_search_open': True}
    families = []
    if wants_project_context(latest_text): families += ['project_']
    busy = any(x in current for x in ('电脑', '计算机', '这台机器', '本机')) and any(x in current for x in ('忙', '负载', '空闲', '卡顿', '卡不卡'))
    system_query = bool(re.search(
        r'\bsystem_snapshot\b|'
        r'(?:查看|看看|看下|检查|查一下|查询|监控|测一下|当前|现在|本机|本地|这台电脑|这台机器|我的电脑|我的).{0,12}'
        r'(?:系统状态|系统负载|系统资源|显卡|显存|\bgpu\b|\bcpu\b|内存|磁盘|硬盘|温度|负载|占用)|'
        r'(?:显卡|显存|\bgpu\b|\bcpu\b|内存|磁盘|硬盘).{0,10}(?:型号|大小|多大|多少|占用|使用率|够不够|剩多少|温度|状态|信息)',
        current,
    ))
    if busy or system_query: families += ['system_']
    if re.search(
        r'\bservice_(?:status|logs)\b|'
        r'(?:查看|看看|看下|检查|查一下|查询|拉取).{0,12}(?:服务状态|运行状态|系统日志|服务日志|后端日志|日志)|'
        r'\b(?:systemd|journalctl)\b|(?:本机|本地|后端|核心|astra).{0,8}(?:服务状态|日志)',
        current,
    ): families += ['service_']
    if re.search(
        r'\bapp_launch\b|'
        r'(?:帮我|替我|请|麻烦|给我)?(?:打开|启动|运行)\s*(?:桌面)?(?:应用|软件|程序|浏览器|终端|firefox|chrome|chromium|vscode|code|计算器|文件管理器)|'
        r'\blaunch\s+(?:app|application|firefox|browser|terminal)\b',
        current,
    ): families += ['app_']
    if re.search(
        r'待办|\btodo\b|(?:添加|新建|创建|加一个|记一个|列出|查看|看看|完成|勾掉|删除|清空).{0,8}任务|任务(?:列表|清单)',
        current,
    ): families += ['todo_']
    if policy['reminder_intent'] and not policy['deny_side_effects'] and not policy['clarification']: families += ['reminder_']
    if re.search(
        r'测验|出题|做题|刷题|考考我|小测|测试题|练习题|学习进度|复习计划|\b(?:quiz|study_quiz|study_submit)\b',
        current,
    ): families += ['study_']
    if re.search(
        r'(?:专注|工作|休闲|休息)模式|\bfocus_set\b|'
        r'(?:切换|进入|开启|打开|关闭|退出|调成|设为|设置).{0,8}(?:专注|工作专注|休闲|休息)|\bfocus\s+mode\b',
        current,
    ): families += ['focus_']
    selected = [t for t in tools if any(f in t.get('function', {}).get('name', '') for f in families)]
    # Full-host schemas are exposed only after a trusted Core status read for
    # this turn. An absolute host path does not silently become a project grant.
    host_names = selected_host_names(messages)
    host_intent = host_request(messages)
    if host_intent['result_query']:
        # An old command mentioned in a result query is not a new execution
        # request, including old app-launch or service words.
        selected = []
    elif host_intent['tools']:
        selected = [t for t in selected if not t.get('function', {}).get('name', '').startswith('project_')]
        if host_intent['read_only']:
            selected = [t for t in selected if t.get('function', {}).get('name') != 'app_launch']
    selected = [t for t in selected if t.get('function', {}).get('name') not in HOST_TOOLS]
    selected = [t for t in tools if t.get('function', {}).get('name') in host_names] + selected
    if policy['reminder_intent']:
        permitted_reminder = 'reminder_cancel' if policy.get('reminder_action') == 'cancel' else 'reminder_create'
        selected = [t for t in selected if not t.get('function', {}).get('name', '').startswith('reminder_') or t['function']['name'] == permitted_reminder]
    selected = [t for t in selected if tool_allowed(t.get('function', {}).get('name', ''), {}, {**policy, 'reminder_intent': False, 'host_root_required': False})[0]]
    tool_limit = 10 if (host_intent.get('dev_mode') or len(host_names) >= 5) else 8
    if policy.get('web_search_open') and not host_intent['result_query']:
        existing_names = {t.get('function', {}).get('name') for t in selected}
        web_schemas = [t for t in native_web_tools(tools) if t.get('function', {}).get('name') not in existing_names]
        selected = selected[:max(0, tool_limit - len(web_schemas))] + web_schemas
    else:
        selected = selected[:tool_limit]
    if current_turn():
        selected = deepcopy(selected)
        for item in selected:
            if item.get('function', {}).get('name') == 'system_snapshot':
                item['function']['description'] = 'CPU/RAM/GPU bounded summary; full Core result in UI.'
    return selected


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
        users = [i for i, item in enumerate(items) if item.get('role') == 'user']
        if len(users) < 2:
            break
        first, following = users[0], users[1]
        del_end = following
        while del_end > first + 1 and items[del_end - 1].get('role') == 'system':
            del_end -= 1
        del items[first:del_end]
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
        turn = current_turn()
        policy = turn_policy(messages)
        isolated = (turn and turn.mode == 'summary') or (not (turn and getattr(turn, 'web_search_enabled', False)) and search_request(latest_user_text(messages)) is not None)
        if policy['clarification'] and not isolated:
            yield policy['clarification']
            return
        if policy['context'] and not isolated:
            system = (system or '') + '\n' + policy['context']
        allocation = None
        if turn:
            output_limit = await turn.next_call()
            profile = {**turn.profile, 'num_predict': output_limit}
            if turn.mode == 'summary':
                selected = []
            native_input, allocation = fit_messages(messages, system, selected, profile)
            think = profile['think']
            num_ctx = profile['num_ctx']
        else:
            output_limit, think, num_ctx = cfg['num_predict'], cfg['think'], cfg['num_ctx']
            native_input = bounded_messages(messages, system, selected, cfg)
        data = {'model': cfg['model'], 'messages': native_input,
                'stream': True, 'think': think, 'keep_alive': cfg['keep_alive'],
                'options': {key: cfg[key] for key in ('temperature', 'top_k', 'top_p')}}
        if turn and getattr(turn, 'dev_mode', False) and turn.mode != 'summary':
            # Lower sampling temperature during autonomous coding/tool loops for crisp syntax & JSON args.
            data['options']['temperature'] = min(0.25, float(data['options']['temperature']))
            data['options']['top_p'] = min(0.9, float(data['options']['top_p']))
        data['options'].update(num_ctx=num_ctx, num_predict=output_limit)
        if turn:
            data.update(truncate=False, shift=False)
        for key in ('min_p', 'presence_penalty', 'repeat_penalty'):
            if key in cfg:
                data['options'][key] = cfg[key]
        if selected:
            data['tools'] = selected
        buffer = ToolCallBuffer()
        done = False
        thinking_seen = False
        content_seen = False
        started = time.monotonic()
        first_content = None
        first_thinking = None
        deadline = turn.profile['deadline_seconds'] if turn else None
        remaining = max(0.001, deadline - (started - turn.started)) if deadline is not None else None
        read_timeout = None if turn and deadline is None else 600
        try:
            async with asyncio.timeout(remaining) if turn else nullcontext():
                async with httpx.AsyncClient(trust_env=False, timeout=httpx.Timeout(600, connect=5, read=read_timeout)) as client:
                    async with client.stream('POST', cfg['chat_url'], json=data) as response:
                        if turn and response.status_code == 400:
                            raw = await response.aread()
                            try:
                                error = str(json.loads(raw).get('error', '')).casefold() if len(raw) <= 8192 else ''
                            except (ValueError, TypeError, AttributeError):
                                error = ''
                            if 'context' in error and any(word in error for word in ('length', 'exceed', 'truncat', 'shift')):
                                raise GenerationError('NATIVE_CONTEXT_BUDGET_REJECTED')
                            raise GenerationError('LOCAL_MODEL_REQUEST_REJECTED')
                        response.raise_for_status()
                        async for line in response.aiter_lines():
                            if not line:
                                continue
                            if len(line) > 1024 * 1024:
                                raise GenerationError('LOCAL_STREAM_LIMIT')
                            if turn:
                                await turn.ensure_current()
                            item = json.loads(line)
                            if 'error' in item:
                                raise GenerationError('LOCAL_MODEL_ERROR')
                            if item.get('model') and item['model'] != cfg['model']:
                                raise GenerationError('MODEL_RESPONSE_MISMATCH')
                            msg = item.get('message') or {}
                            thought = msg.get('thinking') or ''
                            content = msg.get('content') or ''
                            if not isinstance(thought, str) or not isinstance(content, str):
                                raise GenerationError('LOCAL_PROTOCOL_INVALID')
                            if thought:
                                thinking_seen = True
                                if first_thinking is None:
                                    first_thinking = time.monotonic() - started
                                if turn:
                                    if not think:
                                        raise GenerationError('UNEXPECTED_THINKING_CHANNEL')
                                    turn.round_thinking += thought
                                    if len(turn.round_thinking.encode('utf-8')) > 131072:
                                        raise GenerationError('THINKING_MEMORY_LIMIT')
                                    await turn.stage('thinking')
                            # Independent fields: content and calls can share a
                            # chunk with thinking, including the terminal chunk.
                            if content:
                                content_seen = True
                                if first_content is None:
                                    first_content = time.monotonic() - started
                                if turn:
                                    await turn.stage('answering')
                                yield content
                            if msg.get('tool_calls'):
                                if turn:
                                    turn.normal_retry = None
                                buffer.add(msg['tool_calls'])
                            if item.get('done') is True:
                                done = True
                                count = item.get('eval_count')
                                if turn:
                                    turn.output_used += count if isinstance(count, int) and count >= 0 else output_limit
                                    turn.final_content_seen = turn.final_content_seen or bool(content_seen and not buffer.calls)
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
                                if turn:
                                    self.last_generation['request'].update(truncate=False, shift=False)
                                    self.last_generation.update(**turn.identity(), allocation=allocation,
                                        round=turn.rounds, total_output_used=turn.output_used,
                                        final_content_seen=bool(content_seen and not buffer.calls))
                                    actual = item.get('prompt_eval_count')
                                    if isinstance(actual, int) and actual > turn.profile['input_tokens']:
                                        raise GenerationError('ACTUAL_INPUT_BUDGET_EXCEEDED')
                                yield self.last_generation
                                if item.get('done_reason') == 'length':
                                    if turn:
                                        turn.completion_state = 'budget_exceeded'
                                    if not content_seen and thinking_seen:
                                        yield '本次思考达到预算，尚未形成最终答案。'
                                    else:
                                        yield '\n\n（本次回答达到输出上限，尚未完整；可以让我继续。）'
                                    if turn:
                                        turn.round_thinking = ''
                                elif buffer.calls:
                                    if turn:
                                        await turn.stage('waiting_tool')
                                    yield buffer.finish()
                                elif turn and not content_seen:
                                    raise GenerationError('LOCAL_EMPTY_FINAL')
                                break
            if not done:
                raise GenerationError('LOCAL_STREAM_INCOMPLETE')
        except asyncio.CancelledError:
            if turn:
                turn.round_thinking = ''
            raise
        except TimeoutError:
            if turn:
                turn.round_thinking = ''
            raise GenerationError('GENERATION_TIMEOUT') from None
        except (GenerationError, BudgetError):
            if turn:
                turn.round_thinking = ''
            raise
        except Exception:
            if turn:
                turn.round_thinking = ''
            # Never propagate raw NDJSON/response/exception text to WS or logs.
            raise GenerationError('LOCAL_PROTOCOL_OR_TRANSPORT_ERROR') from None
