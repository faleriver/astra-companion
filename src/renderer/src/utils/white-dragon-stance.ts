import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';
import { dragonArtworkCrop, type DragonLayout } from './white-dragon-rig';

type Point = readonly [number, number];
type Channels = Pick<WhiteDragonPerformancePose, 'hipShift' | 'hipTurn' | 'nearKnee' | 'farKnee' | 'nearAnkle' | 'farAnkle'>;
type Chain = { hip: Point; knee: Point; ankle: Point; sole: readonly Point[] };
type Leg = Chain & { rest: Chain; flex: number; ankleFlex: number; shift: Point };
export type WhiteDragonWalkFeet = { near: { x: number; y: number }; far: { x: number; y: number } };
const pelvisPivot: Point = [414, 555];
// Registered against the 903 × 1379 original crop and the fitted Blender view.
const near: Chain = { hip: [378, 559], knee: [374, 853], ankle: [396, 1168],
  sole: [[391, 1320], [408, 1332], [411, 1347]] };
const far: Chain = { hip: [450, 562], knee: [466, 884], ankle: [476, 1218],
  sole: [[508, 1256], [454, 1287], [441, 1293]] };
const { width: artWidth, height: artHeight } = dragonArtworkCrop;
export const stancePlate = { left: 274, top: 631, width: 270, height: 676, layers: 5 } as const;
/** A runtime-only plate. The historical on-disk stance atlas is unchanged. */
export const whiteDragonWalkPlate = { left: 222, top: 631, width: 374, height: 748, layers: 5 } as const;
const { left, top, width, height } = stancePlate;
const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const bounded = (value = 0) => Number.isFinite(value) ? clamp(value, -1, 1) : 0;
const smooth = (low: number, high: number, value: number) => {
  const t = clamp((value - low) / (high - low));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, amount: number) => a + (b - a) * amount;

/** Native movement/feet are CSS pixels, while the renderer's fitted layout
 * uses backing pixels. Keep this conversion independent of display density. */
export function whiteDragonWalkFeetFromCss(feet: WhiteDragonWalkFeet, layout: Pick<DragonLayout, 'width' | 'height'>,
  backingScale = 1): WhiteDragonWalkFeet | undefined {
  if (![layout.width, layout.height, backingScale].every(Number.isFinite)
    || layout.width <= 0 || layout.height <= 0 || backingScale <= 0) return;
  const sx = artWidth * backingScale / layout.width, sy = artHeight * backingScale / layout.height;
  return { near: { x: feet.near.x * sx, y: feet.near.y * sy }, far: { x: feet.far.x * sx, y: feet.far.y * sy } };
}

export function sampleWhiteDragonStance(pose: Partial<Channels>, walkFeet?: WhiteDragonWalkFeet) {
  const walking = Boolean(walkFeet && [walkFeet.near, walkFeet.far].every(foot =>
    Number.isFinite(foot.x) && Number.isFinite(foot.y) && Math.abs(foot.x) <= 100 && foot.y >= -65 && foot.y <= 4));
  const shift = bounded(pose.hipShift), turn = bounded(pose.hipTurn);
  const nearFlex = bounded(pose.nearKnee), farFlex = bounded(pose.farKnee);
  const nearAnkle = bounded(pose.nearAnkle), farAnkle = bounded(pose.farAnkle);
  const active = Math.max(walking ? 1 : 0, Math.abs(shift), Math.abs(turn), Math.abs(nearFlex), Math.abs(farFlex),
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
    const foot = walking ? (foreground ? walkFeet!.near : walkFeet!.far) : { x: 0, y: 0 };
    const offset: Point = [foot.x, foot.y];
    // Flexion toward the camera shortens the projected segments. Keep the
    // fitted footprint instead of forcing a sideways bend at 2D bone length.
    const knee: Point = [rest.knee[0] + (hip[0] - rest.hip[0]) * (foreground ? .37 : .71) + flex * (foreground ? -25 : 10) + foot.x * .42,
      rest.knee[1] + (hip[1] - rest.hip[1]) * .38 - flex * (foreground ? 17 : 10) + foot.y * .55];
    return { ...rest, hip, knee, rest, flex, ankleFlex, shift: offset,
      ankle: [rest.ankle[0] + foot.x, rest.ankle[1] + foot.y],
      sole: walking ? rest.sole.map(([x, y]) => [x + foot.x, y + foot.y] as Point) : rest.sole };
  };
  return { active, dx, dy, roll, widthScale, walking, near: placeLeg(near, nearFlex, nearAnkle, true),
    far: placeLeg(far, farFlex, farAnkle, false) };
}

