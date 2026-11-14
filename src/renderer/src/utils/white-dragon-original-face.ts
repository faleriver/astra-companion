import { dragonLandmarks } from './white-dragon-rig';
import type { WhiteDragonOriginalPose } from './white-dragon-original-motion';

export type WhiteDragonOriginalFace = Pick<WhiteDragonOriginalPose, 'eyeX' | 'eyeY' | 'leftBlink' | 'rightBlink' | 'blush'> & { mouth: number };
/** Immutable, already registered local regions. Original-view experiment only.
 * The live compositor remains the sole writer of lids and audio mouth opening. */
export type WhiteDragonFaceRegion = 'eyeL' | 'eyeR' | 'mouth' | 'effects';
export type WhiteDragonFaceExpression = {
  readonly id: 'neutral' | 'soft_smile' | 'listening' | 'shy';
  readonly width: number;
  readonly height: number;
  readonly regions: Readonly<Record<WhiteDragonFaceRegion, Uint8ClampedArray>>;
  readonly drawings?: {
    /** Open 75/50/25/0, independently supplied for each eye. */
    readonly eyeL: readonly Uint8ClampedArray[];
    readonly eyeR: readonly Uint8ClampedArray[];
    /** Actual slight/vertical/wide local mouth drawings, not phonemes. */
    readonly mouth: readonly Uint8ClampedArray[];
  };
};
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
  let expression: WhiteDragonFaceExpression | undefined;
  const base = ctx.createImageData(width, height);
  const source = ctx.createImageData(width, height);
  base.data.set(original.data);

  function select(next?: WhiteDragonFaceExpression): void {
    if (next === expression) return;
    if (next && (next.width !== width || next.height !== height
      || Object.values(next.regions).some(region => region.length !== original.data.length)
      || next.drawings && (next.drawings.eyeL.length !== 4 || next.drawings.eyeR.length !== 4 || next.drawings.mouth.length !== 3
        || Object.values(next.drawings).some(frames => frames.some(frame => frame.length !== original.data.length))))) {
      throw new Error('DRAGON_FACE_EXPRESSION_REGISTRATION');
    }
    base.data.set(original.data);
    if (next) {
      // Disjoint region masks avoid two owners of the same pixel. Effects
      // are a base layer too: they can never overpaint a newly closed lid.
      for (const region of Object.values(next.regions)) {
        for (let p = 0; p < region.length; p += 4) {
          if (original.data[p + 3] < 245) continue;
          const alpha = region[p + 3] / 255;
          for (let k = 0; k < 3; k++) base.data[p + k] += (region[p + k] - base.data[p + k]) * alpha;
        }
      }
    }
    expression = next;
  }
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
      if (source.data[p + 3] < 245) continue;
      const lash = smooth(.83, 1, closed) * (1 - smooth(.50, 1, Math.abs(x))) * (1 - smooth(.045, .095, Math.abs(y)));
      for (let k = 0; k < 3; k++) {
        const top = source.data[a + k] * (1 - dx) + source.data[b + k] * dx;
        const bottom = source.data[c + k] * (1 - dx) + source.data[d + k] * dx;
        const moved = (top * (1 - dy) + bottom * dy) * (1 - lash) + ink[k] * lash;
        working.data[p + k] = source.data[p + k] * (1 - feather) + moved * feather;
      }
    }
  }

  function authored(region: WhiteDragonFaceRegion, drawing?: Uint8ClampedArray): void {
    if (!drawing || !expression) return;
    const rest = expression.regions[region];
    for (let p = 0; p < drawing.length; p += 4) {
      if (original.data[p + 3] < 245) continue;
      // A new eyelid/mouth replaces its own rest drawing. It must not be
      // composited over the previous painted pupil/lip (ghosting).
      if (rest[p + 3]) for (let k = 0; k < 3; k++) source.data[p + k] = original.data[p + k];
      const alpha = drawing[p + 3] / 255;
      for (let k = 0; k < 3; k++) source.data[p + k] += (drawing[p + k] - source.data[p + k]) * alpha;
    }
  }

  return {
    apply(face: WhiteDragonOriginalFace, next?: WhiteDragonFaceExpression): void {
      select(next);
      const active = Boolean(expression || face.eyeX || face.eyeY || face.leftBlink || face.rightBlink || face.blush || face.mouth > .01);
      if (!active) {
        if (altered) ctx.putImageData(original, left, top);
        altered = false;
        return;
      }
      source.data.set(base.data);
      const opening = unit(face.mouth), leftClosed = unit(face.leftBlink), rightClosed = unit(face.rightBlink);
      const drawings = expression?.drawings;
      if (drawings) {
        const lid = (closed: number) => closed <= .125 ? -1
          : Math.max(0, Math.min(3, 3 - Math.round((expression?.id === 'shy' ? .5 : 1) * (1 - closed) * 4)));
        authored('eyeL', drawings.eyeL[lid(leftClosed)]);
        authored('eyeR', drawings.eyeR[lid(rightClosed)]);
        authored('mouth', opening < .10 ? undefined : drawings.mouth[opening < .40 ? 0 : opening < .75 ? 1 : 2]);
      }
      working.data.set(source.data);
      // Supplied drawings have no accepted independent iris extension.
      // Keep their gaze in-source; never translate the entire painted eye.
      eye(leftEye, eyeSlopes[0], drawings ? 0 : leftClosed, drawings ? 0 : face.eyeX, drawings ? 0 : face.eyeY);
      eye(rightEye, eyeSlopes[1], drawings ? 0 : rightClosed, drawings ? 0 : face.eyeX, drawings ? 0 : face.eyeY);
      if (face.blush || face.mouth > .01) {
        for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
          const u = (left + col + .5) / w, v = (top + row + .5) / h, p = (row * width + col) * 4;
          if (working.data[p + 3] < 245) continue;
          const cheek = ([x, y, rx, ry]: typeof leftCheek) => 1 - smooth(.10, 1, ((u - x) / rx) ** 2 + ((v - y) / ry) ** 2);
          const tint = Math.max(cheek(leftCheek), cheek(rightCheek)) * unit(face.blush)
            * smooth(3, 14, base.data[p] - base.data[p + 1]);
          working.data[p] += 3 * tint; working.data[p + 1] -= 17 * tint; working.data[p + 2] -= 8 * tint;
          const mx = (u - mouth[0]) / mouth[2];
          const my = ((v - mouth[1]) / mouth[3] - .14 * opening) / (.12 + .88 * opening);
          const cover = (drawings ? 0 : .93) * (1 - smooth(.75, 1.05, Math.hypot(mx, my))) * smooth(.01, .19, opening);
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
