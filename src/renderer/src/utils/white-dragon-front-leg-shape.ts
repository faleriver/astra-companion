import { solveDragonLimb, type DragonJointPoint as Point } from './white-dragon-articulation';
import { fullBodyLegs, fullBodyLegWeights, fullBodyPelvisPivot, sampleFullBodyPose, transformFullBodyLegPoint,
  type FullBodyLegPose, type FullBodyLegRegion, type FullBodyPose, type FullBodySide } from './white-dragon-full-body-poses';

const original = sampleFullBodyPose('F0');
const fullBend = sampleFullBodyPose('F4');
const front = fullBodyLegs.left;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixPoint = (a: Point, b: Point, t: number): Point => [mix(a[0], b[0], t), mix(a[1], b[1], t)];
const unit = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
const ease = (value: number) => value * value * (3 - 2 * value);

function rotatePoint([x, y]: Point, [sx, sy]: Point, [dx, dy]: Point, radians: number): Point {
  const c = Math.cos(radians), s = Math.sin(radians);
  return [dx + (x - sx) * c - (y - sy) * s, dy + (x - sx) * s + (y - sy) * c];
}

/** Interpolate authored targets in the painting plane, then solve each limb. */
export function sampleFrontLegBend(amount: number): FullBodyPose {
  const t = unit(amount);
  if (t === 0) return sampleFullBodyPose('F0');
  if (t === 1) return sampleFullBodyPose('F4');
  const pelvis = mixPoint(original.pelvis, fullBend.pelvis, t);
  const pelvisRotation = mix(original.pelvisRotation, fullBend.pelvisRotation, t);
  const posedPivot: Point = [fullBodyPelvisPivot[0] + pelvis[0], fullBodyPelvisPivot[1] + pelvis[1]];
  function legAt(side: FullBodySide): FullBodyLegPose {
    const rig = fullBodyLegs[side], start = original.legs[side], finish = fullBend.legs[side];
    const root = rotatePoint(rig.hip, fullBodyPelvisPivot, posedPivot, pelvisRotation);
    const ankleTarget = mixPoint(start.ankleTarget, finish.ankleTarget, t);
    const solved = solveDragonLimb({ root: rig.hip, joint: rig.knee, end: rig.ankle }, { root, target: ankleTarget, bend: rig.bend });
    if (!solved?.reached) throw new Error('FRONT_LEG_PATH_UNREACHABLE');
    const footRotation = mix(start.footRotation, finish.footRotation, t);
    const shoePoint = (point: Point) => rotatePoint(point, rig.ankle, solved.end, footRotation);
    return { ...solved, ankle: solved.end, ankleTarget, footRotation,
      heel: shoePoint(rig.heel), ball: shoePoint(rig.ball), toe: shoePoint(rig.toe), contact: finish.contact,
      contactPoint: finish.supporting ? shoePoint(rig.ball) : null, contactTarget: finish.contactTarget,
      supporting: finish.supporting, supportY: start.supportY };
  }
  return { ...fullBend, pelvis, pelvisRotation, legs: { left: legAt('left'), right: legAt('right') } };
}

/** Symmetric eased path with no change in velocity at F0 or the F4 apex. */
export function sampleFrontLegCycle(progress: number) {
  const t = unit(progress);
  const amount = ease(t <= .5 ? t * 2 : (1 - t) * 2);
  return { amount, pose: sampleFrontLegBend(amount) };
}

/** Flexion angle between the actual posed femur and shin, independent of clip ID. */
export function frontLegFlexionDegrees({ root, joint, ankle }: FullBodyLegPose): number {
  const ax = joint[0] - root[0], ay = joint[1] - root[1];
  const bx = ankle[0] - joint[0], by = ankle[1] - joint[1];
  return Math.atan2(Math.abs(ax * by - ay * bx), ax * bx + ay * by) * 180 / Math.PI;
}

// A compact editable post-skin profile. Stations are rest pixels along the
// hip→ankle axis from the knee. Each pair is the outer/inner edge displacement
// in pixels toward image-right, along the normal of that posed skin section.
// Zero endpoints keep the thigh jewelry and the calf-to-ankle join unchanged.
export const frontLegCorrectionStations = [-64, -37, -3, 27, 50, 76, 109, 135] as const;
export const frontLegCorrectionKeys = [
  { flexion: frontLegFlexionDegrees(original.legs.left),
    outline: [[0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]] },
  { flexion: frontLegFlexionDegrees(sampleFrontLegBend(.5).legs.left),
    outline: [[0, 0], [.55, .15], [1.35, .45], [1.04, .38], [.61, .25], [.72, .17], [.15, .06], [0, 0]] },
  { flexion: frontLegFlexionDegrees(fullBend.legs.left),
    outline: [[0, 0], [1.14, .31], [2.68, .93], [2.08, .76], [1.25, .49], [1.48, .32], [.29, .12], [0, 0]] },
] as const;

export function frontLegCorrectionWeight(pose: FullBodyLegPose): number {
  const start = frontLegCorrectionKeys[0].flexion, end = frontLegCorrectionKeys[2].flexion;
  return unit((frontLegFlexionDegrees(pose) - start) / (end - start));
}

const length = Math.hypot(front.ankle[0] - front.hip[0], front.ankle[1] - front.hip[1]);
const axis: Point = [(front.ankle[0] - front.hip[0]) / length, (front.ankle[1] - front.hip[1]) / length];

/** Apply the bounded outline correction after ordinary angular skinning. */
export function transformFrontLegPoint(point: Point, pose: FullBodyLegPose, region: FullBodyLegRegion = 'leg'): Point {
  const posed = transformFullBodyLegPoint(point, 'left', pose, region);
  if (region === 'shoe') return posed;
  const dx = point[0] - front.knee[0], dy = point[1] - front.knee[1];
  const station = dx * axis[0] + dy * axis[1];
  const [rest, middle, peak] = frontLegCorrectionKeys;
  const flexion = frontLegFlexionDegrees(pose);
  const row = frontLegCorrectionStations.findIndex(boundary => station < boundary);
  if (row <= 0 || flexion <= rest.flexion) return posed;
  const transverse = dx * axis[1] - dy * axis[0];
  const edge = transverse < 0 ? 0 : 1;
  const across = ease(unit(Math.abs(transverse) / 34));
  const stationMix = ease(unit((station - frontLegCorrectionStations[row - 1]) /
    (frontLegCorrectionStations[row] - frontLegCorrectionStations[row - 1])));
  const [a, b] = flexion <= middle.flexion ? [rest, middle] : [middle, peak];
  const angleMix = ease(unit((flexion - a.flexion) / (b.flexion - a.flexion)));
  const displacement = across * mix(mix(a.outline[row - 1][edge], a.outline[row][edge], stationMix),
    mix(b.outline[row - 1][edge], b.outline[row][edge], stationMix), angleMix);
  const angle = mix(pose.upperRotation, pose.lowerRotation, fullBodyLegWeights(point, 'left').calf);
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  return [posed[0] + displacement * (axis[1] * cosine + axis[0] * sine),
    posed[1] + displacement * (axis[1] * sine - axis[0] * cosine)];
}
