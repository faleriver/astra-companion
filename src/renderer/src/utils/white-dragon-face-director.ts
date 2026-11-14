import type { WhiteDragonPlaybackCue, WhiteDragonTextCue } from './white-dragon-dialogue-cues';
import type { WhiteDragonFaceExpression } from './white-dragon-original-face';
import type { WhiteDragonPerformanceActivity } from './white-dragon-performance-controller';
import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';
import type { WhiteDragonShowFrame } from './white-dragon-show-types';

export type WhiteDragonLocalFaceId = WhiteDragonFaceExpression['id'];
type Cue = WhiteDragonPlaybackCue | WhiteDragonTextCue;
export type WhiteDragonFaceSelection = Readonly<{
  id: WhiteDragonLocalFaceId; pending: WhiteDragonLocalFaceId | null;
  blink: number; owner: 'manual' | 'activity' | 'reply' | 'neutral';
}>;
type Input = {
  at: number; requestId: string | null; activity: WhiteDragonPerformanceActivity;
  cue?: Cue | null; manualAction?: string; leftBlink: number; rightBlink: number;
};
const idPattern = /^[a-z0-9_.:-]{1,128}$/i;
const smooth = (t: number) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
const intentFace = (intent: unknown): WhiteDragonLocalFaceId => intent === 'shy' ? 'shy'
  : intent === 'listen' ? 'listening' : intent === 'warm' || intent === 'happy' ? 'soft_smile' : 'neutral';
const manualFace = (action: string): WhiteDragonLocalFaceId | undefined => action === 'shy' ? 'shy'
  : action === 'listen' || action === 'listen-greet' ? 'listening'
    : action === 'warm' || action === 'delight' ? 'soft_smile' : undefined;
const blinkAt = (age: number) => age < 0 ? 0 : age < .08 ? smooth(age / .08)
  : age < .13 ? 1 : age < .30 ? 1 - smooth((age - .13) / .17) : 0;

/** Original-view opt-in only. Consumes already classified delivery cues: no text,
 * inference, angle selection or body-animation writes. One face owns each frame. */
export class WhiteDragonFaceDirector {
  private requestId: string | null = null;
  private retired = new Set<string>();
  private cueKey = '';
  private cueEpoch = -1;
  private terminal = false;
  private reply: WhiteDragonLocalFaceId = 'neutral';
  private replyUntil = 0;
  private current: WhiteDragonLocalFaceId = 'neutral';
  private pending: WhiteDragonLocalFaceId | null = null;
  private pendingAt = 0;
  private blinkStart: number | null = null;
  private nextBlinkAt = 0;
  private latest = 0;
  private last: WhiteDragonFaceSelection = { id: 'neutral', pending: null, blink: 0, owner: 'neutral' };

  interrupt(at: number): void {
    if (!Number.isFinite(at) || at < this.latest) return;
    this.latest = at;
    if (this.requestId) this.retire(this.requestId);
    this.requestId = null;
    this.clearCue();
    this.pending = 'listening';
    this.pendingAt = at;
  }

