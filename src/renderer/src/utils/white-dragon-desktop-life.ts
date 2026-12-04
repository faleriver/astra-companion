import type { PetRoamState } from '../../../shared/astra';
import { sampleDragonGroundedGait, sampleDragonWalkTravel } from './white-dragon-gait';
import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';

export type WhiteDragonLifePhase = 'idle' | 'look' | 'turn' | 'await-walk' | 'walk' | 'settle'
  | 'curious' | 'sit' | 'lean' | 'work' | 'task-finished' | 'drag';
export type WhiteDragonLifeEvent = {
  type: 'explore' | 'retreat' | 'task-finished' | 'sit' | 'lean';
  id: string;
  /** Monotonic renderer time, in seconds. */
  at: number;
  direction?: 'left' | 'right';
};
export type WhiteDragonLifeRequest = {
  type: 'roam' | 'retreat' | 'task-finished' | 'sit' | 'lean' | 'stop-roam';
  id: string;
  direction?: 'left' | 'right';
};
export type WhiteDragonLifeFoot = {
  /** CSS-pixel ankle offsets. Negative y is above the registered ground. */
  x: number; y: number; phase: number; supporting: boolean;
  /** Travel plus x, for grounding diagnostics; excludes the window's origin. */
  worldX: number;
};
export type WhiteDragonLifeTravel = {
  runId: number; direction: 'left' | 'right'; elapsed: number; duration: number;
  distance: number; totalDistance: number; speed: number; strideLength: number;
  activity: number; settling: boolean;
  near: WhiteDragonLifeFoot; far: WhiteDragonLifeFoot;
  /** Matching input for an existing grounded-walk renderer. The explicit feet
   * above additionally describe interrupted stopping; they are authoritative. */
  walk: { elapsed: number; duration: number; distance: number; direction: 'left' | 'right' };
};
export type WhiteDragonLifeInput = {
  at: number;
  roam?: PetRoamState | null;
  /** Seconds, e.g. DesktopRoamingSnapshot.receivedAt / 1000. */
  roamReceivedAt?: number;
  renderHeight?: number;
  pointer?: { x: number; y: number } | null;
  clickId?: string | number | null;
  dragging?: boolean;
  work?: boolean;
  /** Speaking, manual action, delivery playback, open chat, hidden window, etc. */
  blocked?: boolean;
  reducedMotion?: boolean;
  enabled?: boolean;
  /** Off by default, so the old idle scheduler can be disabled before opting in. */
  automatic?: boolean;
  /** Only actual supported artwork poses may be advertised here. */
  restKinds?: readonly ('sit' | 'lean')[];
  /** Actual existing flight height, in CSS pixels; this descriptor never moves art. */
  flightHeight?: number;
};
export type WhiteDragonLifeSample = {
  phase: WhiteDragonLifePhase;
  /** Small additive acting offsets, not a substitute for the feet in travel. */
  pose: Partial<WhiteDragonPerformancePose>;
  travel?: WhiteDragonLifeTravel;
  /** An event to consume once. This class never performs native/window actions. */
  request?: WhiteDragonLifeRequest;
  shadow: { opacity: number; widthScale: number; offsetX: number; offsetY: number; grounded: boolean };
  active: boolean;
};

const clamp = (n: number, low = 0, high = 1) => Math.max(low, Math.min(high, n));
const ease = (n: number) => { const t = clamp(n); return t * t * t * (10 + t * (-15 + 6 * t)); };
const pulse = (age: number, start: number, rise: number, hold: number, fall: number) =>
  ease((age - start) / rise) * (1 - ease((age - start - rise - hold) / fall));
type Channel = keyof WhiteDragonPerformancePose;
const channels = ['gazeX', 'gazeY', 'headYaw', 'headPitch', 'headRoll', 'lean', 'turn', 'hipShift',
  'hipTurn', 'nearKnee', 'farKnee', 'nearAnkle', 'farAnkle', 'spineFlex', 'shrug', 'wing', 'tail', 'breath'] as const;
type Scene = { type: WhiteDragonLifeEvent['type']; id: string; at: number; direction: 'left' | 'right';
  requested: boolean; requestedAt?: number; runId?: number };
type NativeRun = {
  runId: number; direction: 'left' | 'right'; duration: number; total: number; stride: number;
  elapsed: number; progress: number; receivedAt: number; moving: boolean;
  distance: number; stopAt?: number; stoppedFeet?: { near: WhiteDragonLifeFoot; far: WhiteDragonLifeFoot };
  complete: boolean;
};