export type WhiteDragonStance = ReturnType<typeof sampleWhiteDragonStance>;
type Stance = WhiteDragonStance;

export function whiteDragonStanceRect(output: Pick<ImageData, 'width' | 'height'>, layout: DragonLayout, walking = false) {
  const sx = layout.width / artWidth, sy = layout.height / artHeight;
  const region = walking ? whiteDragonWalkPlate : stancePlate;
  const x = Math.max(0, Math.floor(layout.left + region.left * sx));
  const y = Math.max(0, Math.floor(layout.top + region.top * sy));
  const right = Math.min(output.width, Math.ceil(layout.left + (region.left + region.width) * sx));
  const bottom = Math.min(output.height, Math.ceil(layout.top + (walking ? region.top + region.height : Math.max(near.ankle[1], far.ankle[1])) * sy));
  return { left: x, top: y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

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
    const shoeX = x - leg.shift[0], shoeY = y - leg.shift[1];
    if (y >= ay) { out[0] = shoeX; out[1] = shoeY; return; }
    if (bend < 1) upper(x, y, out);
    if (bend > 0) {
      lower(x, y, other);
      if (bend === 1) { out[0] = other[0]; out[1] = other[1]; }
      else { out[0] = mix(out[0], other[0], bend); out[1] = mix(out[1], other[1], bend); }
    }
    out[0] = mix(out[0], shoeX, cuff) - flex * 22;
    out[1] = mix(out[1], shoeY, cuff) + flex * 4 * clamp((x - ax) / 28, -1, 1);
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

const preparedAtlases = new WeakMap<ImageData, ReturnType<typeof prepareAtlas>>();

function prepareAtlas(atlas: ImageData) {
  const { data, width: pitch } = atlas;
  const plate = atlas.width === whiteDragonWalkPlate.width * stancePlate.layers ? whiteDragonWalkPlate : stancePlate;
  const { left, top, width, height } = plate;
  const rowStride = pitch * 4;
  // Keep byte products exact. The moving sample only interpolates products;
  // it never has to multiply each texel's three colors by its alpha again.
  const premultiplied = new Uint16Array(data.length);
  const bounds = Array.from({ length: stancePlate.layers }, (_, layer) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * rowStride + (layer * width + x) * 4;
      const alpha = data[i + 3];
      if (!alpha) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      premultiplied[i] = data[i] * alpha;
      premultiplied[i + 1] = data[i + 1] * alpha;
      premultiplied[i + 2] = data[i + 2] * alpha;
    }
    // Include both neighboring taps of the original bilinear filter.
    return { minX: minX + left - .5, maxX: maxX + left + 1.5,
      minY: minY + top - .5, maxY: maxY + top + 1.5 };
  });
  const bilinear = (a: number, b: number, c: number, d: number, dx: number, dy: number) => {
    const top = a + (b - a) * dx, bottom = c + (d - c) * dx;
    return top + (bottom - top) * dy;
  };
  const sample = (layer: number, x: number, y: number, color: number[]) => {
    const region = bounds[layer];
    if (x < region.minX || x > region.maxX || y < region.minY || y > region.maxY) return 0;
    const u = x - left - .5, v = y - top - .5;
    if (u < 0 || v < 0 || u >= width - 1 || v >= height - 1) return 0;
    // Texture bounds above establish non-negative, small inputs.
    const ix = u | 0, iy = v | 0, dx = u - ix, dy = v - iy;
    const nw = iy * rowStride + (layer * width + ix) * 4, sw = nw + rowStride;
    const a = data[nw + 3], b = data[nw + 7], c = data[sw + 3], d = data[sw + 7];
    if (!(a | b | c | d)) return 0;
    if ((a & b & c & d) === 255) {
      for (let channel = 0; channel < 3; channel++) {
        color[channel] = bilinear(data[nw + channel], data[nw + 4 + channel],
          data[sw + channel], data[sw + 4 + channel], dx, dy);
      }
      return 1;
    }
    const alpha = bilinear(a, b, c, d, dx, dy) / 255;
    if (!alpha) return 0;
    for (let channel = 0; channel < 3; channel++) {
      color[channel] = bilinear(premultiplied[nw + channel], premultiplied[nw + 4 + channel],
        premultiplied[sw + channel], premultiplied[sw + 4 + channel], dx, dy) / 255;
    }
    return alpha;
  };
  return { bounds, sample };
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
  const plate = stance.walking ? whiteDragonWalkPlate : stancePlate;
  const { left, top, width, height } = plate;
  const { left: x0, top: y0, width: columns, height: rows } = whiteDragonStanceRect(output, layout, stance.walking);
  if (!columns || !rows) return;
  let prepared = preparedAtlases.get(atlas);
  if (!prepared) {
    prepared = prepareAtlas(atlas);
    preparedAtlases.set(atlas, prepared);
  }
  const { bounds, sample } = prepared;
  const sourceX = new Float64Array(columns), edgeX = new Float64Array(columns), openings = new Float64Array(columns);
  for (let col = 0; col < sourceX.length; col++) {
    const x = (x0 + col + .5 - layout.left) / sx;
    sourceX[col] = x;
    edgeX[col] = gain * (stance.walking ? smooth(left + 2, left + 8, x) * (1 - smooth(left + width - 8, left + width - 2, x))
      : smooth(left + 4, left + 36, x) * (1 - smooth(left + width - 33, left + width - 4, x)));
    openings[col] = -2.5 + 8 * smooth(338, 419, x);
  }
  const firstX = sourceX[0], lastX = sourceX[sourceX.length - 1];
  const nearMap = inverseLeg(stance.near, bounds[1], firstX, lastX);
  const farMap = inverseLeg(stance.far, bounds[2], firstX, lastX);
  const mapped = [0, 0], rgba = [0, 0, 0, 0], front = [0, 0, 0], color = [0, 0, 0];
  const contact = clamp(stance.near.flex + stance.far.flex * .3, -.45, .65);
  const pixels = output.data;
  for (let row = y0; row < y0 + rows; row++) {
    const y = (row + .5 - layout.top) / sy;
    const edgeY = smooth(top + 4, top + 53, y) * (stance.walking ? 1 - smooth(top + height - 4, top + height, y)
      : 1 - smooth(ankleLimit - 34, ankleLimit, y));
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
      if (!stance.walking && pixels[index + 3] < 245) continue;
      const amount = edgeX[col] * edgeY;
      if (amount <= .001) continue;
      const x = sourceX[col], cloth = clothShift + kneeBand * openings[col];
      const frontAlpha = sample(4, x - cloth, frontY, front);
      if (!stance.walking && frontAlpha === 1) {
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
      if (stance.walking) {
        const baseAlpha = pixels[index + 3] / 255;
        const alpha = baseAlpha * (1 - amount) + rgba[3] * amount;
        for (let channel = 0; channel < 3; channel++) {
          pixels[index + channel] = alpha ? (pixels[index + channel] * baseAlpha * (1 - amount) + rgba[channel] * amount) / alpha : 0;
        }
        pixels[index + 3] = alpha * 255;
        continue;
      }
      if (rgba[3] < .03) continue;
      const coverage = amount * rgba[3];
      for (let channel = 0; channel < 3; channel++) {
        pixels[index + channel] = pixels[index + channel] * (1 - coverage) + rgba[channel] * amount;
      }
    }
  }
}

