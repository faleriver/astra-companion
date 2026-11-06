import {
  solveDragonLimb,
  type DragonJointPoint,
  type DragonLimbRig,
  type DragonLimbSolution,
} from './white-dragon-articulation';

export const armTorsoPoseCases = [
  { id: 'rest', label: '原画垂臂' },
  { id: 'raise30', label: '单侧抬臂 30°' },
  { id: 'raise45', label: '单侧抬臂 45°' },
  { id: 'raise60', label: '单侧抬臂 60°' },
  { id: 'bend', label: '手臂自然弯曲' },
  { id: 'fold', label: '双臂抱胸' },
  { id: 'fold-hold', label: '抱臂保持' },
  { id: 'return', label: '恢复垂臂' },
] as const;

export const armTorsoSupplementalPoseCases = [
  { id: 'wrist', label: '手腕旋转' },
  { id: 'fold-mid', label: '抱臂中途' },
] as const;

export type ArmTorsoPoseId = (typeof armTorsoPoseCases | typeof armTorsoSupplementalPoseCases)[number]['id'];
export type ArmTorsoSide = 'left' | 'right';
type SleeveAnchor = 'shoulder' | 'upper' | 'cuff';

interface ArmTorsoLandmarks {
  shoulder: DragonJointPoint;
  elbow: DragonJointPoint;
  wrist: DragonJointPoint;
  palm: DragonJointPoint;
  sleeveAnchors: Readonly<Record<SleeveAnchor, DragonJointPoint>>;
}

export type ArmTorsoLandmarkArt = Readonly<Record<ArmTorsoSide, ArmTorsoLandmarks>>;

interface SleeveAnchorTransform {
  source: DragonJointPoint;
  destination: DragonJointPoint;
  rotation: number;
  hemFalloff?: number;
}

export type ArmTorsoSleeveAnchors = Readonly<Record<SleeveAnchor, SleeveAnchorTransform>>;

export interface ArmTorsoArmPose extends DragonLimbSolution {
  wristTarget: DragonJointPoint;
  handRotation: number;
  sleeveAnchors: ArmTorsoSleeveAnchors;
}

interface ArmTorsoContact {
  otherSide: ArmTorsoSide;
  point: DragonJointPoint;
  palm: DragonJointPoint;
}

export interface ArmTorsoPose {
  id: ArmTorsoPoseId;
  left: ArmTorsoArmPose;
  right: ArmTorsoArmPose;
  nearSide: ArmTorsoSide | null;
  contacts: Partial<Record<ArmTorsoSide, ArmTorsoContact>>;
}

interface ArmTarget {
  wristTarget: DragonJointPoint;
  root?: DragonJointPoint;
  bend?: 1 | -1;
  handRotation: number;
}

const radians = (degrees: number) => degrees * Math.PI / 180;
const direction = (origin: DragonJointPoint, target: DragonJointPoint) =>
  Math.atan2(target[1] - origin[1], target[0] - origin[0]);
const angleDelta = (delta: number) => Math.atan2(Math.sin(delta), Math.cos(delta));

export function placeArmTorsoPoint(point: DragonJointPoint, sourcePivot: DragonJointPoint,
  destinationPivot: DragonJointPoint, rotation: number): DragonJointPoint {
  const x = point[0] - sourcePivot[0];
  const y = point[1] - sourcePivot[1];
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  return [destinationPivot[0] + x * cosine - y * sine, destinationPivot[1] + x * sine + y * cosine];
}

/** Shoulder, upper arm and cuff each control one cloth anchor in source-image pixels. */
export function deformArmTorsoSleevePoint(point: DragonJointPoint,
  anchors: ArmTorsoSleeveAnchors): DragonJointPoint {
  const cuffDx = anchors.cuff.destination[0] - anchors.cuff.source[0];
  const cuffDy = anchors.cuff.destination[1] - anchors.cuff.source[1];
  const travelScale = Math.max(45, Math.hypot(cuffDx, cuffDy));
  const travelAxisX = cuffDx / travelScale;
  const travelAxisY = cuffDy / travelScale;
  const alongTravelScale = .4;
  let x = 0;
  let y = 0;
  let totalWeight = 0;
  for (const anchor of Object.values(anchors)) {
    const dx = point[0] - anchor.source[0];
    const dy = point[1] - anchor.source[1];
    const squaredDistance = dx * dx + dy * dy;
    if (squaredDistance < 1e-12) return anchor.destination;
    // A longer blend along the cuff's travel spreads compression across the cloth.
    const alongTravel = dx * travelAxisX + dy * travelAxisY;
    const weightDistance = Math.sqrt(squaredDistance - (1 - alongTravelScale ** 2) * alongTravel ** 2);
    const weight = 1 / weightDistance;
    // The distant hem travels with the anchors but keeps most of its painted drape.
    const hemDistance = Math.max(0, Math.sqrt(squaredDistance) - 140) / (anchor.hemFalloff ?? 120);
    const rotation = anchor.rotation / (1 + hemDistance * hemDistance);
    const moved = placeArmTorsoPoint(point, anchor.source, anchor.destination, rotation);
    x += moved[0] * weight;
    y += moved[1] * weight;
    totalWeight += weight;
  }
  return [x / totalWeight, y / totalWeight];
}

