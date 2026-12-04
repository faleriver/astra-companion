import type { AudioPlaybackClock } from './audio-playback';
import { generationSession } from './generation-session';
import type { WhiteDragonDeliveryAction } from './white-dragon-delivery-actions';

export type WhiteDragonDialogueIntent = 'explain' | 'greet' | 'confirm' | 'question' | 'concern' | 'happy'
  | 'shy' | 'proud' | 'warm' | 'listen' | 'glance';
const emotionIntent = {
  happy: 'happy', shy: 'shy', proud: 'proud', curious: 'question',
  concerned: 'concern', focused: 'explain', warm: 'warm',
} as const satisfies Record<string, WhiteDragonDialogueIntent>;
export type WhiteDragonModelEmotion = keyof typeof emotionIntent;

/** Accept only the presentation tags delivered by the existing reply path. */
export function resolveWhiteDragonModelEmotion(emotions: readonly unknown[] = []): WhiteDragonModelEmotion | undefined {
  let result: WhiteDragonModelEmotion | undefined;
  for (const tag of emotions.slice(0, 8)) {
    if (typeof tag !== 'string' || !Object.prototype.hasOwnProperty.call(emotionIntent, tag)) continue;
    if (tag === 'concerned') return tag;
    if (tag !== 'warm' || !result) result = tag as WhiteDragonModelEmotion;
  }
  return result;
}

