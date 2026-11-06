import { solveDragonLimb, type DragonJointPoint, type DragonLimbSolution } from './white-dragon-articulation';

export const fullBodyPoseCases = [
  { id: 'F0', label: '原始自然站立' },
  { id: 'F1', label: '双腿自然微弯' },
  { id: 'F2', label: '左腿轻微前伸' },
  { id: 'F3', label: '右腿轻微前伸' },
  { id: 'F4', label: '左膝弯曲' },
  { id: 'F5', label: '右膝弯曲' },
  { id: 'F6', label: '双腿前后交错' },
  { id: 'F7', label: '双腿同时弯曲' },
  { id: 'F8', label: '空中收腿' },
  { id: 'F9', label: '落地缓冲' },
  { id: 'F10', label: '原始姿态恢复' },
] as const;

export type FullBodyPoseId = typeof fullBodyPoseCases[number]['id'];
export type FullBodySide = 'left' | 'right';
export type FullBodyMode = 'grounded' | 'walking' | 'airborne' | 'landing';
export type FullBodyFootContact = 'sole' | 'heel' | 'ball' | 'toe' | 'none';
export type FullBodyLegRegion = 'leg' | 'shoe';

export interface FullBodyLegRig {
  hip: DragonJointPoint;
  knee: DragonJointPoint;
  ankle: DragonJointPoint;
  heel: DragonJointPoint;
  ball: DragonJointPoint;
  toe: DragonJointPoint;
  bend: 1 | -1;
}

// Image-space sides in the cropped 903 × 1379 original, with the exposed
// front leg on image-left. Buried hips, the rear knee and the front heel
// are estimates for this isolated rig, not changes to the production rest rig.
export const fullBodyLegs: Readonly<Record<FullBodySide, FullBodyLegRig>> = {
  left: {
    hip: [378, 559], knee: [374, 853], ankle: [396, 1168],
    heel: [391, 1320], ball: [408, 1332], toe: [411, 1347], bend: 1,
  },
  right: {
    hip: [450, 562], knee: [472, 867], ankle: [476, 1218],
    heel: [508, 1256], ball: [454, 1287], toe: [441, 1293], bend: -1,
  },
};

export const fullBodyPelvisPivot: DragonJointPoint = [414, 550];
export const fullBodyGroundY = Math.max(fullBodyLegs.left.toe[1], fullBodyLegs.right.toe[1]);

export interface FullBodyLegPose extends DragonLimbSolution {
  ankle: DragonJointPoint;
  ankleTarget: DragonJointPoint;
  heel: DragonJointPoint;
  ball: DragonJointPoint;
  toe: DragonJointPoint;
  footRotation: number;
  contact: FullBodyFootContact;
  contactPoint: DragonJointPoint | null;
  contactTarget: DragonJointPoint | null;
  supporting: boolean;
  /** Lowest original sole landmark at this foot's authored projection depth. */
  supportY: number;
}

export interface FullBodyPose {
  id: FullBodyPoseId;
  mode: FullBodyMode;
  pelvis: DragonJointPoint;
  pelvisRotation: number;
  nearSide: FullBodySide;
  groundY: number;
  legs: Record<FullBodySide, FullBodyLegPose>;
}

interface FootTarget {
  shift: DragonJointPoint;
  /** Radians relative to this shoe's painted angle. */
  angle: number;
  contact: FullBodyFootContact;
}

interface PoseTargets {
  mode: FullBodyMode;
  pelvis: DragonJointPoint;
  pelvisRotation: number;
  nearSide?: FullBodySide;
  left?: FootTarget;
  right?: FootTarget;
}

const radians = (degrees: number) => degrees * Math.PI / 180;
const origin: DragonJointPoint = [0, 0];
const restFoot: FootTarget = { shift: origin, angle: 0, contact: 'sole' };
const restTargets: PoseTargets = { mode: 'grounded', pelvis: origin, pelvisRotation: 0 };
const foot = (x: number, y: number, angle: number, contact: FullBodyFootContact): FootTarget =>
  ({ shift: [x, y], angle: radians(angle), contact });

const targets: Readonly<Record<FullBodyPoseId, PoseTargets>> = {
  F0: restTargets,
  F1: { mode: 'grounded', pelvis: [0, 5], pelvisRotation: radians(-.25) },
  F2: { mode: 'walking', pelvis: [-6, 9], pelvisRotation: radians(-.85), left: foot(-28, 3, -4, 'toe') },
  F3: { mode: 'walking', pelvis: [7, 11], pelvisRotation: radians(.8), right: foot(25, 5, 6, 'heel') },
  F4: { mode: 'walking', pelvis: [5, 5], pelvisRotation: radians(.6), left: foot(-16, -28, -8, 'none') },
  F5: { mode: 'walking', pelvis: [-5, 6], pelvisRotation: radians(-.6), right: foot(18, -28, 9, 'none') },
  F6: { mode: 'walking', pelvis: [-2, 12], pelvisRotation: radians(-.6), nearSide: 'right',
    left: foot(54, -50, -3, 'none'), right: foot(-48, 7, 0, 'sole') },
  F7: { mode: 'grounded', pelvis: [2, 22], pelvisRotation: radians(.5) },
  F8: { mode: 'airborne', pelvis: [0, -31], pelvisRotation: radians(-1.2),
    left: foot(24, -88, -11, 'none'), right: foot(-17, -91, 13, 'none') },
  F9: { mode: 'landing', pelvis: [-2, 25], pelvisRotation: radians(.7),
    left: foot(-7, 0, -6, 'ball'), right: foot(9, 0, 8, 'heel') },
  F10: restTargets,
};

