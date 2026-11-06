import { whiteDragonLeftArmRig, whiteDragonRightArmRig, type DragonJointPoint,
  type DragonLimbPose, type DragonLimbSolution } from './white-dragon-articulation';

export type DragonArmSide = 'left' | 'right';
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => { const t = clamp(v); return t * t * t * (10 + t * (-15 + 6 * t)); };
const arms = {
  left: { rig: whiteDragonLeftArmRig, shoulder: [209, 183], rest: [190, 338], fold: [280, 273], sign: 1,
    controls: [[177, 322], [248, 280]], cuff: [82, 139] },
  right: { rig: whiteDragonRightArmRig, shoulder: [309, 174], rest: [330, 326], fold: [230, 260], sign: -1,
    controls: [[341, 310], [261, 265]], cuff: [308, 139] },
} as const;

function foldWeight(side: DragonArmSide, age: number, duration: number): number {
  const t = age / duration;
  const [enter, hold, leave, rest] = side === 'left' ? [.10, .44, .65, .97] : [.06, .40, .69, .99];
  return ease((t - enter) / (hold - enter)) * (1 - ease((t - leave) / (rest - leave)));
}
function bezier(from: number, c1: number, c2: number, to: number, t: number): number {
  const s = 1 - t; return s * s * s * from + 3 * s * s * t * c1 + 3 * s * t * t * c2 + t * t * t * to;
}

/** Both arms keep their complete painted anatomy throughout the action.
 * The near hand follows slightly later; fingers turn after the wrist starts
 * its arc. Rest wrists retain a gentle elbow bend instead of full extension.
 */
export function sampleDragonArmPose(side: DragonArmSide, age: number, duration = 4.8): DragonLimbPose & { weight: number } {
  const arm = arms[side];
  const safeAge = Number.isFinite(age) ? Math.max(0, age) : 0;
  const end = Number.isFinite(duration) && duration > .1 ? duration : 4.8;
  const weight = foldWeight(side, safeAge, end);
  const handWeight = foldWeight(side, Math.max(0, safeAge - .10), end)
    * (1 - ease((safeAge - end + .20) / .20));
  const target = [0, 1].map(axis => arm.rig.root[axis]
    + (bezier(arm.rest[axis], arm.controls[0][axis], arm.controls[1][axis], arm.fold[axis], weight)
      - arm.shoulder[axis]) / .42) as unknown as DragonJointPoint;
  return { target, bend: arm.sign, endRotation: arm.sign * (.46 - 1.26 * handWeight), weight };
}

/** The separate chiffon hangs from its cuff, not from the wrist or elbow.
 * Anchor follows the upper arm; fabric roll stays close to gravity and trails.
 */
export function dragonSleeveAttachment(side: DragonArmSide, solved: DragonLimbSolution,
  age: number, weight: number): { anchor: DragonJointPoint; rotation: number } {
  const arm = arms[side];
  const dx = arm.cuff[0] - arm.rig.root[0], dy = arm.cuff[1] - arm.rig.root[1];
  const cosine = Math.cos(solved.upperRotation), sine = Math.sin(solved.upperRotation);
  return { anchor: [solved.root[0] + cosine * dx - sine * dy, solved.root[1] + sine * dx + cosine * dy],
    rotation: arm.sign * (.025 + .045 * clamp(weight)) + .018 * Math.sin(age * 1.7 - .5) * Math.sin(Math.PI * clamp(weight)) };
}

export const whiteDragonArmAtlas = {
  left: { rect: [140, 0, 390, 540], shoulder: [209, 183], scale: .42 },
  right: { rect: [724, 0, 390, 540], shoulder: [309, 174], scale: .42 },
  leftSleeve: { rect: [180, 544, 275, 710], anchor: [155, 26], scale: .58 },
  rightSleeve: { rect: [810, 544, 275, 710], anchor: [108, 26], scale: .58 },
} as const;
