import { neutralWhiteDragonPerformancePose as neutral, sampleWhiteDragonPerformance, whiteDragonPerformanceActions,
  type WhiteDragonPerformanceAction, type WhiteDragonPerformancePose } from './white-dragon-performance-motion';
import type { WhiteDragonDialogueIntent, WhiteDragonModelEmotion, WhiteDragonPlaybackCue,
  WhiteDragonTextCue } from './white-dragon-dialogue-cues';

export type WhiteDragonPerformanceActivity = 'idle' | 'attention' | 'listening' | 'thinking' | 'text' | 'speaking';

type Channel = keyof WhiteDragonPerformancePose;
type Motion = WhiteDragonPerformanceAction | 'explain';
type Choice = { motion: Motion; gain: number };
type Gesture = Choice & { at: number };
type VoiceWindow = { from: number; length: number; peak: number; attack: number; release: number; faceOnly?: boolean };
type VoiceClip = Choice & { start: number; length: number; window?: VoiceWindow };
type Clock = {
  cue: Readonly<WhiteDragonPlaybackCue>; at: number; position: number; rate: number; choice: Choice | null;
  // Undefined waits for duration metadata. Null never starts a stroke for this segment.
  clip: VoiceClip | null | undefined; seeking: boolean; blinkReleaseAt: number | null;
};
type Carry = { at: number; offset: Partial<WhiteDragonPerformancePose>; velocity: Partial<WhiteDragonPerformancePose> };

const channels = Object.keys(neutral) as Channel[];
const durations = new Map(whiteDragonPerformanceActions.map(action => [action.id, action.duration]));
const explainDuration = 1.13;
const greetingHandoff = 1.72;
const duration = (motion: Motion) => motion === 'explain' ? explainDuration : durations.get(motion)!;
const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const smooth = (value: number) => { const t = clamp(value); return t * t * (3 - 2 * t); };
const id = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9_.:-]{1,128}$/i.test(value);

const profiles: Readonly<Record<WhiteDragonPerformanceActivity, Readonly<Partial<WhiteDragonPerformancePose>>>> = {
  idle: {},
  attention: { gazeX: .10, gazeY: .07, headRoll: .07, headYaw: .07, headPitch: .06 },
  listening: { gazeX: .12, gazeY: .05, headRoll: .17, headYaw: .06, lean: .05, headPitch: .11, shrug: -.07,
    hipShift: .045, nearKnee: .03, farKnee: .015 },
  thinking: { headRoll: -.12, headPitch: -.035, lean: -.06, shrug: -.08 },
  text: { gazeX: .09, headRoll: .07, headPitch: .05 },
  speaking: { gazeX: .09, gazeY: .035, headRoll: .08, lean: .06, headPitch: .075 },
};

