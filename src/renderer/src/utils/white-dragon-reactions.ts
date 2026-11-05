import { generationSession } from './generation-session';
import type { DragonEmotion } from './white-dragon-rig';

const structured = /[`~<>{}\[\]"“”‘’「」『』《》\n\r;=+|^\\]|https?:\/\/|www\.|[\w.-]+@[\w.-]+\.|(?:^|\s)\/|\d{5,}/i;
const technical = /代码|编程|算法|报错|调试|日志|终端|权限|命令|脚本|配置|接口|部署|数据库|链表|递归|二叉树|红黑树|线程|协程|缓存|内存|单测|编译|锁|文件|示例|举例|例句|字符串|语法|字面|这句话|怎么说|翻译|解释|实现|引用|搜索|查询|输出|执行|调用|运行|打开|关闭|重启|安装|下载|上传|读写|读取|写入|修改|删除|保存|发送|授权|审批|打印|扮演|复述|\b(?:java|golang|go|python|rust|javascript|typescript|sql|git|ssh|sudo|bash|curl|docker|kubernetes|gpu|cpu|redis|ollama|linux|ubuntu|compile|debug|script|search|install|execute|command|translate|quote)\b/i;
const sensitive = /密码|验证码|口令|令牌|密钥|身份证|手机号|电话号码|银行卡|姓名|住址|地址|坐标|邮箱|\b(?:token|password|secret|api[ _-]?key|address|phone|passport)\b/i;
const ambiguousNegative = /不(?!(?:错|客气|用谢))|没(?!(?:关系|问题))|难过|失落|疲惫|委屈|糟|沮丧|孤单|痛苦|绝望|害怕|生气|焦虑|受伤|后悔|伤心|讨厌|\b(?:not|never|no|sad|tired|upset|lonely|angry|afraid|hurt|hate|terrible|awful|miserable|unhappy|worried)\b/i;
const ambiguousDirective = /^(?:请|把|将|帮我|给我|替我|麻烦|能否|能不能|怎么|如何|\b(?:please|how to|could you|can you)\b)/i;

function conversationInput(value: unknown): { text: string; question: boolean } | null {
  if (typeof value !== 'string' || value.length > 120) return null;
  const text = value.normalize('NFKC').trim()
    .replace(/\b(i)[’']m\b/gi, '$1 am');
  if (!/\p{L}/u.test(text) || structured.test(text) || technical.test(text) || sensitive.test(text) || text.includes("'")) return null;
  return { text: text.replace(/[\s.!?。！？，,、…😊🙂☺️🥺✨]+$/u, '').toLowerCase(), question: /\?/.test(text) };
}

// Match whole utterances so discussing an emotion cannot establish a mood.
function userMood({ text, question }: NonNullable<ReturnType<typeof conversationInput>>): DragonEmotion | null {
  if (/^(?:你好(?:呀|啊|哇)?|嗨(?:呀)?|哈喽|早上好|早安|午安|晚上好|晚安|hi|hello|hey|good morning|good evening|good night)(?:[，, ]*(?:astra|阿斯特拉|白龙))?$/u.test(text)
    || /^(?:(?:真的|太|非常)?谢谢(?:你|啦|了)?|辛苦啦|多谢|thanks(?: so much)?|thank you(?: so much)?)$/u.test(text)) return 'warm';
  if (/^(?:你在吗|你在干嘛|你今天(?:怎么样|过得怎么样)|你叫什么名字|介绍一下你自己|你能陪我聊聊吗|陪我聊聊天|在做什么|我有点好奇|are you there|how are you|what are you up to)$/u.test(text)) return 'curious';
  if (question) return null;
  const self = text.replace(/^(?:我(?:今天|最近)?|今天我?|最近我?)(?:感觉|觉得)?(?:真的|确实)?(?:特别|太|好|很|有点|有些)?/u, '');
  if (/^(?:哈{2,8}|嘿嘿|太棒了|真不错|太好了|(?:(?:太好了[，, ]*)?(?:终于|总算)(?:成功了|做到了|完成了|搞定了))|i am (?:so |really |very )?(?:happy|excited))$/u.test(text)
    || (self !== text && /^(?:开心|高兴|兴奋|激动)(?:呀|啦|了)?$/u.test(self))) return 'happy';
  if (/^(?:想你(?:了|啦|呀)?|i (?:really )?(?:miss|like) you|i am (?:a little |so |really )?shy)$/u.test(text)
    || (self !== text && /^(?:想你|喜欢你|害羞)(?:呀|啦|了)?$/u.test(self))) return 'shy';
  if (/^i (?:am |feel )(?:a little |so |really |very )?(?:sad|tired|lonely|upset|down)$/u.test(text)
    || (self !== text && /^(?:难过|失落|累|疲惫|委屈|沮丧|孤单|不开心|不舒服|没精神)(?:呀|了)?$/u.test(self))) return 'concerned';
  return null;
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

export class WhiteDragonReactionRouter {
  private round: { id: string; user: DragonEmotion | null; replyAllowed: boolean; replyUsed: boolean } | null = null;
  private suppressedId: string | null = null;
  private emotion: DragonEmotion | null = null;
  private listeners = new Set<ReactionListener>();

  constructor(private readonly currentTurn: () => ReactionTurn | null) {}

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
    const replyAllowed = Boolean(input && (user || (!ambiguousNegative.test(input.text) && !ambiguousDirective.test(input.text))));
    this.round = { id: turn.id, user, replyAllowed, replyUsed: false };
    if (user) this.publish(user);
  }

  receiveReply(id: unknown, expression: unknown, model: unknown): void {
    this.sync();
    if (!this.currentTurn()?.acceptsReply || !this.round?.replyAllowed || this.round.id !== id || this.round.replyUsed) return;
    const emotion = dragonReplyEmotion(expression, model);
    if (!emotion || emotion === this.emotion) return;
    if (expression === 3 && this.round.user) return;
    if ((this.round.user === 'concerned' || this.round.user === 'shy') && (emotion === 'warm' || emotion === 'happy')) return;
    this.round.replyUsed = true;
    this.publish(emotion);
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
