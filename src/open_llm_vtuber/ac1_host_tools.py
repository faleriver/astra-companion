"""Host intent and Core metadata only; user text never becomes a command."""
import re

HOST_TOOLS = frozenset({'host_access_status', 'host_last_result', 'host_list', 'host_read', 'host_write', 'host_exec'})
HOST_MUTATIONS = frozenset({'host_write', 'host_exec'})
HOST_RECOVERY = {
    'HOST_ACCESS_DISABLED': '请先在权限中心开启本机访问。',
    'ADMIN_SESSION_REQUIRED': '请在权限中心启动管理员会话，再试一次。',
    'ADMIN_SESSION_CHANGED': '管理员会话已改变，请检查权限中心后重试。',
    'HOST_ROOT_REQUEST_REQUIRED': '这次调用未按请求使用管理员身份，尚未执行。',
    'OS_PERMISSION_DENIED': '系统拒绝了当前身份的文件访问。需要管理员身份时，请先启动管理员会话。',
    'NOT_FOUND': '系统找不到指定路径，请核对后重试。',
    'INVALID_PATH': '请提供完整的本机绝对路径。',
    'NO_UI': '请打开 Astra 的权限中心处理本机操作审批。',
}


def sudo_action(text):
    return bool(re.search(r'^\s*(?:(?:请|帮我|替我|直接)\s*)*sudo[ \t]+\S', text, re.I) or
                re.search(r'(?:执行|运行|run\b|execute\b)\s*[`“"\']*\s*sudo\b|'
                          r'(?:用|使用|通过|with\s+)\s*sudo\b.{0,24}(?:执行|运行|run\b|execute\b)', text, re.I))


