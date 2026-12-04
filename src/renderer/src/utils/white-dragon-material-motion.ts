type Point = readonly [x: number, y: number];

type MaterialPose = Partial<Record<
  'headPitch' | 'headYaw' | 'headRoll' | 'spineFlex' | 'headTilt' | 'headTurn' | 'bow'
  | 'lean' | 'shrug' | 'upperArm' | 'hipShift' | 'hipTurn' | 'tail' | 'breath', number>>;

export type WhiteDragonMaterialMotionSample = Readonly<{
  active: boolean;
  hair: Readonly<{ root: Point; mid: Point; tip: Point }>;
  sleeve: Readonly<{ root: Point; mid: Point; tip: Point }>;
  earring: Readonly<{ root: Point; angle: number }>;
  pendant: Readonly<{ root: Point; angle: number }>;
  waistChain: Readonly<{
    sag: number;
    point(t: number, start: Point, end: Point, length?: number): Point;
  }>;
  tail: Readonly<{ root: number; mid: number; tip: number }>;
}>;

const zero: Point = Object.freeze([0, 0]);
const clamp = (n: number, max: number) => Math.min(max, Math.max(-max, n));
const channel = (value: number | undefined) => typeof value === 'number' && Number.isFinite(value) ? clamp(value, 1) : 0;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const visible = (value: number, limit: number, deadZone: number) =>
  Math.sign(value) * Math.max(0, Math.min(limit + deadZone, Math.abs(value)) - deadZone) || 0;

/** Critically damped response, integrated exactly for a linearly moving input.
 * The result follows wall time even when the renderer samples at 30 instead of 60 Hz. */
function follower(omega: number) {
  let input = 0, output = 0, speed = 0;
  return (target: number, elapsed: number) => {
    if (elapsed === 0) {
      input = output = target;
      speed = 0;
      return output;
    }
    const inputSpeed = (target - input) / elapsed;
    const error = output - input + 2 * inputSpeed / omega;
    const errorSpeed = speed - inputSpeed;
    const slope = errorSpeed + omega * error;
    const decay = Math.exp(-omega * elapsed);
    output = target - 2 * inputSpeed / omega + (error + slope * elapsed) * decay;
    speed = inputSpeed + (errorSpeed - omega * slope * elapsed) * decay;
    input = target;
    return output;
  };
}

function localTrail(omega: number, gain: number, xLimit: number, yLimit: number) {
  const followX = follower(omega), followY = follower(omega);
  return (x: number, y: number, elapsed: number): Point => {
    const dx = visible(gain * (followX(x, elapsed) - x), xLimit, .03);
    const dy = visible(gain * (followY(y, elapsed) - y), yLimit, .03);
    return dx || dy ? [dx, dy] : zero;
  };
}

function arcLength(span: number, sag: number): number {
  if (!sag) return span;
  if (!span) return 2 * sag;
  const slope = 4 * sag;
  return (Math.hypot(span, slope) + span * span / slope * Math.asinh(slope / span)) / 2;
}

function fitSag(span: number, length: number): number {
  if (length <= span) return 0;
  let low = 0, high = length / 2;
  for (let step = 0; step < 20; step++) {
    const sag = (low + high) / 2;
    if (arcLength(span, sag) > length) high = sag;
    else low = sag;
  }
  return (low + high) / 2;
}

/** Positive sag is down from the line between the posed cloth attachments.
 * A supplied length constrains the projected chain. Its rest shape is already
 * painted, so a renderer can also use just the small signed sag correction. */
function waistChain(sag: number): WhiteDragonMaterialMotionSample['waistChain'] {
  let cachedSpan: number | undefined, cachedLength: number | undefined, fitted = 0;
  return {
    sag,
    point(t, start, end, length) {
      if (!(t > 0)) return start;
      if (t >= 1) return end;
      const dx = end[0] - start[0], dy = end[1] - start[1], span = Math.hypot(dx, dy);
      let drop = sag;
      if (length !== undefined && Number.isFinite(length) && length >= 0) {
        if (span !== cachedSpan || length !== cachedLength) {
          fitted = fitSag(span, length);
          cachedSpan = span;
          cachedLength = length;
        }
        drop = fitted;
      }
      const side = dx < 0 ? -1 : 1;
      const normalX = span ? -side * dy / span : 0, normalY = span ? side * dx / span : 1;
      const offset = 4 * t * (1 - t) * drop;
      return [mix(start[0], end[0], t) + offset * normalX, mix(start[1], end[1], t) + offset * normalY];
    },
  };
}

