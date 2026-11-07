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

function inverseLeg(leg: Leg) {
  const upper = inverseBone(leg.hip, leg.knee, leg.rest.hip, leg.rest.knee);
  const lower = inverseBone(leg.knee, leg.ankle, leg.rest.knee, leg.rest.ankle);
  const other = [0, 0];
  return (x: number, y: number, out: number[]) => {
    const [ax, ay] = leg.ankle;
    // Ankle flex changes the distal shin tangent above the pinned shoe.
    // Both maps are identical at the shoe opening and beneath it.
    if (y >= ay) { out[0] = x; out[1] = y; return; }
    const bend = smooth(leg.knee[1] - 52, leg.knee[1] + 50, y);
    if (bend < 1) upper(x, y, out);
    if (bend > 0) {
      lower(x, y, other);
      if (bend === 1) { out[0] = other[0]; out[1] = other[1]; }
      else { out[0] = mix(out[0], other[0], bend); out[1] = mix(out[1], other[1], bend); }
    }
    const cuff = smooth(ay - 48, ay, y);
    const flex = smooth(ay - 149, ay - 74, y) * (1 - cuff) * leg.ankleFlex;
    out[0] = mix(out[0], x, cuff) - flex * 22;
    out[1] = mix(out[1], y, cuff) + flex * 4 * clamp((x - ax) / 28, -1, 1);
  };
}

function sourceOver(atlas: ImageData, layer: number, x: number, y: number, rgba: number[]): void {
  const u = x - left - .5, v = y - top - .5;
  if (u < 0 || v < 0 || u >= width - 1 || v >= height - 1) return;
  const ix = Math.floor(u), iy = Math.floor(v), dx = u - ix, dy = v - iy;
  const { data, width: pitch } = atlas;
  const nw = (iy * pitch + layer * width + ix) * 4, sw = nw + pitch * 4;
  const a = data[nw + 3] * (1 - dx) * (1 - dy), b = data[nw + 7] * dx * (1 - dy);
  const c = data[sw + 3] * (1 - dx) * dy, d = data[sw + 7] * dx * dy;
  const alpha = (a + b + c + d) / 255;
  if (!alpha) return;
  const below = 1 - alpha;
  for (let channel = 0; channel < 3; channel++) {
    rgba[channel] = rgba[channel] * below + (a * data[nw + channel] + b * data[nw + 4 + channel]
      + c * data[sw + channel] + d * data[sw + 4 + channel]) / 255;
  }
  rgba[3] = alpha + rgba[3] * below;
}

/** Composite the registered lining, both legs, fixed shoes and the front
 * slit, in that order. The feather stays inside the opaque gown. */
export function paintWhiteDragonStance(output: ImageData, atlas: ImageData, layout: DragonLayout, stance: Stance): void {
  const gain = smooth(0, .19, stance.active);
  if (!gain) return;
  const sx = layout.width / artWidth, sy = layout.height / artHeight;
  const x0 = Math.max(0, Math.floor(layout.left + left * sx));
  const y0 = Math.max(0, Math.floor(layout.top + top * sy));
  const x1 = Math.min(output.width, Math.ceil(layout.left + (left + width) * sx));
  const y1 = Math.min(output.height, Math.ceil(layout.top + (top + height) * sy));
  const nearMap = inverseLeg(stance.near), farMap = inverseLeg(stance.far);
  const mapped = [0, 0], rgba = [0, 0, 0, 0];
  const contact = clamp(stance.near.flex + stance.far.flex * .3, -.45, .65);
  for (let row = y0; row < y1; row++) {
    const y = (row + .5 - layout.top) / sy;
    const edgeY = smooth(top + 4, top + 53, y) * (1 - smooth(top + height - 44, top + height - 3, y));
    const hang = 1 - smooth(688, 1045, y);
    const kneeBand = smooth(704, 824, y) * (1 - smooth(916, 1060, y));
    for (let col = x0; col < x1; col++) {
      const index = (row * output.width + col) * 4;
      if (output.data[index + 3] < 245) continue;
      const x = (col + .5 - layout.left) / sx;
      const edgeX = smooth(left + 4, left + 36, x) * (1 - smooth(left + width - 33, left + width - 4, x));
      const amount = gain * edgeX * edgeY;
      if (amount <= .001) continue;
      const opening = -2.5 + 8 * smooth(338, 419, x);
      const cloth = stance.dx * .42 * hang + contact * kneeBand * opening;
      rgba.fill(0);
      sourceOver(atlas, 0, x - .48 * cloth, y - .30 * stance.dy * hang, rgba);
      farMap(x, y, mapped); sourceOver(atlas, 2, mapped[0], mapped[1], rgba);
      nearMap(x, y, mapped); sourceOver(atlas, 1, mapped[0], mapped[1], rgba);
      sourceOver(atlas, 3, x, y, rgba);
      sourceOver(atlas, 4, x - cloth, y - .52 * stance.dy * hang, rgba);
      if (rgba[3] < .03) continue;
      const coverage = amount * rgba[3];
      for (let channel = 0; channel < 3; channel++) {
        output.data[index + channel] = output.data[index + channel] * (1 - coverage) + rgba[channel] * amount;
      }
    }
  }
}
