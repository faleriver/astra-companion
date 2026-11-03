/** Small, bounded pose offsets. This layer never owns the mouth or expression. */
export type CharacterMotionMode = 'natural' | 'quiet' | 'off';
export type CharacterActivity = 'idle' | 'listening' | 'thinking' | 'speaking';
export type CharacterGesture = 'greet' | 'nod' | 'curious' | 'look-around';
export interface CharacterMotionProfile {
  mode: CharacterMotionMode;
  reducedMotion: boolean;
  focus: 'work' | 'rest' | 'off';
  activity: CharacterActivity;
  desktopIdleEligible?: boolean;
}
export interface CharacterPose {
  angleX: number; angleY: number; angleZ: number;
  bodyX: number; eyeX: number; eyeY: number; breath: number;
}
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const smooth = (from: number, to: number, delta: number, seconds: number) => from + (to - from) * (1 - Math.exp(-delta / seconds));
const zeroPose = (): CharacterPose => ({ angleX: 0, angleY: 0, angleZ: 0, bodyX: 0, eyeX: 0, eyeY: 0, breath: 0 });
const gestures = new Set<CharacterGesture>(['greet', 'nod', 'curious', 'look-around']);
type GestureFrame = readonly [number, Partial<CharacterPose>];
const gestureFrames: Record<CharacterGesture, readonly GestureFrame[]> = {
  nod: [[0, {}], [.28, {angleY:-3.3,angleZ:.35}], [.43, {angleY:-3.3,angleZ:.35}], [1.15, {}]],
  greet: [[0, {}], [.5, {angleX:3,angleY:-.8,angleZ:1.2,bodyX:.55}], [.9, {angleX:3,angleY:-.8,angleZ:1.2,bodyX:.55}],
    [1.3, {angleX:2,angleY:-2.5,angleZ:.7,bodyX:.4}], [1.55, {angleX:2,angleY:-2.5,angleZ:.7,bodyX:.4}], [2.35, {}]],
  curious: [[0, {}], [.65, {angleX:1.8,angleY:.7,angleZ:3.4,eyeY:.1}], [1.45, {angleX:1.8,angleY:.7,angleZ:3.4,eyeY:.1}], [2.45, {}]],
  'look-around': [[0, {}], [.65, {angleX:-4.1,angleY:.3,bodyX:-.55,eyeX:-.2}], [1, {angleX:-4.1,angleY:.3,bodyX:-.55,eyeX:-.2}],
    [1.65, {angleX:3.6,angleY:.1,bodyX:.55,eyeX:.2}], [2, {angleX:3.6,angleY:.1,bodyX:.55,eyeX:.2}], [2.85, {}]],
};
function gesturePose(kind: CharacterGesture, age: number): CharacterPose {
  const frames = gestureFrames[kind];
  if (age < 0 || age >= frames[frames.length - 1][0]) return zeroPose();
  const right = frames.findIndex(frame => frame[0] >= age);
  if (right <= 0) return zeroPose();
  const [fromTime, from] = frames[right - 1]; const [toTime, to] = frames[right];
  const progress = clamp((age - fromTime) / (toTime - fromTime), 0, 1);
  const eased = progress * progress * (3 - 2 * progress);
  const result = zeroPose();
  for (const key of Object.keys(result) as (keyof CharacterPose)[]) result[key] = (from[key] || 0) + ((to[key] || 0) - (from[key] || 0)) * eased;
  return result;
}

let profile: CharacterMotionProfile = { mode: 'natural', reducedMotion: false, focus: 'off', activity: 'idle', desktopIdleEligible: false };
let previewRevision = 0; let previewGesture: CharacterGesture = 'nod'; let cancelRevision = 0;
export const companionMotionRuntime = {
  getProfile: () => profile,
  update(patch: Partial<CharacterMotionProfile>): void { profile = { ...profile, ...patch }; },
  preview(gesture: CharacterGesture = 'nod'): void { if (gestures.has(gesture)) { previewGesture = gesture; previewRevision += 1; } },
  getPreviewRevision: () => previewRevision,
  getPreviewGesture: () => previewGesture,
  cancel(): void { cancelRevision += 1; },
  getCancelRevision: () => cancelRevision,
};

export function motionIntensity(value: CharacterMotionProfile): number {
  if (value.reducedMotion || value.mode === 'off') return 0;
  return (value.mode === 'quiet' ? .24 : 1) * (value.focus === 'work' ? .3 : 1);
}

export function characterActivity(value: { recording: boolean; audioPlaying: boolean; phase?: string; stopping?: boolean; interrupted?: boolean }): CharacterActivity {
  if (value.interrupted || value.stopping) return 'idle';
  if (value.recording) return 'listening';
  if (value.audioPlaying) return 'speaking';
  return ['submitted', 'queued', 'preparing', 'thinking', 'answering', 'waiting_tool'].includes(value.phase || '') ? 'thinking' : 'idle';
}

/** Each model has its own clock and pointer, so resizing cannot restart a pose. */
export class CompanionMotionController {
  private time = 0;
  private pointer = { x: 0, y: 0, until: 0 };
  private gaze = { x: 0, y: 0 };
  private weights = { listening: 0, thinking: 0, speaking: 0 };
  private lastManualAt = -100;
  private gesture: { kind: CharacterGesture; started: number; automatic: boolean } | null = null;
  private interacting = false;
  private nextAutomaticAt = 20;
  private automaticIndex = 0;
  private output = zeroPose();

