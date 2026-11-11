import type { WhiteDragonShowFrame } from './white-dragon-show-types';

type Point = readonly [number, number];
type ArmKey = readonly [time: number, x: number, y: number, flex: number, roll: number];
type ArmPose = { wrist: Point; velocity: Point; flex: number; flexVelocity: number; roll: number; rollVelocity: number; ornament: number };
type PalmSettlement = { duration: number; sample(timeSeconds: number): WhiteDragonShowFrame };

export type WhiteDragonPalmPerformance = {
  sample(timeSeconds: number): WhiteDragonShowFrame;
  settle(timeSeconds: number): PalmSettlement;
};

export const whiteDragonPalmDuration = 3.24;
export const whiteDragonPalmArtworkUrl = new URL('../assets/white-dragon-palm/parts.webp', import.meta.url).href;
const bounds = { left: 550, top: 470, width: 286, height: 212 };
// The atlas includes the wing tip as a registration margin. The moving
// fingers stay left of x=776, so leave the outer wing in the original raster.
const paintBounds = { ...bounds, width: 250 };
const handSize = 128;
const handFrameCount = 25;
const wrist: Point = [650, 580];
const shoulder: Point = [510, 300];
const elbow: Point = [582, 495];
const innerPendant: Point = [640, 593];
const outerPendant: Point = [613, 575];
const neutralWristAngle = 47.950779109 * Math.PI / 180;
const neutralForearmAngle = Math.atan2(wrist[1] - elbow[1], wrist[0] - elbow[0]);
const upperLength = Math.hypot(elbow[0] - shoulder[0], elbow[1] - shoulder[1]);
const lowerLength = Math.hypot(wrist[0] - elbow[0], wrist[1] - elbow[1]);
const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const ease = (value: number) => {
  const fraction = clamp(value);
  return fraction * fraction * (3 - 2 * fraction);
};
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
  [whiteDragonPalmDuration, 650, 580, 0, 0],
];
const rest: ArmPose = { wrist, velocity: [0, 0], flex: 0, flexVelocity: 0, roll: 0, rollVelocity: 0, ornament: 0 };

function cubic(from: number, to: number, before: number, after: number, duration: number, t: number) {
  const square = t * t, cube = square * t;
  return {
    value: from * (2 * cube - 3 * square + 1) + to * (3 * square - 2 * cube)
      + duration * (before * (cube - 2 * square + t) + after * (cube - square)),
    velocity: (from - to) * (6 * square - 6 * t) / duration
      + before * (3 * square - 4 * t + 1) + after * (3 * square - 2 * t),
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
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds >= 2.99) return rest;
  const index = keys.findIndex(key => key[0] > seconds);
  const from = keys[index - 1], to = keys[index];
  const duration = to[0] - from[0], time = (seconds - from[0]) / duration;
  const at = (channel: 1 | 2 | 3 | 4) =>
    cubic(from[channel], to[channel], tangent(index - 1, channel), tangent(index, channel), duration, time);
  const x = at(1), y = at(2), flex = at(3), roll = at(4);
  return {
    wrist: [x.value, y.value], velocity: [x.velocity, y.velocity], flex: flex.value, flexVelocity: flex.velocity,
    roll: roll.value, rollVelocity: roll.velocity,
    ornament: -.09 * Math.tanh(x.velocity / 90) * Math.sin(Math.PI * clamp((seconds - .03) / 2.96)),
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
  const taper = (1 - t) ** 2 * (1 + 2 * t);
  return {
    wrist: [x.value, y.value], velocity: [x.velocity, y.velocity],
    flex: flex.value, flexVelocity: flex.velocity, roll: clamp(roll.value), rollVelocity: roll.velocity,
    ornament: (from.ornament + .065 * Math.sin(t * Math.PI * 2) * from.roll) * taper,
  };
}

function armAngle(target: Point): number {
  // Fixed upper- and lower-arm lengths. Keep the Figure 2 elbow on its
  // original side of the shoulder-to-wrist line throughout the lift.
  const dx = target[0] - shoulder[0], dy = target[1] - shoulder[1];
  const distance = clamp(Math.hypot(dx, dy), Math.abs(upperLength - lowerLength) + .01, upperLength + lowerLength - .01);
  const bearing = Math.atan2(dy, dx), along = (upperLength ** 2 - lowerLength ** 2 + distance ** 2) / (2 * distance);
  const bend = Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2));
  const localX = along * Math.cos(bearing) - bend * Math.sin(bearing);
  const localY = along * Math.sin(bearing) + bend * Math.cos(bearing);
  return Math.atan2(dy - localY, dx - localX);
}

