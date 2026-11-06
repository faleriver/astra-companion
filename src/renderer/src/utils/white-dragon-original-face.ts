import { dragonLandmarks } from './white-dragon-rig';
import type { WhiteDragonOriginalPose } from './white-dragon-original-motion';

export type WhiteDragonOriginalFace = Pick<WhiteDragonOriginalPose, 'eyeX' | 'eyeY' | 'leftBlink' | 'rightBlink' | 'blush'> & { mouth: number };
const unit = (value: number) => Math.max(0, Math.min(1, value));
const ink = [64, 46, 74];
const smooth = (low: number, high: number, value: number) => {
  const t = unit((value - low) / (high - low));
  return t * t * (3 - 2 * t);
};

/** Re-sample only the face of the approved drawing. No pixels on its body,
 * apparel or silhouette are writable through this compositor. */
export function createOriginalDragonFace(artwork: HTMLCanvasElement) {
  const ctx = artwork.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('DRAGON_FACE_UNAVAILABLE');
  const { width: w, height: h } = artwork;
  const left = Math.floor(w * .398), top = Math.floor(h * .101);
  const width = Math.ceil(w * .533) - left, height = Math.ceil(h * .171) - top;
  const original = ctx.getImageData(left, top, width, height);
  const working = ctx.createImageData(width, height);
  let altered = false;
  const { leftEye, rightEye, leftCheek, rightCheek, mouth, eyeSlopes } = dragonLandmarks;

  function eye(feature: typeof leftEye, slope: number, closed: number, gazeX: number, gazeY: number): void {
    if (!closed && !gazeX && !gazeY) return;
    const [cx, cy, halfX, halfY] = feature;
    for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
      const u = (left + col + .5) / w, v = (top + row + .5) / h;
      const x = (u - cx) / halfX, y = (v - cy - slope * (u - cx)) / halfY;
      const feather = (1 - smooth(.83, 1.20, Math.abs(x))) * (1 - smooth(1.05, 1.53, Math.abs(y)));
      if (!feather) continue;
      const targetU = u - halfX * gazeX * .15 * feather * (1 - closed);
      let targetV = v + halfY * gazeY * .19 * feather * (1 - closed);
      if (closed > 0) {
        const aperture = Math.max(.065, 1 - closed), depth = Math.abs(y);
        const sourceRow = depth < aperture ? y / aperture : Math.sign(y) * (1 + .53 * smooth(aperture, 1.53, depth));
        const lidV = cy + slope * (targetU - cx) + sourceRow * halfY;
        targetV += (lidV - targetV) * smooth(0, .20, closed);
      }
      const tx = Math.max(0, Math.min(width - 1, targetU * w - left - .5));
      const ty = Math.max(0, Math.min(height - 1, targetV * h - top - .5));
      const x0 = Math.floor(tx), y0 = Math.floor(ty), x1 = Math.min(x0 + 1, width - 1), y1 = Math.min(y0 + 1, height - 1);
      const dx = tx - x0, dy = ty - y0;
      const a = (y0 * width + x0) * 4, b = (y0 * width + x1) * 4, c = (y1 * width + x0) * 4, d = (y1 * width + x1) * 4;
      const p = (row * width + col) * 4;
      if (original.data[p + 3] < 245) continue;
      const lash = smooth(.83, 1, closed) * (1 - smooth(.50, 1, Math.abs(x))) * (1 - smooth(.045, .095, Math.abs(y)));
      for (let k = 0; k < 3; k++) {
        const top = original.data[a + k] * (1 - dx) + original.data[b + k] * dx;
        const bottom = original.data[c + k] * (1 - dx) + original.data[d + k] * dx;
        const moved = (top * (1 - dy) + bottom * dy) * (1 - lash) + ink[k] * lash;
        working.data[p + k] = original.data[p + k] * (1 - feather) + moved * feather;
      }
    }
  }

  return {
    apply(face: WhiteDragonOriginalFace): void {
      const active = Boolean(face.eyeX || face.eyeY || face.leftBlink || face.rightBlink || face.blush || face.mouth > .01);
      if (!active) {
        if (altered) ctx.putImageData(original, left, top);
        altered = false;
        return;
      }
      working.data.set(original.data);
      eye(leftEye, eyeSlopes[0], unit(face.leftBlink), face.eyeX, face.eyeY);
      eye(rightEye, eyeSlopes[1], unit(face.rightBlink), face.eyeX, face.eyeY);
      const opening = unit(face.mouth);
      if (face.blush || face.mouth > .01) {
        for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
          const u = (left + col + .5) / w, v = (top + row + .5) / h, p = (row * width + col) * 4;
          if (working.data[p + 3] < 245) continue;
          const cheek = ([x, y, rx, ry]: typeof leftCheek) => 1 - smooth(.10, 1, ((u - x) / rx) ** 2 + ((v - y) / ry) ** 2);
          const tint = Math.max(cheek(leftCheek), cheek(rightCheek)) * unit(face.blush)
            * smooth(3, 14, original.data[p] - original.data[p + 1]);
          working.data[p] += 3 * tint; working.data[p + 1] -= 17 * tint; working.data[p + 2] -= 8 * tint;
          const mx = (u - mouth[0]) / mouth[2];
          const my = ((v - mouth[1]) / mouth[3] - .14 * opening) / (.12 + .88 * opening);
          const cover = .93 * (1 - smooth(.75, 1.05, Math.hypot(mx, my))) * smooth(.01, .19, opening);
          if (cover > 0) {
            const light = smooth(-.35, .76, my);
            working.data[p] = working.data[p] * (1 - cover) + (69 + 69 * light) * cover;
            working.data[p + 1] = working.data[p + 1] * (1 - cover) + (38 + 36 * light) * cover;
            working.data[p + 2] = working.data[p + 2] * (1 - cover) + (56 + 33 * light) * cover;
          }
        }
      }
      ctx.putImageData(working, left, top);
      altered = true;
    },
  };
}
