/** Small, bounded pose offsets. This layer never owns the mouth or expression. */
export type CharacterMotionMode = 'natural' | 'quiet' | 'off';
export type CharacterActivity = 'idle' | 'listening' | 'thinking' | 'speaking';
export interface CharacterMotionProfile {
  mode: CharacterMotionMode;
  reducedMotion: boolean;
  focus: 'work' | 'rest' | 'off';
  activity: CharacterActivity;
}
export interface CharacterPose {
  angleX: number; angleY: number; angleZ: number;
  bodyX: number; eyeX: number; eyeY: number; breath: number;
}
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const smooth = (from: number, to: number, delta: number, seconds: number) => from + (to - from) * (1 - Math.exp(-delta / seconds));
const zeroPose = (): CharacterPose => ({ angleX: 0, angleY: 0, angleZ: 0, bodyX: 0, eyeX: 0, eyeY: 0, breath: 0 });

let profile: CharacterMotionProfile = { mode: 'natural', reducedMotion: false, focus: 'off', activity: 'idle' };
let previewRevision = 0;
export const companionMotionRuntime = {
  getProfile: () => profile,
  update(patch: Partial<CharacterMotionProfile>): void { profile = { ...profile, ...patch }; },
  preview(): void { previewRevision += 1; },
  getPreviewRevision: () => previewRevision,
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
  private tapAt = -100;
  private output = zeroPose();

  point(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.pointer = { x: clamp(x, -1, 1), y: clamp(y, -1, 1), until: this.time + 2.4 };
  }
  releasePointer(): void { this.pointer.until = 0; }
  tap(value: CharacterMotionProfile): boolean {
    if (!motionIntensity(value) || this.time - this.tapAt < 1.2) return false;
    this.tapAt = this.time; return true;
  }
  sample(deltaSeconds: number, value: CharacterMotionProfile): CharacterPose {
    const delta = Number.isFinite(deltaSeconds) ? clamp(deltaSeconds, 0, .1) : 0;
    this.time += delta;
    const intensity = motionIntensity(value);
    const pointerActive = this.pointer.until > this.time && intensity > 0;
    this.gaze.x = smooth(this.gaze.x, pointerActive ? this.pointer.x : 0, delta, .28);
    this.gaze.y = smooth(this.gaze.y, pointerActive ? this.pointer.y : 0, delta, .32);
    for (const key of ['listening', 'thinking', 'speaking'] as const) {
      this.weights[key] = smooth(this.weights[key], value.activity === key ? 1 : 0, delta, .4);
    }
    const t = this.time;
    const tapAge = t - this.tapAt;
    const nod = tapAge >= 0 && tapAge < .85 ? Math.sin(Math.PI * tapAge / .85) : 0;
    const { listening, thinking, speaking } = this.weights;
    const target: CharacterPose = {
      angleX: intensity * (1.05 * Math.sin(t * .57) + this.gaze.x * 3.4 + thinking * 1.2),
      angleY: intensity * (.55 * Math.sin(t * .82) + this.gaze.y * 2.6 - listening * .8 - nod * 2.8 + speaking * .65 * Math.sin(t * 2.2)),
      angleZ: intensity * (.7 * Math.sin(t * .43) + listening * 1.4 - thinking * 1.8 + nod * .45),
      bodyX: intensity * (.35 * Math.sin(t * .38) + this.gaze.x * .5),
      eyeX: intensity * (this.gaze.x * .42 + thinking * .07),
      eyeY: intensity * (this.gaze.y * .34 + thinking * .08),
      breath: intensity * (.23 + .15 * Math.sin(t * (2 * Math.PI / 4.8))),
    };
    // The motion has a fade-in/out of its own; mode/state switches never snap.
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
