"""Only the checksum-known upstream expression demonstration is compressible."""
import hashlib

UPSTREAM_EXPRESSION_SHA256 = "16f7774498182c0c1a8a082ef622185057691b6c6b949fadc6b3218c557ddaac"


def expression_prompt(source, mapping, enabled):
    if enabled and hashlib.sha256(source.encode()).hexdigest() == UPSTREAM_EXPRESSION_SHA256:
        return ("\n角色动作标签仅限：" + mapping + "，使用时保留方括号；这些标签只控制角色，不是聊天表情。"
                "聊天可自然使用真正的 Unicode emoji（如 😊、✨），用户要求 emoji 时直接输出字符。"
                "闲聊适量使用，不强加到技术代码、工具回执或每句话；不用未列出的动作标签。\n")
    return source.replace("[<insert_emomap_keys>]", mapping)