/** Bounded renderer-only choreography. Native travel remains the source of
 * truth; no clock-only walking oscillator, screen capture, global hooks or API.
 * Feed the explicit travel feet into the grounded renderer. Adding pose alone
 * to a sliding bitmap does not implement a grounded walk.
 */
export class WhiteDragonDesktopLife {
  private lastAt: number | null = null;
  private scene: Scene | null = null;
  private native: NativeRun | null = null;
  private lastNativeRun = -1;
  private seen: Partial<Record<WhiteDragonLifeEvent['type'], string>> = {};
  private queued: WhiteDragonLifeRequest | undefined;
  private position: Partial<Record<Channel, number>> = {};
  private velocity: Partial<Record<Channel, number>> = {};
  private pointer: { x: number; y: number; at: number } | null = null;
  private clicked: string | number | null = null;
  private clickAt = -Infinity;
  private landedAt = -Infinity;
  private wasDragging = false;
  private wasWork = false;
  private workPending = false;
  private inhibited = false;
  private nextAutomatic = Infinity;
  private automaticIndex = 0;
  private stopRequestedFor = -1;
  private hiddenNativeRun = -1;
  private last: WhiteDragonLifeSample = {
    phase: 'idle', pose: {}, shadow: { opacity: .16, widthScale: 1, offsetX: 0, offsetY: 0, grounded: true }, active: false,
  };
  private readonly random: () => number;

  constructor({ random = Math.random }: { random?: () => number } = {}) { this.random = random; }

  run(event: WhiteDragonLifeEvent): boolean {
    if (!event || !['explore', 'retreat', 'task-finished', 'sit', 'lean'].includes(event.type)
      || typeof event.id !== 'string' || !event.id || event.id.length > 160 || !Number.isFinite(event.at)
      || event.at < (this.lastAt ?? event.at) || this.seen[event.type] === event.id
      || event.direction !== undefined && event.direction !== 'left' && event.direction !== 'right') return false;
    this.seen[event.type] = event.id;
    this.scene = { ...event, direction: event.direction ?? (this.automaticIndex % 2 ? 'right' : 'left'), requested: false };
    return true;
  }

  /** Explicit cancellation does not leave an old scene waiting to resume. */
  cancel(): void {
    this.scene = null;
    this.queued = undefined;
    this.pointer = null;
    this.clickAt = this.landedAt = -Infinity;
  }

  private shadow(input: WhiteDragonLifeInput) {
    const lift = Number.isFinite(input.flightHeight) ? Math.max(0, input.flightHeight!) : 0;
    return { opacity: input.dragging ? .065 : .16 / (1 + lift / 48),
      widthScale: input.dragging ? .78 : 1 - .20 * ease(lift / 130),
      offsetX: 0, offsetY: 0, grounded: !input.dragging && lift <= .5 };
  }

  private nativeInput(input: WhiteDragonLifeInput): void {
    const value = input.roam;
    if (!value || !Number.isSafeInteger(value.runId) || value.runId < 0 || value.runId < this.lastNativeRun
      || ![value.durationMs, value.elapsedMs, value.distancePx, value.progress].every(Number.isFinite)
      || value.durationMs <= 0 || value.distancePx <= 0 || value.elapsedMs < 0
      || value.progress < 0 || value.progress > 1 || typeof value.moving !== 'boolean'
      || value.direction !== 'left' && value.direction !== 'right') return;
    const receivedAt = Number.isFinite(input.roamReceivedAt) ? Math.min(input.at, input.roamReceivedAt!) : input.at;
    if (!this.native || value.runId > this.lastNativeRun) {
      this.lastNativeRun = value.runId;
      const renderedHeight = Number.isFinite(input.renderHeight) ? Math.max(1, input.renderHeight!) : 450;
      const desiredStride = clamp(renderedHeight * .125, 36, 72);
      // End on the initial phase of both ankles, even when the native path is
      // not an integer multiple of the usual stride. Short walks take one cycle.
      const cycles = Math.max(1, Math.round(value.distancePx / desiredStride));
      this.native = { runId: value.runId, direction: value.direction, duration: value.durationMs / 1000,
        total: value.distancePx, stride: value.distancePx / cycles, elapsed: value.elapsedMs / 1000,
        progress: value.progress, receivedAt, moving: value.moving,
        distance: value.progress * value.distancePx, complete: value.reason === 'complete' };
      if (value.moving) {
        this.scene = { type: this.scene?.type === 'retreat' ? 'retreat' : 'explore',
          id: `native:${value.runId}`, at: input.at, direction: value.direction, requested: true, runId: value.runId };
      }
    } else if (value.elapsedMs / 1000 < this.native.elapsed || value.progress < this.native.progress - 1e-7) {
      return;
    } else if (this.native.moving && (value.elapsedMs / 1000 !== this.native.elapsed
      || value.progress !== this.native.progress || !value.moving)) {
      this.native.elapsed = clamp(value.elapsedMs / 1000, 0, this.native.duration);
      this.native.progress = value.progress;
      this.native.receivedAt = receivedAt;
      this.native.moving = value.moving;
      this.native.complete = value.reason === 'complete';
    }
    const run = this.native;
    if (run && !run.moving && run.stopAt === undefined) {
      // Capture exact feet at native stop. If braking completed, both offsets
      // already equal zero; otherwise recover one foot at a time in place.
      const travel = this.travelAt(input.at, false);
      run.stopAt = input.at;
      if (travel) run.stoppedFeet = { near: travel.near, far: travel.far };
      this.scene = { type: 'explore', id: `settle:${run.runId}`, at: input.at - 1.18,
        direction: run.direction, requested: true, runId: run.runId };
    }
  }