const emotionPosture = {
  happy: { headPitch: -.105, gazeY: .10, breath: .09, wing: .12, tail: .085, blush: .07 },
  concerned: { headPitch: .13, headRoll: .09, gazeY: -.07, lean: .08, shrug: -.07, wing: -.065 },
  shy: { headPitch: .13, gazeX: -.16, gazeY: -.12, headRoll: -.095, blush: .19, shrug: -.05 },
  curious: { headRoll: .14, headYaw: .065, gazeX: .09, gazeY: .06, lean: .04 },
  proud: { headPitch: -.075, gazeY: .08, breath: .08, shrug: .055, wing: .05 },
  focused: { headPitch: .05, gazeY: -.12, headYaw: -.045, shrug: -.03 },
  warm: { headRoll: .065, lean: .045, gazeY: .05, blush: .06 },
} as const satisfies Record<WhiteDragonModelEmotion, Readonly<Partial<WhiteDragonPerformancePose>>>;
const emotionRelease = .72;
type EmotionBeat = {
  rise: number;
  peak: number;
  release: number;
  prepare: Readonly<Partial<WhiteDragonPerformancePose>>;
  accent: Readonly<Partial<WhiteDragonPerformancePose>>;
};
const emotionBeats = {
  happy: { rise: .28, peak: .62, release: .72,
    prepare: { breath: -.035, headPitch: .025 },
    accent: { breath: .045, headPitch: -.035, wing: .04, tail: .025, hipShift: .035, nearKnee: .012, farKnee: .007 } },
  concerned: { rise: .42, peak: .95, release: .90,
    prepare: { headPitch: -.015, gazeY: -.03 },
    accent: { lean: .035, headPitch: .03, hipShift: .025, nearKnee: .012, wing: -.025 } },
  shy: { rise: .36, peak: .82, release: .90,
    prepare: { gazeX: -.06, headYaw: -.025 },
    accent: { shrug: .035, headRoll: -.03, hipShift: -.025, farKnee: .012 } },
  curious: { rise: .30, peak: .72, release: .70,
    prepare: { gazeX: .045, gazeY: .025 },
    accent: { headRoll: .045, headYaw: .025, lean: .02, hipShift: .022, nearKnee: .007 } },
  proud: { rise: .42, peak: 1.02, release: .90,
    prepare: { headPitch: .02, shrug: -.025 },
    accent: { breath: .035, headPitch: -.025, hipShift: .025, nearKnee: .009, wing: .025 } },
  focused: { rise: .40, peak: .90, release: .80,
    prepare: { gazeY: -.03 },
    accent: { headYaw: -.03, headPitch: .025, hipShift: .018, nearKnee: .006 } },
  warm: { rise: .40, peak: .85, release: .90,
    prepare: { headPitch: .025 },
    accent: { lean: .02, headRoll: .025, hipShift: .018, nearKnee: .005, tail: .02 } },
} as const satisfies Record<WhiteDragonModelEmotion, EmotionBeat>;
const emotionLag: Readonly<Partial<Record<Channel, number>>> = {
  headPitch: .06, headYaw: .06, headRoll: .08, blush: .12,
  hipShift: .10, hipTurn: .10, nearKnee: .10, farKnee: .10,
  breath: .14, lean: .16, shrug: .16, wing: .25, tail: .36,
};

const intentMotion = { greet: 'greet', confirm: 'nod', question: 'curious', concern: 'listen', happy: 'delight',
  explain: 'explain', shy: 'shy', proud: 'proud', warm: 'warm', listen: 'listen', glance: 'look-around',
} as const satisfies Record<WhiteDragonDialogueIntent, Motion>;
const intentGain = { greet: .88, confirm: .66, question: .62, concern: .44, happy: .70, explain: .91,
  shy: .66, proud: .63, warm: .55, listen: .56, glance: .70 } as const;
const strokePeak = { greet: 1.20, nod: .33, curious: .92, 'look-around': .75, wink: .36, shy: 1.35,
  delight: .50, proud: 1.14, listen: .98, ponder: 1.25, warm: 1.05, surprised: .31,
  explain: explainDuration * .47 } as const satisfies Record<Motion, number>;
const voiceAnchorTolerance = .20;
const voiceFaceChannels = new Set<Channel>(['headPitch', 'headYaw', 'headRoll', 'gazeX', 'gazeY', 'leftBlink', 'rightBlink', 'blush']);
const shortNod: VoiceWindow = { from: 0, length: .86, peak: .33, attack: 0, release: .33, faceOnly: true };
const voiceWindows: Partial<Record<Motion, readonly VoiceWindow[]>> = {
  shy: [
    { from: .39, length: 1.43, peak: .82, attack: .25, release: .46, faceOnly: true },
    { from: .32, length: .79, peak: .44, attack: .17, release: .24, faceOnly: true },
  ],
  listen: [
    { from: 0, length: 1.24, peak: .57, attack: 0, release: .36, faceOnly: true },
    { from: .13, length: .78, peak: .40, attack: .14, release: .25, faceOnly: true },
  ],
  'look-around': [
    { from: 0, length: 1.41, peak: .75, attack: 0, release: .38, faceOnly: true },
    { from: .13, length: .86, peak: .48, attack: .15, release: .27, faceOnly: true },
  ],
};

const carryDuration: Partial<Record<Channel, number>> = {
  gazeX: .15, gazeY: .15, leftBlink: .12, rightBlink: .12, headRoll: .26, headYaw: .27, headPitch: .27, blush: .22, breath: .33,
  lean: .42, turn: .42, spineFlex: .42, shrug: .40, upperArm: .46, forearm: .46, wrist: .38,
  settle: .50, wing: .46, tail: .56,
  hipShift: .49, hipTurn: .47, nearKnee: .52, farKnee: .52, nearAnkle: .53, farAnkle: .53,
};

