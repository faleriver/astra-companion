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
  mouth: [.4696, .1504, .010, .0051] as Feature,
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
}

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const ease = (value: number) => {
  const unit = clamp(value);
  return unit * unit * (3 - 2 * unit);
};

export function fitDragon(viewWidth: number, viewHeight: number, imageWidth: number, imageHeight: number, desktop: boolean): DragonLayout | null {
  if (![viewWidth, viewHeight, imageWidth, imageHeight].every(value => Number.isFinite(value) && value > 0)) return null;
  const bottom = desktop ? Math.min(52, viewHeight * .16) : 6;
  const scale = Math.min(viewWidth * .92 / imageWidth, (viewHeight - bottom - 8) / imageHeight);
  if (!(scale > 0)) return null;
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return { left: (viewWidth - width) / 2, top: viewHeight - bottom - height, width, height };
}

export function createDragonMesh(columns = 22, rows = 32): DragonMesh {
  const count = (columns + 1) * (rows + 1);
  const uv = new Float32Array(count * 2);
  const positions = new Float32Array(count * 2);
  const indices = new Uint16Array(columns * rows * 6);
  const headWeights = new Float32Array(count);
  const leftWingWeights = new Float32Array(count);
  const rightWingWeights = new Float32Array(count);
  const tailWeights = new Float32Array(count);
  const tailCurlWeights = new Float32Array(count);
  const { head, leftWing, rightWing, tail, tailCurl } = dragonLandmarks;
  const wingWeight = (x: number, y: number, wing: typeof leftWing) => {
    // The wing overlaps cloth near its root. Its free edge separates from the
    // sleeves and the right hand farther down, so shift the falloff outward.
    const side = Math.sign(wing.outerX - wing.pivot[0]);
    const inner = wing.pivot[0] + side * wing.sleeveClearance * ease((y - .324) / .15);
    const across = ease((x - inner) / (wing.outerX - inner));
    const along = ease((y - wing.top + .035) / .055) * ease((wing.bottom + .055 - y) / .09);
    return across * along;
  };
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
      if (row === rows || column === columns) continue;
      const below = index + columns + 1;
      indices.set([index, index + 1, below, index + 1, below + 1, below], triangle);
      triangle += 6;
    }
  }
  positions.set(uv);
  return { uv, positions, indices, headWeights, leftWingWeights, rightWingWeights, tailWeights, tailCurlWeights };
}

/** The coordinates used to draw the texture also drive its hit test. */
export function poseDragon(mesh: DragonMesh, pose: CharacterPose, elapsed: number, intensity: number): void {
  const { uv, positions, headWeights, leftWingWeights, rightWingWeights, tailWeights, tailCurlWeights } = mesh;
  const { neck, leftWing, rightWing } = dragonLandmarks;
  const headTilt = pose.angleZ * .020;
  const leftLift = (.72 * Math.sin(elapsed * 1.58) + .28 * Math.sin(elapsed * .79 + .45)) * intensity;
  const rightLift = (.74 * Math.sin(elapsed * 1.58 + .48) + .26 * Math.sin(elapsed * .79 + .92)) * intensity;
  const tailPhase = elapsed * 1.13;
  const bodyDrift = pose.bodyX * .0024;
  const rise = pose.breath * .008;
  for (let index = 0; index < uv.length / 2; index++) {
    const x = uv[index * 2];
    const y = uv[index * 2 + 1];
    const head = headWeights[index];
    const left = leftWingWeights[index] * leftLift;
    const right = rightWingWeights[index] * rightLift;
    const tail = tailWeights[index] * intensity;
    const curl = tailCurlWeights[index] * intensity;
    const tailBend = tail > 0 ? Math.sin(tailPhase - y * 6.4) * tail : 0;
    const curlBend = curl > 0 ? Math.sin(tailPhase + 2.2 - y * 6.4) * curl : 0;
    positions[index * 2] = x + bodyDrift
      + head * (pose.angleX * .0026 - (y - neck[1]) * headTilt)
      + left * -.018 + right * .018 + tailBend * .024 + curlBend * .015;
    positions[index * 2 + 1] = y - (1 - y) * rise
      + head * (pose.angleY * .0025 + (x - neck[0]) * headTilt)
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
