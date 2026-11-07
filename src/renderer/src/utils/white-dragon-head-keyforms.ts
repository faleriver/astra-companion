import { dragonArtworkCrop, dragonLandmarks } from './white-dragon-rig';

type Point = readonly [number, number];
type HeadPose = { headPitch: number; headYaw: number; headRoll: number };
const { width, height } = dragonArtworkCrop;
const rest: Point = [0, 0];
const canonical = ([x, y]: readonly [number, number, ...number[]]): Point => [x * width, y * height];

// Original drawing registrations, in cropped artwork pixels. The eye centers
// also anchor the blink, iris and mouth compositor before projection.
export const whiteDragonHeadLandmarks = {
  leftEye: canonical(dragonLandmarks.leftEye),
  rightEye: canonical(dragonLandmarks.rightEye),
  nose: [421, 192] as Point,
  mouth: canonical(dragonLandmarks.mouth),
  chin: [426, 226] as Point,
  frontHair: [423, 124] as Point,
  neck: canonical(dragonLandmarks.neck),
};

function smooth(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function region(x: number, y: number, center: Point, radiusX: number, radiusY: number): number {
  const distance = ((x - center[0]) / radiusX) ** 2 + ((y - center[1]) / radiusY) ** 2;
  return 1 - smooth(.14, 1, distance);
}

export function bindWhiteDragonHead(u: number, v: number) {
  const x = u * width, y = v * height;
  const { leftEye, rightEye, nose, mouth, chin, frontHair, neck } = whiteDragonHeadLandmarks;
  const head = smooth(222, 317, x) * (1 - smooth(535, 637, x)) * (1 - smooth(206, 302, y));
  if (!head) return;

  const pitchNeck = 1 - smooth(206, 282, y);
  const left = region(x, y, leftEye, 39, 36);
  const right = region(x, y, rightEye, 39, 36);
  const nasal = region(x, y, nose, 48, 46);
  const lips = region(x, y, mouth, 48, 42);
  const jaw = region(x, y, chin, 58, 46);
  const fringe = region(x, y, frontHair, 115, 66) * (1 - smooth(146, 172, y));

  // In a right-facing pose the screen-left eye is the near eye. The nose
  // leads the turn and the far lid shortens around its own center. The visible
  // front fringe follows the skull with a smaller projected shift.
  function yaw(direction: number): Point {
    const near = direction > 0 ? left : right, far = direction > 0 ? right : left;
    const nearEye = direction > 0 ? leftEye : rightEye, farEye = direction > 0 ? rightEye : leftEye;
    const shift = 6.8 - 2.1 * near + 1.5 * far + 4.4 * nasal + 1.7 * lips + 1.4 * jaw - 2.7 * fringe;
    const widthChange = -.04 * near * (x - nearEye[0]) + .15 * far * (x - farEye[0]);
    const eyeLine = direction * (1.4 * near - 1.2 * far);
    return [(-direction * shift + widthChange) * head * pitchNeck, eyeLine * head * pitchNeck];
  }

  // Separate up/down shapes retain the face's original silhouette and let
  // eye, nose and jaw travel at different rates across the head pitch arc.
  const eyeLine = Math.max(left, right);
  const faceDepth = region(x, y, [423, 187], 77, 64);
  const pitchDown: Point = [(.9 * (x - nose[0]) / 40 * eyeLine) * head,
    -(3.8 + 3.0 * eyeLine + 4.8 * faceDepth + 4.0 * nasal + 1.5 * lips + 2.0 * jaw) * head * pitchNeck];
  const pitchUp: Point = [(-.7 * (x - nose[0]) / 40 * eyeLine) * head,
    (2.9 + 2.0 * eyeLine + 3.0 * faceDepth + 3.2 * nasal + 2.2 * lips + 3.8 * jaw) * head * pitchNeck];

  return { head, x: x - neck[0], y: y - neck[1], rightward: yaw(1), leftward: yaw(-1), pitchDown, pitchUp };
}

const signedUnit = (value: number) => Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;

export function prepareWhiteDragonHead(pose: HeadPose) {
  const pitch = signedUnit(pose.headPitch), yaw = signedUnit(pose.headYaw), roll = signedUnit(pose.headRoll);
  if (!(pitch || yaw || roll)) return;
  // Reserve room for the face when strong axis poses overlap. The weights
  // are quadratic, so crossing zero in one axis does not jerk the others.
  const blend = 1 - .08 * ((pitch * yaw) ** 2 + (pitch * roll) ** 2 + (yaw * roll) ** 2);
  // Canvas coordinates have downward Y. This is the inverse of a clockwise
  // 6.9-degree turn around the registered neck at full weight.
  const angle = .12 * roll * blend;
  return { pitch: pitch * blend, yaw: yaw * blend, cosineDelta: Math.cos(angle) - 1, sine: Math.sin(angle) };
}

export function whiteDragonHeadSource(binding: ReturnType<typeof bindWhiteDragonHead>,
  transform: ReturnType<typeof prepareWhiteDragonHead>): Point {
  if (!binding || !transform) return rest;
  const { head, x, y, rightward, leftward, pitchDown, pitchUp } = binding;
  const { pitch, yaw, cosineDelta, sine } = transform;
  const [yawX, yawY] = yaw >= 0 ? rightward : leftward;
  const [pitchX, pitchY] = pitch >= 0 ? pitchDown : pitchUp;
  const rollX = (cosineDelta * x + sine * y) * head;
  const rollY = (cosineDelta * y - sine * x) * head;
  return [(rollX + yawX * Math.abs(yaw) + pitchX * Math.abs(pitch)) / width,
    (rollY + yawY * Math.abs(yaw) + pitchY * Math.abs(pitch)) / height];
}
