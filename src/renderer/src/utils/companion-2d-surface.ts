import type { Companion2DProfile } from './companion-2d-profiles';
import type { WhiteDragonMaterialMotionSample } from './white-dragon-material-motion';
import {
  neutralWhiteDragonPerformancePose,
  type WhiteDragonPerformancePose,
} from './white-dragon-performance-motion';

export const COMPANION_GRID_COLUMNS = 52;
export const COMPANION_GRID_ROWS = 74;

type Point = readonly [number, number];
type HeadPose = { headPitch: number; headYaw: number; headRoll: number };

const rest: Point = [0, 0];
const mix = (start: number, end: number, amount: number) => start + (end - start) * amount;
const clampRange = (value: number, low: number, high: number) => (
  Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : 0
);
const bounded = (value = 0) => clampRange(value, -1, 1);

export interface Companion2DMicroMotion {
  /** Localized left cat-ear twitch / bat hair-wing perk (`-1..1`, `0` = exact identity). */
  earLeft?: number;
  /** Localized right cat-ear twitch / bat hair-wing perk (`-1..1`, `0` = exact identity). */
  earRight?: number;
  /** Localized top curved ahoge bounce/sway (`-1..1`, `0` = exact identity). */
  ahoge?: number;
}

/**
 * Bounds performance pose channels into a crisp, non-rubbery Live2D envelope
 * for hybrid video-backed companions (Grok & Gemini): organic chest breathing,
 * gentle head float/tilt/nod, twin-tail/hair breeze, ribbon/sleeve sway, cat-tail
 * wag / skirt flutter, 3-layer pointer tracking, and subtle idle glances run on the
 * 52x74 WebGL2/CPU lattice with 100% locked shoes, while large showcase gestures
 * play as 24fps AI-upscaled transparent `.webm` clips.
 */
export function dampHybridCompanionPose(
  source: Readonly<WhiteDragonPerformancePose>,
  profile?: Companion2DProfile,
): WhiteDragonPerformancePose {
  const cadence = profile?.temperament?.cadence;
  const breathMul = cadence?.breathScale ?? 1;
  const rollMul = cadence?.rollScale ?? 1;
  const pitchMul = cadence?.pitchScale ?? 1;
  const yawMul = cadence?.yawScale ?? 1;
  const wingMul = cadence?.wingScale ?? 1;
  const tailMul = cadence?.tailScale ?? 1;
  const roll = source.headRoll || source.headTilt;
  const yaw = source.headYaw || source.headTurn;
  return {
    ...neutralWhiteDragonPerformancePose,
    breath: clampRange(source.breath * 2.1 * breathMul, -0.46, 0.46),
    shrug: clampRange(source.shrug * 1.35, -0.26, 0.26),
    headRoll: clampRange(roll * 1.15 * rollMul, -0.38, 0.38),
    headPitch: clampRange(source.headPitch * 1.15 * pitchMul, -0.34, 0.34),
    headYaw: clampRange(yaw * 0.85 * yawMul, -0.36, 0.36),
    lean: clampRange(source.lean * 0.65, -0.20, 0.20),
    turn: clampRange(source.turn * 0.58, -0.20, 0.20),
    spineFlex: clampRange(source.spineFlex * 0.42, -0.16, 0.16),
    bow: clampRange(source.bow * 0.42, -0.16, 0.16),
    settle: clampRange(source.settle * 0.55, -0.18, 0.18),
    hipShift: clampRange(source.hipShift * 0.50, -0.16, 0.16),
    hipTurn: clampRange(source.hipTurn * 0.45, -0.14, 0.14),
    nearKnee: clampRange(source.nearKnee * 0.35, 0, 0.12),
    farKnee: clampRange(source.farKnee * 0.35, 0, 0.12),
    wing: clampRange(source.wing * 1.75 * wingMul, -0.60, 0.60),
    tail: clampRange(source.tail * 1.95 * tailMul, -0.88, 0.88),
    gazeX: bounded(source.gazeX),
    gazeY: bounded(source.gazeY),
    leftBlink: clampRange(source.leftBlink, 0, 1),
    rightBlink: clampRange(source.rightBlink, 0, 1),
    blush: clampRange(source.blush, 0, 1),
  };
}

