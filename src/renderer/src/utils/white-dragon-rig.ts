import type { CharacterPose } from '@cubismsdksamples/companionmotion';

type Point = readonly [number, number];
type Feature = readonly [x: number, y: number, halfWidth: number, halfHeight: number];

export const dragonArtworkCrop = { left: 0, top: 21, width: 903, height: 1379 } as const;

/** Coordinates normalized to the cropped original screenshot, from its top left. */
export const dragonLandmarks = {
  head: [.4505, .104, .2057, .171] as Feature,
  neck: [.4846, .177] as Point,
  leftEye: [.4341, .132, .020, .0068] as Feature,
  rightEye: [.4961, .1197, .021, .0068] as Feature,
  eyeSlopes: [-.15, -.18] as Point,
  leftCheek: [.437, .1425, .018, .0078] as Feature,
  rightCheek: [.501, .1318, .018, .0078] as Feature,
  mouth: [.4696, .1504, .010, .0051] as Feature,
  hips: [.458, .379] as Point,
  leftArm: { shoulder: [.396, .220] as Point, elbow: [.333, .329] as Point, cuff: [.323, .271] as Point, hand: [.382, .218] as Point },
  rightArm: { shoulder: [.565, .224] as Point, elbow: [.636, .359] as Point, cuff: [.708, .419] as Point, hand: [.800, .466] as Point },
  leftWing: { pivot: [.280, .316] as Point, outerX: .055, top: .301, bottom: .537, sleeveClearance: .103 },
  rightWing: { pivot: [.678, .307] as Point, outerX: .933, top: .296, bottom: .538, sleeveClearance: .158 },
  tail: { innerX: .691, outerX: .919, rootY: .474, endY: .821 },
  tailCurl: { outerX: .020, innerX: .158, rootY: .767, endY: .897 },
};