type DeliveryCommand = WhiteDragonDeliveryAction | 'stop';
interface ReplySegment {
  requestId: string;
  segmentId: string;
  playbackEpoch: number;
  intent: WhiteDragonDialogueIntent | null;
  modelEmotion?: WhiteDragonModelEmotion;
  deliveryAction?: DeliveryCommand;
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

const deliveryCommands: ReadonlyArray<readonly [DeliveryCommand, RegExp]> = [
  ['heart', /^(?:(?:用)?(?:双手)?比(?:一?个)?心|来(?:一?个|一下)?比心|做(?:一?个)?(?:比心动作|心形手势)|(?:make|show(?: me)?|give(?: me)?) (?:a )?(?:hand )?heart(?: gesture| shape| with your hands)?)$/i],
  ['wings', /^(?:展(?:一?下)?翼|展翅(?:一?下)?|(?:张开|展开|扇动)(?:一?下)?(?:你的)?(?:双翼|翅膀)|扇一?下翅膀|(?:spread|open|flap|show me) (?:your |the )?wings)$/i],
  ['point', /^(?:指(?:一?下|给我看|向前方)|指指|做(?:一?个)?指向动作|point(?: forward| ahead| once)?)$/i],
  ['curious', /^(?:(?:好奇地?)?(?:张望|环顾)(?:一?下|一圈)?|东张西望(?:一?下)?|(?:看看|看一看)四周|(?:look|glance) around(?: curiously)?|take a look around)$/i],
  ['bow', /^(?:(?:优雅地)?鞠(?:一?个|一下)?躬|行(?:一?个)?礼|欠(?:一?下)?身|(?:bow|take a bow)(?: once)?)$/i],
  ['dance', /^(?:跳(?:一?(?:支|段|个))?(?:翼尾舞|舞)|来(?:一?支|一?段)翼尾舞|dance(?: a little| once)?|do (?:the |a )?(?:wing and tail|wing-tail) dance)$/i],
  ['stop', /^(?:停(?:一?下|下来|止|了)?(?:播放)?(?:动作|动画|表演)?|先停(?:一?下)?(?:动作|动画|表演)?|别动了?|stop(?: moving| dancing| (?:the |your )?(?:animation|motion|gesture|performance|dance))?|hold still)$/i],
];

/** Recognize a whole user request. A mention inside prose, a quote or a command cannot start a clip. */
export function classifyWhiteDragonDeliveryRequest(value: unknown): DeliveryCommand | undefined {
  if (typeof value !== 'string' || value.length > 96) return undefined;
  const text = value.normalize('NFKC').trim();
  if (/[\r\n`"'“”‘’「」『』<>]/u.test(text) || technicalLead.test(text)) return undefined;
  const command = text
    .replace(/^(?:astra|阿斯特拉|白龙)(?:\s*[,、:]\s*|\s+|(?=[\p{Script=Han}]))/iu, '')
    .replace(/[.!?。！？，,\s]+$/u, '')
    .replace(/^(?:please\s+)?(?:(?:could|can|would|will) you\s+)?(?:please\s+)?/i, '')
    .replace(/^(?:我想看看?你|让我看看你)/u, '')
    .replace(/^(?:请(?:你)?|麻烦(?:你)?)?\s*(?:你)?\s*(?:能不能|可不可以|可以|能否|能)?\s*(?:给我|帮我|为我)?\s*/u, '')
    .replace(/(?:好不好|好吗|可以吗|行吗|吗|吧|呀|啊)\s*$/u, '')
    .replace(/(?:\s+for me)?(?:\s*,?\s+please)?$/i, '')
    .trim();
  const direct = deliveryCommands.find(([, pattern]) => pattern.test(command));
  if (direct) return direct[0];
  const withoutCourtesy = command.replace(/(?:给我看看|给我看|看看)$/u, '').trim();
  return deliveryCommands.find(([, pattern]) => pattern.test(withoutCourtesy))?.[0];
}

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
  private substantiveRequest: string | null = null;
  private userCue: { requestId: string; intent: WhiteDragonDialogueIntent | null; deliveryAction?: DeliveryCommand } | null = null;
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

  /** Keep only the inferred cues until the first delivered reply. */
  observeUser(requestId: string | undefined, text: unknown): void {
    if (!requestId || requestId === this.stoppedRequest || !this.accepts(requestId) || this.segment?.requestId === requestId) return;
    const intent = classifyUserCue(text);
    const deliveryAction = classifyWhiteDragonDeliveryRequest(text);
    this.userCue = intent || deliveryAction ? { requestId, intent, deliveryAction } : null;
  }

  start(requestId: string | undefined, text: unknown, emotions?: readonly unknown[]): Readonly<ReplySegment> | null {
    if (!requestId || requestId === this.stoppedRequest || !this.accepts(requestId)) return null;
    const replyIntent = classifyWhiteDragonReply(text, emotions);
    const observed = this.userCue?.requestId === requestId ? this.userCue : null;
    this.userCue = null;
    const prior = observed?.intent;
    const { input, excerpt } = cueExcerpt(text);
    const substantive = /[\p{L}\p{N}]/u.test(excerpt) && !technicalLead.test(excerpt);
    if (substantive) this.substantiveRequest = requestId;
    const trailingTag = !input && this.substantiveRequest === requestId;
    const modelEmotion = substantive || trailingTag ? resolveWhiteDragonModelEmotion(emotions) : undefined;
    const canApplyContext = substantive && (!replyIntent || replyIntent === 'confirm' || replyIntent === 'warm');
    const phraseIntent = replyIntent === 'happy' || replyIntent === 'shy' ? null : replyIntent;
    const contextIntent = canApplyContext && prior && (prior !== 'shy' || modelEmotion) ? prior : null;
    // Concern keeps a soothing reply quiet even if it arrives with mixed tags.
    const intent = modelEmotion && modelEmotion !== 'warm' && replyIntent !== 'concern'
      ? emotionIntent[modelEmotion] : contextIntent ?? phraseIntent ?? (modelEmotion === 'warm' ? 'warm' : null);
    const playbackEpoch = ++this.epoch;
    this.segment = { requestId, segmentId: `reply-${playbackEpoch}`, playbackEpoch, intent,
      emphasis: intent ? emphasisCenters[intent] : .5,
      ...(modelEmotion ? { modelEmotion } : {}),
      ...(observed?.deliveryAction && substantive ? { deliveryAction: observed.deliveryAction } : {}) };
    return this.segment;
  }

  audio(segment: Readonly<ReplySegment>, clock: AudioPlaybackClock, readClock: () => AudioPlaybackClock): void {
    if (this.segment !== segment || !this.accepts(segment.requestId)) return;
    this.readClock = clock.state === 'ended' || clock.state === 'stopped' ? null : readClock;
    this.publish({ ...segment, ...clock, source: 'audio' });
  }

  text(segment: Readonly<ReplySegment>): void {
    if (this.segment !== segment || !this.accepts(segment.requestId)) return;
    const { emphasis: _emphasis, ...cue } = segment;
    this.readClock = null;
    this.publish({ source: 'text', ...cue });
  }

  discardStale(): void {
    if (this.substantiveRequest && !this.accepts(this.substantiveRequest)) this.substantiveRequest = null;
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
    this.substantiveRequest = null;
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
