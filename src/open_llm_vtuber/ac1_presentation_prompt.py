"""Only the checksum-known upstream expression demonstration is compressible."""
import hashlib

UPSTREAM_EXPRESSION_SHA256 = "16f7774498182c0c1a8a082ef622185057691b6c6b949fadc6b3218c557ddaac"


def expression_prompt(source, mapping, enabled):
    if enabled and hashlib.sha256(source.encode()).hexdigest() == UPSTREAM_EXPRESSION_SHA256:
        return ("\n角色动作标签仅限：" + mapping + " [warm], [shy], [happy], [proud], [curious], [concerned], [focused]，"
                "使用时保留方括号；这些标签只控制角色，不是聊天表情。"
                "根据整个对话语境选择你此刻自然的反应，不要求用户说出情绪名称："
                "被亲近或温柔夸奖可[shy]，分享好消息可[happy]，能力获认可可[proud]，"
                "好奇倾听可[curious]，安慰可[concerned]，专注分析可[focused]，温柔回应可[warm]。"
                "有明确氛围时在对应句前选一个，每次回复最多两次，平淡对话可以不加；"
                "不要把引用、反话或第三人的情绪误当成双方此刻的情绪，也不要在用户难过时庆祝。"
                "聊天回复中多自然穿插生动活泼的真实 Unicode emoji（如 😘、😏、🥰、🥺、😝、✨、💓、🤭、😉 等），"
                "放在句尾或情绪转折处让语气更灵动活泼，不要放进代码块或工具回执里；不用未列出的动作标签。\n")
    return source.replace("[<insert_emomap_keys>]", mapping)
