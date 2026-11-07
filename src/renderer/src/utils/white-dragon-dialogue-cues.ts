import type { AudioPlaybackClock } from './audio-playback';
import { generationSession } from './generation-session';

export type WhiteDragonDialogueIntent = 'explain' | 'greet' | 'confirm' | 'question' | 'concern' | 'happy' | 'shy' | 'proud' | 'warm';
interface ReplySegment {
  requestId: string;
  segmentId: string;
  playbackEpoch: number;
  intent: WhiteDragonDialogueIntent | null;
  emphasis: number;
}

export type WhiteDragonPlaybackCue = Readonly<ReplySegment & AudioPlaybackClock & { source: 'audio' }>;
export type WhiteDragonTextCue = Readonly<Omit<ReplySegment, 'emphasis'> & { source: 'text' }>;
type DialogueCue = WhiteDragonPlaybackCue | WhiteDragonTextCue;

const technicalLead = /^(?:\$ |# |sudo\s|rm\s|curl\s|chmod\s|git\s|npm\s|docker\s)/i;
const concernedText = /^(?:听起来[^。！]{0,30}(?:不容易|难受|辛苦)|这确实(?:让人|挺)|慢慢来[，,。！! ]|别急[，,。！! ]|take your time\b|that sounds (?:hard|difficult)\b)/i;
const happyText = /^(?:恭喜|太棒了|太好了|真不错|好消息|终于(?:成功|做到了|完成)|congratulations\b|well done\b|great news\b)/i;
const greeting = /^(?:(?:你(?:们)?好|嗨|哈喽|早安|晚上好)(?:[呀啊啦呢，,。！!\s]|$)|hello\b|hi\b|hey\b|good (?:morning|evening)\b)/i;
const confirmation = /^(?:(?:是的|没错|明白了|我理解了|收到|好的|可以的|对)(?:[呀啊啦呢，,。！!\s]|$)|yes\b|got it\b|that's right\b)/i;
const explanation = /(?:首先|其次|最后|第一|第二|第三|原因|原理|例如|比如|关键|步骤|区别|如果|因为|因此|建议|注意|\bfirst\b|\bsecond\b|\btherefore\b|\bbecause\b|\bfor example\b|\bin practice\b)/i;

/** Only a bounded reply excerpt is inspected. The returned cue contains no text. */
export function classifyWhiteDragonReply(text: unknown, emotions: readonly unknown[] = []): WhiteDragonDialogueIntent | null {
  const input = typeof text === 'string' ? text.slice(0, 512).trim() : '';
  const excerpt = input
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*(?:`|$)/g, ' ')
    .replace(/^\s*(?:>|\|).*$/gm, ' ').replace(/https?:\/\/[^\s]+/gi, ' ')
    .replace(/\[[a-z_-]{1,20}\]/gi, ' ').replace(/^[*#\s]+/, '').trim();
  if ((input && !/[\p{L}\p{N}]/u.test(excerpt)) || technicalLead.test(excerpt)) return null;
  const allowed = emotions.slice(0, 8);
  if (allowed.includes('concerned') || concernedText.test(excerpt)) return 'concern';
  if (allowed.includes('happy') || happyText.test(excerpt)) return 'happy';
  if (greeting.test(excerpt) && excerpt.length <= 90) return 'greet';
  if (/[?？][\s”’」』。]*$/u.test(excerpt) || /(?:可以吗|好吗|你怎么看)[。\s]*$/u.test(excerpt)) return 'question';
  if (confirmation.test(excerpt) && excerpt.length <= 90) return 'confirm';
  if (explanation.test(excerpt) || allowed.includes('focused')) return 'explain';
  if (allowed.includes('shy')) return 'shy';
  if (allowed.includes('proud')) return 'proud';
  if (allowed.includes('curious')) return 'question';
  return allowed.includes('warm') ? 'warm' : null;
}

// These are segment-relative phrasing envelopes, independent of character count.
const emphasisCenters: Record<WhiteDragonDialogueIntent, number> = {
  explain: .48, greet: .34, confirm: .42, question: .64, concern: .52, happy: .4, shy: .49, proud: .44, warm: .48,
};

export class WhiteDragonDialogueCues {
  private epoch = 0;
  private segment: Readonly<ReplySegment> | null = null;
  private stoppedRequest: string | null = null;
  private snapshot: DialogueCue | null = null;
  private readClock: (() => AudioPlaybackClock) | null = null;
  private listeners = new Set<() => void>();

  constructor(private accepts: (requestId: string) => boolean) {}

  getSnapshot = (): DialogueCue | null => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** Continuous media position is read on demand and never used to wake React. */
  sample(): DialogueCue | null {
    const cue = this.snapshot;
    if (!cue || !this.accepts(cue.requestId)) return null;
    if (cue.source !== 'audio' || !this.readClock) return cue;
    const clock = this.readClock();
    return clock.position === cue.position && clock.state === cue.state && clock.duration === cue.duration
      ? cue : { ...cue, ...clock };
  }

  start(requestId: string | undefined, text: unknown, emotions?: readonly unknown[]): Readonly<ReplySegment> | null {
    if (!requestId || requestId === this.stoppedRequest || !this.accepts(requestId)) return null;
    const intent = classifyWhiteDragonReply(text, emotions);
    const playbackEpoch = ++this.epoch;
    this.segment = { requestId, segmentId: `reply-${playbackEpoch}`, playbackEpoch, intent,
      emphasis: intent ? emphasisCenters[intent] : .5 };
    return this.segment;
  }

  audio(segment: Readonly<ReplySegment>, clock: AudioPlaybackClock, readClock: () => AudioPlaybackClock): void {
    if (this.segment !== segment || !this.accepts(segment.requestId)) return;
    this.readClock = clock.state === 'ended' || clock.state === 'stopped' ? null : readClock;
    this.publish({ ...segment, ...clock, source: 'audio' });
  }

  text(segment: Readonly<ReplySegment>): void {
    if (this.segment !== segment || !this.accepts(segment.requestId)) return;
    const { requestId, segmentId, playbackEpoch, intent } = segment;
    this.readClock = null;
    this.publish({ source: 'text', requestId, segmentId, playbackEpoch, intent });
  }

  discardStale(): void {
    if (this.segment && !this.accepts(this.segment.requestId)) this.segment = null;
    if (this.snapshot && !this.accepts(this.snapshot.requestId)) {
      this.readClock = null;
      this.publish(null);
    }
  }

  stop(): void {
    this.stoppedRequest = this.segment?.requestId ?? this.snapshot?.requestId ?? this.stoppedRequest;
    this.segment = null;
    this.readClock = null;
    this.publish(null);
  }

  private publish(cue: DialogueCue | null): void {
    if (this.snapshot === cue) return;
    this.snapshot = cue;
    this.listeners.forEach(listener => listener());
  }
}

export const whiteDragonDialogueCues = new WhiteDragonDialogueCues(requestId => {
  const active = generationSession.getSnapshot().active;
  return generationSession.accepts(requestId) && Boolean(active && !active.stopping && !active.invalidated
    && active.state !== 'cancelled' && active.state !== 'timeout' && active.state !== 'error');
});
generationSession.subscribe(() => whiteDragonDialogueCues.discardStale());