def host_request(messages):
    from .ac1_tool_policy import latest_user_text
    text = latest_user_text(messages).casefold()
    result_query = (bool(re.search(r'(?:刚才|刚刚|上次|上一条|此前).{0,35}(?:结果|输出|回执|退出码|跑完|执行完|运行完|成功了吗|执行了吗|运行了吗|跑了吗)', text)) or
                    bool(re.fullmatch(r'(?:请|帮我)?(?:查看|看看|获取|查一下|告诉我)?(?:一下)?(?:执行|运行|命令)(?:的)?结果(?:呢|是什么|怎么样|如何)?[？?。!！\s]*', text)) or
                    bool(re.fullmatch(r'(?:刚才)?(?:执行完|运行完|跑完)了吗[？?。\s]*', text)))
    if result_query:
        return {'intent': True, 'tools': {'host_last_result'}, 'read_only': True, 'discussion': False, 'result_query': True}
    # These flags choose available structured schemas. No path, command or
    # content is extracted from a user sentence for execution.
    discussion = bool(re.search(r'(?:只|仅)(?:解释|讲解|讨论|分析|学习|举例)', text))
    # A restriction on mutation/exec does not negate a separate affirmative
    # read. These masks remove schemas only; they never construct arguments.
    negative = r"(?:不要|不必|不用|无需|先别|暂不|禁止|不需要|不|别|\b(?:don't|do not|never|avoid|without|no need to)\s+)[^，。；;！？?!\n]{0,12}?"
    denied_read = bool(re.search(negative + r'(?:读取|查看|显示|检查|打开|读|看|read\b|show\b|open\b)', text))
    denied_list = bool(re.search(negative + r'(?:列出|列目录|扫描|list\b|(?:读取|查看|显示|检查|打开)(?:目录|文件夹))', text))
    denied_write = bool(re.search(negative + r'(?:修改|写入|保存|创建|新建|覆盖|追加|改|写|操作|write\b|create\b)', text))
    denied_exec = bool(re.search(negative + r'(?:执行|运行|操作|删除|移除|移动|重命名|安装|卸载|run\b|execute\b|delete\b|remove\b)', text))
    sudo_command = sudo_action(text)
    explicit_action = bool(re.search(r'(?:请|帮我|替我|直接|实际|立刻|现在)(?:帮我)?(?:执行|运行)|please\s+(?:run|execute)', text))
    explicit_action = explicit_action or bool(re.search(r'^\s*(?:请\s*)?(?:你\s*)?(?:帮我\s*|替我\s*)?(?:(?:用|以)(?:root|管理员|超级用户)(?:权限|身份)?\s*|在本机\s*)?(?:读取|查看|显示|检查|列出|列目录|读|read\b|list\b|show\b)', text))
    if (any(word in text for word in ('为什么', '为何', '原理', '解释', 'explain', 'what does')) or
            sudo_command and re.search(r'(?:是什么|会做什么|会发生什么|什么意思|能否执行|可以执行吗)[。.!！?？\s]*$|[?？]\s*$', text)) and not explicit_action:
        discussion = True
    absolute = bool(re.search(r'(?<![a-z0-9_:/])/(?!/)', text))
    owned_file = bool(re.search(r'(?:我(?:自己)?的|本人(?:的)?)[^，。；;！？?!\n]{0,12}(?:文件|目录|文件夹)|\bmy\s+(?:(?:private|personal)\s+)?(?:file|directory|folder)\b', text))
    local = absolute or owned_file or any(word in text for word in ('本机', '这台电脑', '这台机器', '我的电脑', '本地', '家目录', '主目录', 'home目录', 'root目录'))
    files = absolute or any(word in text for word in ('文件', '目录', '文件夹', '路径', 'filesystem', 'file', 'folder', 'directory'))
    command = bool(re.search(r'(?:执行|运行|run|execute).{0,40}(?:命令|终端|shell|bash|sudo|systemctl|journalctl|apt|id\b|whoami|command)|(?:终端|shell|bash).{0,20}(?:执行|运行|run|execute)', text))
    command = command or sudo_command or bool(re.search(r'^(?:请)?(?:帮我|替我)?(?:直接|立刻|现在|实际)?(?:执行|运行|run\b|execute\b)', text))
    read_action = bool(re.search(r'查看|显示|检查|读取|读一下|读一读|读读|打开|看一下|看看|读(?=\s|~?/|我|本人|本机|本地)|\b(?:read|show|open)\b', text))
    operational = read_action or any(word in text for word in ('列出', '写入', '修改', '保存', '创建', '新建', '覆盖', '追加', '删除', '移除', '移动', '重命名', '安装', '卸载', '启动', '停止', '重启', 'list', 'write', 'create', 'remove', 'delete', 'rename', 'move'))
    system_task = local and any(word in text for word in ('服务', '软件包', '进程', '端口')) and operational
    status = any(word in text for word in ('本机权限', '管理员权限', '完整本机', '最高权限', 'root权限', '主机权限'))
    requested = set()
    if not discussion:
        if (local and files and operational):
            directory_query = bool(re.search(r'列出|列目录|(?:查看|检查|打开|读取)(?:一下)?(?:这个|该|我的)?(?:目录|文件夹)|\b(?:list|folder|directory)\b', text))
            if directory_query:
                requested.add('host_list')
            file_contents = bool(re.search(r'文件.{0,6}(?:内容|正文)|(?:读取|查看|打开|read).{0,12}文件', text))
            if read_action and (not directory_query or file_contents):
                requested.add('host_read')
            if not denied_write and any(word in text for word in ('写入', '修改', '保存', '创建', '新建', '覆盖', '追加', 'write', 'create')):
                requested.update(('host_list', 'host_read', 'host_write'))
            if any(word in text for word in ('删除', '移除', '移动', '重命名', 'remove', 'delete', 'rename', 'move')):
                requested.add('host_exec')
        if command or system_task:
            requested.add('host_exec')
        if local and any(word in text for word in ('安装', '卸载')):
            requested.add('host_exec')
    if denied_read:
        requested.discard('host_read')
    if denied_list:
        requested.discard('host_list')
    if denied_write:
        requested.discard('host_write')
    if denied_exec:
        requested.discard('host_exec')
    read_only = not bool(requested & HOST_MUTATIONS)
    return {'intent': bool(requested) or status, 'tools': requested, 'read_only': read_only,
            'needs_path': read_only and bool(requested & {'host_read', 'host_list'}) and not absolute,
            'discussion': discussion, 'result_query': False}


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
    if requested['result_query']:
        return frozenset({'host_last_result'}) if status['enabled'] else frozenset()
    return frozenset({'host_access_status'} | (requested['tools'] if status['enabled'] else set()))


