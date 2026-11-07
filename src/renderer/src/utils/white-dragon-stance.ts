import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';
import { dragonArtworkCrop, type DragonLayout } from './white-dragon-rig';

type Point = readonly [number, number];
type Channels = Pick<WhiteDragonPerformancePose, 'hipShift' | 'hipTurn' | 'nearKnee' | 'farKnee' | 'nearAnkle' | 'farAnkle'>;
type Chain = { hip: Point; knee: Point; ankle: Point; sole: readonly Point[] };
type Leg = Chain & { rest: Chain; flex: number; ankleFlex: number };
const pelvisPivot: Point = [414, 555];
// Registered against the 903 × 1379 original crop and the fitted Blender view.
const near: Chain = { hip: [378, 559], knee: [374, 853], ankle: [396, 1168],
  sole: [[391, 1320], [408, 1332], [411, 1347]] };
const far: Chain = { hip: [450, 562], knee: [466, 884], ankle: [476, 1218],
  sole: [[508, 1256], [454, 1287], [441, 1293]] };
const { width: artWidth, height: artHeight } = dragonArtworkCrop;
export const stancePlate = { left: 274, top: 631, width: 270, height: 676, layers: 5 } as const;
const { left, top, width, height } = stancePlate;
const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const bounded = (value = 0) => Number.isFinite(value) ? clamp(value, -1, 1) : 0;
const smooth = (low: number, high: number, value: number) => {
  const t = clamp((value - low) / (high - low));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, amount: number) => a + (b - a) * amount;

export function sampleWhiteDragonStance(pose: Partial<Channels>) {
  const shift = bounded(pose.hipShift), turn = bounded(pose.hipTurn);
  const nearFlex = bounded(pose.nearKnee), farFlex = bounded(pose.farKnee);
  const nearAnkle = bounded(pose.nearAnkle), farAnkle = bounded(pose.farAnkle);
  const active = Math.max(Math.abs(shift), Math.abs(turn), Math.abs(nearFlex), Math.abs(farFlex),
    Math.abs(nearAnkle), Math.abs(farAnkle));
  const dx = 24 * shift, dy = 4 * Math.abs(shift) + 9 * Math.max(nearFlex, farFlex, 0);
  const roll = turn * .039, widthScale = 1 - .12 * Math.abs(turn);
  const c = Math.cos(roll), s = Math.sin(roll);
  const placeHip = ([x, y]: Point): Point => {
    const horizontal = (x - pelvisPivot[0]) * widthScale, vertical = y - pelvisPivot[1];
    return [pelvisPivot[0] + dx + horizontal * c - vertical * s, pelvisPivot[1] + dy + horizontal * s + vertical * c];
  };
  const placeLeg = (rest: Chain, flex: number, ankleFlex: number, foreground: boolean): Leg => {
    const hip = placeHip(rest.hip);
    // Flexion toward the camera shortens the projected segments. Keep the
    // fitted footprint instead of forcing a sideways bend at 2D bone length.
    const knee: Point = [rest.knee[0] + (hip[0] - rest.hip[0]) * (foreground ? .37 : .71) + flex * (foreground ? -25 : 10),
      rest.knee[1] + (hip[1] - rest.hip[1]) * .38 - flex * (foreground ? 17 : 10)];
    return { ...rest, hip, knee, rest, flex, ankleFlex };
  };
  return { active, dx, dy, roll, widthScale, near: placeLeg(near, nearFlex, nearAnkle, true),
    far: placeLeg(far, farFlex, farAnkle, false) };
}

type Stance = ReturnType<typeof sampleWhiteDragonStance>;

/** The bodice and skirt waist share this deformation. Blend out before the
 * independently bound legs and their skirt-opening plates take over. */
export function stanceWaistSource(x: number, y: number, stance: Stance): Point {
  if (!stance.active) return [x, y];
  const weight = smooth(.264, .390, y) * (1 - smooth(.420, .575, y))
    * smooth(.22, .35, x) * (1 - smooth(.57, .73, x));
  const px = x * artWidth - pelvisPivot[0], py = y * artHeight - pelvisPivot[1];
  return [x - weight * (stance.dx - stance.roll * py + (stance.widthScale - 1) * px) / artWidth,
    y - weight * (stance.dy + stance.roll * px) / artHeight];
}

function inverseBone(from: Point, to: Point, restFrom: Point, restTo: Point) {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const rx = restTo[0] - restFrom[0], ry = restTo[1] - restFrom[1];
  const length = Math.hypot(dx, dy), restLength = Math.hypot(rx, ry);
  const inverseLength = 1 / length, inverseLengthSquared = inverseLength * inverseLength;
  return (x: number, y: number, out: number[]) => {
    const ox = x - from[0], oy = y - from[1];
    const along = (ox * dx + oy * dy) * inverseLengthSquared;
    const across = (oy * dx - ox * dy) * inverseLength / restLength;
    out[0] = restFrom[0] + along * rx - across * ry;
    out[1] = restFrom[1] + along * ry + across * rx;
  };
}