function add(a: DragonJointPoint, b: DragonJointPoint): DragonJointPoint {
  return [a[0] + b[0], a[1] + b[1]];
}

function rotatePoint(point: DragonJointPoint, from: DragonJointPoint, to: DragonJointPoint, angle: number): DragonJointPoint {
  const x = point[0] - from[0], y = point[1] - from[1], cosine = Math.cos(angle), sine = Math.sin(angle);
  return [to[0] + x * cosine - y * sine, to[1] + x * sine + y * cosine];
}

function poseLeg(side: FullBodySide, target: PoseTargets): FullBodyLegPose {
  const rig = fullBodyLegs[side], desiredFoot = target[side] ?? restFoot;
  const root = rotatePoint(rig.hip, fullBodyPelvisPivot, add(fullBodyPelvisPivot, target.pelvis), target.pelvisRotation);
  // Hold the selected contact point when rotating the high heel. A sole
  // contact retains the original shoe angle and uses the ball as its anchor.
  // The two feet retain their separate projected depths from the painting.
  const contact = desiredFoot.contact;
  const pivot = contact === 'none' ? rig.ankle : rig[contact === 'sole' ? 'ball' : contact];
  const placedPivot = add(pivot, desiredFoot.shift);
  const ankleTarget = rotatePoint(rig.ankle, pivot, placedPivot, desiredFoot.angle);
  const solved = target === restTargets
    ? { root: rig.hip, joint: rig.knee, end: rig.ankle, upperRotation: 0, lowerRotation: 0, reached: true }
    : solveDragonLimb({ root: rig.hip, joint: rig.knee, end: rig.ankle },
      { root, target: ankleTarget, bend: rig.bend });
  if (!solved?.reached) throw new Error('Unreachable full-body pose for ' + side);
  const placed = (point: DragonJointPoint) => rotatePoint(point, rig.ankle, solved.end, desiredFoot.angle);
  return {
    ...solved, ankle: solved.end, ankleTarget,
    heel: placed(rig.heel), ball: placed(rig.ball), toe: placed(rig.toe), footRotation: desiredFoot.angle,
    contact, contactPoint: contact === 'none' ? null : placed(pivot),
    contactTarget: contact === 'none' ? null : placedPivot, supporting: contact !== 'none',
    supportY: Math.max(rig.heel[1], rig.ball[1], rig.toe[1]) + (contact === 'none' ? 0 : desiredFoot.shift[1]),
  };
}

export function sampleFullBodyPose(id: FullBodyPoseId): FullBodyPose {
  const target = targets[id];
  return { id, mode: target.mode, pelvis: target.pelvis, pelvisRotation: target.pelvisRotation,
    nearSide: target.nearSide ?? 'left', groundY: fullBodyGroundY,
    legs: { left: poseLeg('left', target), right: poseLeg('right', target) } };
}

function projection(point: DragonJointPoint, center: DragonJointPoint, from: DragonJointPoint, to: DragonJointPoint): number {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  return ((point[0] - center[0]) * dx + (point[1] - center[1]) * dy) / Math.hypot(dx, dy);
}

function smooth(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

/** Angular skinning weights for mesh diagnostics. Foot art is rigid. */
export function fullBodyLegWeights(point: DragonJointPoint, side: FullBodySide,
  region: FullBodyLegRegion = 'leg'): { thigh: number; calf: number; foot: number } {
  if (region === 'shoe') return { thigh: 0, calf: 0, foot: 1 };
  const rig = fullBodyLegs[side];
  const lowerLength = Math.hypot(rig.ankle[0] - rig.knee[0], rig.ankle[1] - rig.knee[1]);
  const kneeBand = lowerLength * .30, ankleBand = lowerLength * .22;
  const knee = smooth((projection(point, rig.knee, rig.hip, rig.ankle) + kneeBand) / (2 * kneeBand));
  const ankle = smooth((projection(point, rig.ankle, rig.knee, rig.ankle) + ankleBand) / ankleBand);
  return { thigh: 1 - knee, calf: knee * (1 - ankle), foot: knee * ankle };
}

/** Bend continuously through the knee, then keep the painted shoe rigid. */
export function transformFullBodyLegPoint(point: DragonJointPoint, side: FullBodySide,
  pose: FullBodyLegPose, region: FullBodyLegRegion = 'leg'): DragonJointPoint {
  const rig = fullBodyLegs[side], weights = fullBodyLegWeights(point, side, region);
  if (weights.foot > 0) {
    return rotatePoint(point, rig.ankle, pose.ankle,
      pose.lowerRotation + (pose.footRotation - pose.lowerRotation) * weights.foot);
  }
  return rotatePoint(point, rig.knee, pose.joint,
    pose.upperRotation + (pose.lowerRotation - pose.upperRotation) * weights.calf);
}
