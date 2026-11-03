export interface DisplaySegment { text: string; emoji: boolean; }
const emoji = /\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3/u;

/** Preserve Unicode clusters and literal text. This never interprets markup. */
export function splitDisplayText(text: string): DisplaySegment[] {
  if (!text) return [];
  const Segmenter = (Intl as typeof Intl & { Segmenter?: new (locale: string, options: { granularity: string }) => { segment(value: string): Iterable<{ segment: string }> } }).Segmenter;
  if (!Segmenter) return [{ text, emoji: false }];
  const parts: DisplaySegment[] = [];
  for (const { segment } of new Segmenter('und', { granularity: 'grapheme' }).segment(text)) {
    const isEmoji = emoji.test(segment);
    const previous = parts[parts.length - 1];
    if (previous && !isEmoji && !previous.emoji) previous.text += segment;
    else parts.push({ text: segment, emoji: isEmoji });
  }
  return parts;
}