  private postponeAutomatic(seconds = 45): void {
    this.nextAutomaticAt = Math.max(this.nextAutomaticAt, this.time + seconds);
    if (this.gesture?.automatic) this.gesture = null;
  }
  point(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.pointer = { x: clamp(x, -1, 1), y: clamp(y, -1, 1), until: this.time + 2.4 };
    this.postponeAutomatic();
  }
  releasePointer(): void { this.pointer.until = 0; this.postponeAutomatic(); }
  setInteraction(active: boolean): void {
    this.interacting = active;
    this.postponeAutomatic();
    if (active) this.gesture = null;
  }
  cancel(): void { this.gesture = null; this.postponeAutomatic(); }
  tap(value: CharacterMotionProfile): boolean { return this.play('nod', value); }
  play(kind: CharacterGesture, value: CharacterMotionProfile): boolean {
    if (!gestures.has(kind) || !motionIntensity(value) || this.interacting || this.time - this.lastManualAt < 1.2) return false;
    this.lastManualAt = this.time;
    this.gesture = { kind, started: this.time, automatic: false };
    this.nextAutomaticAt = this.time + 50;
    return true;
  }
  sample(deltaSeconds: number, value: CharacterMotionProfile): CharacterPose {
    const delta = Number.isFinite(deltaSeconds) ? clamp(deltaSeconds, 0, .1) : 0;
    this.time += delta;
    const intensity = motionIntensity(value);
    const automaticAllowed = value.desktopIdleEligible === true && value.mode === 'natural'
      && !value.reducedMotion && value.focus !== 'work' && value.activity === 'idle'
      && !this.interacting && this.pointer.until <= this.time;
    if (!intensity) this.gesture = null;
    if (!automaticAllowed) this.postponeAutomatic(value.desktopIdleEligible ? 45 : 20);
    if (this.gesture && this.time - this.gesture.started >= gestureFrames[this.gesture.kind].at(-1)![0]) this.gesture = null;
    if (automaticAllowed && !this.gesture && this.time >= this.nextAutomaticAt) {
      this.gesture = { kind: 'look-around', started: this.time, automatic: true };
      const intervals = [53, 67, 47, 61, 73];
      this.nextAutomaticAt = this.time + intervals[this.automaticIndex++ % intervals.length];
    }
    const pointerActive = this.pointer.until > this.time && intensity > 0;
    this.gaze.x = smooth(this.gaze.x, pointerActive ? this.pointer.x : 0, delta, .28);
    this.gaze.y = smooth(this.gaze.y, pointerActive ? this.pointer.y : 0, delta, .32);
    for (const key of ['listening', 'thinking', 'speaking'] as const) {
      this.weights[key] = smooth(this.weights[key], value.activity === key ? 1 : 0, delta, .4);
    }
    const t = this.time;
    const gesture = this.gesture ? gesturePose(this.gesture.kind, t - this.gesture.started) : zeroPose();
    const { listening, thinking, speaking } = this.weights;
    const target: CharacterPose = {
      angleX: intensity * clamp(1.05 * Math.sin(t * .57) + this.gaze.x * 3.4 + thinking * 1.2 + gesture.angleX, -8.2, 8.2),
      angleY: intensity * clamp(.55 * Math.sin(t * .82) + this.gaze.y * 2.6 - listening * .8 + speaking * .65 * Math.sin(t * 2.2) + gesture.angleY, -6.4, 6.4),
      angleZ: intensity * clamp(.7 * Math.sin(t * .43) + listening * 1.4 - thinking * 1.8 + gesture.angleZ, -5, 5),
      bodyX: intensity * clamp(.35 * Math.sin(t * .38) + this.gaze.x * .5 + gesture.bodyX, -1.5, 1.5),
      eyeX: intensity * clamp(this.gaze.x * .42 + thinking * .07 + gesture.eyeX, -.65, .65),
      eyeY: intensity * clamp(this.gaze.y * .34 + thinking * .08 + gesture.eyeY, -.5, .5),
      breath: intensity * (.23 + .15 * Math.sin(t * (2 * Math.PI / 4.8))),
    };
    // Mode, state, gesture and cancellation transitions share a short ease.
    for (const key of Object.keys(target) as (keyof CharacterPose)[]) {
      this.output[key] = smooth(this.output[key], target[key], delta, .16);
    }
    return { ...this.output };
  }
}

/** Keep the model's first-frame outfit/part defaults, without looping authored
 * head/body/prop animation underneath the companion's own subtle pose layer. */
export function neutralIdleMotion(buffer: ArrayBuffer): ArrayBuffer {
  const motion = JSON.parse(new TextDecoder().decode(buffer));
  if (!motion?.Meta || !Array.isArray(motion.Curves) || !Number.isFinite(motion.Meta.Duration) || motion.Meta.Duration <= 0) throw new Error('INVALID_IDLE_MOTION');
  const duration = motion.Meta.Duration;
  motion.Curves = motion.Curves.map((curve: { Segments: number[] }) => {
    const first = curve.Segments?.[1];
    if (!Number.isFinite(first)) throw new Error('INVALID_IDLE_PARAMETER');
    return { ...curve, Segments: [0, first, 0, duration, first] };
  });
  motion.Meta.TotalSegmentCount = motion.Curves.length;
  motion.Meta.TotalPointCount = motion.Curves.length * 2;
  motion.Meta.UserDataCount = 0; motion.Meta.TotalUserDataSize = 0; motion.UserData = [];
  return new TextEncoder().encode(JSON.stringify(motion)).buffer;
}
