export interface HistoryNavigationSnapshot {
  pending: boolean;
  blocked: boolean;
  kind: 'load' | 'new' | null;
  targetUid: string | null;
  navigationId: string | null;
  confirmedUid: string | null;
  error: string;
}
const validId = (value: unknown): value is string => typeof value === 'string'
  && /^[A-Za-z0-9_-]{1,128}$/.test(value);

const activeHistoryKey = (configUid: string) => `astra.active-history.v1.${configUid}`;

export function readActiveHistory(configUid: string): string | null | undefined {
  if (!validId(configUid)) return undefined;
  try {
    const saved = window.localStorage.getItem(activeHistoryKey(configUid));
    if (saved === null) return undefined;
    return validId(saved) ? saved : null;
  } catch { return undefined; }
}

export function rememberActiveHistory(configUid: string, uid: string | null): void {
  if (!validId(configUid) || (uid !== null && !validId(uid))) return;
  // An explicit deletion leaves an empty selection. Only an absent key is a
  // first launch, where the newest history can be offered for continuation.
  try { window.localStorage.setItem(activeHistoryKey(configUid), uid ?? ''); }
  catch { /* Optional pointer storage must not prevent opening a conversation. */ }
}

export function startupHistoryUid(
  histories: readonly { uid: unknown }[],
  remembered: string | null | undefined,
): string | null {
  if (remembered !== undefined) return remembered;
  for (const row of histories) {
    if (row && validId(row.uid)) return row.uid;
  }
  return null;
}

type Schedule = (callback: () => void, milliseconds: number) => () => void;

/** Switching history is a server operation. UI selection follows its exact ACK. */
export class HistoryNavigation {
  private snapshot: HistoryNavigationSnapshot = { pending: false, blocked: true, kind: null,
    targetUid: null, navigationId: null, confirmedUid: null, error: '' };
  private listeners = new Set<() => void>();
  private cancelTimer: (() => void) | null = null;
  constructor(private makeId = () => crypto.randomUUID(), private schedule: Schedule = (callback, delay) => {
    const timer = setTimeout(callback, delay); return () => clearTimeout(timer);
  }) {}
  getSnapshot = (): HistoryNavigationSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener); return () => { this.listeners.delete(listener); };
  };
  private change(patch: Partial<HistoryNavigationSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(listener => listener());
  }
  private begin(kind: 'load' | 'new', targetUid: string | null): boolean {
    if (this.snapshot.pending || kind === 'load' && !validId(targetUid)) return false;
    let navigationId: string;
    try { navigationId = this.makeId(); }
    catch { this.failed('HISTORY_NAVIGATION_FAILED'); return false; }
    if (!validId(navigationId)) { this.failed('INVALID_HISTORY_NAVIGATION'); return false; }
    this.cancelTimer?.();
    this.change({ pending: true, blocked: true, kind, targetUid, navigationId, error: '' });
    this.cancelTimer = this.schedule(() => {
      this.cancelTimer = null;
      if (this.snapshot.navigationId === navigationId) this.change({ pending: false, blocked: true, error: 'HISTORY_SWITCH_TIMEOUT' });
    }, 12000);
    return true;
  }
  beginLoad(uid: string): boolean { return this.begin('load', uid); }
  beginNew(): boolean { return this.begin('new', null); }
  failed(code = 'HISTORY_NAVIGATION_FAILED'): void {
    this.cancelTimer?.(); this.cancelTimer = null;
    this.change({ pending: false, blocked: true, error: typeof code === 'string' && /^[A-Z0-9_]{1,80}$/.test(code) ? code : 'HISTORY_NAVIGATION_FAILED' });
  }
  disconnected(): void {
    this.cancelTimer?.(); this.cancelTimer = null;
    // A new connection owns a different backend session. An old ACK cannot
    // authorize sending into it, even when it targets the same saved history.
    this.change({ pending: false, blocked: true, kind: null, targetUid: null,
      navigationId: null, error: 'BACKEND_OFFLINE' });
  }
  private confirmed(uid: string): void {
    this.cancelTimer?.(); this.cancelTimer = null;
    this.change({ pending: false, blocked: false, kind: null, targetUid: null,
      navigationId: null, confirmedUid: uid, error: '' });
  }
  acceptLoaded(uid: unknown, navigationId: unknown): boolean {
    if (!validId(uid) || !validId(navigationId) || this.snapshot.kind !== 'load'
      || uid !== this.snapshot.targetUid || navigationId !== this.snapshot.navigationId) return false;
    this.confirmed(uid); return true;
  }
  acceptCreated(uid: unknown, navigationId?: unknown, allowBootstrap = false): boolean {
    if (!validId(uid)) return false;
    const expected = this.snapshot.kind === 'new' && validId(navigationId)
      && navigationId === this.snapshot.navigationId;
    const bootstrap = allowBootstrap && !this.snapshot.kind && !this.snapshot.navigationId
      && navigationId === undefined;
    if (!expected && !bootstrap) return false;
    this.confirmed(uid); return true;
  }
}
export const historyNavigation = new HistoryNavigation();

const navigationErrorMessages: Record<string, string> = {
  CONNECTION_CLOSED: '对话连接已断开，重新连接后可继续。',
  CONNECTION_FAILED: '暂时无法连接本机对话服务，请重新连接。',
  BACKEND_OFFLINE: '对话服务暂未连接。重连后再打开会话，草稿会保留。',
  AUTH_REQUIRED: '会话验证已失效，请重新连接；若仍失败，请从原桌面入口重新打开 Astra。',
  CLIENT_LIMIT: '连接数量已达上限。请关闭多余的 Astra 窗口，再重新连接。',
  HISTORY_SWITCH_TIMEOUT: '会话尚未确认，请重试打开或新建对话。',
  HISTORY_NOT_FOUND: '这段对话已不可用，请开启新对话。',
  HISTORY_LOAD_FAILED: '暂时无法打开这段对话，请重试或新建对话。',
  HISTORY_STORAGE_ERROR: '暂时无法读取本机对话存档，请重试连接。',
  INVALID_HISTORY_NAVIGATION: '这次会话切换未完成，请重试。',
  HISTORY_NAVIGATION_FAILED: '会话切换暂未完成，请重新打开或新建对话。',
  HISTORY_NOT_CONFIRMED: '当前对话尚未确认，请重新打开或新建对话。',
};

export function historyNavigationError(code: string): string {
  return navigationErrorMessages[code] || '会话尚未确认。请重新打开会话或开始新聊天。';
}

/** Presentation only: retain diagnostic codes in the store and human progress copy. */
export function composerNoticeLabel(value: string): string {
  if (!/^[A-Z][A-Z0-9_]{1,100}$/.test(value)) return value;
  return navigationErrorMessages[value] || '这次请求尚未完成，请检查连接后重试。';
}