type Bounds = { minX: number; maxX: number; minY: number; maxY: number };

function inverseLeg(leg: Leg, bounds: Bounds, leftX: number, rightX: number) {
  const upper = inverseBone(leg.hip, leg.knee, leg.rest.hip, leg.rest.knee);
  const lower = inverseBone(leg.knee, leg.ankle, leg.rest.knee, leg.rest.ankle);
  const [ax, ay] = leg.ankle;
  const other = [0, 0], edge = [0, 0];
  let y = 0, bend = 0, cuff = 0, flex = 0, minX = 0, maxX = 0;
  const map = (x: number, out: number[]) => {
    // Ankle flex changes the distal shin tangent above the pinned shoe.
    // Both maps are identical at the shoe opening and beneath it.
    if (y >= ay) { out[0] = x; out[1] = y; return; }
    if (bend < 1) upper(x, y, out);
    if (bend > 0) {
      lower(x, y, other);
      if (bend === 1) { out[0] = other[0]; out[1] = other[1]; }
      else { out[0] = mix(out[0], other[0], bend); out[1] = mix(out[1], other[1], bend); }
    }
    out[0] = mix(out[0], x, cuff) - flex * 22;
    out[1] = mix(out[1], y, cuff) + flex * 4 * clamp((x - ax) / 28, -1, 1);
  };
  return {
    prepareRow(sourceY: number) {
      y = sourceY;
      bend = smooth(leg.knee[1] - 52, leg.knee[1] + 50, y);
      cuff = smooth(ay - 48, ay, y);
      flex = smooth(ay - 149, ay - 74, y) * (1 - cuff) * leg.ankleFlex;
      map(leftX, edge);
      const [fromX, fromY] = edge;
      map(rightX, edge);
      // X is affine on a row. Y adds a bounded ankle correction, so expand
      // its endpoint range by the full correction before culling the row.
      const margin = Math.abs(flex) * 8 + .001;
      if (Math.min(fromY, edge[1]) - margin > bounds.maxY || Math.max(fromY, edge[1]) + margin < bounds.minY) {
        minX = Infinity;
        maxX = -Infinity;
        return;
      }
      const slope = (edge[0] - fromX) / (rightX - leftX);
      minX = -Infinity;
      maxX = Infinity;
      if (Math.abs(slope) > 1e-7) {
        const a = leftX + (bounds.minX - fromX) / slope;
        const b = leftX + (bounds.maxX - fromX) / slope;
        minX = Math.min(a, b) - .001;
        maxX = Math.max(a, b) + .001;
      }
    },
    sample(x: number, out: number[]) {
      if (x < minX || x > maxX) return false;
      map(x, out);
      return true;
    },
  };
}

const alphaBounds = new WeakMap<ImageData, readonly Bounds[]>();

function atlasBounds(atlas: ImageData) {
  const cached = alphaBounds.get(atlas);
  if (cached) return cached;
  const bounds = Array.from({ length: stancePlate.layers }, (_, layer) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!atlas.data[(y * atlas.width + layer * width + x) * 4 + 3]) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    // Include both neighboring taps of the original bilinear filter.
    return { minX: minX + left - .5, maxX: maxX + left + 1.5,
      minY: minY + top - .5, maxY: maxY + top + 1.5 };
  });
  alphaBounds.set(atlas, bounds);
  return bounds;
}

function atlasSampler(atlas: ImageData, bounds: readonly Bounds[]) {
  const { data, width: pitch } = atlas;
  return (layer: number, x: number, y: number, color: number[]) => {
    const region = bounds[layer];
    if (x < region.minX || x > region.maxX || y < region.minY || y > region.maxY) return 0;
    const u = x - left - .5, v = y - top - .5;
    if (u < 0 || v < 0 || u >= width - 1 || v >= height - 1) return 0;
    const ix = Math.floor(u), iy = Math.floor(v), dx = u - ix, dy = v - iy;
    const nw = (iy * pitch + layer * width + ix) * 4, sw = nw + pitch * 4;
    const a = data[nw + 3] * (1 - dx) * (1 - dy), b = data[nw + 7] * dx * (1 - dy);
    const c = data[sw + 3] * (1 - dx) * dy, d = data[sw + 7] * dx * dy;
    const alpha = (a + b + c + d) / 255;
    if (!alpha) return 0;
    for (let channel = 0; channel < 3; channel++) {
      color[channel] = (a * data[nw + channel] + b * data[nw + 4 + channel]
        + c * data[sw + channel] + d * data[sw + 4 + channel]) / 255;
    }
    return alpha;
  };
}

