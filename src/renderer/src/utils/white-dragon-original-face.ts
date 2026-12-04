import { dragonLandmarks } from './white-dragon-rig';
import { finishWhiteDragonFace } from './white-dragon-face-finish';
import type { WhiteDragonOriginalPose } from './white-dragon-original-motion';

export type WhiteDragonOriginalFace = Pick<WhiteDragonOriginalPose, 'eyeX' | 'eyeY' | 'leftBlink' | 'rightBlink' | 'blush'> & { mouth: number };
/** Immutable, already registered local regions. Original-view experiment only.
 * The live compositor remains the sole writer of lids and audio mouth opening. */
export type WhiteDragonFaceRegion = 'eyeL' | 'eyeR' | 'mouth' | 'effects';
export type WhiteDragonFaceModulation = Readonly<{
  browLift: number; browTilt: number; leftLid: number; rightLid: number; mouthCurve: number;
}>;
export type WhiteDragonFaceExpression = {
  readonly id: 'neutral' | 'soft_smile' | 'listening' | 'shy';
  readonly width: number;
  readonly height: number;
  readonly regions: Readonly<Record<WhiteDragonFaceRegion, Uint8ClampedArray>>;
  /** Bounded retiming of these exact face pixels, separate from source drawings. */
  readonly modulation?: WhiteDragonFaceModulation;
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
type MouthContour = Readonly<{ x: number; y: number; radiusX: number; radiusY: number }>;

/** Re-sample only the face of the approved drawing. No pixels on its body,
 * apparel or silhouette are writable through this compositor. */
export function createOriginalDragonFace(artwork: HTMLCanvasElement, { beauty = false } = {}) {
  const ctx = artwork.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('DRAGON_FACE_UNAVAILABLE');
  const { width: w, height: h } = artwork;
  const left = Math.floor(w * .398), top = Math.floor(h * .101);
  const width = Math.ceil(w * .533) - left, height = Math.ceil(h * .171) - top;
  const original = ctx.getImageData(left, top, width, height);
  const working = ctx.createImageData(width, height);
  let altered = false;
  let expression: WhiteDragonFaceExpression | undefined;
  let mouthContours: readonly (MouthContour | null)[] | undefined;
  const base = ctx.createImageData(width, height);
  const source = ctx.createImageData(width, height);
  const detailSource = ctx.createImageData(width, height);
  base.data.set(original.data);
  // Keep a raw immutable face for every new composition. Finish the displayed
  // neutral drawing before head/body derivatives capture it, without feeding
  // the finished pixels back into the next facial expression.
  if (beauty) {
    working.data.set(original.data);
    finishWhiteDragonFace(working.data, width, height);
    ctx.putImageData(working, left, top);
  }

  function select(next?: WhiteDragonFaceExpression): void {
    if (next === expression) return;
    if (next && expression && next.id === expression.id && next.width === expression.width
      && next.height === expression.height && next.regions === expression.regions && next.drawings === expression.drawings) {
      expression = next;
      return;
    }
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
    mouthContours = undefined;
  }
  const { leftEye, rightEye, leftCheek, rightCheek, mouth, eyeSlopes } = dragonLandmarks;
  const eyebrows = [[leftEye, eyeSlopes[0], 1], [rightEye, eyeSlopes[1], -1]] as const;
  const mouthX = mouth[0] * w - left, mouthY = mouth[1] * h - top;
  const mouthBounds = {
    left: Math.max(0, Math.floor(mouthX - mouth[2] * w * 2)),
    right: Math.min(width, Math.ceil(mouthX + mouth[2] * w * 2)),
    top: Math.max(0, Math.floor(mouthY - mouth[3] * h * 2)),
    bottom: Math.min(height, Math.ceil(mouthY + mouth[3] * h * 2)),
  };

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

  function authored(region: WhiteDragonFaceRegion, lower: Uint8ClampedArray | undefined,
    upper: Uint8ClampedArray | undefined = lower, blend = 0): void {
    if ((!lower && !upper) || !expression) return;
    const rest = expression.regions[region];
    for (let p = 0; p < source.data.length; p += 4) {
      if (original.data[p + 3] < 245) continue;
      // A new eyelid/mouth replaces its own rest drawing. It must not be
      // composited over the previous painted pupil/lip (ghosting).
      if (rest[p + 3]) for (let k = 0; k < 3; k++) source.data[p + k] = original.data[p + k];
      const lowAlpha = (lower?.[p + 3] ?? 0) / 255, highAlpha = (upper?.[p + 3] ?? 0) / 255;
      const restAlpha = rest[p + 3] / 255;
      if (!lowAlpha && !highAlpha && !restAlpha) continue;
      const a = lowAlpha * (1 - blend), b = highAlpha * blend;
      const restWeight = (lower ? 0 : 1 - blend) + (upper ? 0 : blend);
      const opacity = a + b + restAlpha * restWeight;
      for (let k = 0; k < 3; k++) {
        const colour = (lower?.[p + k] ?? 0) * a + (upper?.[p + k] ?? 0) * b
          + rest[p + k] * restAlpha * restWeight;
        source.data[p + k] = original.data[p + k] * (1 - opacity) + colour;
      }
    }
  }

  function mouthPixel(drawing: Uint8ClampedArray, x: number, y: number, channel: number): number {
    const column = Math.max(0, Math.min(width - 1, x)), row = Math.max(0, Math.min(height - 1, y));
    const l = Math.floor(column), t = Math.floor(row), r = Math.min(width - 1, l + 1), b = Math.min(height - 1, t + 1);
    const fx = column - l, fy = row - t;
    const pixel = (px: number, py: number) => {
      const offset = (py * width + px) * 4, alpha = drawing[offset + 3] / 255;
      return original.data[offset + channel] * (1 - alpha) + drawing[offset + channel] * alpha;
    };
    return (pixel(l, t) * (1 - fx) + pixel(r, t) * fx) * (1 - fy)
      + (pixel(l, b) * (1 - fx) + pixel(r, b) * fx) * fy;
  }

  function measureMouth(drawing: Uint8ClampedArray): MouthContour | null {
    const candidates = new Set<number>();
    for (let y = mouthBounds.top; y < mouthBounds.bottom; y++) for (let x = mouthBounds.left; x < mouthBounds.right; x++) {
      const offset = (y * width + x) * 4;
      if (original.data[offset + 3] < 245) continue;
      const red = mouthPixel(drawing, x, y, 0), green = mouthPixel(drawing, x, y, 1), blue = mouthPixel(drawing, x, y, 2);
      // Measure the existing lip ink and painted cavity, excluding the surrounding skin.
      if (red >= 235 || green >= 210 || blue >= 220 || red - green < 7) continue;
      candidates.add(y * width + x);
    }
    let closest: MouthContour | null = null;
    let nearest = (Math.max(mouth[2] * w, mouth[3] * h) * .9) ** 2;
    // Hair and collar ink can touch the edge of the search rectangle. Follow
    // the central lip component rather than treating all dark pixels as lips.
    for (const first of candidates) {
      candidates.delete(first);
      const pending = [first];
      let l = width, t = height, r = -1, b = -1, distance = Infinity;
      for (let index = 0; index < pending.length; index++) {
        const pixel = pending[index], x = pixel % width, y = Math.floor(pixel / width);
        l = Math.min(l, x); r = Math.max(r, x);
        t = Math.min(t, y); b = Math.max(b, y);
        distance = Math.min(distance, (x - mouthX) ** 2 + (y - mouthY) ** 2);
        // Bridge a single antialiased gap in the original closed lip line.
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const neighbour = (y + dy) * width + x + dx;
          if (candidates.delete(neighbour)) pending.push(neighbour);
        }
      }
      if (pending.length < 3 || distance >= nearest) continue;
      nearest = distance;
      closest = { x: (l + r) / 2, y: (t + b) / 2,
        radiusX: (r - l + 1) / 2 + .7, radiusY: (b - t + 1) / 2 + .65 };
    }
    return closest;
  }

  /** Align painted contours before mixing them so a moving lip has one outline. */
  function morphMouth(opening: number): boolean {
    if (!expression?.drawings) return false;
    const forms = [expression.regions.mouth, ...expression.drawings.mouth];
    mouthContours ??= forms.map(measureMouth);
    const position = opening * 3, lower = Math.min(2, Math.floor(position)), blend = position - lower;
    const start = mouthContours[lower], end = mouthContours[lower + 1];
    if (!start || !end) return false;
    const target = {
      x: start.x + (end.x - start.x) * blend, y: start.y + (end.y - start.y) * blend,
      radiusX: start.radiusX + (end.radiusX - start.radiusX) * blend,
      radiusY: start.radiusY + (end.radiusY - start.radiusY) * blend,
    };
    for (let y = mouthBounds.top; y < mouthBounds.bottom; y++) for (let x = mouthBounds.left; x < mouthBounds.right; x++) {
      const p = (y * width + x) * 4;
      if (original.data[p + 3] < 245) continue;
      const dx = (x - target.x) / target.radiusX, dy = (y - target.y) / target.radiusY;
      const weight = 1 - smooth(1.05, 1.65, Math.max(Math.abs(dx), Math.abs(dy)));
      const sx = x + (start.x + dx * start.radiusX - x) * weight;
      const sy = y + (start.y + dy * start.radiusY - y) * weight;
      const ex = x + (end.x + dx * end.radiusX - x) * weight;
      const ey = y + (end.y + dy * end.radiusY - y) * weight;
      for (let channel = 0; channel < 3; channel++) {
        source.data[p + channel] = mouthPixel(forms[lower], sx, sy, channel) * (1 - blend)
          + mouthPixel(forms[lower + 1], ex, ey, channel) * blend;
      }
    }
    return true;
  }

  function faceDetail(modulation: WhiteDragonFaceModulation, opening: number): void {
    detailSource.data.set(working.data);
    const sample = (px: number, py: number, channel: number): number => {
      const x = Math.max(0, Math.min(width - 1, px)), y = Math.max(0, Math.min(height - 1, py));
      const l = Math.floor(x), t = Math.floor(y), r = Math.min(width - 1, l + 1), b = Math.min(height - 1, t + 1);
      const fx = x - l, fy = y - t;
      const row0 = detailSource.data[(t * width + l) * 4 + channel] * (1 - fx)
        + detailSource.data[(t * width + r) * 4 + channel] * fx;
      const row1 = detailSource.data[(b * width + l) * 4 + channel] * (1 - fx)
        + detailSource.data[(b * width + r) * 4 + channel] * fx;
      return row0 * (1 - fy) + row1 * fy;
    };
    const browLift = Math.max(-1, Math.min(1, modulation.browLift));
    const browTilt = Math.max(-1, Math.min(1, modulation.browTilt));
    const curve = Math.max(-1, Math.min(1, modulation.mouthCurve));
    let lip = { x: mouthX, y: mouthY, radiusX: mouth[2] * w * .65, radiusY: mouth[3] * h * .55 };
    if (expression?.drawings) {
      mouthContours ??= [expression.regions.mouth, ...expression.drawings.mouth].map(measureMouth);
      const position = opening * 3, lower = Math.min(2, Math.floor(position)), blend = position - lower;
      const start = mouthContours[lower], end = mouthContours[lower + 1];
      if (start && end) {
        lip = { x: start.x + (end.x - start.x) * blend, y: start.y + (end.y - start.y) * blend,
          radiusX: start.radiusX + (end.radiusX - start.radiusX) * blend,
          radiusY: start.radiusY + (end.radiusY - start.radiusY) * blend };
      }
    }
    const spread = 1 + Math.max(0, curve) * .25;
    for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
      const p = (row * width + col) * 4;
      if (original.data[p + 3] < 245) continue;
      const u = (left + col + .5) / w, v = (top + row + .5) / h;
      let displacement = 0;
      for (const [feature, slope, side] of eyebrows) {
        const x = (u - feature[0]) / (feature[2] * 1.12);
        const y = (v - feature[1] + .011 - slope * (u - feature[0])) / .0048;
        const feather = (1 - smooth(.55, 1.12, Math.abs(x))) * (1 - smooth(.25, 1, Math.abs(y)));
        displacement += (browLift * 1.6 + browTilt * x * side * 1.6) * feather;
      }
      const mx = (col - lip.x) / (Math.max(3.5, lip.radiusX) * 1.35);
      const my = (row - lip.y) / (Math.max(3.5, lip.radiusY) * 1.5);
      const mouthWeight = (1 - smooth(.65, 1.3, Math.abs(mx))) * (1 - smooth(.35, 1, Math.abs(my)));
      displacement += curve * 2.45 * (mx * mx - .22) * mouthWeight;
      const horizontal = (lip.x + (col - lip.x) / spread - col) * mouthWeight;
      if (Math.abs(displacement) < .001 && Math.abs(horizontal) < .001) continue;
      for (let channel = 0; channel < 3; channel++) working.data[p + channel] = sample(col + horizontal, row + displacement, channel);
    }
  }

  return {
    apply(face: WhiteDragonOriginalFace, next?: WhiteDragonFaceExpression): void {
      select(next);
      const active = Boolean(expression || face.eyeX || face.eyeY || face.leftBlink || face.rightBlink || face.blush || face.mouth > .01);
      if (!active) {
        if (altered) {
          if (beauty) {
            working.data.set(original.data);
            finishWhiteDragonFace(working.data, width, height);
            ctx.putImageData(working, left, top);
          } else ctx.putImageData(original, left, top);
        }
        altered = false;
        return;
      }
      source.data.set(base.data);
      const modulation = expression?.modulation;
      const opening = unit(face.mouth);
      const leftClosed = unit(Math.max(face.leftBlink, modulation?.leftLid ?? 0));
      const rightClosed = unit(Math.max(face.rightBlink, modulation?.rightLid ?? 0));
      const drawings = expression?.drawings;
      if (drawings) {
        const lid = (region: 'eyeL' | 'eyeR', closed: number) => {
          if (!closed) return;
          const first = expression?.id === 'shy' ? 2 : 0;
          const position = closed * (4 - first);
          const lower = Math.floor(position), blend = position - lower;
          authored(region, lower ? drawings[region][Math.min(3, first + lower - 1)] : undefined,
            drawings[region][Math.min(3, first + lower)], blend);
        };
        lid('eyeL', leftClosed);
        lid('eyeR', rightClosed);
        if (opening > .01) {
          if (!morphMouth(opening)) {
            const position = opening * 3, lower = Math.floor(position), blend = position - lower;
            authored('mouth', lower ? drawings.mouth[Math.min(2, lower - 1)] : undefined,
              drawings.mouth[Math.min(2, lower)], blend);
          }
        }
      }
      working.data.set(source.data);
      // Supplied drawings have no accepted independent iris extension.
      // Keep their gaze in-source; never translate the entire painted eye.
      eye(leftEye, eyeSlopes[0], drawings ? 0 : leftClosed, drawings ? 0 : face.eyeX, drawings ? 0 : face.eyeY);
      eye(rightEye, eyeSlopes[1], drawings ? 0 : rightClosed, drawings ? 0 : face.eyeX, drawings ? 0 : face.eyeY);
      if (modulation) faceDetail(modulation, opening);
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
      if (beauty) finishWhiteDragonFace(working.data, width, height);
      ctx.putImageData(working, left, top);
      altered = true;
    },
  };
}
