export interface ChatScrollMetrics { scrollTop: number; scrollHeight: number; clientHeight: number; }
export interface ChatScrollSnapshot { following: boolean; hasNewContent: boolean; }
export interface ChatScrollAction { kind: 'latest' | 'preserve' | 'none'; top: number; }

function position(value: ChatScrollMetrics): { top: number; maximum: number } | null {
  if (![value.scrollTop, value.scrollHeight, value.clientHeight].every(Number.isFinite)
    || value.clientHeight <= 0 || value.scrollHeight < 0) return null;
  const maximum = Math.max(0, value.scrollHeight - value.clientHeight);
  return { top: Math.min(maximum, Math.max(0, value.scrollTop)), maximum };
}

/** Stores viewport intent only, never chat text or response content. */
export class ChatScrollController {
  private snapshot: ChatScrollSnapshot = { following: true, hasNewContent: false };
  private readingTop = 0;
  private conversationUid: string | null | undefined;
  constructor(private threshold = 72) {}
  getSnapshot = (): ChatScrollSnapshot => this.snapshot;
  private change(following: boolean, hasNewContent: boolean): void {
    if (following !== this.snapshot.following || hasNewContent !== this.snapshot.hasNewContent)
      this.snapshot = { following, hasNewContent };
  }
  userScrolled(metrics: ChatScrollMetrics): void {
    const value = position(metrics); if (!value) return;
    this.readingTop = value.top;
    const following = value.maximum - value.top <= this.threshold;
    this.change(following, following ? false : this.snapshot.hasNewContent);
  }
  contentUpdated(metrics: ChatScrollMetrics, uid: string | null, changed: boolean): ChatScrollAction {
    if (uid !== this.conversationUid) {
      this.conversationUid = uid; this.readingTop = 0; this.change(true, false);
    }
    if (changed && !this.snapshot.following) this.change(false, true);
    const value = position(metrics); if (!value) return { kind: 'none', top: this.readingTop };
    if (this.snapshot.following || this.readingTop >= value.maximum - 1) {
      this.readingTop = value.maximum; this.change(true, false);
      return { kind: 'latest', top: value.maximum };
    }
    this.readingTop = Math.min(this.readingTop, value.maximum);
    return { kind: 'preserve', top: this.readingTop };
  }
  latest(metrics: ChatScrollMetrics): ChatScrollAction {
    const value = position(metrics);
    this.change(true, false);
    if (!value) return { kind: 'none', top: this.readingTop };
    this.readingTop = value.maximum;
    return { kind: 'latest', top: value.maximum };
  }
}
