import type { WhiteDragonShowFrame } from './white-dragon-show-types';

type Point = readonly [number, number];
type ArmKey = readonly [time: number, x: number, y: number, flex: number, roll: number];
type ArmPose = { wrist: Point; velocity: Point; flex: number; flexVelocity: number; roll: number; rollVelocity: number; ornament: number; ornamentVelocity: number };
type PalmSettlement = { duration: number; sample(timeSeconds: number): WhiteDragonShowFrame };

export type WhiteDragonPalmPerformance = {
  sample(timeSeconds: number): WhiteDragonShowFrame;
  settle(timeSeconds: number): PalmSettlement;
};

const authoredDuration = 3.24;
const releaseDetailStart = 2.52;
const releaseDetailEnd = 2.86;
const releaseDetailExtraTime = .34;
export const whiteDragonPalmDuration = authoredDuration + releaseDetailExtraTime;
export const whiteDragonPalmArtworkUrl = new URL('../assets/white-dragon-palm/parts.webp', import.meta.url).href;
const bounds = { left: 550, top: 470, width: 286, height: 212 };
// The atlas includes the wing tip as a registration margin. The moving
// fingers stay left of x=776, so leave the outer wing in the original raster.
const paintBounds = { ...bounds, width: 250 };
const handSize = 128;
const handFrameCount = 25;
const fineStepsPerCell = 4;
const fineStepCount = (handFrameCount - 1) * fineStepsPerCell;
const startDetail = [1, 2, 3, 5, 6, 7] as const;
const returnDetail = [...startDetail, 93, 94, 95, 17, 18, 19, 21, 22, 23] as const;
const coarseFrameCount = handFrameCount * 2;
const handAtlasColumns = 12;
const handAtlasTop = 636;
const atlasHeight = handAtlasTop + Math.ceil((coarseFrameCount + startDetail.length + returnDetail.length) / handAtlasColumns) * handSize;
const wrist: Point = [650, 580];
const sleeveOpening: Point = [571, 498];
const innerPendant: Point = [640, 593];
const outerPendant: Point = [613, 575];
const neutralWristAngle = 47.950779109 * Math.PI / 180;
const neutralForearmAngle = Math.atan2(wrist[1] - sleeveOpening[1], wrist[0] - sleeveOpening[0]);
const projectedForearmLength = Math.hypot(wrist[0] - sleeveOpening[0], wrist[1] - sleeveOpening[1]);
const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const keys: readonly ArmKey[] = [
  [0, 650, 580, 0, 0],
  [.19, 648, 580, .01, 0],
  [.51, 656, 566, -.04, .07],
  [.83, 670, 553, -.11, .42],
  [1.18, 681, 542, -.19, 1],
  [1.52, 680, 545, -.17, 1],
  [1.85, 683, 543, -.18, 1],
  [2.07, 681, 545, -.18, 1],
  [2.36, 672, 552, -.12, .67],
  [2.66, 658, 560, -.03, .22],
  [2.99, 650, 580, 0, 0],
  [authoredDuration, 650, 580, 0, 0],
];
const rest: ArmPose = { wrist, velocity: [0, 0], flex: 0, flexVelocity: 0, roll: 0, rollVelocity: 0, ornament: 0, ornamentVelocity: 0 };

// The authored release crossed a detailed finger turn in about 10ms per
// drawing, so a 60Hz update could skip it altogether. Stretch only that
// shared-pose interval. The integrated cosine joins with unit clock rate
// at both ends; geometry, wrist attachment and source poses are unchanged.
export function whiteDragonPalmClock(seconds: number): { time: number; rate: number } {
  if (!Number.isFinite(seconds) || seconds <= releaseDetailStart) return { time: seconds, rate: 1 };
  if (seconds >= releaseDetailEnd + releaseDetailExtraTime) return { time: seconds - releaseDetailExtraTime, rate: 1 };
  const width = releaseDetailEnd - releaseDetailStart;
  const displayTime = (sourceTime: number) => {
    const u = (sourceTime - releaseDetailStart) / width;
    return sourceTime + releaseDetailExtraTime * (u - Math.sin(2 * Math.PI * u) / (2 * Math.PI));
  };
  let low = releaseDetailStart, high = releaseDetailEnd;
  for (let iteration = 0; iteration < 36; iteration++) {
    const middle = (low + high) / 2;
    if (displayTime(middle) < seconds) low = middle;
    else high = middle;
  }
  const time = (low + high) / 2;
  const u = (time - releaseDetailStart) / width;
  const rate = 1 / (1 + releaseDetailExtraTime / width * (1 - Math.cos(2 * Math.PI * u)));
  return { time, rate };
}