def last_result_reply(content):
    """Present the attested latest receipt without upgrading unknown outcomes.

    This is invoked only after a new explicit user query and a read-only Core
    call. It does not rerun a command or synthesize an answer after approval.
    """
    import json
    try:
        prefix = '待用户在可信界面单次审批；动作尚未执行，不能报告成功。\n'
        if isinstance(content, str) and content.startswith(prefix):
            content = content[len(prefix):]
        envelope = json.loads(content)
        if envelope.get('ok') is not True:
            return 'Core没有本机操作结果记录。' if envelope.get('error_code') == 'NO_RESULT' else '暂时无法从Core读取本机操作结果，不能确认已经完成。'
        data = envelope.get('data')
        if not isinstance(data, dict) or not data.get('request_id') or data.get('action') not in ('host.exec', 'host.write'):
            return 'Core结果缺少完整执行回执，不能确认已经完成。'
        state = data.get('status')
        request = str(data['request_id'])[:100]
        lines = [f"最近本机操作：{data['action']}；回执ID：{request}。"]
        digest = data.get('params_hash')
        if isinstance(digest, str) and re.fullmatch(r'[0-9a-f]{64}', digest):
            lines.append('参数校验：' + digest)
        result = data.get('result') if isinstance(data.get('result'), dict) else {}
        if state == 'pending':
            lines.append('状态：待审批，尚未执行。不会自动批准或重新执行。')
        elif state == 'denied':
            lines.append('状态：已拒绝，尚未执行。')
        elif state == 'executing':
            lines.append('状态：仍在执行，不能确认完成。')
        elif state == 'unknown':
            lines.append('状态：未知，不能确认完成；不会自动重试。')
        elif state == 'failed':
            lines.append('状态：失败，不能报告操作成功。')
        elif state == 'executed':
            success = data.get('success') is True and not result.get('timed_out') and not result.get('cancelled')
            if data['action'] == 'host.exec':
                success = success and result.get('exit_code') == 0
            lines.append('状态：Core记录该次操作已成功执行（历史回执，不保证当前系统状态）。' if success else '状态：该次操作已执行，但没有成功完成。')
        else:
            lines.append('状态：无法确认，不能报告已经完成。')
        if 'exit_code' in result:
            lines.append(f"退出码：{result['exit_code']}；超时：{result.get('timed_out') is True}；已取消：{result.get('cancelled') is True}。")
        if data.get('output_unavailable') is True:
            lines.append('输出正文已不可用；这里只能展示执行元数据，不能复原输出或据此推断当前系统状态。')
        elif state in ('executed', 'failed') and isinstance(result.get('output'), str):
            output = result['output']
            shown = output[:4096]
            # A dynamically sized code fence preserves literal expression tags
            # and prevents arbitrary command output from becoming control text.
            fence = '`' * max(3, 1 + max((len(x) for x in re.findall(r'`+', shown)), default=0))
            lines.append('实际输出：\n' + fence + 'text\n' + shown + '\n' + fence)
            if len(output) > len(shown) or result.get('truncated') is True:
                lines.append('输出已明确省略或受采集上限限制；完整可用回执见工具结果，不能当作完整输出。')
        elif result.get('error_code'):
            lines.append('Core错误码：' + str(result['error_code'])[:100])
        return '\n'.join(lines)
    except (TypeError, ValueError, AttributeError):
        return 'Core结果无法验证，不能确认已经完成。'


def host_receipt(content):
    """Classify only the original Core JSON result, never model-written text."""
    import json
    try:
        prefix = '待用户在可信界面单次审批；动作尚未执行，不能报告成功。\n'
        if isinstance(content, str) and content.startswith(prefix):
            content = content[len(prefix):]
        envelope = json.loads(content)
        if envelope.get('ok') is not True:
            error_code = envelope.get('error_code')
            recovery = HOST_RECOVERY.get(error_code) if isinstance(error_code, str) else None
            return {'received': True, 'success': False, 'state': 'denied', **({'recovery': recovery} if recovery else {})}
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
