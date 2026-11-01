"""Host intent and Core metadata only; user text never becomes a command."""
import re

HOST_TOOLS = frozenset({'host_access_status', 'host_list', 'host_read', 'host_write', 'host_exec'})
HOST_MUTATIONS = frozenset({'host_write', 'host_exec'})


def host_request(messages):
    from .ac1_tool_policy import latest_user_text
    text = latest_user_text(messages).casefold()
    # These flags choose available structured schemas. No path, command or
    # content is extracted from a user sentence for execution.
    discussion = bool(re.search(r'(?:只|仅)(?:解释|讲解|讨论|分析|学习|举例)|(?:不要|不必|不用|先别|暂不|禁止|不需要).{0,12}(?:执行|运行|操作|修改|写入|创建|删除|安装)|不执行', text))
    explicit_action = bool(re.search(r'(?:请|帮我|替我|直接|实际|立刻|现在)(?:帮我)?(?:执行|运行)|please\s+(?:run|execute)', text))
    if any(word in text for word in ('为什么', '为何', '原理', '解释', 'explain', 'what does')) and not explicit_action:
        discussion = True
    absolute = bool(re.search(r'(?<![a-z0-9_:/])/(?!/)', text))
    local = absolute or any(word in text for word in ('本机', '这台电脑', '这台机器', '我的电脑', '本地', '家目录', '主目录', 'home目录', 'root目录'))
    files = absolute or any(word in text for word in ('文件', '目录', '文件夹', '路径', 'filesystem', 'file', 'folder', 'directory'))
    command = bool(re.search(r'(?:执行|运行|run|execute).{0,40}(?:命令|终端|shell|bash|sudo|systemctl|journalctl|apt|id\b|whoami|command)|(?:终端|shell|bash).{0,20}(?:执行|运行|run|execute)', text))
    command = command or bool(re.search(r'^(?:请)?(?:帮我|替我)?(?:直接|立刻|现在|实际)?(?:执行|运行|run\b|execute\b)', text))
    operational = any(word in text for word in ('查看', '显示', '检查', '读取', '列出', '写入', '修改', '保存', '创建', '新建', '覆盖', '追加', '删除', '移除', '移动', '重命名', '安装', '卸载', '启动', '停止', '重启', 'read', 'list', 'write', 'create', 'remove', 'delete', 'rename', 'move', 'show'))
    system_task = local and any(word in text for word in ('服务', '软件包', '进程', '端口')) and operational
    status = any(word in text for word in ('本机权限', '管理员权限', '完整本机', '最高权限', 'root权限', '主机权限'))
    requested = set()
    if not discussion:
        if (local and files and operational):
            directory_query = any(word in text for word in ('列出', '目录', '文件夹', 'list', 'folder', 'directory'))
            if directory_query:
                requested.add('host_list')
            file_contents = bool(re.search(r'文件.{0,6}(?:内容|正文)|(?:读取|查看|read).{0,12}文件', text))
            if any(word in text for word in ('读取', '查看', '显示', '检查', 'read', 'show')) and (not directory_query or file_contents):
                requested.add('host_read')
            if any(word in text for word in ('写入', '修改', '保存', '创建', '新建', '覆盖', '追加', 'write', 'create')):
                requested.update(('host_list', 'host_read', 'host_write'))
            if any(word in text for word in ('删除', '移除', '移动', '重命名', 'remove', 'delete', 'rename', 'move')):
                requested.add('host_exec')
        if command or system_task:
            requested.add('host_exec')
        if local and any(word in text for word in ('安装', '卸载')):
            requested.add('host_exec')
    return {'intent': bool(requested) or status, 'tools': requested,
            'read_only': not bool(requested & HOST_MUTATIONS), 'discussion': discussion}


def safe_status(value):
    if not isinstance(value, dict) or type(value.get('enabled')) is not bool or type(value.get('admin_active')) is not bool:
        return None
    if value.get('approval_mode') not in ('per_action', 'session_auto'):
        return None
    return {key: value[key] for key in ('enabled', 'admin_active', 'approval_mode')}


def turn_status():
    from .ac1_generation import current_turn
    turn = current_turn()
    return safe_status(getattr(turn, 'host_access_status', None)) if turn else None


def selected_host_names(messages):
    requested = host_request(messages)
    if not requested['intent']:
        return frozenset()
    status = turn_status()
    if not status:
        return frozenset()
    return frozenset({'host_access_status'} | (requested['tools'] if status['enabled'] else set()))


def host_receipt(content):
    """Classify only the original Core JSON result, never model-written text."""
    import json
    try:
        prefix = '待用户在可信界面单次审批；动作尚未执行，不能报告成功。\n'
        if isinstance(content, str) and content.startswith(prefix):
            content = content[len(prefix):]
        envelope = json.loads(content)
        if envelope.get('ok') is not True:
            return {'received': True, 'success': False, 'state': 'denied'}
        data = envelope.get('data')
        if not isinstance(data, dict):
            return {'received': False, 'success': False, 'state': 'unverified'}
        if data.get('status') == 'pending':
            return {'received': True, 'success': False, 'state': 'pending'}
        if data.get('status') == 'executed' and isinstance(data.get('request_id'), str) and data['request_id']:
            result = data.get('result') or {}
            successful = data.get('success') is True and not result.get('timed_out') and not result.get('cancelled')
            if result.get('operation') == 'exec':
                successful = successful and result.get('exit_code') == 0
            return {'received': True, 'success': bool(successful), 'state': 'executed', 'exit_code': result.get('exit_code')}
        # Read/list success remains a Core-attested read operation.
        if data.get('operation') in ('read', 'list'):
            return {'received': True, 'success': True, 'state': 'read'}
    except (TypeError, ValueError, AttributeError):
        pass
    return {'received': False, 'success': False, 'state': 'unverified'}