/** Limits compatible combinations before the renderer sees joint targets. */
export function constrainWhiteDragonPerformance(pose: WhiteDragonPerformancePose): WhiteDragonPerformancePose {
  for (const channel of channels) pose[channel] = clamp(pose[channel], -1);
  const turn = Math.abs(pose.turn), bow = Math.abs(pose.spineFlex), lean = Math.abs(pose.lean);
  const head = 1 - .25 * bow - .20 * turn;
  pose.headRoll = clamp(pose.headRoll, -head, head);
  pose.headYaw = clamp(pose.headYaw, -head, head);
  pose.headPitch = clamp(pose.headPitch, -head, head);
  const arm = .88 - .25 * bow - .16 * turn - .10 * lean;
  const load = Math.max(Math.abs(pose.upperArm), .90 * Math.abs(pose.forearm), .72 * Math.abs(pose.wrist));
  if (load > arm) {
    const gain = arm / load;
    pose.upperArm *= gain;
    pose.forearm *= gain;
    pose.wrist *= gain;
  }
  pose.wing = clamp(pose.wing, -.44, .54 - .13 * bow - .09 * Math.abs(pose.upperArm));
  pose.tail = clamp(pose.tail, -.57, .82 - .09 * turn);
  pose.hipShift = clamp(pose.hipShift, -.68, .68);
  pose.hipTurn = clamp(pose.hipTurn, -.45, .45);
  // The loaded leg stays straighter. Ankles retain their own authored articulation.
  pose.nearKnee = clamp(pose.nearKnee, 0, .59 - .20 * Math.max(0, -pose.hipShift));
  pose.farKnee = clamp(pose.farKnee, 0, .48 - .20 * Math.max(0, pose.hipShift));
  pose.nearAnkle = clamp(pose.nearAnkle, -.22, .30);
  pose.farAnkle = clamp(pose.farAnkle, -.22, .26);
  pose.leftBlink = clamp(pose.leftBlink);
  pose.rightBlink = clamp(pose.rightBlink);
  pose.blush = clamp(pose.blush);
  return pose;
}

function pulse(progress: number, center: number, attack: number, release: number): number {
  return smooth(1 - (center - progress) / attack) * smooth(1 - (progress - center) / release);
}

function emphasize(pose: WhiteDragonPerformancePose, progress: number, center: number, gain: number): void {
  pose.upperArm += .14 * gain * pulse(progress, center - .09, .26, .25);
  pose.forearm += .24 * gain * pulse(progress, center, .29, .27);
  pose.wrist += .21 * gain * pulse(progress, center + .075, .24, .23);
  pose.headPitch += .08 * gain * pulse(progress, center - .03, .20, .22);
  pose.headRoll -= .15 * gain * pulse(progress, center, .21, .27);
  pose.gazeY += .11 * gain * pulse(progress, center + .02, .18, .20);
  pose.settle += .13 * gain * pulse(progress, center + .15, .18, .22);
}

function addGesture(target: WhiteDragonPerformancePose, motion: WhiteDragonPerformanceAction, seconds: number, gain: number): void {
  const action = sampleWhiteDragonPerformance(motion, seconds);
  for (const channel of channels) target[channel] += action[channel] * gain;
}

/** Fit a start time inside the available speech window. The cue is only a
 * candidate accent, so it may move a little without changing authored speed. */
function planVoice(choice: Choice | null, cue: WhiteDragonPlaybackCue): VoiceClip | null | undefined {
  if (!choice) return null;
  const length = cue.duration;
  if (length === undefined || !Number.isFinite(length) || length <= 0) return undefined;
  const emphasis = Number.isFinite(cue.emphasis) ? clamp(cue.emphasis, .26, .74) : .47;
  const anchor = emphasis * length;
  if (anchor <= cue.position) return null;
  const fit = (motion: Motion, gain: number, window?: VoiceWindow): VoiceClip | null => {
    const clipLength = window?.length ?? duration(motion);
    const latest = length - clipLength;
    if (latest < cue.position) return null;
    const desired = anchor - (window?.peak ?? strokePeak[motion]);
    const start = clamp(desired, cue.position, latest);
    return Math.abs(start - desired) <= voiceAnchorTolerance ? { motion, gain, start, length: clipLength, window } : null;
  };
  const full = fit(choice.motion, choice.gain);
  if (full) return full;
  for (const window of voiceWindows[choice.motion] ?? []) {
    const accent = fit(choice.motion, choice.gain, window);
    if (accent) return accent;
  }
  if (!['greet', 'nod', 'curious', 'listen'].includes(choice.motion)) return null;
  if (choice.motion !== 'nod') {
    const nod = fit('nod', choice.gain * .75);
    if (nod) return nod;
  }
  // The short acknowledgement uses the same nod stroke at 1x, then opens
  // the eyelids and returns the neck earlier instead of compressing the clip.
  return fit('nod', choice.gain, shortNod);
}