function transform(point: Point, origin: Point, target: Point, angle: number): Point {
  const x = point[0] - origin[0], y = point[1] - origin[1];
  return [target[0] + x * Math.cos(angle) - y * Math.sin(angle),
    target[1] + x * Math.sin(angle) + y * Math.cos(angle)];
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
  if (image.naturalWidth !== 1536 || image.naturalHeight !== 1276) throw new Error('DRAGON_PALM_ATLAS_SIZE');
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

  function paint(context: CanvasRenderingContext2D, pose: ArmPose, returning: boolean) {
    const turn = armAngle(pose.wrist) - neutralForearmAngle;
    const handRotation = turn + pose.flex;
    context.clearRect(left, top, paintBounds.width, height);
    piece(context, 1);
    const displacement = Math.hypot(pose.wrist[0] - wrist[0], pose.wrist[1] - wrist[1]);
    const reveal = clamp((displacement - 1.1) / 15);
    if (reveal < 1) {
      context.save();
      context.globalAlpha *= 1 - ease(reveal);
      if (reveal > .08) context.filter = 'blur(0.45px)';
      context.drawImage(image, 3 * width, 0, width, height, left, top, width, height);
      context.restore();
    }

    // As the elbow lifts, the original pointing fold tucks behind the
    // sleeve rim. Reveal only its small registered backing before the arm.
    const sleeveLift = ease((displacement - 6) / 20);
    if (sleeveLift > 0) {
      context.save();
      context.globalAlpha *= sleeveLift;
      context.drawImage(image, 4 * width, height, width, height, left, top, width, height);
      context.restore();
    }
    // The authored skin continues behind the fixed upper edge of the sleeve.
    // Keep the original wrist socket and place the narrow near-rest original
    // forearm over the interior of the longer painting.
    const opening: Point = [571, 498];
    context.save();
    context.translate(...pose.wrist);
    context.rotate(Math.atan2(pose.wrist[1] - opening[1], pose.wrist[0] - opening[0]) - Math.PI / 2);
    const length = Math.hypot(pose.wrist[0] - opening[0], pose.wrist[1] - opening[1]);
    const reach = clamp((displacement - 5) / 22);
    if (reach >= .12) context.drawImage(image, 2 * width, 2 * height, 90, 142, -22, -length - 27, 44, length + 25);
    context.restore();
    if (reach < .42) {
      context.save();
      context.globalAlpha *= 1 - ease((reach - .12) / .30);
      attached(context, 2, wrist, pose.wrist, turn);
      context.restore();
    }
    attached(context, 7, opening, opening, -.045 * Math.tanh(pose.velocity[0] / 150));
    if (sleeveLift > 0) {
      context.save();
      context.globalAlpha *= ease(sleeveLift / .38);
      context.translate(-15 * (1 - sleeveLift), 9 * (1 - sleeveLift));
      context.translate(589, 496);
      context.rotate(-.028 * Math.tanh(pose.velocity[0] / 120));
      context.translate(-589, -496);
      context.drawImage(image, 3 * width, height, width, height, left, top, width, height);
      context.restore();
    }

    if (pose.roll < .025) {
      attached(context, 6, wrist, pose.wrist, handRotation);
    } else {
      const frame = Math.round(clamp(pose.roll) * (handFrameCount - 1)) + (returning ? handFrameCount : 0);
      context.save();
      context.translate(...pose.wrist);
      context.rotate(neutralWristAngle + Math.PI / 2 + handRotation);
      context.drawImage(image, frame % 12 * handSize, 636 + Math.floor(frame / 12) * handSize,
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
    return { phase: label, art: { bounds: paintBounds, paint: context => paint(context, pose, returning) } };
  }

  return {
    sample(timeSeconds) {
      return frame(sampleWhiteDragonPalmArm(timeSeconds), phase(timeSeconds), timeSeconds >= 2.07);
    },
    settle(timeSeconds) {
      const from = sampleWhiteDragonPalmArm(timeSeconds);
      const duration = from === rest ? 0 : .49 + .38 * from.roll;
      return {
        duration,
        sample: elapsed => frame(settleWhiteDragonPalmArm(from, elapsed, duration), '顺势收手', timeSeconds >= 2.07),
      };
    },
  };
}
