import type { AudioPlaybackClock } from './audio-playback';
import { generationSession } from './generation-session';

export type WhiteDragonDialogueIntent = 'explain' | 'greet' | 'confirm' | 'question' | 'concern' | 'happy'
  | 'shy' | 'proud' | 'warm' | 'listen' | 'glance';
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
const listening = /(?:我(?:一直|还|正|就|都|会)?在听|我听着|我会认真听|我在这儿听|(?:你)?慢慢(?:说|讲)|你(?:可以)?(?:接着|继续)(?:说|讲)|\bI(?:['’]m| am) listening\b|\bgo ahead\b)/i;
const shyText = /(?:我(?:都|就|也|真的|有点|有些|快要|开始){0,3}(?:害羞|脸红)|被你这么一?夸|你这么夸我|\byou(?:['’]re| are) making me blush\b|\bI(?:['’]m| am) blushing\b)/i;
const glanceText = /(?:我(?:这就|来|会|先|试着)?(?:转过头|侧过脸|转头)|(?:朝|往)(?:左|右)(?:边|侧)?看(?:看|一眼)|\bI(?:['’]ll| will) (?:look|glance) (?:left|right)\b)/i;
const userGlance = /(?:(?:你|请|能不能|可以|要不).{0,8}(?:转个头|转头|侧过脸)|(?:朝|往|向)(?:左|右)(?:边|侧)?看(?:看|一眼)?|\blook (?:to the )?(?:left|right)\b)/i;
const userListening = /(?:你(?:还|有|一直)?在听吗|(?:听我|让我)(?:慢慢)?(?:说|讲)|我想(?:和你说|跟你聊)点|\bare you listening\b)/i;
const userPraise = /(?:你(?:今天|真的|刚刚|笑起来)?(?:好|真|很|太)(?:可爱|漂亮|温柔|迷人)|想夸夸你|\byou(?:['’]re| are) (?:so |really )?(?:cute|beautiful|lovely)\b)/i;

function cueExcerpt(text: unknown): { input: string; excerpt: string } {
  const input = typeof text === 'string' ? text.slice(0, 512).trim() : '';
  const excerpt = input
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*(?:`|$)/g, ' ')
    .replace(/^\s*(?:>|\|).*$/gm, ' ').replace(/https?:\/\/[^\s]+/gi, ' ')
    .replace(/\[[a-z_-]{1,20}\]/gi, ' ').replace(/^[*#\s]+/, '').trim();
  return { input, excerpt };
}

/** Only a bounded reply excerpt is inspected. The returned cue contains no text. */
export function classifyWhiteDragonReply(text: unknown, emotions: readonly unknown[] = []): WhiteDragonDialogueIntent | null {
  const { input, excerpt } = cueExcerpt(text);
  if ((input && !/[\p{L}\p{N}]/u.test(excerpt)) || technicalLead.test(excerpt)) return null;
  const allowed = emotions.slice(0, 8);
  if (allowed.includes('concerned') || concernedText.test(excerpt)) return 'concern';
  if (listening.test(excerpt)) return 'listen';
  if (allowed.includes('shy') || shyText.test(excerpt)) return 'shy';
  if (glanceText.test(excerpt)) return 'glance';
  if (allowed.includes('happy') || happyText.test(excerpt)) return 'happy';
  if (greeting.test(excerpt) && excerpt.length <= 90) return 'greet';
  if (/[?？][\s”’」』。]*$/u.test(excerpt) || /(?:可以吗|好吗|你怎么看)[。\s]*$/u.test(excerpt)) return 'question';
  if (confirmation.test(excerpt) && excerpt.length <= 90) return 'confirm';
  if (explanation.test(excerpt) || allowed.includes('focused')) return 'explain';
  if (allowed.includes('proud')) return 'proud';
  if (allowed.includes('curious')) return 'question';
  return allowed.includes('warm') ? 'warm' : null;
}

function classifyUserCue(text: unknown): WhiteDragonDialogueIntent | null {
  const { excerpt } = cueExcerpt(text);
  if (technicalLead.test(excerpt)) return null;
  if (userListening.test(excerpt)) return 'listen';
  if (userGlance.test(excerpt)) return 'glance';
  if (userPraise.test(excerpt)) return 'shy';
  return null;
}

// These are segment-relative phrasing envelopes, independent of character count.
const emphasisCenters: Record<WhiteDragonDialogueIntent, number> = {
  explain: .48, greet: .34, confirm: .42, question: .64, concern: .52, happy: .4, shy: .49, proud: .44, warm: .48,
  listen: .49, glance: .48,
};

export class WhiteDragonDialogueCues {
  private epoch = 0;
  private segment: Readonly<ReplySegment> | null = null;
  private stoppedRequest: string | null = null;
  private userCue: { requestId: string; intent: WhiteDragonDialogueIntent } | null = null;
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

  /** Keep only the inferred intent until the first delivered reply. */
  observeUser(requestId: string | undefined, text: unknown): void {
    if (!requestId || requestId === this.stoppedRequest || !this.accepts(requestId) || this.segment?.requestId === requestId) return;
    const intent = classifyUserCue(text);
    this.userCue = intent ? { requestId, intent } : null;
  }

  start(requestId: string | undefined, text: unknown, emotions?: readonly unknown[]): Readonly<ReplySegment> | null {
    if (!requestId || requestId === this.stoppedRequest || !this.accepts(requestId)) return null;
    const replyIntent = classifyWhiteDragonReply(text, emotions);
    const prior = this.userCue?.requestId === requestId ? this.userCue.intent : null;
    this.userCue = null;
    const excerpt = prior ? cueExcerpt(text).excerpt : '';
    const canApplyContext = /[\p{L}\p{N}]/u.test(excerpt) && !technicalLead.test(excerpt)
      && (!replyIntent || replyIntent === 'confirm' || replyIntent === 'warm');
    const intent = prior && canApplyContext ? prior : replyIntent;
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
    if (this.userCue && !this.accepts(this.userCue.requestId)) this.userCue = null;
    if (this.segment && !this.accepts(this.segment.requestId)) this.segment = null;
    if (this.snapshot && !this.accepts(this.snapshot.requestId)) {
      this.readClock = null;
      this.publish(null);
    }
  }

  stop(): void {
    this.stoppedRequest = this.segment?.requestId ?? this.snapshot?.requestId ?? this.stoppedRequest;
    this.userCue = null;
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