function addVoiceClip(target: WhiteDragonPerformancePose, clip: VoiceClip, seconds: number, eyelids: number): void {
  if (clip.motion === 'explain') {
    emphasize(target, seconds / explainDuration, .47, clip.gain);
    return;
  }
  const { window } = clip;
  const action = sampleWhiteDragonPerformance(clip.motion, seconds + (window?.from ?? 0));
  const arrival = window?.attack ? smooth(seconds / window.attack) : 1;
  const release = window ? smooth((window.length - seconds) / window.release) : 1;
  const gain = clip.gain * arrival * release;
  for (const channel of channels) {
    if (window?.faceOnly && !voiceFaceChannels.has(channel)) continue;
    const weight = channel === 'leftBlink' || channel === 'rightBlink' ? eyelids : 1;
    target[channel] += action[channel] * gain * weight;
  }
}

function remember(set: Set<string>, value: string): void {
  set.add(value);
  if (set.size > 32) set.delete(set.values().next().value!);
}

/** One clock and one owner per gesture. Incoming segment events are never queued. */
export class WhiteDragonPerformanceController {
  private activity: WhiteDragonPerformanceActivity = 'idle';
  private enteredAt = 0;
  private requestId: string | null = null;
  private retiredRequests = new Set<string>();
  private seenText = new Set<string>();
  private pastAudio = new Set<string>();
  private audioEpoch = -1;
  private audio: Clock | null = null;
  private emotionEpoch = -1;
  private mood: { emotion: WhiteDragonModelEmotion; at: number; until: number } | null = null;
  private gesture: Gesture | null = null;
  private greetingPreview: Gesture | null = null;
  private explanation: 'audio' | 'text' | null = null;
  private point: { x: number; y: number; at: number } | null = null;
  private carry: Carry | null = null;
  private listeningUntil = 0;
  private questionAsked = false;
  private lastIntent: WhiteDragonDialogueIntent | null = null;
  private lastActionAt = -Infinity;
  private latest = 0;
  private intensity = 1;
  private seed: number;

  constructor(seed = 0x41c1) { this.seed = (seed >>> 0) || 0x41c1; }

  getActivity(): WhiteDragonPerformanceActivity { return this.activity; }
  getEmotion(at = this.latest): WhiteDragonModelEmotion | null {
    return this.mood && at < this.mood.until + emotionRelease ? this.mood.emotion : null;
  }
  getAction(at = this.latest): Motion | 'none' {
    if (this.gesture && at < this.gesture.at + duration(this.gesture.motion)) return this.gesture.motion;
    const clip = this.audio?.clip, position = this.audio?.position ?? 0;
    if (clip && position >= clip.start && position < clip.start + clip.length) return clip.motion;
    return this.explanation ? 'explain' : 'none';
  }

  setState(activity: WhiteDragonPerformanceActivity, at: number, requestId = this.requestId): boolean {
    if (!this.time(at) || !Object.prototype.hasOwnProperty.call(profiles, activity)
      || (requestId !== null && (!id(requestId) || this.retiredRequests.has(requestId)))) return false;
    const awaitingAnswer = activity === 'idle' && this.questionAsked
      && (this.activity === 'speaking' || this.activity === 'text');
    const next = awaitingAnswer || at < this.listeningUntil && (activity === 'idle' || activity === 'attention')
      ? 'listening' : activity;
    if (this.activity === next && this.requestId === requestId) return false;
    this.transition(at, () => {
      if (this.requestId !== requestId) {
        if (this.requestId) remember(this.retiredRequests, this.requestId);
        if (this.requestId || (this.greetingPreview && this.greetingPreview === this.gesture)) this.gesture = null;
        this.greetingPreview = null;
        this.requestId = requestId;
        this.seenText.clear();
        this.pastAudio.clear();
        this.audio = null;
        this.audioEpoch = -1;
        this.emotionEpoch = -1;
        this.mood = null;
        this.explanation = null;
        this.questionAsked = false;
        if (requestId) this.listeningUntil = 0;
      }
      if (awaitingAnswer) {
        this.listeningUntil = at + 1.05;
        this.questionAsked = false;
      }
      if (next !== this.activity) {
        this.activity = next;
        this.enteredAt = at;
        if (next !== 'text' && next !== 'speaking') {
          this.audio = null;
          if (next !== 'thinking' || !this.requestId) this.explanation = null;
          if (this.gesture?.motion === 'explain') this.gesture = null;
        }
      }
    });
    return true;
  }