/** Reuse the authored lining/legs/front, split the formerly fixed shoes and
 * recover the cropped near toe from the already prepared complete original.
 * No hidden leg anatomy or new view is synthesized by this small-step rig. */
export function prepareWhiteDragonWalkingAtlas(atlas: ImageData, source: ImageData, output: ImageData): void {
  const plate = whiteDragonWalkPlate;
  if (atlas.width !== width * 5 || atlas.height !== height || source.width !== artWidth || source.height !== artHeight
    || output.width !== plate.width * 5 || output.height !== plate.height) throw new Error('DRAGON_WALK_ATLAS_DIMENSIONS');
  output.data.fill(0);
  const put = (layer: number, x: number, y: number, data: Uint8ClampedArray, offset: number) => {
    const index = ((y - plate.top) * output.width + layer * plate.width + x - plate.left) * 4;
    output.data.set(data.subarray(offset, offset + 4), index);
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    for (const layer of [0, 1, 2, 4]) put(layer, left + x, top + y, atlas.data, (y * atlas.width + layer * width + x) * 4);
    const shoe = (y * atlas.width + 3 * width + x) * 4;
    if (atlas.data[shoe + 3]) put(left + x < 438 ? 1 : 2, left + x, top + y, atlas.data, shoe);
  }
  for (let y = plate.top; y < plate.top + plate.height; y++) for (let x = plate.left; x < plate.left + plate.width; x++) {
    if (x >= left && x < left + width && y < top + height) continue;
    const offset = (y * source.width + x) * 4;
    const toeAge = y - (top + height);
    const toeLeft = toeAge <= 13 ? 366 + toeAge * .42 : 371.5 + (toeAge - 13) * .74;
    const toeRight = toeAge <= 13 ? 439 - toeAge * .38 : 434.1 - (toeAge - 13) * .93;
    const nearToe = toeAge >= 0 && x >= toeLeft && x <= toeRight;
    put(nearToe ? 1 : 4, x, y, source.data, offset);
  }
  // Historical lining has a few ankle/leg-colored pinholes and retained ink
  // at the old cut. They were hidden by fixed legs. Rebuild only that hidden
  // cuts from neighboring supplied lining pixels. Only enclosed gaps of at
  // most 16 pixels are touched; preserve larger missing areas for art review.
  for (let y = 0; y < height; y++) {
    let lo: number = width, hi = -1;
    for (let x = 0; x < width; x++) for (const layer of [1, 2, 3]) {
      if (atlas.data[(y * atlas.width + layer * width + x) * 4 + 3] > 128) {
        lo = Math.min(lo, x); hi = Math.max(hi, x);
      }
    }
    if (hi < lo) continue;
    lo = Math.max(0, lo - 6); hi = Math.min(width - 1, hi + 6);
    const clean = (x: number) => {
      const i = (y * atlas.width + x) * 4;
      return atlas.data[i + 3] >= 245 && Math.min(atlas.data[i], atlas.data[i + 1], atlas.data[i + 2]) > 155;
    };
    for (let x = lo; x <= hi; x++) {
      const original = (y * atlas.width + x) * 4;
      if (atlas.data[original + 3] >= 245 && Math.min(atlas.data[original], atlas.data[original + 1], atlas.data[original + 2]) > 145) continue;
      let a = x - 1, b = x + 1;
      while (a >= Math.max(0, x - 8) && !clean(a)) a--;
      while (b <= Math.min(width - 1, x + 8) && !clean(b)) b++;
      if (a < Math.max(0, x - 8) || b > Math.min(width - 1, x + 8)) continue;
      const dest = ((y + top - plate.top) * output.width + left + x - plate.left) * 4;
      for (let c = 0; c < 3; c++) output.data[dest + c] = mix(atlas.data[(y * atlas.width + a) * 4 + c], atlas.data[(y * atlas.width + b) * 4 + c], (x - a) / (b - a));
      output.data[dest + 3] = 255;
    }
  }
}