function cubic(from: number, to: number, before: number, after: number, duration: number, t: number) {
  const square = t * t, cube = square * t;
  return {
    value: from * (2 * cube - 3 * square + 1) + to * (3 * square - 2 * cube)
      + duration * (before * (cube - 2 * square + t) + after * (cube - square)),
    velocity: (from - to) * (6 * square - 6 * t) / duration
      + before * (3 * square - 4 * t + 1) + after * (3 * square - 2 * t),
    acceleration: (from - to) * (12 * t - 6) / (duration * duration)
      + (before * (6 * t - 4) + after * (6 * t - 2)) / duration,
  };
}

function tangent(index: number, channel: 1 | 2 | 3 | 4): number {
  const before = keys[index - 1], at = keys[index], after = keys[index + 1];
  if (!before || !after) return 0;
  const left = (at[channel] - before[channel]) / (at[0] - before[0]);
  const right = (after[channel] - at[channel]) / (after[0] - at[0]);
  return left * right <= 0 ? 0 : 2 * left * right / (left + right);
}

export function sampleWhiteDragonPalmArm(seconds: number): ArmPose {
  const { time: authoredTime, rate } = whiteDragonPalmClock(seconds);
  seconds = authoredTime;
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds >= 2.99) return rest;
  const index = keys.findIndex(key => key[0] > seconds);
  const from = keys[index - 1], to = keys[index];
  const duration = to[0] - from[0], time = (seconds - from[0]) / duration;
  const at = (channel: 1 | 2 | 3 | 4) =>
    cubic(from[channel], to[channel], tangent(index - 1, channel), tangent(index, channel), duration, time);
  const x = at(1), y = at(2), flex = at(3), roll = at(4);
  const ornamentPhase = Math.PI * clamp((seconds - .03) / 2.96);
  const swing = Math.tanh(x.velocity / 90);
  const phaseVelocity = seconds > .03 && seconds < 2.99 ? Math.PI / 2.96 : 0;
  return {
    wrist: [x.value, y.value], velocity: [x.velocity * rate, y.velocity * rate], flex: flex.value, flexVelocity: flex.velocity * rate,
    roll: roll.value, rollVelocity: roll.velocity * rate,
    ornament: -.09 * swing * Math.sin(ornamentPhase),
    // Keep the authored swing but carry its actual displayed angular speed
    // into an interruption, including the slower local release clock.
    ornamentVelocity: -.09 * ((1 - swing * swing) * x.acceleration / 90 * Math.sin(ornamentPhase)
      + swing * Math.cos(ornamentPhase) * phaseVelocity) * rate,
  };
}

export function settleWhiteDragonPalmArm(from: ArmPose, seconds: number, duration: number): ArmPose {
  if (seconds <= 0) return from;
  if (seconds >= duration) return rest;
  const t = seconds / duration;
  const x = cubic(from.wrist[0], wrist[0], from.velocity[0], 0, duration, t);
  const y = cubic(from.wrist[1], wrist[1], from.velocity[1], 0, duration, t);
  const flex = cubic(from.flex, 0, from.flexVelocity, 0, duration, t);
  const roll = cubic(from.roll, 0, from.rollVelocity, 0, duration, t);
  const ornament = cubic(from.ornament, 0, from.ornamentVelocity, 0, duration, t);
  return {
    wrist: [x.value, y.value], velocity: [x.velocity, y.velocity],
    flex: flex.value, flexVelocity: flex.velocity, roll: clamp(roll.value), rollVelocity: roll.velocity,
    ornament: ornament.value, ornamentVelocity: ornament.velocity,
  };
}

export function whiteDragonPalmProjection(target: Point) {
  const dx = target[0] - sleeveOpening[0], dy = target[1] - sleeveOpening[1];
  const bearing = Math.atan2(dy, dx);
  return { bearing, turn: bearing - neutralForearmAngle, axialScale: Math.hypot(dx, dy) / projectedForearmLength };
}

function transform(point: Point, origin: Point, target: Point, angle: number): Point {
  const x = point[0] - origin[0], y = point[1] - origin[1];
  return [target[0] + x * Math.cos(angle) - y * Math.sin(angle),
    target[1] + x * Math.sin(angle) + y * Math.cos(angle)];
}

export function whiteDragonPalmHandFrame(roll: number, returning: boolean): number {
  if (!Number.isFinite(roll)) return 0;
  const value = clamp(roll) * fineStepCount;
  const steps: readonly number[] = returning ? returnDetail : startDetail;
  const detail = steps.indexOf(Math.round(value));
  if (detail !== -1) return coarseFrameCount + (returning ? startDetail.length : 0) + detail;
  const coarse = Math.round(value / fineStepsPerCell);
  return coarse === 0 ? 0 : coarse + (returning ? handFrameCount : 0);
}

