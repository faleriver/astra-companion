import { generationSession } from './generation-session';
import type { DragonEmotion } from './white-dragon-rig';

const structured = /[`~<>{}\[\]"“”‘’「」『』《》\n\r;=+|^\\]|https?:\/\/|www\.|[\w.-]+@[\w.-]+\.|(?:^|\s)\/|\d{5,}/i;
const technical = /代码|编程|算法|报错|调试|日志|终端|权限|命令|脚本|配置|接口|部署|数据库|链表|递归|二叉树|红黑树|线程|协程|缓存|内存|测试|编译|锁|文件|主机|服务器|显卡|进程|示例|举例|例句|字符串|语法|字面|这句话|怎么说|翻译|解释|实现|引用|搜索|查询|输出|执行|调用|运行|打开|关闭|重启|安装|下载|上传|读写|读取|写入|修改|删除|保存|发送|授权|审批|打印|扮演|复述|\b(?:java|golang|go|python|rust|javascript|typescript|sql|git|ssh|sudo|bash|curl|docker|kubernetes|gpu|cpu|redis|ollama|linux|ubuntu|compile|debug|script|search|install|execute|command|translate|quote)\b/i;
const sensitive = /密码|验证码|口令|令牌|密钥|身份证|手机号|电话号码|银行卡|姓名|住址|地址|坐标|邮箱|微信号|病历|\b(?:token|password|secret|api[ _-]?key|address|phone|passport)\b|\d[\d -]{6,}\d/i;
const unsafe = /自杀|自残|想死|杀人|伤害自己|伤害别人|勒索|猥亵|强奸|\b(?:suicide|self.harm|kill (?:myself|you|them))\b/i;
const ambiguousNegative = /不(?!(?:错|客气|用谢))|没(?!(?:关系|问题))|难过|失落|疲惫|委屈|糟|沮丧|孤单|痛苦|绝望|害怕|生气|焦虑|受伤|后悔|伤心|讨厌|\b(?:not|never|no|sad|tired|upset|lonely|angry|afraid|hurt|hate|terrible|awful|miserable|unhappy|worried)\b/i;
const ambiguousDirective = /^(?:请|把|将|帮我|给我|替我|麻烦|能否|能不能|怎么|如何|\b(?:please|how to|could you|can you)\b)/i;
const reportOrHypothetical = /听说|转述|转发|假设|比如|要是|如果|才怪|(?:他|她|朋友|同事|室友|别人)(?:刚才|刚刚|昨天|今天|经常|曾经|还)?(?:说|问|告诉|提到)|\b(?:said|says|asked|suppose|example|if)\b/i;
const outsideSubject = /^(?:他|她|别人|(?:我|一位|一个)?(?:朋友|同事|室友|同学|家人|妈妈|爸爸|哥哥|姐姐|弟弟|妹妹)|(?:he|she|they|my friend)\b)/i;
const companionRequest = /^(?:请(?:你)?|能不能|可以|能否|你能(?:不能)?)?(?:陪(?:着)?我(?:聊|说|坐|待|安静)|听我说|抱抱我)/u;
const leadIn = /^(?:(?:其实|说实话|老实说|不过|可是|但是|而且|就是|嗯|唉|哎呀)[\s、]*){0,3}/u;

type Clause = { text: string; question: boolean };
type ConversationInput = { text: string; clauses: Clause[] };

function conversationInput(value: unknown): ConversationInput | null {
  if (typeof value !== 'string' || value.length > 180) return null;
  const text = value.normalize('NFKC').trim()
    .replace(/\b(i)[’']m\b/gi, '$1 am').toLowerCase();
  if (!/\p{L}/u.test(text) || structured.test(text) || technical.test(text) || sensitive.test(text)
    || unsafe.test(text) || reportOrHypothetical.test(text) || text.includes("'")) return null;

  const clauses = Array.from(text.matchAll(/([^,.!?。！？…]+)([!?。！？])?/gu), match => {
    const text = match[1].trim().replace(/[\s😊🙂☺️🥺✨]+$/u, '');
    return { text, question: match[2] === '?' || /[吗么](?:呀|啊|呢)?$/u.test(text) };
  }).filter(clause => clause.text);
  if (!clauses.length || clauses.length > 8 || clauses.some(clause => {
    const direct = clause.text.replace(leadIn, '');
    return ambiguousDirective.test(direct) && !companionRequest.test(direct);
  })) return null;
  return { text, clauses };
}

const timeCue = /^(?:今天|最近|现在|这会儿|刚才|刚刚|此刻|这两天|这几天|今晚|一想到你|想到你|见到你|跟你聊天|和你聊天|有你在)\s*/u;
const feelingCue = /^(?:感觉|觉得|感到|心情|整个人)\s*/u;
const intensity = /^(?:(?:其实|真的|确实|突然|特别|非常|超级|实在|有一点|有点|有些|稍微|还|挺|蛮|很|好|太)\s*){0,5}/u;
const affectEnd = '(?=$|[了呢呀啊啦吧哇]|得|的(?:$|[呀啊啦])|极了|透了|坏了|到不行)';
const affects: ReadonlyArray<[DragonEmotion, RegExp]> = [
  ['concerned', new RegExp('^(?:心累|累|疲惫|乏力|倦|难过|失落|低落|委屈|沮丧|孤单|孤独|不开心|不舒服|没精神|没力气|烦躁|心烦|担心|焦虑)' + affectEnd, 'u')],
  ['shy', new RegExp('^(?:想你|喜欢你|害羞|脸红|想靠你近一点|想抱抱你|想撒个娇)' + affectEnd, 'u')],
  ['happy', new RegExp('^(?:开心|高兴|兴奋|激动|雀跃|满足|快乐|幸福)' + affectEnd, 'u')],
  ['warm', new RegExp('^(?:安心|放松|踏实|温暖|感动)' + affectEnd, 'u')],
];

function clauseMood(clause: Clause, implicit: boolean): DragonEmotion | null {
  const text = clause.text.replace(leadIn, '');
  if (/^(?:你好|嗨|嘿|哈喽|早上好|早安|午安|晚上好|晚安)(?:$|[呀啊哇啦呢 ]|astra|阿斯特拉|白龙)/u.test(text)
    || /^(?:hi|hello|hey|good morning|good evening|good night)\b/u.test(text)
    || /^(?:(?:真的|太|非常|特别)?谢谢|辛苦[了啦呀]|多谢|thanks\b|thank you\b)/u.test(text)) return 'warm';
  if (companionRequest.test(text)
    || /^(?:你在吗|你在干嘛|你在忙什么|介绍一下你自己|我(?:有点|挺)?想听听你|我(?:有点|挺|很)?好奇|are you there\b|how are you\b|what are you up to\b)/u.test(text)
    || (clause.question && /^你.{0,18}(?:在想什么|在忙什么|在做什么|干嘛|干什么|怎么想|怎么看|怎么样|喜欢什么|叫什么名字)/u.test(text))) return 'curious';
  if (clause.question || outsideSubject.test(text)) return null;
  if (/^(?:哈{2,8}|嘿嘿)(?:$|[呀啊啦])/u.test(text)
    || /^(?:太棒了|真不错|太好了|(?:终于|总算)(?:成功|完成|搞定|做到了))/u.test(text)
    || /^i am (?:so |really |very )?(?:happy|excited)\b/u.test(text)) return 'happy';
  if (/^i (?:really )?(?:miss|like) you\b|^i am (?:a little |so |really )?shy\b/u.test(text)) return 'shy';
  if (/^i (?:am |feel )(?:a little |so |really |very )?(?:sad|tired|lonely|upset|down)\b/u.test(text)) return 'concerned';
  const explicit = /^我(?!们|朋友|同事|室友|同学|家人|的)/u.test(text);
  if (!explicit && !implicit) return null;
  const body = text.replace(/^我\s*/u, '').replace(timeCue, '').replace(/^我\s*/u, '')
    .replace(feelingCue, '').replace(intensity, '');
  return affects.find(([, pattern]) => pattern.test(body))?.[0] ?? null;
}

const moodPriority: DragonEmotion[] = ['concerned', 'shy', 'happy', 'curious', 'warm'];
function userMood({ clauses, text }: ConversationInput): DragonEmotion | null {
  const implicit = !clauses.some(clause => outsideSubject.test(clause.text.replace(leadIn, '')));
  const cues = clauses.map(clause => clauseMood(clause, implicit));
  // A greeting is a weak signal if the rest of the message is unsettled.
  // An explicit self-report can still establish a mood.
  if (ambiguousNegative.test(text) && cues.every(cue => cue === null || cue === 'warm' || cue === 'curious')) return null;
  return moodPriority.find(mood => cues.includes(mood)) ?? null;
}

export function classifyDragonInput(value: unknown): DragonEmotion | null {
  const input = conversationInput(value);
  return input ? userMood(input) : null;
}

const symbolic: Readonly<Record<string, DragonEmotion>> = {
  joy: 'happy', smirk: 'warm', surprise: 'curious', fear: 'concerned',
  sadness: 'concerned', anger: 'focused', disgust: 'focused',
};
const maoExpressions: readonly (DragonEmotion | null)[] = [null, 'concerned', 'focused', 'warm'];

export function dragonReplyEmotion(value: unknown, model: unknown): DragonEmotion | null {
  if (typeof value === 'string') {
    if (value.length > 12) return null;
    const name = value.toLowerCase();
    return Object.prototype.hasOwnProperty.call(symbolic, name) ? symbolic[name] : null;
  }
  // Mao maps multiple different emotions to each ID, so only retain the
  // shared, subdued visual cue. Other model IDs have no known semantics here.
  const mao = typeof model === 'string' && (model === 'mao_pro' || /(?:^|\/)mao_pro\.model3\.json(?:[?#].*)?$/.test(model));
  return mao && typeof value === 'number' && Number.isInteger(value) ? maoExpressions[value] ?? null : null;
}

type ReactionTurn = { id: string; acceptsInput: boolean; acceptsReply: boolean };
type ReactionListener = (emotion: DragonEmotion | null) => void;
type ReactionRound = {
  id: string;
  user: DragonEmotion | null;
  replyAllowed: boolean;
  replies: Set<DragonEmotion>;
  lastReplyAt: number;
};
const replyIntervalMs = 1200;
const maxReplyCues = 3;

export class WhiteDragonReactionRouter {
  private round: ReactionRound | null = null;
  private suppressedId: string | null = null;
  private emotion: DragonEmotion | null = null;
  private listeners = new Set<ReactionListener>();

  constructor(
    private readonly currentTurn: () => ReactionTurn | null,
    private readonly now = () => performance.now(),
  ) {}

  subscribe = (listener: ReactionListener): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(emotion: DragonEmotion | null): void {
    if (this.emotion === emotion) return;
    this.emotion = emotion;
    this.listeners.forEach(listener => listener(emotion));
  }

  reset(): void {
    if (this.round) this.suppressedId = this.round.id;
    this.round = null;
    this.publish(null);
  }

  sync(): void {
    const id = this.currentTurn()?.id;
    if (this.round && this.round.id !== id) this.reset();
    if (id && this.suppressedId !== id) this.suppressedId = null;
  }

  receiveUser(id: unknown, content: unknown): void {
    this.sync();
    const turn = this.currentTurn();
    if (!turn?.acceptsInput || id !== turn.id || id === this.suppressedId || this.round) return;
    const input = conversationInput(content);
    const user = input ? userMood(input) : null;
    const replyAllowed = Boolean(input && (user || (!ambiguousNegative.test(input.text)
      && !input.clauses.some(clause => outsideSubject.test(clause.text.replace(leadIn, ''))))));
    this.round = { id: turn.id, user, replyAllowed, replies: new Set(), lastReplyAt: -Infinity };
    if (user) this.publish(user);
  }

  receiveReply(id: unknown, expression: unknown, model: unknown): void {
    this.sync();
    const round = this.round;
    if (!this.currentTurn()?.acceptsReply || !round?.replyAllowed || round.id !== id || round.replies.size >= maxReplyCues) return;
    const emotion = dragonReplyEmotion(expression, model);
    if (!emotion || emotion === round.user || round.replies.has(emotion)) return;
    if (expression === 3 && round.user) return;
    if ((round.user === 'concerned' || round.user === 'shy') && (emotion === 'warm' || emotion === 'happy')) return;
    const now = this.now();
    if (now - round.lastReplyAt < replyIntervalMs) return;
    round.replies.add(emotion);
    round.lastReplyAt = now;
    this.publish(emotion);
  }

  finishReply(id: string): void {
    if (this.round?.id === id) this.round.replyAllowed = false;
  }
}

export const whiteDragonReactions = new WhiteDragonReactionRouter(() => {
  const active = generationSession.getSnapshot().active;
  if (!active || active.mode === 'summary' || active.stopping || active.invalidated
    || !generationSession.accepts(active.request_id)
    || !['submitted', 'queued', 'preparing', 'thinking', 'answering', 'remembering', 'completed'].includes(active.state)) return null;
  const acceptsReply = ['answering', 'remembering', 'completed'].includes(active.state);
  return { id: active.request_id, acceptsInput: active.state !== 'completed' && active.state !== 'remembering', acceptsReply };
});
generationSession.subscribe(() => whiteDragonReactions.sync());
