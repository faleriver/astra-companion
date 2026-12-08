"""Small intent/context safeguards. Text never becomes an executable tool call."""
from datetime import datetime, timedelta
import re
from pathlib import Path
from zoneinfo import ZoneInfo


def local_now():
    try:
        key = str(Path("/etc/localtime").resolve().relative_to("/usr/share/zoneinfo"))
        return datetime.now(ZoneInfo(key))
    except (ValueError, OSError, KeyError):
        return datetime.now().astimezone()

REMINDER_WRITES = {'reminder_create', 'reminder_cancel'}
SIDE_EFFECTS = REMINDER_WRITES | {'todo_create', 'todo_complete', 'todo_delete', 'focus_set', 'app_launch', 'memory_propose', 'memory_delete', 'study_quiz', 'study_submit', 'host_write', 'host_edit', 'host_exec'}


def latest_user_text(messages):
    value = next((m.get('content', '') for m in reversed(messages) if m.get('role') == 'user'), '')
    if isinstance(value, list):
        return '\n'.join(x.get('text', '') for x in value if isinstance(x, dict) and x.get('type') == 'text')
    return value if isinstance(value, str) else ''


def turn_policy(messages, now=None):
    from .ac1_host_tools import host_request, sudo_action
    text = latest_user_text(messages)
    now = now or local_now()
    if now.tzinfo is None:
        raise ValueError('LOCAL_TIMEZONE_REQUIRED')
    call_me_reminder = bool('叫我' in text and re.search(
        r'(?:(?:凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|今晚|明早|明天|后天|夜里|半夜)\s*[0-9零一二两三四五六七八九十]{1,2}\s*点)|'
        r'(?:[2-9]|1[0-9]|2[0-4]|[二两三四五六七八九十]{1,2})\s*点|'
        r'(?:1|一)\s*点(?:半|整|[0-5]?\d\s*分)|'
        r'\d{1,2}[:：]\d{2}|'
        r'(?:早上|早晨|上午|中午|下午|傍晚|晚上|今晚|明早|明天|后天|下周|周末|过会|待会|\d+\s*(?:分钟|小时)后).{0,10}叫我|'
        r'叫我.{0,6}(?:起床|起来|活动|喝水|吃药|开会|出门|睡觉)',
        text,
    ))
    explicit_reminder_cue = bool(re.search(
        r'(?:创建|设置?|新建|加一个|取消|删除|撤销|查看|列出)提醒|'
        r'(?:\d{1,2}\s*点|[零一二两三四五六七八九十]+点|\d{1,2}[:：]\d{2}|\d{4}-\d{2}-\d{2}|今晚|明天|后天|下周|每晚|每天|每周|每月|小时后|分钟后).{0,12}提醒|'
        r'提醒我.{0,16}(?:\d{4}-\d{2}-\d{2}|\d{1,2}[:：]\d{2}|[0-9零一二两三四五六七八九十]+点|今晚|明天|后天|下周|活动|喝水|开会|起床|吃药)',
        text,
    ))
    non_reminder_mention = bool(re.search(
        r'(?:预算|消息|弹窗|邮件|短信|报错|错误|系统|功能|支持|增加|加上|做个|写个|加个|一个)提醒|'
        r'提醒(?:功能|模块|机制|了我)|是在提醒|友情提醒|温馨提醒',
        text,
    ))
    reminder = ('提醒' in text and (explicit_reminder_cue or not non_reminder_mention)) or call_me_reminder
    denied = bool(reminder and (re.search(r'(先别|不要|别|不必|不需要|暂不|禁止).{0,12}(创建|设|建|提醒|叫我)', text) or any(x in text for x in ('只聊', '只讨论', '仅讨论', '聊怎么设计', '讨论怎么设计'))))
    result = {'reminder_intent': reminder, 'deny_side_effects': denied, 'reminder_at': None, 'clarification': None, 'context': '', 'reminder_action': 'create',
              'host_root_required': bool(re.search(r'(?:root|管理员|超级用户)(?:权限|身份)?(?:执行|运行|读取|写入)|(?:使用|用|以)(?:root|管理员|超级用户)(?:权限|身份)', text, re.I)) or
              ((sudo_action(text) or re.search(r'(?:使用|用|通过)\s*sudo\s*(?:读取|读|查看|检查|列出|写入|修改)', text, re.I))
               and bool(host_request(messages)['tools'] & {'host_exec', 'host_read', 'host_list', 'host_write'}))}
    if not reminder or denied:
        return result
    if '提醒' in text and any(word in text for word in ('取消', '删除', '撤销')):
        result['reminder_action'] = 'cancel'
        result['context'] = '用户请求取消提醒，先确定已有提醒ID；只能提出结构化取消请求，仍需可信界面单次批准。不能创建新提醒。'
        return result
    zone = now.strftime('%Z UTC%z')
    # Preserve explicit ISO8601 or complete local YYYY-MM-DD HH:MM requests.
    # This is a timestamp validator/context builder, never a tool executor.
    explicit = re.findall(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:[Zz]|[+-]\d{2}:\d{2})?", text)
    if explicit:
        if len(set(explicit)) != 1:
            result['clarification'] = '这句话包含多个提醒时间，请确认一个具体时间；我还没有创建提醒。'
            return result
        try:
            target = datetime.fromisoformat(explicit[0].replace('z', '+00:00').replace('Z', '+00:00'))
            if target.tzinfo is None:
                target = target.replace(tzinfo=now.tzinfo)
            if ('北京时间' in text and target.utcoffset() != timedelta(hours=8)) or ('本机时区' in text and target.utcoffset() != target.replace(tzinfo=now.tzinfo).utcoffset()):
                raise ValueError('CONFLICTING_TIMEZONE')
            if target <= now:
                result['clarification'] = '这个提醒时间已经过去，请确认一个未来时间；我还没有创建提醒。'
                return result
            result['reminder_at'] = target.isoformat()
            result['context'] = f'本机当前时间 {now.isoformat(timespec="seconds")}（{zone}）。用户明确给定的提醒时间为 {target.isoformat()}，不能改写日期或时区。仅可通过结构化 reminder_create 提案，未经可信界面批准尚未执行。'
            return result
        except ValueError:
            result['clarification'] = '这个日期、时间或时区存在冲突，请确认一个有效的未来时间；我还没有创建提醒。'
            return result
    if any(x in text for x in ('每晚', '每天', '每周', '每月', '工作日', '星期', '下周', '周五', '周六', '周日', '周末', '下月', '下个月', '号')) or re.search(r'20\d{2}[-年/]', text):
        result['clarification'] = f'请把这次提醒确认成一个具体日期和时间（本机时区 {zone}）；我还没有创建提醒。'
        return result
    if any(x in text.upper() for x in ('UTC', 'GMT')) or any(x in text for x in ('时区', '纽约', '伦敦', '美国', '北京时间')):
        result['clarification'] = f'请确认这次提醒采用哪个日期和时区；本机当前是 {now.isoformat(timespec="minutes")}（{zone}）。我还没有创建提醒。'
        return result
    if re.search(r'(晚上|今晚|今天晚上|明天晚上|后天晚上)\s*(八|8)\s*点|(?:^|\D)20[:：]00(?:\D|$)', text):
        days = 2 if '后天' in text else 1 if '明天' in text else 0
        target = now.replace(hour=20, minute=0, second=0, microsecond=0) + timedelta(days=days)
        if target <= now:
            result['clarification'] = f'按本机时区（{zone}），今天晚上八点已经过了。你是指明天晚上八点，还是其他日期？我还没有创建提醒。'
            return result
        result['reminder_at'] = target.isoformat()
        result['context'] = f'本机当前日期时间：{now.isoformat(timespec="seconds")}；本机时区：{zone}。用户本轮所说的晚上八点唯一对应 {target.isoformat()}。只能通过 reminder_create 的结构化调用提出这个时间的提醒；未经可信界面单次审批尚未执行。不要改成其他日期或时区。'
    else:
        # No general natural-language date parser is introduced in this upgrade.
        result['clarification'] = f'这次提醒的日期和时间还不明确。请确认具体日期、几点，以及是否使用本机时区（{zone}）；我还没有创建提醒。'
    return result