export interface DragonLayout {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DragonAlphaMask {
  width: number;
  height: number;
  alpha: Uint8Array;
}

export interface DragonMesh {
  uv: Float32Array;
  positions: Float32Array;
  indices: Uint16Array;
  headWeights: Float32Array;
  leftWingWeights: Float32Array;
  rightWingWeights: Float32Array;
  tailWeights: Float32Array;
  tailCurlWeights: Float32Array;
  leftArmWeights: Float32Array;
  rightArmWeights: Float32Array;
  rightHandWeights: Float32Array;
  hairWeights: Float32Array;
  skirtWeights: Float32Array;
}

const gestureDuration = { peek: 2.45, flutter: 2.1, nestle: 2.95, wave: 3.22, bow: 3.3, stretch: 3.54, sway: 3.38 } as const;
export type DragonAccentGesture = keyof typeof gestureDuration;
export type DragonEmotion = 'warm' | 'shy' | 'happy' | 'curious' | 'concerned' | 'focused';

export interface DragonEffectCue {
  gesture?: DragonAccentGesture;
  emotion?: DragonEmotion;
}

export interface DragonEffect extends Pick<CharacterPose, 'angleX' | 'angleY' | 'angleZ' | 'eyeX' | 'eyeY'> {
  wingLift: number;
  tailSway: number;
  leftLid: number;
  rightLid: number;
  blush: number;
  bodyLean: number;
  hipShift: number;
  bodyDip: number;
  leftArm: number;
  rightArm: number;
  rightWrist: number;
  clothSway: number;
}

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const ease = (value: number) => {
  const unit = clamp(value);
  return unit * unit * (3 - 2 * unit);
};

interface DragonKeyframe {
  time: number;
  pose?: Partial<DragonEffect>;
}

// The source is a single image, so all motions stay within its visible pose.
// Shift the weight before moving the arms, then let cloth and tail follow.
const bodyGestures: Partial<Record<DragonAccentGesture, readonly DragonKeyframe[]>> = {
  wave: [
    { time: 0 },
    { time: .32, pose: { hipShift: -.25, bodyDip: .12, bodyLean: -.18, angleZ: 1.1 } },
    { time: .89, pose: { hipShift: -.44, bodyLean: .40, rightArm: 1, rightWrist: -.45, angleX: 2, angleZ: -2.4, wingLift: .25, clothSway: -.27 } },
    { time: 1.19, pose: { hipShift: -.47, bodyLean: .38, rightArm: .95, rightWrist: .82, angleX: 2.3, angleZ: -2.4, wingLift: .21, tailSway: .36, clothSway: -.43 } },
    { time: 1.49, pose: { hipShift: -.48, bodyLean: .38, rightArm: .92, rightWrist: -.49, angleX: 2.2, angleZ: -2.1, wingLift: .19, tailSway: .42, clothSway: -.36 } },
    { time: 1.79, pose: { hipShift: -.42, bodyLean: .35, rightArm: .90, rightWrist: .53, angleX: 2, angleZ: -2, wingLift: .16, tailSway: .38, clothSway: -.31 } },
    { time: 2.43, pose: { hipShift: -.18, bodyDip: .17, bodyLean: .11, rightArm: .13, rightWrist: -.12, angleZ: -.35, wingLift: -.14, tailSway: -.14, clothSway: .26 } },
    { time: gestureDuration.wave },
  ],
  bow: [
    { time: 0 },
    { time: .33, pose: { hipShift: .19, bodyDip: -.18, bodyLean: -.24, angleY: -.55, leftArm: .21, rightArm: .15 } },
    { time: 1.05, pose: { hipShift: -.31, bodyDip: .83, bodyLean: .32, angleY: 4.7, angleZ: 1.55, leftArm: -.42, rightArm: -.42, rightWrist: -.31, wingLift: -.56, leftLid: .54, rightLid: .54, clothSway: -.27 } },
    { time: 1.61, pose: { hipShift: -.33, bodyDip: .79, bodyLean: .32, angleY: 4.1, angleZ: 1.8, leftArm: -.39, rightArm: -.39, rightWrist: -.27, wingLift: -.52, leftLid: .44, rightLid: .44, tailSway: -.31, clothSway: -.37 } },
    { time: 2.44, pose: { hipShift: .12, bodyDip: -.09, bodyLean: -.12, angleY: -.48, wingLift: .16, tailSway: .19, clothSway: .28 } },
    { time: gestureDuration.bow },
  ],
  stretch: [
    { time: 0 },
    { time: .50, pose: { hipShift: .12, bodyDip: .24, bodyLean: .25, angleY: 1.8, leftArm: -.33, rightArm: -.24, rightWrist: -.2, wingLift: -.51, clothSway: .16 } },
    { time: 1.36, pose: { hipShift: .27, bodyDip: -.48, bodyLean: -.40, angleY: -3.1, angleZ: -1.35, leftArm: .85, rightArm: .72, rightWrist: .42, wingLift: .85, tailSway: .38, clothSway: .42, leftLid: .20, rightLid: .20 } },
    { time: 1.93, pose: { hipShift: .31, bodyDip: -.38, bodyLean: -.36, angleY: -2.4, angleZ: -.99, leftArm: .74, rightArm: .64, rightWrist: .35, wingLift: .69, tailSway: .51, clothSway: .52, leftLid: .13, rightLid: .13 } },
    { time: 2.73, pose: { hipShift: -.08, bodyDip: .12, bodyLean: .12, angleY: .83, leftArm: -.12, rightArm: -.10, wingLift: -.23, tailSway: -.31, clothSway: -.29 } },
    { time: gestureDuration.stretch },
  ],
  sway: [
    { time: 0 },
    { time: .64, pose: { hipShift: -.83, bodyDip: .21, bodyLean: .82, angleX: -1.1, angleZ: -1.6, leftArm: -.28, rightArm: .23, wingLift: -.18, tailSway: .17, clothSway: -.25 } },
    { time: 1.27, pose: { hipShift: -.34, bodyDip: .11, bodyLean: .31, angleX: -.48, angleZ: -.62, leftArm: -.13, rightArm: .11, wingLift: .13, tailSway: .51, clothSway: -.61 } },
    { time: 1.93, pose: { hipShift: .79, bodyDip: .15, bodyLean: -.75, angleX: 1.1, angleZ: 1.55, leftArm: .34, rightArm: -.22, rightWrist: .20, wingLift: .26, tailSway: -.18, clothSway: .19 } },
    { time: 2.47, pose: { hipShift: .40, bodyDip: .06, bodyLean: -.31, angleX: .51, angleZ: .62, leftArm: .13, rightArm: -.09, wingLift: .02, tailSway: -.49, clothSway: .63 } },
    { time: gestureDuration.sway },
  ],
};

const emotionPoses: Record<DragonEmotion, Partial<DragonEffect>> = {
  warm: { angleZ: .75, leftLid: .10, rightLid: .10, blush: .42 },
  shy: { angleX: -.8, angleY: -1.45, angleZ: 1.7, eyeY: -.1, leftLid: .24, rightLid: .24, blush: .74 },
  happy: { angleY: .65, wingLift: .18, leftLid: .15, rightLid: .15, blush: .46 },
  curious: { angleY: .7, angleZ: 1.85, eyeX: .09, eyeY: .09, leftLid: .045, rightLid: .045, blush: .08 },
  concerned: { angleY: -.65, angleZ: -1.25, leftLid: .18, rightLid: .18 },
  focused: { angleX: .45, angleY: .4, eyeY: .09, leftLid: .07, rightLid: .07 },
};

export function isDragonEffectCue(cue: DragonEffectCue): boolean {
  if (!cue || (!cue.gesture && !cue.emotion)) return false;
  return (cue.gesture === undefined || Object.prototype.hasOwnProperty.call(gestureDuration, cue.gesture))
    && (cue.emotion === undefined || Object.prototype.hasOwnProperty.call(emotionPoses, cue.emotion));
}

/** A short additive pose and face accent. Actual audio remains the only mouth input. */
export function sampleDragonEffect(cue: DragonEffectCue, age: number, intensity: number): DragonEffect | null {
  if (!isDragonEffectCue(cue) || !Number.isFinite(age) || age < 0 || !Number.isFinite(intensity) || intensity <= 0) return null;
  const gestureEnd = cue.gesture ? gestureDuration[cue.gesture] : 0;
  const emotionEnd = cue.emotion ? Math.max(2.6, gestureEnd) : 0;
  if (age >= Math.max(gestureEnd, emotionEnd)) return null;

  const pose: DragonEffect = {
    angleX: 0, angleY: 0, angleZ: 0, eyeX: 0, eyeY: 0,
    wingLift: 0, tailSway: 0, leftLid: 0, rightLid: 0, blush: 0,
    bodyLean: 0, hipShift: 0, bodyDip: 0, leftArm: 0, rightArm: 0, rightWrist: 0, clothSway: 0,
  };
  const weight = clamp(intensity);
  if (cue.emotion) {
    const emotion = emotionPoses[cue.emotion];
    const blend = ease(age / .3) * ease((emotionEnd - age) / .64) * weight;
    for (const key of Object.keys(emotion) as (keyof DragonEffect)[]) {
      pose[key] = (emotion[key] ?? 0) * blend;
    }
  }
  const frames = cue.gesture && bodyGestures[cue.gesture];
  if (frames && age < gestureEnd) {
    const next = frames.findIndex(frame => frame.time > age);
    const start = frames[next - 1];
    const end = frames[next];
    const phase = ease((age - start.time) / (end.time - start.time));
    for (const key of Object.keys(pose) as (keyof DragonEffect)[]) {
      const from = start.pose?.[key] ?? 0;
      const to = end.pose?.[key] ?? 0;
      pose[key] += (from + (to - from) * phase) * weight;
    }
  }
  const gesture = ease(age / .38) * ease((gestureEnd - age) / .68) * weight;
  switch (cue.gesture) {
    case 'peek':
      pose.angleX += 2.0 * gesture;
      pose.angleY += 2.45 * gesture;
      pose.angleZ -= 2.25 * gesture;
      pose.eyeX += .13 * gesture;
      pose.eyeY += .09 * gesture;
      pose.wingLift += .24 * gesture;
      pose.tailSway += .25 * Math.sin(age * 4.6) * gesture;
      pose.bodyLean -= .15 * gesture;
      pose.hipShift += .14 * gesture;
      pose.rightArm += .12 * gesture;
      pose.leftLid += .86 * ease((age - .48) / .13) * ease((.94 - age) / .22) * weight;
      break;
    case 'flutter':
      pose.angleY += 1.05 * gesture;
      pose.wingLift += .65 * Math.sin(age * 9.4) * gesture;
      pose.tailSway += .52 * Math.sin(age * 5.6 + .4) * gesture;
      pose.bodyDip -= .16 * gesture;
      pose.leftArm += .13 * gesture;
      pose.rightArm += .11 * gesture;
      break;
    case 'nestle':
      pose.angleY -= 1.85 * gesture;
      pose.angleZ += 2.55 * gesture;
      pose.eyeY -= .11 * gesture;
      pose.wingLift -= .44 * gesture;
      pose.tailSway -= .31 * gesture;
      pose.bodyLean += .18 * gesture;
      pose.bodyDip += .18 * gesture;
      pose.hipShift -= .11 * gesture;
      pose.rightArm -= .16 * gesture;
      pose.leftLid += .11 * gesture;
      pose.rightLid += .11 * gesture;
      break;
  }
  pose.leftLid = clamp(pose.leftLid);
  pose.rightLid = clamp(pose.rightLid);
  return pose;
}

export function fitDragon(viewWidth: number, viewHeight: number, imageWidth: number, imageHeight: number, desktop: boolean): DragonLayout | null {
  if (![viewWidth, viewHeight, imageWidth, imageHeight].every(value => Number.isFinite(value) && value > 0)) return null;
  const bottom = desktop ? Math.min(52, viewHeight * .16) : 6;
  // Reserve space above the horns when the torso rises at the stretch peak.
  const scale = Math.min(viewWidth * .92 / imageWidth, (viewHeight - bottom - 8) / (imageHeight * 1.020));
  if (!(scale > 0)) return null;
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return { left: (viewWidth - width) / 2, top: viewHeight - bottom - height, width, height };
}

const imageAspect = dragonArtworkCrop.width / dragonArtworkCrop.height;

function segmentWeight(x: number, y: number, from: Point, to: Point, radius: number): number {
  const dx = to[0] - from[0];
  const dy = (to[1] - from[1]) / imageAspect;
  const px = x - from[0];
  const py = (y - from[1]) / imageAspect;
  const along = clamp((px * dx + py * dy) / (dx * dx + dy * dy));
  const distance = Math.hypot(px - dx * along, py - dy * along);
  return ease((radius - distance) / (radius * .70));
}

export function createDragonMesh(columns = 26, rows = 38): DragonMesh {
  const count = (columns + 1) * (rows + 1);
  const uv = new Float32Array(count * 2);
  const positions = new Float32Array(count * 2);
  const indices = new Uint16Array(columns * rows * 6);
  const headWeights = new Float32Array(count);
  const leftWingWeights = new Float32Array(count);
  const rightWingWeights = new Float32Array(count);
  const tailWeights = new Float32Array(count);
  const tailCurlWeights = new Float32Array(count);
  const leftArmWeights = new Float32Array(count);
  const rightArmWeights = new Float32Array(count);
  const rightHandWeights = new Float32Array(count);
  const hairWeights = new Float32Array(count);
  const skirtWeights = new Float32Array(count);
  const { head, hips, leftArm, rightArm, leftWing, rightWing, tail, tailCurl } = dragonLandmarks;
  const wingWeight = (x: number, y: number, wing: typeof leftWing) => {
    // The wing overlaps cloth near its root. Its free edge separates from the
    // sleeves and the right hand farther down, so shift the falloff outward.
    const side = Math.sign(wing.outerX - wing.pivot[0]);
    const inner = wing.pivot[0] + side * wing.sleeveClearance * ease((y - .324) / .15);
    const across = ease((x - inner) / (wing.outerX - inner));
    const along = ease((y - wing.top + .035) / .055) * ease((wing.bottom + .055 - y) / .09);
    return across * along;
  };
  const armWeight = (x: number, y: number, arm: typeof leftArm, radius: number) => Math.max(
    segmentWeight(x, y, arm.shoulder, arm.elbow, radius),
    segmentWeight(x, y, arm.elbow, arm.cuff, radius),
    segmentWeight(x, y, arm.cuff, arm.hand, radius),
  );
  let triangle = 0;
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      const index = row * (columns + 1) + column;
      const x = column / columns;
      const y = row / rows;
      uv[index * 2] = x;
      uv[index * 2 + 1] = y;
      headWeights[index] = ease(1 - Math.hypot((x - head[0]) / head[2], (y - head[1]) / head[3]));
      leftWingWeights[index] = wingWeight(x, y, leftWing);
      rightWingWeights[index] = wingWeight(x, y, rightWing);
      tailWeights[index] = ease((x - tail.innerX) / (tail.outerX - tail.innerX))
        * ease((y - tail.rootY) / .15) * ease((tail.endY + .07 - y) / .1);
      tailCurlWeights[index] = ease((tailCurl.innerX - x) / (tailCurl.innerX - tailCurl.outerX))
        * ease((y - tailCurl.rootY) / .064) * ease((tailCurl.endY - y) / .035);
      leftArmWeights[index] = armWeight(x, y, leftArm, .130) * ease((.420 - x) / .075)
        * ease((y - .173) / .049);
      rightArmWeights[index] = armWeight(x, y, rightArm, .205) * ease((x - .515) / .093)
        * ease((y - .171) / .056);
      rightHandWeights[index] = segmentWeight(x, y, rightArm.cuff, rightArm.hand, .172)
        * ease((x - rightArm.cuff[0] + .020) / .105);
      hairWeights[index] = Math.max(
        segmentWeight(x, y, [.352, .174], [.219, .322], .105),
        segmentWeight(x, y, [.569, .169], [.686, .306], .116),
      ) * ease((y - .173) / .136);
      skirtWeights[index] = ease((y - .418) / .22) * (1 - .76 * ease((y - .91) / .093))
        * ease((Math.abs(x - hips[0]) - .055) / .185) * (1 - .76 * Math.max(tailWeights[index], tailCurlWeights[index]));
      if (row === rows || column === columns) continue;
      const below = index + columns + 1;
      indices.set([index, index + 1, below, index + 1, below + 1, below], triangle);
      triangle += 6;
    }
  }
  positions.set(uv);
  return {
    uv, positions, indices, headWeights, leftWingWeights, rightWingWeights, tailWeights, tailCurlWeights,
    leftArmWeights, rightArmWeights, rightHandWeights, hairWeights, skirtWeights,
  };
}

