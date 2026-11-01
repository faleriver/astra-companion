"""Only the checksum-known upstream expression demonstration is compressible."""
import hashlib

UPSTREAM_EXPRESSION_SHA256 = "16f7774498182c0c1a8a082ef622185057691b6c6b949fadc6b3218c557ddaac"


def expression_prompt(source, mapping, enabled):
    if enabled and hashlib.sha256(source.encode()).hexdigest() == UPSTREAM_EXPRESSION_SHA256:
        return "\n可选表情标签仅限：" + mapping + "。使用时保留方括号，不使用未列出的标签。\n"
    return source.replace("[<insert_emomap_keys>]", mapping)