/** Rotate the metal around its own hanging point after its parent is posed. */
export function rotateWhiteDragonAdornment(point: Point, sourceAnchor: Point, posedAnchor: Point, radians: number): Point {
  const x = point[0] - sourceAnchor[0], y = point[1] - sourceAnchor[1];
  const cosine = Math.cos(radians), sine = Math.sin(radians);
  return [posedAnchor[0] + x * cosine - y * sine, posedAnchor[1] + x * sine + y * cosine];
}

const stillTrail = Object.freeze({ root: zero, mid: zero, tip: zero });
const stillMetal = Object.freeze({ root: zero, angle: 0 });
const stillTail = Object.freeze({ root: 0, mid: 0, tip: 0 });
const neutral: WhiteDragonMaterialMotionSample = Object.freeze({
  active: false, hair: stillTrail, sleeve: stillTrail, earring: stillMetal, pendant: stillMetal,
  waistChain: Object.freeze(waistChain(0)), tail: stillTail,
});

export function createWhiteDragonMaterialMotion() {
  const hairMid = localTrail(21, .51, 4.8, 3.1), hairTip = localTrail(12, .92, 10, 6.4);
  const sleeveMid = localTrail(15, .40, 6.4, 4.8), sleeveTip = localTrail(8, .68, 14, 10);
  const ear = follower(23), pendant = follower(9.5), chain = follower(12.5);
  const tailMid = follower(17), tailTip = follower(9.5);
  const tailMidDrift = follower(15), tailTipDrift = follower(8);
  let previous: number | undefined;
  let last = neutral;

  return {
    reset() {
      previous = undefined;
      last = neutral;
    },

    sample(pose: MaterialPose, atSeconds: number): WhiteDragonMaterialMotionSample {
      if (!Number.isFinite(atSeconds)
        || previous !== undefined && atSeconds >= previous && atSeconds - previous < .0001) return last;
      const elapsed = previous === undefined || atSeconds < previous ? 0 : atSeconds - previous;
      previous = atSeconds;

      const pitch = channel(pose.headPitch);
      const yaw = channel(pose.headYaw || pose.headTurn);
      const roll = channel(pose.headRoll || pose.headTilt);
      const spine = channel(pose.spineFlex || pose.bow);
      const lean = channel(pose.lean), shrug = channel(pose.shrug), upperArm = channel(pose.upperArm);
      const hip = channel(pose.hipShift), pelvisTurn = channel(pose.hipTurn);
      const breath = channel(pose.breath);
      // Small chest and weight changes drive the same delayed materials as
      // authored gestures. No separate wind oscillation moves their roots.
      const headTravel = 12 * yaw + 16 * roll + 3 * lean + 2 * hip;
      const headDrop = 11 * pitch + 8 * spine - 4.5 * breath;
      const sleeveTravel = 27 * upperArm + 7 * lean + 2 * pelvisTurn;
      const sleeveDrop = -17 * upperArm + 9 * spine - 4 * shrug - 6 * breath;
      const hair = { root: zero, mid: hairMid(headTravel, headDrop, elapsed), tip: hairTip(headTravel, headDrop, elapsed) };
      const sleeve = { root: zero, mid: sleeveMid(sleeveTravel, sleeveDrop, elapsed), tip: sleeveTip(sleeveTravel, sleeveDrop, elapsed) };
      const earAnchor = .20 * yaw + .34 * roll + .03 * lean - .055 * breath;
      const pendantAnchor = .44 * hip + .24 * pelvisTurn + .12 * spine - .07 * breath;
      const chainAnchor = 5.2 * hip + 4 * pelvisTurn + 2.8 * spine - 1.5 * breath;
      const earAngle = visible(earAnchor - ear(earAnchor, elapsed), .15, .0006);
      const pendantAngle = visible(pendantAnchor - pendant(pendantAnchor, elapsed), .23, .0007);
      const sag = visible(.52 * (chain(chainAnchor, elapsed) - chainAnchor), 2.6, .025);

      // The root is carried by the pelvis. Filter the authored motion once,
      // then add only the lag relative to the already inherited pelvis motion.
      const target = channel(pose.tail);
      const pelvisTravel = .28 * hip + .19 * pelvisTurn;
      const mid = visible(.54 * tailMid(target, elapsed) + .52 * (tailMidDrift(pelvisTravel, elapsed) - pelvisTravel), .72, .0015);
      const tip = visible(tailTip(target, elapsed) + .85 * (tailTipDrift(pelvisTravel, elapsed) - pelvisTravel), 1, .0015);
      const active = Boolean(hair.mid !== zero || hair.tip !== zero || sleeve.mid !== zero || sleeve.tip !== zero
        || earAngle || pendantAngle || sag || mid || tip);
      last = active ? {
        active, hair, sleeve, earring: { root: zero, angle: earAngle }, pendant: { root: zero, angle: pendantAngle },
        waistChain: waistChain(sag), tail: { root: 0, mid, tip },
      } : neutral;
      return last;
    },
  };
}