  attend(x: number, y: number, at: number): boolean {
    if (!this.time(at) || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const target = { x: clamp(x, -1), y: clamp(y, -1), at };
    if (this.point && (at - this.point.at < .24 || (at - this.point.at < .95
      && Math.hypot(target.x - this.point.x, target.y - this.point.y) < .19))) return false;
    this.transition(at, () => { this.point = target; });
    return true;
  }

  react(intent: unknown, at: number, requestId: string | null = null): boolean {
    if (!this.time(at) || !this.intensity || (requestId !== null && requestId !== this.requestId)) return false;
    const choice = this.choose(intent, at);
    if (!choice) return false;
    this.transition(at, () => { this.gesture = { ...choice, at }; });
    return true;
  }

  textSegment(requestId: string, segmentId: string, intent: unknown, at: number): boolean {
    if (!this.time(at) || requestId !== this.requestId || !id(segmentId) || this.seenText.has(segmentId)) return false;
    remember(this.seenText, segmentId);
    if (!this.intensity || this.audio?.cue.state === 'playing') return false;
    if (typeof intent === 'string' && Object.prototype.hasOwnProperty.call(intentMotion, intent)) this.questionAsked = intent === 'question';
    const choice = this.choose(intent, at);
    if (!choice && (intent !== 'explain' || this.explanation)) return false;
    this.transition(at, () => {
      if (intent === 'explain') this.explanation = 'text';
      if (choice) this.gesture = { ...choice, gain: choice.gain * .68, at };
    });
    return true;
  }

  /** Model emotion is held across nearby clauses and settles after delivery. */
  observeEmotion(cue: WhiteDragonPlaybackCue | WhiteDragonTextCue, at: number): boolean {
    if (!this.time(at) || !this.intensity || !id(cue.requestId) || cue.requestId !== this.requestId
      || !Number.isSafeInteger(cue.playbackEpoch) || cue.playbackEpoch < this.emotionEpoch
      || (cue.source === 'audio' ? cue.state !== 'playing' : cue.playbackEpoch === this.emotionEpoch)) return false;
    this.emotionEpoch = cue.playbackEpoch;
    const emotion = cue.intent === 'concern' && cue.modelEmotion ? 'concerned' : cue.modelEmotion;
    if (!emotion || !Object.prototype.hasOwnProperty.call(emotionPosture, emotion)) return false;
    const previous = this.getEmotion(at);
    if (emotion === 'warm' && previous && previous !== 'warm') return false;
    const until = at + (cue.source === 'audio' ? .62 : 2.6);
    if (previous === emotion && this.mood && at < this.mood.until) this.mood.until = until;
    else this.transition(at, () => {
      const started = previous === emotion && this.mood ? this.mood.at : at;
      this.mood = { emotion, at: started, until };
    });
    return true;
  }

  playback(cue: Readonly<WhiteDragonPlaybackCue>, at: number): boolean {
    if (!this.time(at) || cue.requestId !== this.requestId || !id(cue.segmentId)
      || !Number.isSafeInteger(cue.playbackEpoch) || cue.playbackEpoch < 0
      || !Number.isFinite(cue.position) || cue.position < 0) return false;
    const prior = this.audio, key = `${cue.playbackEpoch}:${cue.segmentId}`;
    const same = prior?.cue.segmentId === cue.segmentId && prior.cue.playbackEpoch === cue.playbackEpoch;
    if (this.pastAudio.has(key) || (!same && cue.playbackEpoch <= this.audioEpoch)) return false;
    if (cue.state === 'stopped') return same ? this.interrupt(at, cue.requestId) : false;
    if (cue.state === 'ended') {
      if (!same) return false;
      this.transition(at, () => { this.closeAudio(); });
      return true;
    }
    if (!same && cue.state !== 'playing') return false;
    const elapsed = same ? at - prior.at : 0;
    const travel = same ? cue.position - prior.cue.position : 0;
    const moving = cue.state === 'playing';
    const jump = same && moving && (travel < -.06 || travel > Math.max(.24, elapsed * 2 + .10));
    const seeking = cue.state === 'seeking' || Boolean(same && (prior.seeking || jump));
    const observedRate = elapsed > .002 ? clamp(travel / elapsed, 0, 2) : prior?.rate ?? 1;
    const rate = moving && !seeking ? same && prior.cue.state === 'playing' ? observedRate : 1 : 0;
    const position = same ? moving && !seeking ? Math.max(prior.position, cue.position) : prior.position : cue.position;
    const choice = same ? prior.choice : this.intensity ? this.choose(cue.intent, at) : null;
    const clip = seeking ? null : same && prior.clip !== undefined ? prior.clip : moving ? planVoice(choice, cue) : undefined;
    let blinkReleaseAt = same ? prior.blinkReleaseAt : null;
    if (same && !moving && prior.cue.state === 'playing' && blinkReleaseAt === null
      && prior.clip && prior.clip.motion !== 'explain') {
      const lids = sampleWhiteDragonPerformance(prior.clip.motion, position - prior.clip.start + (prior.clip.window?.from ?? 0));
      if (lids.leftBlink > .015 || lids.rightBlink > .015) blinkReleaseAt = at;
    }
    const next: Clock = { cue: { ...cue }, at, position, rate, choice, clip, seeking, blinkReleaseAt };
    if (same && prior.seeking === seeking) {
      this.audio = next;
      return true;
    }
    this.transition(at, () => {
      if (!same) this.closeAudio();
      if (!same && cue.intent) this.questionAsked = cue.intent === 'question';
      if (cue.intent === 'explain' && this.intensity) this.explanation = 'audio';
      this.audioEpoch = cue.playbackEpoch;
      this.audio = next;
      if (!same && choice && this.gesture) this.gesture = null;
    });
    return true;
  }

  interrupt(at: number, requestId = this.requestId): boolean {
    if (!this.time(at) || (requestId !== null && requestId !== this.requestId)) return false;
    this.transition(at, () => {
      if (this.requestId) remember(this.retiredRequests, this.requestId);
      this.requestId = null;
      this.activity = 'listening';
      this.enteredAt = at;
      this.listeningUntil = at + .94;
      this.closeAudio();
      this.mood = null;
      this.gesture = null;
      this.greetingPreview = null;
      this.explanation = null;
      this.questionAsked = false;
      this.point = null;
    });
    return true;
  }

  preview(motion: WhiteDragonPerformanceAction, at: number, gain = 1): boolean {
    if (!this.time(at) || !this.intensity || !durations.has(motion) || !Number.isFinite(gain) || gain <= 0) return false;
    this.greetingPreview = null;
    if (this.gesture?.motion === motion && at < this.gesture.at + duration(motion)) return false;
    this.transition(at, () => {
      this.gesture = { motion, gain: clamp(gain), at };
      if (this.audio) this.audio = { ...this.audio, choice: null, clip: null };
    });
    return true;
  }

  previewGreeting(at: number): boolean {
    const preview = this.greetingPreview;
    if (preview && this.gesture === preview && at < preview.at + duration(preview.motion)) return false;
    if (!this.preview('listen', at)) return false;
    this.greetingPreview = this.gesture;
    return true;
  }

  sample(at: number, intensity = 1): Readonly<WhiteDragonPerformancePose> {
    if (!Number.isFinite(at) || at < 0) return neutral;
    at = Math.max(at, this.latest);
    this.latest = at;
    const gain = Number.isFinite(intensity) ? clamp(intensity) : 0;
    if (!gain) {
      this.intensity = 0;
      this.mood = null;
      this.gesture = null;
      this.greetingPreview = null;
      this.explanation = null;
      this.carry = null;
      if (this.audio) this.audio = { ...this.audio, choice: null, clip: null };
      return neutral;
    }
    if (gain !== this.intensity) this.transition(at, () => { this.intensity = gain; });
    this.advanceGreetingPreview(at);
    if (this.carry && at - this.carry.at >= .56) this.carry = null;
    return this.output(at);
  }

  private advanceGreetingPreview(at: number): void {
    const preview = this.greetingPreview;
    if (!preview) return;
    if (preview !== this.gesture || at >= preview.at + duration(preview.motion)) {
      this.greetingPreview = null;
    } else if (preview.motion === 'listen' && at >= preview.at + greetingHandoff && this.preview('greet', at)) {
      // The bow takes over just after the listening blink, before its separate nod.
      this.greetingPreview = this.gesture;
    }
  }

  private time(at: number): boolean {
    if (!Number.isFinite(at) || at < this.latest) return false;
    this.latest = at;
    return true;
  }

  private random(): number {
    let value = this.seed;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    this.seed = value >>> 0;
    return this.seed / 0x1_0000_0000;
  }

  private choose(value: unknown, at: number): Choice | null {
    if (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(intentMotion, value)
      || at - this.lastActionAt < .69) return null;
    const intent = value as WhiteDragonDialogueIntent;
    const repeated = intent === this.lastIntent && at - this.lastActionAt < 4;
    const draw = this.random();
    const distinct = intent === 'shy' || intent === 'listen' || intent === 'glance';
    if (intent !== 'explain' && this.lastIntent && draw < (repeated ? .44 : distinct ? 0 : .13)) return null;
    this.lastActionAt = at;
    this.lastIntent = intent;
    const motion = intent === 'question' && draw > .77 ? 'listen'
      : intent === 'happy' && repeated && draw > .73 ? 'warm' : intentMotion[intent];
    const gain = intentGain[intent] * (.88 + .12 * this.random()) * (repeated ? .87 : 1);
    return { motion, gain };
  }

  private closeAudio(): void {
    if (!this.audio) return;
    const { playbackEpoch, segmentId } = this.audio.cue;
    remember(this.pastAudio, `${playbackEpoch}:${segmentId}`);
    this.audio = null;
  }

  private target(at: number, playbackDelta = 0): WhiteDragonPerformancePose {
    const pose: WhiteDragonPerformancePose = { ...neutral, ...profiles[this.activity] };
    const age = Math.max(0, at - this.enteredAt);
    const breathPhase = at * 1.28 + .085 * Math.sin(at * .23);
    const breathDepth = (this.activity === 'idle' ? .066 : .043) * (1 + .08 * Math.sin(at * .17));
    pose.breath += (Math.sin(breathPhase) + .08 * Math.sin(2 * breathPhase)) * breathDepth;
    if (this.activity === 'idle' && this.getAction(at) === 'none' && !this.getEmotion(at)) {
      const settled = smooth(age / 1.8);
      const weightAge = age % 28;
      const weightSide = Math.floor(age / 28) % 2 ? -1 : 1;
      const weight = .034 * weightSide * smooth((weightAge - 4) / 2.8)
        * (1 - smooth((weightAge - 11) / 3.2));
      // The stance renderer keeps both soles fixed while the pelvis takes a
      // slight alternating load. Each free knee follows its supporting side.
      pose.hipShift += weight;
      pose.hipTurn += .28 * weight;
      pose.lean += .22 * weight;
      pose.nearKnee += Math.max(0, weight) * .16;
      pose.farKnee += Math.max(0, -weight) * .13;
      const tailAge = age % 23;
      const tailRelease = smooth((tailAge - 7) / 2) * (1 - smooth((tailAge - 12) / 2.5));
      pose.tail += .018 * Math.sin((tailAge - 7) * .9) * tailRelease;
      pose.wing += .012 * Math.sin(breathPhase - .34) * settled;
    }
    if (this.mood && at < this.mood.until + emotionRelease) {
      const gain = 1 - smooth((at - this.mood.until) / emotionRelease);
      const posture: Readonly<Partial<WhiteDragonPerformancePose>> = emotionPosture[this.mood.emotion];
      const beat: EmotionBeat = emotionBeats[this.mood.emotion];
      const age = Math.max(0, at - this.mood.at);
      // Eyes arrive first. The supporting leg takes the small load before
      // chest and shoulders open; wing and tail finish after the body.
      for (const channel of Object.keys(posture) as Channel[]) {
        const arrival = smooth((age - (emotionLag[channel] ?? 0)) / beat.rise);
        pose[channel] += (posture[channel] ?? 0) * arrival * gain;
      }
      const preparation = pulse(age, .12, .12, .22) * gain;
      for (const channel of Object.keys(beat.prepare) as Channel[]) {
        pose[channel] += (beat.prepare[channel] ?? 0) * preparation;
      }
      for (const channel of Object.keys(beat.accent) as Channel[]) {
        const peak = beat.peak + (emotionLag[channel] ?? 0) - .14;
        const accent = pulse(age, peak, .36, beat.release) * gain;
        pose[channel] += (beat.accent[channel] ?? 0) * accent;
      }
    }
    if (this.activity === 'thinking') {
      const look = smooth(age / .42) * (1 - .76 * smooth((age - 1.18) / 1.1));
      pose.gazeX -= .31 * look;
      pose.gazeY += .27 * look;
      pose.headYaw -= .12 * look;
    }
    if (this.point && ['idle', 'attention', 'listening'].includes(this.activity)) {
      const hold = 1 - smooth((at - this.point.at - 1.45) / .65);
      pose.gazeX += this.point.x * .58 * hold;
      pose.gazeY += this.point.y * .39 * hold;
      pose.headYaw += this.point.x * .22 * hold;
      pose.headRoll += this.point.x * .09 * hold;
    }
    if (this.explanation) {
      const gain = this.explanation === 'text' ? .67 : 1;
      pose.upperArm += .20 * gain;
      pose.forearm += .25 * gain;
      pose.wrist += .09 * gain;
      pose.turn += .12 * gain;
      pose.lean += .10 * gain;
      pose.hipShift += .09 * gain;
      pose.hipTurn += .045 * gain;
      pose.nearKnee += .045 * gain;
      pose.farKnee += .025 * gain;
    }
    const gesture = this.gesture;
    if (gesture && at >= gesture.at && at < gesture.at + duration(gesture.motion)) {
      if (gesture.motion === 'explain') emphasize(pose, (at - gesture.at) / explainDuration, .47, gesture.gain);
      else addGesture(pose, gesture.motion, at - gesture.at, gesture.gain);
    } else if (this.audio?.clip) {
      const { clip, position, rate, blinkReleaseAt } = this.audio;
      const seconds = position + playbackDelta * rate - clip.start;
      const eyelids = blinkReleaseAt === null ? 1 : 1 - smooth((at - blinkReleaseAt) / .15);
      if (seconds >= 0 && seconds < clip.length) addVoiceClip(pose, clip, seconds, eyelids);
    }
    for (const channel of channels) pose[channel] *= this.intensity;
    return constrainWhiteDragonPerformance(pose);
  }

  private output(at: number, playbackDelta = 0): WhiteDragonPerformancePose {
    const target = this.target(at, playbackDelta);
    if (!this.carry) return target;
    const age = at - this.carry.at;
    for (const channel of channels) {
      const seconds = carryDuration[channel];
      if (!seconds || age >= seconds) continue;
      const offset = this.carry.offset[channel] ?? 0, velocity = this.carry.velocity[channel] ?? 0;
      const t = Math.max(0, age) / seconds;
      // A second event in the same frame samples just before this carry began.
      // Extend its initial tangent so the previous motion keeps its velocity.
      target[channel] += age < 0 ? offset + age * velocity
        : (1 - t) ** 2 * ((1 + 2 * t) * offset + t * seconds * velocity);
    }
    return constrainWhiteDragonPerformance(target);
  }

  private transition(at: number, mutate: () => void): void {
    const step = 1 / 240;
    const current = this.output(at), previous = this.output(at - step, -step);
    mutate();
    const target = this.target(at), next = this.target(at + step, step);
    const offset: Partial<WhiteDragonPerformancePose> = {}, velocity: Partial<WhiteDragonPerformancePose> = {};
    for (const channel of channels) {
      if (!carryDuration[channel]) continue;
      offset[channel] = current[channel] - target[channel];
      velocity[channel] = clamp((current[channel] - previous[channel] - next[channel] + target[channel]) / step, -5, 5);
    }
    // Only the change of owner is damped. Authored motion keeps its original timing.
    this.carry = { at, offset, velocity };
  }
}