/** The coordinates used to draw the texture also drive its hit test. */
export function poseDragon(mesh: DragonMesh, pose: CharacterPose, elapsed: number, intensity: number, effect: DragonEffect | null = null): void {
  const {
    uv, positions, headWeights, leftWingWeights, rightWingWeights, tailWeights, tailCurlWeights,
    leftArmWeights, rightArmWeights, rightHandWeights, hairWeights, skirtWeights,
  } = mesh;
  const { neck, hips, leftArm, rightArm, leftWing, rightWing } = dragonLandmarks;
  const headX = clamp(pose.angleX + (effect?.angleX ?? 0), -9.5, 9.5);
  const headY = clamp(pose.angleY + (effect?.angleY ?? 0), -8.5, 8.5);
  const headTilt = clamp(pose.angleZ + (effect?.angleZ ?? 0), -7.2, 7.2) * .020;
  const wingAccent = effect?.wingLift ?? 0;
  const leftLift = clamp((.72 * Math.sin(elapsed * 1.58) + .28 * Math.sin(elapsed * .79 + .45)) * intensity + wingAccent, -1.45, 1.45);
  const rightLift = clamp((.74 * Math.sin(elapsed * 1.58 + .48) + .26 * Math.sin(elapsed * .79 + .92)) * intensity + wingAccent, -1.45, 1.45);
  const tailPhase = elapsed * 1.13;
  const tailAccent = effect?.tailSway ?? 0;
  const bodyDrift = pose.bodyX * .0024;
  const rise = pose.breath * .008;
  const lean = (effect?.bodyLean ?? 0) * .102;
  const hipShift = (effect?.hipShift ?? 0) * .043;
  const dip = (effect?.bodyDip ?? 0) * .043;
  const cloth = (effect?.clothSway ?? 0) * .042;
  const leftAngle = (effect?.leftArm ?? 0) * .164;
  const rightAngle = (effect?.rightArm ?? 0) * -.121;
  const wristAngle = (effect?.rightWrist ?? 0) * -.196;
  const leftCos = Math.cos(leftAngle) - 1;
  const rightCos = Math.cos(rightAngle) - 1;
  const wristCos = Math.cos(wristAngle) - 1;
  const leftSin = Math.sin(leftAngle);
  const rightSin = Math.sin(rightAngle);
  const wristSin = Math.sin(wristAngle);
  for (let index = 0; index < uv.length / 2; index++) {
    const x = uv[index * 2];
    const y = uv[index * 2 + 1];
    const head = headWeights[index];
    const left = leftWingWeights[index] * leftLift;
    const right = rightWingWeights[index] * rightLift;
    const tail = tailWeights[index];
    const curl = tailCurlWeights[index];
    const tailBend = tail > 0 ? tail * (Math.sin(tailPhase - y * 6.4) * intensity + tailAccent) : 0;
    const curlBend = curl > 0 ? curl * (Math.sin(tailPhase + 2.2 - y * 6.4) * intensity + tailAccent * .74) : 0;
    // Move the hips and shoulders together, tapering through the legs toward
    // the grounded shoes. The cloth and the loose hair trail independently.
    const supported = ease((.954 - y) / (.954 - hips[1]));
    const bodyX = supported * (hipShift + (hips[1] - y) * lean);
    const bodyY = supported * (dip + (x - hips[0]) * lean * imageAspect * imageAspect);
    const hair = hairWeights[index] * (cloth * .58 - lean * .14);
    const skirt = skirtWeights[index] * cloth;
    const leftArmWeight = leftArmWeights[index];
    const rightArmWeight = rightArmWeights[index];
    const handWeight = rightHandWeights[index];
    const leftDX = x - leftArm.shoulder[0];
    const leftDY = (y - leftArm.shoulder[1]) / imageAspect;
    const rightDX = x - rightArm.shoulder[0];
    const rightDY = (y - rightArm.shoulder[1]) / imageAspect;
    const handDX = x - rightArm.cuff[0];
    const handDY = (y - rightArm.cuff[1]) / imageAspect;
    const armX = leftArmWeight * (leftCos * leftDX - leftSin * leftDY)
      + rightArmWeight * (rightCos * rightDX - rightSin * rightDY)
      + handWeight * (wristCos * handDX - wristSin * handDY);
    const armY = (leftArmWeight * (leftSin * leftDX + leftCos * leftDY)
      + rightArmWeight * (rightSin * rightDX + rightCos * rightDY)
      + handWeight * (wristSin * handDX + wristCos * handDY)) * imageAspect;
    positions[index * 2] = x + bodyDrift + bodyX + armX + hair + skirt
      + head * (headX * .0026 - (y - neck[1]) * headTilt)
      + left * -.018 + right * .018 + tailBend * .024 + curlBend * .015;
    positions[index * 2 + 1] = y - (1 - y) * rise + bodyY + armY + .17 * hair + (x - hips[0]) * skirt * .65
      + head * (headY * .0025 + (x - neck[0]) * headTilt)
      + left * (x - leftWing.pivot[0]) * .094
      - right * (x - rightWing.pivot[0]) * .094 + tailBend * .006 + curlBend * .005;
  }
}

