"""Separate known Live2D controls from prose, preserving literal code/links.

An instance belongs to one output stream. Code delimiters can span sentence
boundaries, but never survive cancellation or a new user turn.
"""
import re


class EmotionTagProcessor:
    def __init__(self, emotion_map):
        self.emotion_map = {key.lower(): value for key, value in emotion_map.items()}
        names = "|".join(re.escape(key) for key in self.emotion_map)
        self.pattern = re.compile(r"\[(" + names + r")\]", re.IGNORECASE) if names else None
        self.code = None

    def process(self, text):
        output, expressions, at = [], [], 0
        last_control_end = -1
        while at < len(text):
            char = text[at]
            if char == "\\" and not self.code:
                # Escaped brackets/backticks are text, including the escape.
                output.append(text[at:at + 2]); at += 2; continue
            if char in "`~":
                end = at + 1
                while end < len(text) and text[end] == char:
                    end += 1
                delimiter = text[at:end]
                if self.code:
                    opening = self.code
                    if char == opening[0] and (len(delimiter) == len(opening) or len(opening) >= 3 and len(delimiter) >= len(opening)):
                        self.code = None
                elif char == "`" or len(delimiter) >= 3:
                    self.code = delimiter
                output.append(delimiter); at = end; continue
            match = self.pattern.match(text, at) if self.pattern and not self.code else None
            if match:
                before = text[at - 1] if at else ""
                tail = text[match.end():]
                following = tail.lstrip()
                # Keep links/references, quoted literals and common unfenced
                # code such as names[joy], [joy]int and nested brackets.
                adjacent_control = before == "]" and at == last_control_end
                literal = bool(before and before.isascii() and (before.isalnum() or before in "_$[]") and not adjacent_control)
                next_is_control = bool(self.pattern.match(following))
                literal = literal or following.startswith(("(", ":")) or (following.startswith("[") and not next_is_control)
                literal = literal or bool(before in ("'", '"') and tail.startswith(before))
                literal = literal or bool(re.match(r"(?:u?int(?:8|16|32|64|ptr)?|float(?:32|64)|complex(?:64|128)|string|bool|byte|rune|struct|map|chan|func)\b", tail))
                if not literal:
                    expressions.append(self.emotion_map[match.group(1).lower()])
                    at = last_control_end = match.end(); continue
            output.append(char); at += 1
        return "".join(output), expressions
