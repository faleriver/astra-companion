import type { WhiteDragonModelEmotion, WhiteDragonPlaybackCue, WhiteDragonTextCue } from './white-dragon-dialogue-cues';
import type { WhiteDragonFaceExpression, WhiteDragonFaceModulation } from './white-dragon-original-face';
import type { WhiteDragonPerformanceActivity } from './white-dragon-performance-controller';
import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';
import type { WhiteDragonShowFrame } from './white-dragon-show-types';

export type WhiteDragonLocalFaceId = WhiteDragonFaceExpression['id'];
type Cue = WhiteDragonPlaybackCue | WhiteDragonTextCue;
export type WhiteDragonFaceSelection = Readonly<{
  id: WhiteDragonLocalFaceId; pending: WhiteDragonLocalFaceId | null;
  blink: number; owner: 'manual' | 'activity' | 'reply' | 'neutral';
  modulation?: WhiteDragonFaceModulation;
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
const neutralDetail: WhiteDragonFaceModulation = { browLift: 0, browTilt: 0, leftLid: 0, rightLid: 0, mouthCurve: 0 };
const detailChannels = Object.keys(neutralDetail) as (keyof WhiteDragonFaceModulation)[];
const emotionDetail: Readonly<Record<WhiteDragonModelEmotion, WhiteDragonFaceModulation>> = {
  happy: { browLift: .32, browTilt: -.12, leftLid: .18, rightLid: .16, mouthCurve: .82 },
  concerned: { browLift: .16, browTilt: .83, leftLid: .01, rightLid: .01, mouthCurve: -.33 },
  shy: { browLift: .06, browTilt: .24, leftLid: 0, rightLid: .015, mouthCurve: .14 },
  curious: { browLift: .56, browTilt: -.52, leftLid: .012, rightLid: .035, mouthCurve: .025 },
  proud: { browLift: -.28, browTilt: -.38, leftLid: .20, rightLid: .055, mouthCurve: .52 },
  focused: { browLift: -.42, browTilt: -.15, leftLid: .035, rightLid: .035, mouthCurve: -.09 },
  warm: { browLift: .16, browTilt: .12, leftLid: .015, rightLid: .02, mouthCurve: .36 },
};
// Each reaction rises once, then returns to an attentive open-eyed hold.
// The registered preset and the original blink still own eye closure.
const emotionAccent: Readonly<Record<WhiteDragonModelEmotion, {
  attack: number; hold: number; release: number; detail: WhiteDragonFaceModulation;
}>> = {
  happy: { attack: .24, hold: .38, release: .58,
    detail: { browLift: .25, browTilt: -.05, leftLid: .16, rightLid: .12, mouthCurve: .10 } },
  concerned: { attack: .42, hold: .66, release: .86,
    detail: { browLift: .10, browTilt: .10, leftLid: .04, rightLid: .015, mouthCurve: -.10 } },
  shy: { attack: .46, hold: .78, release: .74,
    detail: { browLift: -.08, browTilt: .10, leftLid: .09, rightLid: .07, mouthCurve: .07 } },
  curious: { attack: .22, hold: .42, release: .56,
    detail: { browLift: .22, browTilt: -.13, leftLid: 0, rightLid: .095, mouthCurve: .02 } },
  proud: { attack: .34, hold: .61, release: .69,
    detail: { browLift: -.07, browTilt: -.10, leftLid: .12, rightLid: .02, mouthCurve: .10 } },
  focused: { attack: .50, hold: .80, release: .82,
    detail: { browLift: -.14, browTilt: -.04, leftLid: .045, rightLid: .03, mouthCurve: -.025 } },
  warm: { attack: .52, hold: .82, release: .90,
    detail: { browLift: .08, browTilt: .03, leftLid: .025, rightLid: .015, mouthCurve: .06 } },
};
const emotionFace: Readonly<Record<WhiteDragonModelEmotion, WhiteDragonLocalFaceId>> = {
  happy: 'soft_smile', concerned: 'listening', shy: 'shy', curious: 'neutral',
  proud: 'soft_smile', focused: 'neutral', warm: 'soft_smile',
};
const detailedFaces = new WeakMap<WhiteDragonFaceExpression, {
  modulation: WhiteDragonFaceModulation; expression: WhiteDragonFaceExpression;
}>();

/** Original-view opt-in only. Consumes already classified delivery cues: no text,
 * inference, angle selection or body-animation writes. One face owns each frame. */
export class WhiteDragonFaceDirector {
  private requestId: string | null = null;
  private retired = new Set<string>();
  private cueKey = '';
  private cueEpoch = -1;
  private terminal = false;
  private reply: WhiteDragonLocalFaceId = 'neutral';
  private replyEmotion: WhiteDragonModelEmotion | undefined;
  private emotionStartedAt = 0;
  private replyUntil = 0;
  private current: WhiteDragonLocalFaceId = 'neutral';
  private pending: WhiteDragonLocalFaceId | null = null;
  private pendingAt = 0;
  private blinkStart: number | null = null;
  private nextBlinkAt = 0;
  private latest = 0;
  private detailAt = 0;
  private detail = { ...neutralDetail };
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
    let detailTarget = neutralDetail;
    if (manualAction) {
      // An explicit emotional gesture wins. Unrelated hand/body performances
      // retain their incoming face instead of reacting to a competing cue.
      desired = manualFace(manualAction) ?? this.current;
      owner = 'manual';
    } else if (activity === 'listening') {
      desired = 'listening'; owner = 'activity';
    } else if (this.requestId && at < this.replyUntil) {
      desired = this.reply; owner = 'reply';
      if (this.replyEmotion) {
        const accent = emotionAccent[this.replyEmotion], age = at - this.emotionStartedAt;
        const beat = smooth(age / accent.attack) * (1 - smooth((age - accent.hold) / accent.release));
        const release = Number.isFinite(this.replyUntil) ? 1 - smooth((at - this.replyUntil + .45) / .45) : 1;
        const settled = emotionDetail[this.replyEmotion];
        const expressive = { ...neutralDetail };
        for (const channel of detailChannels) expressive[channel] = (settled[channel] + accent.detail[channel] * beat) * release;
        detailTarget = expressive;
      }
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
    const weight = 1 - Math.exp(-Math.min(.1, Math.max(0, at - this.detailAt)) / .14);
    this.detailAt = at;
    for (const channel of detailChannels) {
      this.detail[channel] += (detailTarget[channel] - this.detail[channel]) * weight;
      if (Math.abs(this.detail[channel]) < .0001) this.detail[channel] = 0;
    }
    const rounded = { ...this.detail };
    for (const channel of detailChannels) rounded[channel] = Math.round(rounded[channel] * 128) / 128;
    const previous = this.last.modulation;
    const unchanged = previous && detailChannels.every(channel => previous[channel] === rounded[channel]);
    let modulation: WhiteDragonFaceModulation | undefined;
    if (Object.values(rounded).some(value => value !== 0)) modulation = unchanged ? previous : rounded;
    this.last = { id: this.current, pending: this.pending, blink, owner, ...(modulation ? { modulation } : {}) };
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
      let emotion = state === 'stopped' || state === 'ended' ? undefined
        : cue.modelEmotion && Object.prototype.hasOwnProperty.call(emotionDetail, cue.modelEmotion)
          ? cue.intent === 'concern' ? 'concerned' : cue.modelEmotion : undefined;
      if (emotion === 'warm' && this.replyEmotion && at < this.replyUntil) emotion = this.replyEmotion;
      if (emotion !== this.replyEmotion) this.emotionStartedAt = at;
      this.replyEmotion = emotion;
      this.reply = state === 'ended' || state === 'stopped' ? 'neutral'
        : emotion ? emotionFace[emotion] : intentFace(cue.intent);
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
    this.replyEmotion = undefined;
    this.emotionStartedAt = 0;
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
  const base = library[selection.id];
  let expression = base;
  if (selection.modulation) {
    const prior = detailedFaces.get(base);
    if (prior?.modulation === selection.modulation) expression = prior.expression;
    else {
      expression = { ...base, modulation: selection.modulation };
      detailedFaces.set(base, { modulation: selection.modulation, expression });
    }
  }
  return {
    pose: changed ? { ...pose, leftBlink: Math.max(pose.leftBlink, selection.blink), rightBlink: Math.max(pose.rightBlink, selection.blink) } : pose,
    frame: { ...frame, phase: frame?.phase ?? 'local-face', face: expression },
  };
}
