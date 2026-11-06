import { coordinatedFrontLiftOff as frontLiftOff, coordinatedLegPath } from './white-dragon-coordinated-leg-path';
import { fullBodyLegs, fullBodyLegWeights, sampleFullBodyPose, type FullBodyLegPose,
  type FullBodyLegRegion, type FullBodyPose, type FullBodySide } from './white-dragon-full-body-poses';
import type { DragonJointPoint as Point } from './white-dragon-articulation';

type XYZ = readonly [number, number, number];
export type CoordinatedLegPose = FullBodyPose & { transfer: number; lift: number; kneeForwardPx: number };

const neutral = sampleFullBodyPose('F0');
const first = coordinatedLegPath[0];
const deg = Math.PI / 180;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const angle = (a: Point, b: Point) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const coordinatedPelvisPivot: Point = [414, 555];
const rearKnee: Point = [Math.round(first[9][0]), Math.round(first[9][1])];
const source = { left: fullBodyLegs.left, right: { ...fullBodyLegs.right, knee: rearKnee } };

function relativePoint(base: Point, initial: XYZ, a: XYZ, b: XYZ, t: number): Point {
  return [base[0] + mix(a[0] - initial[0], b[0] - initial[0], t),
    base[1] + mix(a[1] - initial[1], b[1] - initial[1], t)];
}

function rotate(point: Point, from: Point, to: Point, radians: number): Point {
  const x = point[0] - from[0], y = point[1] - from[1], c = Math.cos(radians), s = Math.sin(radians);
  return [to[0] + x * c - y * s, to[1] + x * s + y * c];
}

function projectedLeg(side: FullBodySide, root: Point, joint: Point, ankle: Point,
  footRotation: number, supporting: boolean): FullBodyLegPose {
  const rest = source[side];
  const shoe = (point: Point) => rotate(point, rest.ankle, ankle, footRotation);
  return {
    root, joint, end: ankle, ankle, ankleTarget: ankle, reached: true,
    upperRotation: angle(root, joint) - angle(rest.hip, rest.knee),
    lowerRotation: angle(joint, ankle) - angle(rest.knee, rest.ankle),
    footRotation, heel: shoe(rest.heel), ball: shoe(rest.ball), toe: shoe(rest.toe),
    supporting, contact: supporting ? 'sole' : 'none',
    contactPoint: supporting ? rest.ball : null, contactTarget: supporting ? rest.ball : null,
    supportY: neutral.legs[side].supportY,
  };
}

/** Sample the actual 3D projection. A shortening in the picture plane is
 * foreshortening; solving it again at full image-plane lengths would force
 * the knee to move sideways. */
export function sampleCoordinatedLegBend(amount: number): CoordinatedLegPose {
  const t = Number.isFinite(amount) ? clamp(amount) : 0;
  const last = coordinatedLegPath.length - 1;
  const i = Math.min(last - 1, Math.floor(t * last));
  const a = coordinatedLegPath[i], b = coordinatedLegPath[i + 1], u = t * last - i;
  const transfer = mix(a[0], b[0], u);
  const supporting = t <= frontLiftOff;
  const footAmount = a[1] === 0 && b[1] > 0
    ? clamp((t - frontLiftOff) / ((i + 1) / last - frontLiftOff)) : u;
  const lift = supporting ? 0 : mix(a[1], b[1], footAmount);
  const left = source.left, right = source.right;
  const near = projectedLeg('left',
    relativePoint(left.hip, first[4], a[4], b[4], u),
    relativePoint(left.knee, first[5], a[5], b[5], u),
    supporting ? left.ankle : relativePoint(left.ankle, first[6], a[6], b[6], footAmount),
    supporting ? 0 : mix(a[7], b[7], footAmount) * deg, supporting);
  const far = projectedLeg('right',
    relativePoint(right.hip, first[8], a[8], b[8], u),
    relativePoint(right.knee, first[9], a[9], b[9], u),
    right.ankle, 0, true);
  return {
    ...neutral, id: t === 0 ? 'F0' : 'F4', mode: supporting ? 'grounded' : 'walking',
    pelvis: relativePoint([0, 0], first[2], a[2], b[2], u), pelvisRotation: mix(a[3], b[3], u) * deg,
    transfer, lift, kneeForwardPx: Math.max(0, first[5][2] - mix(a[5][2], b[5][2], u)),
    legs: { left: near, right: far },
  };
}

// Preserve cross-section widths while allowing each limb's image-plane
// length to shorten. Both maps meet at the same knee; the shoe and calf
// meet at the same ankle. The shoe has its own projected roll and stays rigid.
function segmentPoint(point: Point, joint: Point, posed: Point, axis: number, turn: number, scale: number): Point {
  const x = point[0] - joint[0], y = point[1] - joint[1];
  const c = Math.cos(axis), s = Math.sin(axis);
  const along = (x * c + y * s) * scale, across = -x * s + y * c;
  const dc = Math.cos(axis + turn), ds = Math.sin(axis + turn);
  return [posed[0] + along * dc - across * ds, posed[1] + along * ds + across * dc];
}

export function createCoordinatedLegTransform(side: FullBodySide, pose: FullBodyLegPose,
  region: FullBodyLegRegion = 'leg'): (point: Point) => Point {
  const rest = source[side];
  const shoe = (point: Point) => rotate(point, rest.ankle, pose.ankle, pose.footRotation);
  if (region === 'shoe') return shoe;
  const upperAxis = angle(rest.hip, rest.knee), lowerAxis = angle(rest.knee, rest.ankle);
  const upperScale = distance(pose.root, pose.joint) / distance(rest.hip, rest.knee);
  const lowerScale = distance(pose.joint, pose.ankle) / distance(rest.knee, rest.ankle);
  return (point: Point) => {
    const weights = fullBodyLegWeights(point, side);
    if (weights.foot >= 1) return shoe(point);
    const lower = segmentPoint(point, rest.ankle, pose.ankle, lowerAxis, pose.lowerRotation, lowerScale);
    if (weights.foot > 0) {
      const foot = shoe(point);
      return [mix(lower[0], foot[0], weights.foot), mix(lower[1], foot[1], weights.foot)];
    }
    const upper = segmentPoint(point, rest.knee, pose.joint, upperAxis, pose.upperRotation, upperScale);
    return [mix(lower[0], upper[0], weights.thigh), mix(lower[1], upper[1], weights.thigh)];
  };
}