function sourceOver(rgba: number[], color: number[], alpha: number): void {
  if (!alpha) return;
  const below = 1 - alpha;
  for (let channel = 0; channel < 3; channel++) {
    rgba[channel] = rgba[channel] * below + color[channel];
  }
  rgba[3] = alpha + rgba[3] * below;
}

/** Composite the registered lining, both legs, fixed shoes and the front
 * slit, in that order. The feather stays inside the opaque gown. */
export function paintWhiteDragonStance(output: ImageData, atlas: ImageData, layout: DragonLayout, stance: Stance): void {
  const gain = smooth(0, .19, stance.active);
  if (!gain) return;
  const sx = layout.width / artWidth, sy = layout.height / artHeight;
  // Both inverse leg maps are already identity below the lower ankle. Blend
  // into the original before that line so a fixed shoe is never re-filtered
  // through the atlas or tinted as the stance gain changes.
  const ankleLimit = Math.max(stance.near.ankle[1], stance.far.ankle[1]);
  const x0 = Math.max(0, Math.floor(layout.left + left * sx));
  const y0 = Math.max(0, Math.floor(layout.top + top * sy));
  const x1 = Math.min(output.width, Math.ceil(layout.left + (left + width) * sx));
  const y1 = Math.min(output.height, Math.ceil(layout.top + ankleLimit * sy));
  if (x0 >= x1 || y0 >= y1) return;
  const bounds = atlasBounds(atlas), sample = atlasSampler(atlas, bounds);
  const sourceX = new Float64Array(x1 - x0), edgeX = new Float64Array(sourceX.length), openings = new Float64Array(sourceX.length);
  for (let col = 0; col < sourceX.length; col++) {
    const x = (x0 + col + .5 - layout.left) / sx;
    sourceX[col] = x;
    edgeX[col] = gain * (smooth(left + 4, left + 36, x) * (1 - smooth(left + width - 33, left + width - 4, x)));
    openings[col] = -2.5 + 8 * smooth(338, 419, x);
  }
  const firstX = sourceX[0], lastX = sourceX[sourceX.length - 1];
  const nearMap = inverseLeg(stance.near, bounds[1], firstX, lastX);
  const farMap = inverseLeg(stance.far, bounds[2], firstX, lastX);
  const mapped = [0, 0], rgba = [0, 0, 0, 0], front = [0, 0, 0], color = [0, 0, 0];
  const contact = clamp(stance.near.flex + stance.far.flex * .3, -.45, .65);
  const pixels = output.data;
  for (let row = y0; row < y1; row++) {
    const y = (row + .5 - layout.top) / sy;
    const edgeY = smooth(top + 4, top + 53, y) * (1 - smooth(ankleLimit - 34, ankleLimit, y));
    if (edgeY <= .001) continue;
    const hang = 1 - smooth(688, 1045, y);
    const kneeBand = contact * (smooth(704, 824, y) * (1 - smooth(916, 1060, y)));
    const clothShift = stance.dx * .42 * hang;
    const liningY = y - .30 * stance.dy * hang, frontY = y - .52 * stance.dy * hang;
    nearMap.prepareRow(y);
    farMap.prepareRow(y);
    const rowStart = (row * output.width + x0) * 4;
    for (let col = 0; col < sourceX.length; col++) {
      const index = rowStart + col * 4;
      if (pixels[index + 3] < 245) continue;
      const amount = edgeX[col] * edgeY;
      if (amount <= .001) continue;
      const x = sourceX[col], cloth = clothShift + kneeBand * openings[col];
      const frontAlpha = sample(4, x - cloth, frontY, front);
      if (frontAlpha === 1) {
        // Opaque pixels cover all four underlying layers exactly.
        for (let channel = 0; channel < 3; channel++) {
          pixels[index + channel] = pixels[index + channel] * (1 - amount) + front[channel] * amount;
        }
        continue;
      }
      rgba[0] = rgba[1] = rgba[2] = rgba[3] = 0;
      sourceOver(rgba, color, sample(0, x - .48 * cloth, liningY, color));
      if (farMap.sample(x, mapped)) sourceOver(rgba, color, sample(2, mapped[0], mapped[1], color));
      if (nearMap.sample(x, mapped)) sourceOver(rgba, color, sample(1, mapped[0], mapped[1], color));
      sourceOver(rgba, color, sample(3, x, y, color));
      sourceOver(rgba, front, frontAlpha);
      if (rgba[3] < .03) continue;
      const coverage = amount * rgba[3];
      for (let channel = 0; channel < 3; channel++) {
        pixels[index + channel] = pixels[index + channel] * (1 - coverage) + rgba[channel] * amount;
      }
    }
  }
}