function solveArm(arm: ArmTorsoLandmarks, target: ArmTarget, cuffHemFalloff?: number): ArmTorsoArmPose {
  const rig: DragonLimbRig = { root: arm.shoulder, joint: arm.elbow, end: arm.wrist };
  const solved = solveDragonLimb(rig, {
    target: target.wristTarget,
    root: target.root,
    bend: target.bend,
  });
  if (!solved?.reached) throw new Error('Unreachable arm-torso pose');

  // Keep the exact painted landmarks when sampling an unmoved arm, including the wrist-only case.
  const { root, joint, end, upperRotation, lowerRotation } = target.wristTarget === arm.wrist
    ? { root: rig.root, joint: rig.joint, end: rig.end, upperRotation: 0, lowerRotation: 0 }
    : solved;
  const { shoulder, upper, cuff } = arm.sleeveAnchors;
  return {
    root, joint, end, upperRotation, lowerRotation, reached: solved.reached,
    wristTarget: target.wristTarget,
    handRotation: target.handRotation,
    sleeveAnchors: {
      shoulder: {
        source: shoulder,
        destination: placeArmTorsoPoint(shoulder, arm.shoulder, root, 0),
        rotation: 0,
      },
      upper: {
        source: upper,
        destination: placeArmTorsoPoint(upper, arm.shoulder, root, upperRotation),
        rotation: upperRotation * .35,
      },
      cuff: {
        source: cuff,
        destination: placeArmTorsoPoint(cuff, arm.wrist, end, lowerRotation),
        rotation: lowerRotation * .22,
        hemFalloff: cuffHemFalloff,
      },
    },
  };
}

function rotatedTarget(arm: ArmTorsoLandmarks, upper: number, lower: number, hand: number): ArmTarget {
  const elbow = placeArmTorsoPoint(arm.elbow, arm.shoulder, arm.shoulder, radians(upper));
  return {
    wristTarget: placeArmTorsoPoint(arm.wrist, arm.elbow, elbow, radians(lower)),
    handRotation: radians(hand),
  };
}

/** The visible palm meets the opposite arm at a painted point on its upper sleeve. */
function placePalm(arm: ArmTorsoLandmarks, pose: ArmTorsoArmPose, otherSide: ArmTorsoSide,
  point: DragonJointPoint): ArmTorsoContact {
  pose.handRotation = angleDelta(direction(pose.end, point) - direction(arm.wrist, arm.palm));
  return {
    otherSide,
    point,
    palm: placeArmTorsoPoint(arm.palm, arm.wrist, pose.end, pose.handRotation),
  };
}

/** One source-space sample per visual acceptance case. All arm lengths come from the painted rest rig. */
export function sampleArmTorsoPose(id: ArmTorsoPoseId, art: ArmTorsoLandmarkArt): ArmTorsoPose {
  let leftTarget: ArmTarget = { wristTarget: art.left.wrist, handRotation: 0 };
  let rightTarget: ArmTarget = { wristTarget: art.right.wrist, handRotation: 0 };
  switch (id) {
    case 'raise30':
      rightTarget = rotatedTarget(art.right, -30, -30, -30);
      break;
    case 'raise45':
      rightTarget = rotatedTarget(art.right, -45, -75, -85);
      break;
    case 'raise60':
      rightTarget = rotatedTarget(art.right, -60, -105, -102);
      break;
    case 'bend':
      rightTarget = rotatedTarget(art.right, 0, -50, -50);
      break;
    case 'wrist':
      rightTarget.handRotation = radians(-33);
      break;
    case 'fold':
    case 'fold-hold':
      // Wrists are calibrated against the opposite upper sleeve in this folded configuration.
      leftTarget = { root: [370, 293], wristTarget: [476.27, 444], bend: 1, handRotation: 0 };
      rightTarget = { root: [504, 304], wristTarget: [437.02, 437], bend: -1, handRotation: 0 };
      break;
    case 'fold-mid':
      leftTarget = { root: [367, 292], wristTarget: [385, 430], bend: 1, handRotation: radians(47) };
      rightTarget = { root: [507, 302], wristTarget: [502, 515], bend: -1, handRotation: radians(119) };
      break;
    case 'rest':
    case 'return':
      break;
  }

  // Let the hem settle on the hold while preserving all three attachments and the palm contact patch.
  const hemFalloff = id === 'fold-hold' ? 85 : undefined;
  const left = solveArm(art.left, leftTarget, hemFalloff);
  const right = solveArm(art.right, rightTarget, hemFalloff);
  const folded = id === 'fold' || id === 'fold-hold';
  const contacts = folded ? {
    left: placePalm(art.left, left, 'right', deformArmTorsoSleevePoint([552, 451], right.sleeveAnchors)),
    right: placePalm(art.right, right, 'left', deformArmTorsoSleevePoint([337, 416], left.sleeveAnchors)),
  } : {};
  return { id, left, right, nearSide: folded || id === 'fold-mid' ? 'left' : null, contacts };
}