def tool_allowed(name, arguments, policy):
    if name == 'web_search':
        from .ac1_web_search import public_query
        query = policy.get('web_query')
        if query:
            return (True, None) if arguments == {'query': query} else (False, 'WEB_SEARCH_EXPLICIT_QUERY_REQUIRED')
        if policy.get('web_search_open'):
            candidate = arguments.get('query') if isinstance(arguments, dict) else None
            if not arguments:
                return True, None
            return (True, None) if isinstance(candidate, str) and public_query(candidate.strip()) else (False, 'WEB_SEARCH_UNSAFE_QUERY')
        return False, 'WEB_SEARCH_EXPLICIT_QUERY_REQUIRED'
    if name == 'web_fetch':
        from .ac1_web_search import public_fetch_url
        if policy.get('web_search_open'):
            if not arguments:
                return True, None
            url = arguments.get('url') if isinstance(arguments, dict) else None
            return (True, None) if isinstance(url, str) and public_fetch_url(url.strip()) else (False, 'WEB_FETCH_UNSAFE_URL')
        return False, 'WEB_FETCH_NOT_ALLOWED'
    if policy.get('deny_side_effects') and name in SIDE_EFFECTS:
        return False, 'USER_DENIED_SIDE_EFFECT'
    if name in {'host_list', 'host_read', 'host_search', 'host_write', 'host_edit', 'host_exec'} and policy.get('host_root_required') and arguments.get('as_root') is not True:
        return False, 'HOST_ROOT_REQUEST_REQUIRED'
    if name == 'reminder_create' and policy.get('reminder_intent'):
        if policy.get('clarification') or not policy.get('reminder_at'):
            return False, 'REMINDER_TIME_CLARIFICATION_REQUIRED'
        try:
            actual = datetime.fromisoformat(arguments.get('notify_at', '').replace('Z', '+00:00'))
            expected = datetime.fromisoformat(policy['reminder_at'])
            if actual.tzinfo is None or actual != expected:
                return False, 'REMINDER_TIME_MISMATCH'
        except (TypeError, ValueError, AttributeError):
            return False, 'REMINDER_TIME_MISMATCH'
    return True, None
