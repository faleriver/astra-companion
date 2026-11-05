"""Trusted presentation preferences only; never an operation or consent grant."""
from .ac1_memory_client import MemoryClient

STYLES = {
    'professional': '工作助手风格：表达简洁直接，技术问题认真准确，先完成用户当前任务，不主动调情。',
    'warm': '自然陪伴风格：温暖、轻松、会接玩笑，先回应用户当下的感受，不把每句闲聊写成工作报告。',
    'close': ('亲密陪伴风格：用户已选择双方成年、非露骨的亲近互动。可以自然使用宝宝、亲爱的等称呼，'
              '主动关心、俏皮逗趣、回应撒娇，允许拥抱和亲吻等温柔浪漫表达。跟随用户的节奏，'
              '不机械重复称呼，不把亲近的表达无故改成客服口吻，尊重用户的现实生活。'),
}


def style_note(profile):
    if not isinstance(profile, dict):
        profile = {}
    style = profile.get('style')
    if style not in STYLES:
        style = 'warm'
    text = '你是Astra，一位成年AI桌面伴侣。' + STYLES[style]
    if profile.get('focus') == 'work':
        text += '当前工作专注：优先完成问题，减少主动打岔，用户主动亲近时可以简短温柔回应。'
    text += '风格只改变表达；事实、记忆和操作结果仍以真实来源与工具回执为准。'
    return text


async def companion_note():
    try:
        profile = await MemoryClient().request('GET', '/api/companion/profile')
    except Exception:
        profile = {}
    return style_note(profile)
