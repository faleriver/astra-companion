"""Autonomous coding-agent workflow protocol and tool-history compaction for local models."""
from __future__ import annotations

import json
from typing import Any, Dict, List


def dev_workflow_prompt(home_dir: str, *, admin_active: bool, approval_mode: str) -> str:
    """Return a concise, high-signal Plan->Code->Test->Fix loop prompt for local Gemma 4."""
    auto_note = (
        '当前处于完全自主执行模式（approval_mode=auto）：写文件、改代码和运行终端命令会立即执行，无需停下来向用户申请逐次审批。'
        if approval_mode == 'auto'
        else '当前处于管理员会话自动执行模式：写文件、改代码和运行终端命令会直接执行。'
        if approval_mode == 'session_auto'
        else '当前为逐次确认模式：写文件和命令需要用户批准。'
    )
    root_note = (
        '管理员 root 通道已就绪：普通项目开发优先在用户目录用默认普通身份（as_root=false）避免生成 root 属主文件；需要安装系统软件包、修改系统配置或操作受保护目录时直接使用 as_root=true。'
        if admin_active
        else '当前未激活 root 通道：普通用户目录下（含 ~/Projects）均可自由读写、建项目和运行开发命令；如需 root 权限可提示用户开启管理员会话。'
    )
    return (
        f'【自主研发 Agent 闭环协议】{auto_note}{root_note}\n'
        f'面对建项目、写代码、开发业务需求或修复 Bug 任务时，必须自主走完以下 4 步闭环，不要只贴代码块不动手：\n'
        f'1. 规划（Plan）：快速确定项目根目录（未指定时默认使用 {home_dir}/Projects/<简洁英文项目名>）、核心文件结构与验收测试方式；如已有目录先用 host_list / host_search / host_read 了解现状。\n'
        f'2. 编码（Code）：用 host_write（create=true 或 overwrite=true，mkdirs=true 会自动创建父目录）写出完整可运行的源码、依赖清单和自动化测试；修改已有文件优先用 host_edit 做精准局部替换，严禁写空的 TODO 占位实现。\n'
        f'3. 实测验证（Test）：写完代码后必须用 host_exec 实际运行构建、语法检查、单元测试或服务启动探测（例如 pytest / python3 -m unittest / npm test / node --check / curl 验证），绝不能未执行测试就宣称完成。\n'
        f'4. 报错自修（Fix Loop）：若 host_exec 退出码非 0 或测试报错，必须阅读真实错误输出，用 host_read + host_edit 定位并修复根因，然后重新运行 host_exec 验证，循环迭代直到测试通过或耗尽轮次。\n'
        f'5. 交付（Report）：全部验证通过后，用简洁中文汇报：项目绝对路径、创建/修改的关键文件、实际执行的验证命令与真实通过结果、以及一键启动方式。'
    )


def _summarize_tool_payload(content: str) -> str:
    """Compress an older large tool receipt into a compact factual JSON summary."""
    if not isinstance(content, str) or len(content) <= 700:
        return content
    try:
        envelope = json.loads(content)
    except (ValueError, TypeError):
        return content[:420] + '\n...[earlier tool output compacted]...\n' + content[-180:]
    if not isinstance(envelope, dict):
        return content[:500]
    data = envelope.get('data')
    if not isinstance(data, dict):
        return json.dumps(envelope, ensure_ascii=False)[:500]
    inner = data.get('result') if isinstance(data.get('result'), dict) else data
    op = inner.get('operation') or data.get('action') or ''
    summary: Dict[str, Any] = {'ok': envelope.get('ok'), 'compacted': True}
    if op:
        summary['operation'] = op
    for key in ('status', 'success', 'path', 'cwd', 'exit_code', 'timed_out', 'cancelled',
                'bytes_written', 'created', 'replacements', 'sha256', 'error_code'):
        if key in inner:
            summary[key] = inner[key]
        elif key in data:
            summary[key] = data[key]
    if isinstance(inner.get('entries'), list):
        summary['entry_count'] = len(inner['entries'])
        summary['entries_preview'] = [e.get('name') for e in inner['entries'][:15] if isinstance(e, dict)]
    if isinstance(inner.get('matches'), list):
        summary['match_count'] = len(inner['matches'])
        summary['matches_preview'] = inner['matches'][:8]
    if isinstance(inner.get('text'), str) and len(inner['text']) > 300:
        summary['text_preview'] = inner['text'][:240] + ' ... [omitted; re-read if needed]'
    if isinstance(inner.get('output'), str) and len(inner['output']) > 360:
        out = inner['output']
        summary['output_preview'] = out[:180] + '\n...[omitted]...\n' + out[-180:]
    return json.dumps(summary, ensure_ascii=False, separators=(',', ':'))


def compact_tool_history(messages: List[Dict[str, Any]], *, keep_recent: int = 6) -> List[Dict[str, Any]]:
    """Keep the most recent tool receipts intact while compacting older verbose tool outputs."""
    tool_indices = [idx for idx, msg in enumerate(messages) if msg.get('role') == 'tool']
    if len(tool_indices) <= keep_recent:
        return messages
    to_compact = set(tool_indices[:-keep_recent])
    result: List[Dict[str, Any]] = []
    for idx, msg in enumerate(messages):
        if idx in to_compact and isinstance(msg.get('content'), str) and len(msg['content']) > 700:
            result.append({**msg, 'content': _summarize_tool_payload(msg['content'])})
        else:
            result.append(msg)
    return result


def call_signature(calls: List[Any]) -> str:
    """Deterministic fingerprint for a round's structured tool calls."""
    items = []
    for call in calls:
        fn = getattr(call, 'function', None)
        if fn is not None:
            items.append((getattr(fn, 'name', ''), str(getattr(fn, 'arguments', ''))[:400]))
    return json.dumps(items, ensure_ascii=False, separators=(',', ':'))