export function dragonBlink(elapsed: number): number {
  const time = elapsed % 13.7;
  for (const start of [4.1, 8.8, 12.65]) {
    const age = time - start;
    if (age >= 0 && age < .087) return ease(age / .087);
    if (age >= .087 && age < .132) return 1;
    if (age >= .132 && age < .287) return 1 - ease((age - .132) / .155);
  }
  return 0;
}

export function dragonMouth(rms: number): number {
  return Number.isFinite(rms) ? clamp((rms - .009) * 5.3) : 0;
}

export function hitDragon(mesh: DragonMesh, mask: DragonAlphaMask, x: number, y: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const { uv, positions, indices } = mesh;
  for (let start = 0; start < indices.length; start += 3) {
    const a = indices[start] * 2;
    const b = indices[start + 1] * 2;
    const c = indices[start + 2] * 2;
    const dx1 = positions[b] - positions[a];
    const dy1 = positions[b + 1] - positions[a + 1];
    const dx2 = positions[c] - positions[a];
    const dy2 = positions[c + 1] - positions[a + 1];
    const det = dx1 * dy2 - dy1 * dx2;
    if (Math.abs(det) < 1e-9) continue;
    const px = x - positions[a];
    const py = y - positions[a + 1];
    const s = (px * dy2 - py * dx2) / det;
    const t = (dx1 * py - dy1 * px) / det;
    if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
    const u = uv[a] + s * (uv[b] - uv[a]) + t * (uv[c] - uv[a]);
    const v = uv[a + 1] + s * (uv[b + 1] - uv[a + 1]) + t * (uv[c + 1] - uv[a + 1]);
    const column = clamp(Math.floor(u * mask.width), 0, mask.width - 1);
    const row = clamp(Math.floor(v * mask.height), 0, mask.height - 1);
    if (mask.alpha[row * mask.width + column] > 32) return true;
  }
  return false;
}