function phase(seconds: number): string {
  if (seconds <= 0 || seconds >= 2.99) return '原画站姿';
  if (seconds < .45) return '抬起前臂';
  if (seconds < 1.22) return '自然翻腕';
  if (seconds < 2.07) return '掌心解释';
  return '放松收手';
}

export async function loadWhiteDragonPalmPerformance(assetUrl = whiteDragonPalmArtworkUrl): Promise<WhiteDragonPalmPerformance> {
  const image = new Image();
  image.src = assetUrl;
  await image.decode();
  if (image.naturalWidth !== handAtlasColumns * handSize || image.naturalHeight !== atlasHeight) throw new Error('DRAGON_PALM_ATLAS_SIZE');
  const { left, top, width, height } = bounds;

  function piece(context: CanvasRenderingContext2D, index: number) {
    context.drawImage(image, index % 3 * width, Math.floor(index / 3) * height, width, height, left, top, width, height);
  }

  function attached(context: CanvasRenderingContext2D, index: number, pivot: Point, target: Point, angle: number) {
    context.save();
    context.translate(...target);
    context.rotate(angle);
    context.translate(-pivot[0], -pivot[1]);
    piece(context, index);
    context.restore();
  }

  function paintBase(context: CanvasRenderingContext2D) {
    context.clearRect(left, top, paintBounds.width, height);
    piece(context, 1);
  }

  function paintOverlays(context: CanvasRenderingContext2D, pose: ArmPose, returning: boolean) {
    const { bearing, turn, axialScale } = whiteDragonPalmProjection(pose.wrist);
    const handRotation = turn + pose.flex;
    // The canonical artwork and clean plate share the same local aperture.
    // No stationary old-hand paper layer is faded over the moving fingers.
    // The same original forearm stays attached to the painted sleeve opening
    // and the animated wrist. Its projected length changes along the arm,
    // while the edge thickness and original shading are preserved.
    context.save();
    context.translate(...pose.wrist);
    context.rotate(bearing);
    context.scale(axialScale, 1);
    context.rotate(-neutralForearmAngle);
    context.translate(-wrist[0], -wrist[1]);
    piece(context, 2);
    context.restore();
    attached(context, 7, sleeveOpening, sleeveOpening, .10 * turn - .03 * Math.tanh(pose.velocity[0] / 150));

    const handFrame = whiteDragonPalmHandFrame(pose.roll, returning);
    if (handFrame === 0) {
      attached(context, 6, wrist, pose.wrist, handRotation);
    } else {
      context.save();
      context.translate(...pose.wrist);
      context.rotate(neutralWristAngle + Math.PI / 2 + handRotation);
      context.drawImage(image, handFrame % handAtlasColumns * handSize, handAtlasTop + Math.floor(handFrame / handAtlasColumns) * handSize,
        handSize, handSize, -64, -110, handSize, handSize);
      context.restore();
    }

    attached(context, 3, wrist, pose.wrist, turn);
    attached(context, 5, outerPendant, transform(outerPendant, wrist, pose.wrist, turn), pose.ornament);
    attached(context, 4, innerPendant, transform(innerPendant, wrist, pose.wrist, turn), pose.ornament * 1.16);
  }

  function frame(pose: ArmPose, label: string, returning: boolean): WhiteDragonShowFrame {
    const nearRest = Math.hypot(pose.wrist[0] - wrist[0], pose.wrist[1] - wrist[1]) < .20
      && Math.abs(pose.flex) < .003 && pose.roll < .003;
    if (nearRest) return { phase: label };
    const paintMoving = (context: CanvasRenderingContext2D) => paintOverlays(context, pose, returning);
    return { phase: label, art: { bounds: paintBounds, liveTile: true,
      liveLayer: { base: paintBase, paint: paintMoving },
      paint: context => { paintBase(context); paintMoving(context); } } };
  }

  return {
    sample(timeSeconds) {
      const authoredTime = whiteDragonPalmClock(timeSeconds).time;
      return frame(sampleWhiteDragonPalmArm(timeSeconds), phase(authoredTime), authoredTime >= 2.07);
    },
    settle(timeSeconds) {
      const from = sampleWhiteDragonPalmArm(timeSeconds);
      const duration = from === rest ? 0 : .49 + .38 * from.roll;
      return {
        duration,
        sample: elapsed => frame(settleWhiteDragonPalmArm(from, elapsed, duration), '顺势收手', whiteDragonPalmClock(timeSeconds).time >= 2.07),
      };
    },
  };
}
