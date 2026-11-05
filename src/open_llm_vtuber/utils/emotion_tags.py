"""Separate known Live2D controls from prose, preserving literal code/links.

An instance belongs to one output stream. Code delimiters can span sentence
boundaries, but never survive cancellation or a new user turn.
"""
import re

# Named visual cues survive the many-to-one expression IDs of the Mao model.
# They are presentation metadata and never authorize tool instructions.
COMPANION_EMOTIONS = {
    'warm': 'warm', 'shy': 'shy', 'happy': 'happy', 'proud': 'proud',
    'curious': 'curious', 'concerned': 'concerned', 'focused': 'focused',
    'joy': 'happy', 'smirk': 'proud', 'surprise': 'curious',
    'fear': 'concerned', 'sadness': 'concerned',
    'anger': 'focused', 'disgust': 'focused',
}
EXPRESSION_FALLBACKS = {
    'warm': 'joy', 'shy': 'smirk', 'happy': 'joy', 'proud': 'smirk',
    'curious': 'surprise', 'concerned': 'sadness', 'focused': 'neutral',
}


class EmotionTagProcessor:
    def __init__(self, emotion_map):
        self.emotion_map = {key.lower(): value for key, value in emotion_map.items()}
        names = "|".join(re.escape(key) for key in dict.fromkeys([*self.emotion_map, *COMPANION_EMOTIONS]))
        self.pattern = re.compile(r"\[(" + names + r")\]", re.IGNORECASE) if names else None
        self.code = None

    def process(self, text):
        clean, expressions, _ = self.process_with_emotions(text)
        return clean, expressions

    def process_with_emotions(self, text):
        output, expressions, emotions, at = [], [], [], 0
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
                quote_end = {"'": "'", '"': '"', '“': '”', '‘': '’', '「': '」', '『': '』'}.get(before)
                literal = literal or bool(quote_end and tail.startswith(quote_end))
                literal = literal or bool(re.match(r"(?:u?int(?:8|16|32|64|ptr)?|float(?:32|64)|complex(?:64|128)|string|bool|byte|rune|struct|map|chan|func)\b", tail))
                if not literal:
                    name = match.group(1).lower()
                    expression = self.emotion_map.get(name, self.emotion_map.get(EXPRESSION_FALLBACKS.get(name)))
                    if expression is not None:
                        expressions.append(expression)
                    if name in COMPANION_EMOTIONS:
                        emotions.append(COMPANION_EMOTIONS[name])
                    at = last_control_end = match.end(); continue
            output.append(char); at += 1
        return "".join(output), expressions, emotions
