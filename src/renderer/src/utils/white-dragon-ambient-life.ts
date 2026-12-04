import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';

export type WhiteDragonAmbientInput = {
  at: number;
  intensity: number;
  idle: boolean;
  acting: boolean;
  owned: boolean;
  dragging: boolean;
  work: boolean;
  reducedMotion: boolean;
};

export type WhiteDragonAmbientSample = Readonly<{
  pose: Readonly<Partial<WhiteDragonPerformancePose>>;
  blink: number;
  tapActive: boolean;
  pointerActive: boolean;
}>;

const clamp = (value: number, limit = 1) => Math.max(-limit, Math.min(limit, value));
const unit = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (t: number) => {
  const u = unit(t);
  return u * u * (3 - 2 * u);
};

/** Frame-rate independent critically damped spring follower. */
function spring(omega: number) {
  let value = 0;
  let velocity = 0;
  return {
    step(target: number, dt: number): number {
      if (!(dt > 0)) return value;
      const step = Math.min(dt, .1);
      const offset = value - target;
      const decay = Math.exp(-omega * step);
      const slope = velocity + omega * offset;
      value = target + (offset + slope * step) * decay;
      velocity = (velocity - omega * slope * step) * decay;
      if (Math.abs(value - target) < 1e-5 && Math.abs(velocity) < 1e-5) {
        value = target;
        velocity = 0;
      }
      return value;
    },
    reset(): void {
      value = 0;
      velocity = 0;
    },
    get current(): number {
      return value;
    },
  };
}

/** Occasional soft secondary blink shortly after a primary blink cycle. */
function doubleBlinkAt(at: number): number {
  const period = 27.4;
  const age = ((at % period) + period) % period - 13.06;
  if (age < 0 || age >= .22) return 0;
  if (age < .065) return smooth(age / .065);
  if (age < .10) return 1;
  return 1 - smooth((age - .10) / .12);
}

/**
 * Continuous 60 FPS Live2D-style ambient life, silky 3-layer pointer tracking
 * (eyes -> head -> subtle torso follow), and charming tap reaction.
 * Composed additively over the base controller pose within safe zero-seam bounds.
 */