  sample(input: Input): WhiteDragonFaceSelection {
    const { at, activity, manualAction } = input;
    if (!Number.isFinite(at) || at < this.latest) return this.last;
    this.latest = at;
    const requestId = input.requestId && idPattern.test(input.requestId) && !this.retired.has(input.requestId)
      ? input.requestId : null;
    if (requestId !== this.requestId) {
      if (this.requestId) this.retire(this.requestId);
      this.requestId = requestId;
      this.clearCue();
    }
    if (!input.cue && this.cueKey && !this.terminal) {
      // Loss of the delivered cue ends its ownership even if the request
      // remains active. Late callbacks of that epoch cannot revive it.
      this.terminal = true;
      this.replyUntil = Math.min(this.replyUntil, at + .55);
    }
    this.receive(input.cue, at);
    let owner: WhiteDragonFaceSelection['owner'] = 'neutral';
    let desired: WhiteDragonLocalFaceId = 'neutral';
    if (manualAction) {
      // An explicit emotional gesture wins. Unrelated hand/body performances
      // retain their incoming face instead of reacting to a competing cue.
      desired = manualFace(manualAction) ?? this.current;
      owner = 'manual';
    } else if (activity === 'listening') {
      desired = 'listening'; owner = 'activity';
    } else if (this.requestId && at < this.replyUntil) {
      desired = this.reply; owner = 'reply';
    }
    if (desired === this.current) this.pending = null;
    else if (desired !== this.pending) { this.pending = desired; this.pendingAt = at; }
    if (this.blinkStart !== null && at - this.blinkStart >= .30) this.blinkStart = null;
    let blink = this.blinkStart === null ? 0 : blinkAt(at - this.blinkStart);
    const left = Math.max(input.leftBlink, blink), right = Math.max(input.rightBlink, blink);
    if (this.pending && Math.min(left, right) >= .90) {
      // All candidate presets share the same drawn closed-eye surfaces here.
      // Swap ownership once; do not blend two whole faces or stack old lids.
      this.current = this.pending; this.pending = null;
      this.nextBlinkAt = Math.max(this.nextBlinkAt, at + .65);
    } else if (this.pending && this.blinkStart === null && (!manualAction || manualFace(manualAction) !== undefined)
      && at >= this.nextBlinkAt && at - this.pendingAt >= .18) {
      // A partially lowered scripted lid need not reach full closure by
      // itself. The transition blink only adds closure and releases through
      // max(existing, transition), preserving a wink/hand performance owner.
      this.blinkStart = at; blink = 0;
    }
    this.last = { id: this.current, pending: this.pending, blink, owner };
    return this.last;
  }

  private receive(cue: Cue | null | undefined, at: number): void {
    if (!cue || !this.requestId || cue.requestId !== this.requestId || !idPattern.test(cue.segmentId)
      || !Number.isSafeInteger(cue.playbackEpoch) || cue.playbackEpoch < this.cueEpoch) return;
    const key = `${cue.playbackEpoch}:${cue.segmentId}`;
    if (key !== this.cueKey && cue.playbackEpoch <= this.cueEpoch) return;
    const state = cue.source === 'audio' ? cue.state : 'text';
    if (key === this.cueKey && this.terminal) return;
    if (key !== this.cueKey) {
      if (!['text', 'playing', 'stopped', 'ended'].includes(state)) return;
      this.cueKey = key; this.cueEpoch = cue.playbackEpoch; this.terminal = false;
      this.reply = state === 'ended' || state === 'stopped' ? 'neutral' : intentFace(cue.intent);
      this.replyUntil = state === 'text' ? at + 3.2 : Infinity;
    }
    if (state === 'stopped' || state === 'ended') {
      this.terminal = true;
      this.replyUntil = state === 'stopped' ? at : at + .55;
    } else if (state !== 'text') {
      // Paused/waiting/seeking remain this segment's owner. Only the real
      // audio controller decides mouth motion; resume keeps the same epoch.
      this.replyUntil = Infinity;
    }
  }
  private clearCue(): void {
    this.cueKey = ''; this.cueEpoch = -1; this.terminal = false;
    this.reply = 'neutral'; this.replyUntil = 0;
  }
  private retire(id: string): void {
    this.retired.add(id);
    if (this.retired.size > 32) this.retired.delete(this.retired.values().next().value!);
  }
}

/** The only integration write is the bounded face material plus an optional
 * ordinary blink. No arm, leg, show timing, audio clock or manual action changes. */
export function composeWhiteDragonLocalFace(pose: Readonly<WhiteDragonPerformancePose>, frame: WhiteDragonShowFrame | undefined,
  selection: WhiteDragonFaceSelection, library: Readonly<Record<WhiteDragonLocalFaceId, WhiteDragonFaceExpression>>) {
  const changed = selection.blink > pose.leftBlink || selection.blink > pose.rightBlink;
  return {
    pose: changed ? { ...pose, leftBlink: Math.max(pose.leftBlink, selection.blink), rightBlink: Math.max(pose.rightBlink, selection.blink) } : pose,
    frame: { ...frame, phase: frame?.phase ?? 'local-face', face: library[selection.id] },
  };
}
