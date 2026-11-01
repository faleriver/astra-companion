"""AC1 Ollama native streaming adapter, preserving upstream agent type contracts."""
import json
from copy import deepcopy
from uuid import uuid4
import httpx
from .openai_compatible_llm import AsyncLLM
from ...mcpp.types import ToolCallObject


def relevant_tools(tools, messages):
    if not isinstance(tools, list):
        return []
    recent = [m.get('content', '') for m in messages if m.get('role') == 'user'][-3:]
    text = ' '.join(str(item) for item in recent).lower()
    families = []
    if any(k in text for k in ('代码', '项目', '文件', '搜索', 'java', 'spring', 'redis', 'mysql', 'golang', 'project', 'read', 'search')): families += ['project_']
    if any(k in text for k in ('系统', '显卡', 'gpu', 'cpu', '内存', '磁盘', 'system')): families += ['system_']
    if any(k in text for k in ('服务', '日志', 'service', 'logs')): families += ['service_']
    if any(k in text for k in ('应用', '打开', '启动', 'launch')): families += ['app_']
    if any(k in text for k in ('待办', '任务', 'todo')): families += ['todo_']
    if any(k in text for k in ('提醒', 'remind')): families += ['reminder_']
    if any(k in text for k in ('记住', '偏好', '记忆', 'memory')): families += ['memory_']
    if any(k in text for k in ('学习', '测验', '题', 'quiz', 'study')): families += ['study_']
    if any(k in text for k in ('专注', '休闲', 'focus')): families += ['focus_']
    return [t for t in tools if any(f in t.get('function', {}).get('name', '') for f in families)][:8]


def bounded_messages(messages, system, tools):
    # Conservative byte budget in addition to server num_ctx. Keep complete tool
    # call/result pairs; never truncate JSON tool arguments in transit.
    items = []
    tool_names = {}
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
    while len(items) > 2 and len(json.dumps([system, tools, items], ensure_ascii=False).encode()) > 14000:
        # Remove an entire oldest conversation turn, including tool pairs.
        next_user = next((i for i in range(1, len(items)) if items[i].get('role') == 'user'), None)
        if next_user is None:
            break
        items = items[next_user:]
    if len(json.dumps([system, tools, items], ensure_ascii=False).encode()) > 18000:
        raise ValueError('CONTEXT_BUDGET_EXCEEDED: 请缩小问题或读取范围')
    return ([{'role': 'system', 'content': system}] if system else []) + items


class OllamaLLM(AsyncLLM):
    def __init__(self, model, base_url, llm_api_key='z', organization_id='z', project_id='z', temperature=0.6, keep_alive=600, unload_at_exit=True):
        if base_url != 'http://127.0.0.1:11434/v1' or model != 'astra-qwen3:4b':
            raise ValueError('Only fixed local Ollama is enabled')
        self.base_url, self.model = base_url, model
        self.temperature = temperature
        self.support_tools = True
        self.keep_alive = 600

    async def chat_completion(self, messages, system=None, tools=None):
        selected = relevant_tools(tools, messages)
        data = {'model': self.model, 'messages': bounded_messages(messages, system, selected),
                'stream': True, 'think': False, 'keep_alive': '10m',
                'options': {'num_ctx': 4096, 'num_predict': 512, 'temperature': 0.1 if selected else self.temperature}}
        if selected: data['tools'] = selected
        async with httpx.AsyncClient(trust_env=False, timeout=httpx.Timeout(180, connect=5)) as client:
            async with client.stream('POST', 'http://127.0.0.1:11434/api/chat', json=data) as response:
                response.raise_for_status()
                async for line in response.aiter_lines():
                    if not line: continue
                    item = json.loads(line)
                    if 'error' in item: raise RuntimeError('LOCAL_MODEL_ERROR')
                    msg = item.get('message', {})
                    if msg.get('content'): yield msg['content']
                    calls = msg.get('tool_calls', [])
                    if calls:
                        result = []
                        for index, call in enumerate(calls[:4]):
                            function = call['function']
                            result.append(ToolCallObject.from_dict({'index': index,
                                'id': f'ac1_call_{uuid4().hex}', 'type': 'function',
                                'function': {'name': function['name'], 'arguments': json.dumps(function.get('arguments', {}), ensure_ascii=False)}}))
                        yield result