export function createWhiteDragonAmbientLife() {
  const eyeX = spring(16.5);
  const eyeY = spring(16.5);
  const headX = spring(7.8);
  const headY = spring(7.8);
  const bodyX = spring(4.2);
  const bodyY = spring(4.2);
  const idlePresence = spring(3.6);
  const ambientWeight = spring(4.5);

  let pointer: { x: number; y: number } | null = null;
  let tapStartedAt = -Infinity;
  let tapSide = 1;
  let previousAt: number | null = null;

  return {
    setPointer(x: number, y: number): void {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      pointer = { x: clamp(x), y: clamp(y) };
    },

    clearPointer(): void {
      pointer = null;
    },

    tap(at: number): void {
      if (!Number.isFinite(at)) return;
      tapStartedAt = at;
      tapSide = -tapSide;
    },

    reset(): void {
      pointer = null;
      tapStartedAt = -Infinity;
      previousAt = null;
      eyeX.reset();
      eyeY.reset();
      headX.reset();
      headY.reset();
      bodyX.reset();
      bodyY.reset();
      idlePresence.reset();
      ambientWeight.reset();
    },

    sample(input: WhiteDragonAmbientInput): WhiteDragonAmbientSample {
      const { at, intensity, idle, acting, owned, dragging, work, reducedMotion } = input;
      if (!Number.isFinite(at) || reducedMotion || !(intensity > 0)) {
        previousAt = Number.isFinite(at) ? at : previousAt;
        return { pose: {}, blink: 0, tapActive: false, pointerActive: false };
      }
      const dt = previousAt === null || at < previousAt ? 0 : Math.min(.1, at - previousAt);
      previousAt = at;

      const allowPointer = Boolean(pointer && !dragging && !owned && !work);
      const pointerGain = acting ? .22 : 1;
      const targetX = allowPointer && pointer ? pointer.x * pointerGain : 0;
      const targetY = allowPointer && pointer ? pointer.y * pointerGain : 0;

      const ex = eyeX.step(targetX, dt);
      const ey = eyeY.step(targetY, dt);
      const hx = headX.step(targetX, dt);
      const hy = headY.step(targetY, dt);
      const bx = bodyX.step(targetX, dt);
      const by = bodyY.step(targetY, dt);

      const workScale = work ? .42 : 1;
      const aliveTarget = owned ? .22 : acting ? .36 : 1;
      const liveScale = ambientWeight.step(aliveTarget * workScale, dt) * clamp(intensity);
      const restScale = idlePresence.step(idle && !acting && !owned && !dragging ? workScale : 0, dt) * clamp(intensity);

      // Organic breathing rhythm (~4.2s): gentle dual-harmonic chest expansion + lagged wings + lazy 3-segment tail sway.
      const breathPhase = at * 1.48 + .11 * Math.sin(at * .27);
      const inhale = Math.sin(breathPhase) + .16 * Math.sin(2 * breathPhase - .45);
      const breath = inhale * .125 * liveScale;
      const wing = (Math.sin(breathPhase - .46) * .095 + Math.sin(at * .56 + .9) * .022) * liveScale;
      const tail = (Math.sin(at * .78 + .4) * .145 + Math.sin(at * 1.43 + 1.9) * .055) * liveScale;

      // Whisper-light floating head & torso micro-sway during calm idle so hair/sleeves/pendant stay softly alive.
      // Keep idle headYaw at 0 (used on pointer/tap) so calm idle stays 100% on the fast GPU warp path at 60 FPS.
      const microRoll = (Math.sin(at * .84 + .3) * .048 + Math.sin(at * .51 + 2.1) * .020) * restScale;
      const microPitch = -Math.sin(breathPhase - .35) * .038 * restScale;
      const microLean = Math.sin(at * .62 + .8) * .028 * restScale;
      const microTurn = Math.sin(at * .43 + 1.4) * .032 * restScale;
      const microShrug = Math.max(0, inhale) * .032 * liveScale;

      // Positive y is screen-up; positive headPitch lowers chin, so invert y for headPitch.
      const followScale = clamp(intensity);
      let gazeX = ex * .64 * followScale;
      let gazeY = ey * .44 * followScale;
      let headYaw = hx * .36 * followScale;
      let headPitch = microPitch - hy * .28 * followScale;
      let headRoll = microRoll + (hx * .14 - hx * hy * .035) * followScale;
      let lean = microLean + bx * .095 * followScale;
      let turn = microTurn + bx * .085 * followScale;
      let hipShift = bx * .042 * followScale;
      let shrug = microShrug + by * .035 * followScale;
      let blush = 0;
      let leftBlink = 0;
      let rightBlink = 0;
      let tailTotal = tail;
      let wingTotal = wing;

      // Charming ~1.35s click/tap reaction: soft delighted tilt + blush + happy tail wag + wing flutter.
      const tapAge = at - tapStartedAt;
      const tapActive = !owned && !dragging && tapAge >= 0 && tapAge < 1.38;
      if (tapActive) {
        const env = smooth(tapAge / .16) * (1 - smooth((tapAge - .55) / .82)) * followScale;
        const nod = smooth(tapAge / .14) * (1 - smooth((tapAge - .24) / .34))
          - .35 * smooth((tapAge - .28) / .18) * (1 - smooth((tapAge - .62) / .48));
        const happyLid = smooth(tapAge / .14) * (1 - smooth((tapAge - .42) / .52)) * .22 * followScale;
        headRoll += tapSide * .24 * env;
        headPitch += .17 * nod * followScale;
        headYaw += tapSide * .12 * env;
        lean += tapSide * .07 * env;
        wingTotal += .25 * Math.sin(Math.min(1, tapAge / .95) * Math.PI) * (1 + .25 * Math.sin(tapAge * 12)) * env;
        tailTotal += .32 * Math.sin(tapAge * 9.2) * env;
        blush += .42 * smooth(tapAge / .22) * (1 - smooth((tapAge - .72) / .66)) * followScale;
        leftBlink = Math.max(leftBlink, happyLid);
        rightBlink = Math.max(rightBlink, happyLid);
        gazeY += .14 * env;
      }

      const pointerActive = Math.hypot(ex, ey) > .01 || Math.hypot(hx, hy) > .01 || Math.hypot(bx, by) > .01;
      const blink = idle && !acting && !owned && !work ? doubleBlinkAt(at) : 0;

      const pose: Partial<WhiteDragonPerformancePose> = {
        breath,
        wing: wingTotal,
        tail: tailTotal,
        gazeX,
        gazeY,
        headYaw,
        headPitch,
        headRoll,
        lean,
        turn,
        hipShift,
        shrug,
        blush,
        leftBlink,
        rightBlink,
      };

      return { pose, blink, tapActive, pointerActive };
    },
  };
}