  private travelAt(at: number, settle = true): WhiteDragonLifeTravel | undefined {
    const run = this.native;
    if (!run) return;
    if (!run.moving && run.stopAt !== undefined && at - run.stopAt > .78) return;
    const elapsed = clamp(run.elapsed + (run.moving ? Math.max(0, at - run.receivedAt) : 0), 0, run.duration);
    const trajectory = sampleDragonWalkTravel(elapsed, run.duration, run.total);
    const anchor = sampleDragonWalkTravel(run.elapsed, run.duration, run.total);
    const distance = clamp(run.progress * run.total + trajectory.distance - anchor.distance, 0, run.total);
    run.distance = distance;
    const direction = run.direction === 'left' ? -1 : 1;
    const foot = (phaseOffset: number): WhiteDragonLifeFoot => {
      const gait = sampleDragonGroundedGait({ distance, strideLength: run.stride, phaseOffset,
        liftHeight: Math.min(12, run.stride * .12), liftScale: trajectory.activity });
      const x = gait.x * direction;
      return { ...gait, x, worldX: distance * direction + x };
    };
    let near = foot(.31), far = foot(.81);
    if (settle && run.stopAt !== undefined && run.stoppedFeet) {
      const age = at - run.stopAt;
      const first = run.stoppedFeet.near.supporting ? 'far' : 'near';
      const recover = (name: 'near' | 'far'): WhiteDragonLifeFoot => {
        const original = run.stoppedFeet![name];
        const start = name === first ? 0 : .34;
        const u = clamp((age - start) / .34), mix = ease(u);
        const needsStep = !run.complete && Math.abs(original.x) + Math.abs(original.y) > .01;
        const x = original.x * (1 - mix);
        const y = original.y * (1 - mix) - (needsStep ? 4.5 * Math.sin(Math.PI * u) ** 2 : 0);
        return { x, y, phase: original.phase, supporting: !needsStep || (u <= 0 ? original.supporting : u >= 1),
          worldX: distance * direction + x };
      };
      near = recover('near'); far = recover('far');
    }
    return { runId: run.runId, direction: run.direction, elapsed, duration: run.duration, distance,
      totalDistance: run.total, speed: run.moving ? trajectory.speed : 0, strideLength: run.stride,
      activity: run.moving ? trajectory.activity : 0, settling: !run.moving, near, far,
      walk: { elapsed, duration: run.duration, distance: run.total, direction: run.direction } };
  }

  private smoothPose(target: Partial<WhiteDragonPerformancePose>, dt: number): Partial<WhiteDragonPerformancePose> {
    const pose: Partial<WhiteDragonPerformancePose> = {};
    const omega = 19, decay = Math.exp(-omega * dt);
    for (const channel of channels) {
      const wanted = clamp(target[channel] ?? 0, -.28, .28);
      const x = this.position[channel] ?? 0, v = this.velocity[channel] ?? 0;
      const c = v + omega * (x - wanted);
      const next = wanted + (x - wanted + c * dt) * decay;
      this.velocity[channel] = (v - omega * c * dt) * decay;
      this.position[channel] = next;
      if (Math.abs(next) > .0001) pose[channel] = next;
    }
    return pose;
  }