function smooth(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function oval(x: number, y: number, cx: number, cy: number, rx: number, ry: number): number {
  const distance = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
  return 1 - smooth(0.08, 1, distance);
}

function region(x: number, y: number, center: Point, radiusX: number, radiusY: number): number {
  const distance = ((x - center[0]) / radiusX) ** 2 + ((y - center[1]) / radiusY) ** 2;
  return 1 - smooth(0.14, 1, distance);
}

function trailAt(trail: WhiteDragonMaterialMotionSample['hair'], length: number, axis: 0 | 1): number {
  return length < 0.5
    ? mix(trail.root[axis], trail.mid[axis], length * 2)
    : mix(trail.mid[axis], trail.tip[axis], length * 2 - 1);
}

/**
 * Character-parameterized port of White Dragon's 2D continuous head keyforms.
 * Anchors roll cleanly around `rig.neck` and projects 3D-like yaw & pitch arcs
 * with wide smooth feathers across neck/collar so the head can never detach.
 */
function bindCompanionHead(u: number, v: number, profile: Companion2DProfile) {
  const { width, height } = profile.front;
  const { rig, face } = profile;
  const [xIn0, xIn1, xOut0, xOut1, yOut0, yOut1] = rig.headBounds;

  const head = smooth(xIn0, xIn1, u) * (1 - smooth(xOut0, xOut1, u)) * (1 - smooth(yOut0, yOut1, v));
  if (!head) return undefined;

  const x = u * width;
  const y = v * height;
  const leftEye: Point = [face.leftEye[0], face.leftEye[1]];
  const rightEye: Point = [face.rightEye[0], face.rightEye[1]];
  const nose: Point = [rig.nose[0] * width, rig.nose[1] * height];
  const mouth: Point = [face.mouthCenter[0], face.mouthCenter[1]];
  const chin: Point = [rig.chin[0] * width, rig.chin[1] * height];
  const frontHair: Point = [rig.frontHair[0] * width, rig.frontHair[1] * height];
  const neck: Point = [rig.neck[0] * width, rig.neck[1] * height];

  const pitchNeck = 1 - smooth(yOut0, Math.max(yOut0 + 0.015, yOut1 - 0.01), v);
  const left = region(x, y, leftEye, 38, 34);
  const right = region(x, y, rightEye, 38, 34);
  const nasal = region(x, y, nose, 46, 44);
  const lips = region(x, y, mouth, 46, 40);
  const jaw = region(x, y, chin, 56, 44);
  const fringe = region(x, y, frontHair, 118, 68) * (1 - smooth(frontHair[1] + 24, frontHair[1] + 54, y));

  function yaw(direction: number): Point {
    const near = direction > 0 ? left : right;
    const far = direction > 0 ? right : left;
    const nearEye = direction > 0 ? leftEye : rightEye;
    const farEye = direction > 0 ? rightEye : leftEye;
    const shift = 6.8 - 2.0 * near + 1.4 * far + 4.4 * nasal + 1.7 * lips + 1.4 * jaw - 2.6 * fringe;
    const widthChange = -0.04 * near * (x - nearEye[0]) + 0.14 * far * (x - farEye[0]);
    const eyeLine = direction * (1.3 * near - 1.1 * far);
    return [(-direction * shift + widthChange) * head * pitchNeck, eyeLine * head * pitchNeck];
  }

  const eyeLine = Math.max(left, right);
  const faceDepth = region(x, y, [nose[0], (leftEye[1] + nose[1]) * 0.5], 76, 62);
  const pitchDown: Point = [
    ((0.85 * (x - nose[0])) / 40) * eyeLine * head,
    -(3.8 + 2.8 * eyeLine + 4.6 * faceDepth + 3.8 * nasal + 1.5 * lips + 2.0 * jaw) * head * pitchNeck,
  ];
  const pitchUp: Point = [
    ((-0.65 * (x - nose[0])) / 40) * eyeLine * head,
    (2.9 + 2.0 * eyeLine + 3.0 * faceDepth + 3.0 * nasal + 2.0 * lips + 3.4 * jaw) * head * pitchNeck,
  ];

  return {
    head,
    x: x - neck[0],
    y: y - neck[1],
    rightward: yaw(1),
    leftward: yaw(-1),
    pitchDown,
    pitchUp,
  };
}

function prepareCompanionHead(pose: HeadPose) {
  const pitch = bounded(pose.headPitch);
  const yaw = bounded(pose.headYaw);
  const roll = bounded(pose.headRoll);
  if (!(pitch || yaw || roll)) return undefined;
  const blend = 1 - 0.08 * ((pitch * yaw) ** 2 + (pitch * roll) ** 2 + (yaw * roll) ** 2);
  // Inverse of a smooth clockwise ~6.6-degree head tilt around the neck pivot.
  const angle = 0.115 * roll * blend;
  return {
    pitch: pitch * blend,
    yaw: yaw * blend,
    cosineDelta: Math.cos(angle) - 1,
    sine: Math.sin(angle),
  };
}

function companionHeadSource(
  binding: ReturnType<typeof bindCompanionHead>,
  transform: ReturnType<typeof prepareCompanionHead>,
  width: number,
  height: number,
): Point {
  if (!binding || !transform) return rest;
  const { head, x, y, rightward, leftward, pitchDown, pitchUp } = binding;
  const { pitch, yaw, cosineDelta, sine } = transform;
  const [yawX, yawY] = yaw >= 0 ? rightward : leftward;
  const [pitchX, pitchY] = pitch >= 0 ? pitchDown : pitchUp;
  const rollX = (cosineDelta * x + sine * y) * head;
  const rollY = (cosineDelta * y - sine * x) * head;
  // Iris gaze is handled at full pixel resolution inside `companion-2d-face.ts` so coarse lattice quads never skew eyelashes.
  return [
    (rollX + yawX * Math.abs(yaw) + pitchX * Math.abs(pitch)) / width,
    (rollY + yawY * Math.abs(yaw) + pitchY * Math.abs(pitch)) / height,
  ];
}

export function bindCompanionPoint(u: number, v: number, profile: Companion2DProfile) {
  const { rig } = profile;
  const [xIn0, xIn1, xOut0, xOut1, yOut0, yOut1] = rig.headBounds;
  const headRegion = smooth(xIn0, xIn1, u) * (1 - smooth(xOut0, xOut1, u)) * (1 - smooth(yOut0, yOut1, v));

  const torso = 1 - smooth(rig.torsoFade[0], rig.torsoFade[1], v);
  const waist = 1 - smooth(rig.waistFade[0], rig.waistFade[1], v);
  const bowSupport = 1 - smooth(rig.waistFade[0], rig.lowerLimit, v);
  // Everything above the knees/shins rides smoothly with pelvis shift & knee bend;
  // ankles and shoes (v >= stanceFade[3]) stay 100% locked to the desktop.
  const stanceCarry = 1 - smooth(rig.stanceFade[2], rig.stanceFade[3], v);
  const stanceHip = smooth(rig.stanceFade[0], rig.stanceFade[1], v) * stanceCarry;

  const shoulder = Math.max(
    oval(u, v, rig.leftShoulder[0], rig.leftShoulder[1], 0.14, 0.085),
    oval(u, v, rig.rightShoulder[0], rig.rightShoulder[1], 0.14, 0.085),
  ) * (1 - headRegion);

  const ribs = oval(u, v, rig.ribs[0], rig.ribs[1], rig.ribs[2], rig.ribs[3]) * (1 - headRegion);

  let hair = 0;
  let hairSide = 0;
  for (const [cx, cy, rx, ry] of rig.hairRegions) {
    const w = oval(u, v, cx, cy, rx, ry);
    if (w > hair) {
      hair = w;
      hairSide = cx < 0.5 ? -1 : 1;
    }
  }
  hair *= 1 - headRegion * 0.72;
  const hairLength = smooth(rig.hairLength[0], rig.hairLength[1], v);

  let sleeve = 0;
  let sleeveSide = 0;
  for (const [cx, cy, rx, ry] of rig.sleeveRegions) {
    const w = oval(u, v, cx, cy, rx, ry);
    if (w > sleeve) {
      sleeve = w;
      sleeveSide = cx < 0.5 ? -1 : 1;
    }
  }
  const sleeveLength = smooth(rig.sleeveLength[0], rig.sleeveLength[1], v);

  // Secondary flutter / tail binding (strictly zero on shoes & ankles).
  let tailWeight = 0;
  let tailSide = 0;
  let tailArc = 0;
  let tailGainX = 0;
  let tailGainY = 0;
  for (const regionSpec of rig.tailRegions) {
    const w = oval(u, v, regionSpec.cx, regionSpec.cy, regionSpec.rx, regionSpec.ry) * stanceCarry;
    if (w > tailWeight) {
      tailWeight = w;
      tailSide = regionSpec.side;
      tailArc = smooth(regionSpec.arcStart, regionSpec.arcEnd, v);
      tailGainX = regionSpec.gainX;
      tailGainY = regionSpec.gainY;
    }
  }

  // Optional localized cat-ear / bat hair-wing binding anchored cleanly at scalp/bow roots.
  let earWeight = 0;
  let earSide = 0;
  let earGainX = 0;
  let earGainY = 0;
  if (rig.earRegions) {
    for (const ear of rig.earRegions) {
      const baseOval = oval(u, v, ear.cx, ear.cy, ear.rx, ear.ry);
      if (baseOval <= 0) continue;
      // Ramp strictly from 0 at root toward 1 at tip so headband, hair clips, and eyes never shift.
      const span = Math.max(0.015, Math.hypot(ear.cx - ear.rootX, ear.cy - ear.rootY) * 1.35);
      const dist = Math.hypot(u - ear.rootX, v - ear.rootY);
      const aboveRoot = ear.gainY > 0 ? 1 - smooth(ear.rootY - 0.008, ear.rootY + 0.006, v) : 1;
      const tipRamp = smooth(0.15 * span, span, dist) * aboveRoot;
      const w = baseOval * tipRamp;
      if (w > earWeight) {
        earWeight = w;
        earSide = ear.side;
        earGainX = ear.gainX;
        earGainY = ear.gainY;
      }
    }
  }

  // Optional curved top ahoge binding (strictly zero at & below scalp rootY).
  let ahogeWeight = 0;
  let ahogeGainX = 0;
  let ahogeGainY = 0;
  if (rig.ahogeRegion) {
    const ah = rig.ahogeRegion;
    const baseOval = oval(u, v, ah.cx, ah.cy, ah.rx, ah.ry);
    if (baseOval > 0 && v < ah.rootY) {
      const heightSpan = Math.max(0.01, ah.rootY - (ah.cy - ah.ry));
      const tipRamp = smooth(0, heightSpan * 0.78, ah.rootY - v);
      ahogeWeight = baseOval * tipRamp;
      ahogeGainX = ah.gainX;
      ahogeGainY = ah.gainY;
    }
  }

  return {
    u,
    v,
    torso,
    waist,
    bowSupport,
    stanceCarry,
    stanceHip,
    shoulder,
    ribs,
    hair,
    hairSide,
    hairLength,
    sleeve,
    sleeveSide,
    sleeveLength,
    tailWeight,
    tailSide,
    tailArc,
    tailGainX,
    tailGainY,
    earWeight,
    earSide,
    earGainX,
    earGainY,
    ahogeWeight,
    ahogeGainX,
    ahogeGainY,
    head: bindCompanionHead(u, v, profile),
  };
}

export type CompanionSurfaceBinding = ReturnType<typeof bindCompanionPoint>;

export function prepareCompanionSurface(
  pose: Readonly<Partial<WhiteDragonPerformancePose>>,
  materials: WhiteDragonMaterialMotionSample,
  micro?: Readonly<Companion2DMicroMotion>,
) {
  return {
    bow: bounded(pose.spineFlex || pose.bow),
    lean: bounded(pose.lean),
    turn: bounded(pose.turn),
    shrug: bounded(pose.shrug),
    breath: bounded(pose.breath),
    settle: bounded(pose.settle),
    wing: bounded(pose.wing),
    tail: bounded(pose.tail),
    hipShift: bounded(pose.hipShift),
    hipTurn: bounded(pose.hipTurn),
    nearKnee: Math.max(0, bounded(pose.nearKnee)),
    farKnee: Math.max(0, bounded(pose.farKnee)),
    earLeft: bounded(micro?.earLeft ?? 0),
    earRight: bounded(micro?.earRight ?? 0),
    ahoge: bounded(micro?.ahoge ?? 0),
    head: prepareCompanionHead({
      headPitch: pose.headPitch ?? 0,
      headYaw: pose.headYaw || pose.headTurn || 0,
      headRoll: pose.headRoll || pose.headTilt || 0,
    }),
    materials,
  };
}

export type PreparedCompanionSurface = ReturnType<typeof prepareCompanionSurface>;

/**
 * Evaluates the continuous 2D inverse-warp coordinate `[srcU, srcV]` for a
 * destination lattice point `(u, v)`. Strictly C¹-smooth everywhere, with
 * exact identity `[u, v]` on ankles and shoes.
 */
export function evaluateCompanionSurface(
  bind: CompanionSurfaceBinding,
  surface: PreparedCompanionSurface,
  profile: Companion2DProfile,
): Point {
  const { width: artW, height: artH } = profile.front;
  const { hips } = profile.rig;
  const {
    u, v, torso, waist, bowSupport, stanceCarry, stanceHip, shoulder, ribs,
    hair, hairSide, hairLength, sleeve, sleeveSide, sleeveLength,
    tailWeight, tailSide, tailArc, tailGainX, tailGainY,
    earWeight, earSide, earGainX, earGainY, ahogeWeight, ahogeGainX, ahogeGainY, head,
  } = bind;

  // Below ankles: exact zero warp (shoes stay 100% locked to the contact shadow).
  if (!stanceCarry) return [u, v];

  const {
    bow, lean, turn, shrug, breath, settle, wing, tail,
    hipShift, hipTurn, nearKnee, farKnee, earLeft, earRight, ahoge, materials,
  } = surface;

  // 1. Pelvis weight shift & gentle knee dip carried seamlessly up into torso & head.
  const pelvisX = hipShift * 15 * stanceCarry;
  const pelvisY = (nearKnee * 0.58 + farKnee * 0.44) * 14 * stanceCarry;
  const pelvisTurnX = hipTurn * 18 * (u - hips[0]) * stanceHip;

  // 2. Upper torso lean, 2.5D turn, shallow bow, breathing ribcage, and shoulder shrug.
  const sway = (36 * lean + 22 * turn - 16 * bow + 8 * settle) * torso;
  const vertical = 12 * bow * bowSupport - (11 * shrug * shoulder + 7 * breath * ribs);
  const chestYaw = turn * ribs * (11 + 42 * (u - hips[0])) + 13 * breath * (u - hips[0]) * ribs;
  const shoulderRoll = (24 * lean - 30 * turn) * (u - hips[0]) * waist;

  // 3. Localized 3D-perspective head pitch/yaw/roll around neck pivot.
  const [headU, headV] = companionHeadSource(head, surface.head, artW, artH);

  // 4. Critically-damped secondary physics + organic breath-driven hair/ribbon/tail breeze.
  //    Stays strictly zero when pose channels are neutral (preserving exact identity).
  let materialX = 0;
  let materialY = 0;
  if (hair) {
    const hAmp = hair * (0.20 + 0.80 * hairLength);
    materialX += (tail * 6.5 + wing * 6.0 * hairSide) * hAmp;
    materialY -= (breath * 3.8 + Math.abs(wing) * 2.4 * hairLength) * hAmp;
    if (materials.active) {
      materialX += hair * trailAt(materials.hair, hairLength, 0);
      materialY += hair * trailAt(materials.hair, hairLength, 1);
    }
  }
  if (sleeve) {
    const sAmp = sleeve * (0.22 + 0.78 * sleeveLength) * stanceCarry;
    materialX += (tail * 4.2 + wing * 4.8 * sleeveSide) * sAmp;
    materialY -= (breath * 4.8 + wing * 3.2) * sAmp;
    if (materials.active) {
      materialX += sleeve * trailAt(materials.sleeve, sleeveLength, 0) * 0.72;
      materialY += sleeve * trailAt(materials.sleeve, sleeveLength, 1) * 0.72;
    }
  }
  if (tailWeight) {
    const tailMotion = materials.active
      ? (tailArc < 0.55
        ? mix(materials.tail.root, materials.tail.mid, smooth(0, 0.55, tailArc))
        : mix(materials.tail.mid, materials.tail.tip, smooth(0.55, 1, tailArc)))
      : 0;
    const drive = (tailMotion * 0.78 + tail * 0.65 + wing * 0.42 * tailSide) * tailWeight * (0.25 + 0.75 * tailArc);
    materialX += drive * tailGainX;
    materialY -= Math.abs(drive) * tailGainY * 0.45 + wing * 6 * tailWeight * tailArc;
  }
  if (earWeight) {
    const earDrive = earSide < 0 ? earLeft : earRight;
    if (earDrive) {
      materialX += earDrive * earGainX * earWeight;
      materialY += earDrive * earGainY * earWeight;
    }
  }
  if (ahogeWeight && ahoge) {
    materialX += ahoge * ahogeGainX * ahogeWeight;
    materialY -= Math.abs(ahoge) * ahogeGainY * 0.52 * ahogeWeight;
  }

  // Inverse warp: subtracting forward displacement moves the drawn pixels smoothly in +x/+y.
  const srcU = u + headU - (pelvisX + pelvisTurnX + sway + chestYaw + materialX) / artW;
  const srcV = v + headV - (pelvisY + vertical + shoulderRoll + materialY) / artH;
  return [srcU, srcV];
}

export function sampleCompanion2DSurface(
  u: number,
  v: number,
  profile: Companion2DProfile,
  pose: Readonly<Partial<WhiteDragonPerformancePose>>,
  materials: WhiteDragonMaterialMotionSample,
  micro?: Readonly<Companion2DMicroMotion>,
): Point {
  const bind = bindCompanionPoint(u, v, profile);
  const surface = prepareCompanionSurface(pose, materials, micro);
  return evaluateCompanionSurface(bind, surface, profile);
}