  sample(input: WhiteDragonLifeInput): WhiteDragonLifeSample {
    if (!Number.isFinite(input.at) || this.lastAt !== null && input.at < this.lastAt) {
      return this.last.request ? { ...this.last, request: undefined } : this.last;
    }
    const first = this.lastAt === null, gap = first ? 0 : input.at - this.lastAt!;
    const dt = first ? 0 : Math.min(.25, gap);
    this.lastAt = input.at;
    const shadow = this.shadow(input);
    this.nativeInput(input);
    const inhibited = input.enabled === false || !!input.blocked || !!input.reducedMotion || !!input.dragging;
    const workStarted = !!input.work && !this.wasWork;
    if (workStarted) this.workPending = input.roam?.kind !== 'retreat';
    if (input.roam?.moving && input.roam.kind === 'retreat') this.workPending = false;
    if (!input.work) this.workPending = false;
    this.wasWork = !!input.work;
    if (input.clickId !== undefined && input.clickId !== null && input.clickId !== this.clicked) {
      this.clicked = input.clickId;
      if (!inhibited && !input.work) this.clickAt = input.at;
    }
    if (inhibited) {
      if (this.native) this.hiddenNativeRun = this.native.runId;
      this.cancel();
      this.position = {}; this.velocity = {};
      this.wasDragging = !!input.dragging;
      this.inhibited = true;
      this.nextAutomatic = Infinity;
      const request = this.native?.moving && this.stopRequestedFor !== this.native.runId
        ? { type: 'stop-roam' as const, id: `stop:${this.native.runId}` } : undefined;
      if (request) this.stopRequestedFor = this.native!.runId;
      return this.last = { phase: input.dragging ? 'drag' : input.work ? 'work' : 'idle', pose: {}, request, shadow, active: false };
    }
    if (this.wasDragging) this.landedAt = input.at;
    this.wasDragging = false;
    if (this.inhibited || gap > 1.5) {
      this.cancel();
      // A drag release is a new event, not a replay of the interrupted scene.
      if (this.inhibited && this.last.phase === 'drag') this.landedAt = input.at;
      this.inhibited = false;
      this.nextAutomatic = Infinity;
    }
    if (this.workPending && this.native?.moving && this.stopRequestedFor !== this.native.runId) {
      this.stopRequestedFor = this.native.runId;
      this.queued = { type: 'stop-roam', id: `stop:${this.native.runId}` };
    }
    if (this.workPending && !this.native?.moving) {
      this.cancel();
      this.scene = { type: 'retreat', id: `work:${input.at}`, at: input.at, direction: 'right', requested: false };
      this.workPending = false;
    }
    if (input.work && this.scene?.type !== 'retreat') this.scene = null;
    if (input.automatic && !input.work && !this.scene && !this.native?.moving) {
      if (this.nextAutomatic === Infinity) this.nextAutomatic = input.at + 38 + clamp(this.random()) * 28;
      if (input.at >= this.nextAutomatic) {
        const rest = input.restKinds?.length && this.automaticIndex % 4 === 3
          ? input.restKinds[this.automaticIndex % input.restKinds.length] : undefined;
        this.automaticIndex++;
        this.scene = { type: rest || 'explore', id: `auto:${this.automaticIndex}`, at: input.at,
          direction: this.automaticIndex % 2 ? 'left' : 'right', requested: false };
        this.nextAutomatic = Infinity;
      }
    } else if (!input.automatic || input.work) this.nextAutomatic = Infinity;

    const target: Partial<WhiteDragonPerformancePose> = {};
    const add = (channel: Channel, value: number) => { target[channel] = (target[channel] ?? 0) + value; };
    let phase: WhiteDragonLifePhase = input.work ? 'work' : 'idle';
    const travel = this.native?.runId === this.hiddenNativeRun ? undefined : this.travelAt(input.at);
    if (travel && this.native?.moving) {
      phase = 'walk';
      const sign = travel.direction === 'left' ? -1 : 1;
      const cycle = travel.distance / travel.strideLength * Math.PI * 2;
      const moving = travel.activity;
      add('gazeX', sign * .16 * moving);
      add('headYaw', sign * .085 * moving);
      add('turn', sign * .045 * moving);
      add('hipShift', Math.sin(cycle) * .025 * moving);
      add('hipTurn', Math.sin(cycle + .35) * .018 * moving);
      add('lean', .014 * moving);
      add('wing', -.06 * moving);
      add('tail', -sign * .022 * moving);
      // Eyes/head return toward the desktop before arrival; wings stay tucked
      // until native braking and their own following material motion settle.
      const edge = ease((travel.elapsed / travel.duration - .82) / .14) * moving;
      add('gazeX', -sign * .26 * edge);
      add('headYaw', -sign * .13 * edge);
    } else if (travel?.settling) phase = 'settle';

    const scene = this.scene;
    if (scene && phase !== 'walk') {
      const age = input.at - scene.at, sign = scene.direction === 'left' ? -1 : 1;
      if (scene.type === 'explore' || scene.type === 'retreat') {
        if (!scene.requested) {
          phase = age < .52 ? 'look' : age < 1.18 ? 'turn' : 'await-walk';
          add('gazeX', sign * .22 * ease(age / .40));
          add('headYaw', sign * .12 * ease((age - .32) / .62));
          add('turn', sign * .06 * ease((age - .56) / .52));
          add('hipTurn', sign * .035 * ease((age - .66) / .48));
          add('wing', -.045 * ease((age - .62) / .48));
          if (age >= 1.18) {
            scene.requested = true;
            scene.requestedAt = input.at;
            this.queued = { type: scene.type === 'retreat' ? 'retreat' : 'roam', id: scene.id, direction: scene.direction };
          }
        } else if (!this.native?.moving) {
          const hasNativeStop = scene.runId === this.native?.runId && this.native?.stopAt !== undefined;
          const waitAge = input.at - (scene.requestedAt ?? scene.at + 1.18);
          const stopAge = hasNativeStop ? input.at - this.native!.stopAt! : waitAge - 1.4;
          if (!hasNativeStop && waitAge < 1.4) {
            phase = 'await-walk';
            add('gazeX', sign * .22); add('headYaw', sign * .12); add('turn', sign * .06); add('wing', -.045);
          } else if (stopAge < .76) {
            phase = 'settle';
            add('nearKnee', .022 * pulse(stopAge, .02, .16, .03, .39));
            add('farKnee', .012 * pulse(stopAge, .06, .16, .03, .37));
            add('spineFlex', .018 * pulse(stopAge, .05, .15, .02, .38));
            add('wing', -.035 * (1 - ease(stopAge / .65)));
          } else if (stopAge < 2.5 && !input.work) {
            phase = 'curious';
            const p = pulse(stopAge, .76, .38, .40, .76);
            add('gazeX', -sign * .15 * p); add('gazeY', .055 * p);
            add('headRoll', -sign * .07 * p); add('headYaw', -sign * .055 * p);
            add('lean', .022 * p); add('tail', sign * .025 * p);
          } else this.scene = null;
        }
      } else if (scene.type === 'task-finished') {
        phase = 'task-finished';
        const p = pulse(age, 0, .26, .14, .68);
        add('gazeY', .09 * p); add('headPitch', -.055 * p); add('shrug', .025 * p);
        add('breath', .035 * p); add('tail', .025 * pulse(age, .18, .28, .04, .65));
        if (!scene.requested) { scene.requested = true; this.queued = { type: 'task-finished', id: scene.id }; }
        if (age > 1.35) this.scene = null;
      } else {
        // This is an artwork request, never an ersatz crouch made by squashing
        // or translating the standing image. Root supplies the actual rest pose.
        phase = scene.type;
        if (!scene.requested) { scene.requested = true; this.queued = { type: scene.type, id: scene.id }; }
        if (age > 8) this.scene = null;
      }
    }

    const point = input.pointer;
    if (point && Number.isFinite(point.x) && Number.isFinite(point.y) && Math.abs(point.x) <= 1.6 && Math.abs(point.y) <= 1.6) {
      if (!this.pointer || Math.hypot(point.x - this.pointer.x, point.y - this.pointer.y) > .16) {
        this.pointer = { x: clamp(point.x, -1, 1), y: clamp(point.y, -1, 1), at: input.at };
      }
      if (!input.work && !travel && !this.scene) {
        const age = input.at - this.pointer.at;
        const p = pulse(age, .44, .40, .65, .90);
        add('gazeX', this.pointer.x * .16 * p); add('gazeY', this.pointer.y * .10 * p);
        add('headYaw', this.pointer.x * .055 * p); add('headRoll', this.pointer.x * .025 * p);
      }
    } else this.pointer = null;
    if (!input.work) {
      const click = pulse(input.at - this.clickAt, 0, .14, .02, .46);
      add('headPitch', .07 * click); add('gazeY', .045 * click); add('shrug', .018 * click);
      const land = input.at - this.landedAt;
      add('nearKnee', .046 * pulse(land, .01, .12, .02, .42));
      add('farKnee', .028 * pulse(land, .035, .13, .02, .40));
      add('spineFlex', .026 * pulse(land, .04, .14, .01, .40));
      add('headPitch', .025 * pulse(land, .09, .14, .01, .40));
      add('wing', -.035 * pulse(land, .05, .15, .01, .43));
      add('tail', -.022 * pulse(land, .13, .16, .01, .42));
    }
    const pose = this.smoothPose(target, dt);
    const request = this.queued;
    this.queued = undefined;
    return this.last = { phase, pose, travel, request, shadow,
      active: Boolean(travel || this.scene || Object.keys(pose).length) };
  }
}
