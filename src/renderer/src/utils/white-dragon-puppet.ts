import { prepareDragonArtwork } from './white-dragon-renderer';
import { dragonPuppetBoneNames, whiteDragonPuppetRestBones, type DragonPuppetBoneName, type DragonPuppetPose } from './white-dragon-puppet-motion';
import type { DragonPuppetPart, DragonPuppetPlacement } from './white-dragon-puppet-renderer';

type Point = readonly [number, number];
type Rect = readonly [number, number, number, number];
type Weight = readonly [DragonPuppetBoneName, number];
type Limb = { bones: readonly [DragonPuppetBoneName, DragonPuppetBoneName, DragonPuppetBoneName]; source: readonly [Point, Point, Point, Point]; weights: Float32Array };
type Binding = { part: DragonPuppetPart; rest: Float32Array; weights: Weight[][]; limb?: Limb; positions: Float32Array };
export interface WhiteDragonPuppetAssets { parts: DragonPuppetPart[]; bindings: Binding[]; placements: DragonPuppetPlacement[]; }
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => { const t = clamp(v); return t * t * (3 - 2 * t); };
const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const angle = (a: Point, b: Point) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const wrap = (v: number) => Math.atan2(Math.sin(v), Math.cos(v));

function loadImage(path: string, base: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image(); image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('PUPPET_ASSET_UNAVAILABLE: ' + path));
    image.src = new URL(path, base).href;
  });
}
function texture(image: HTMLImageElement, rect: Rect, polygon?: readonly Point[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas'); canvas.width = rect[2]; canvas.height = rect[3];
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('PUPPET_ASSET_CANVAS');
  if (polygon) {
    context.beginPath(); polygon.forEach(([x, y], i) => i ? context.lineTo(x * canvas.width, y * canvas.height) : context.moveTo(x * canvas.width, y * canvas.height));
    context.closePath(); context.clip();
  }
  context.drawImage(image, ...rect, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  // Generated alpha occasionally contains almost-transparent colored specks.
  // Keep all real ink; the original artwork file itself is never rewritten.
  for (let i = 3; i < pixels.data.length; i += 4) if (pixels.data[i] <= 8) pixels.data[i] = 0;
  context.putImageData(pixels, 0, 0); return canvas;
}
function alpha(source: HTMLCanvasElement) {
  const data = source.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, source.width, source.height).data;
  const result = new Uint8Array(source.width * source.height);
  for (let i = 0; i < result.length; i++) result[i] = data[i * 4 + 3];
  return { width: source.width, height: source.height, data: result };
}
function grid(width: number, height: number, columns = 12, rows = 24, uvRect: Rect = [0, 0, 1, 1], landmarks: readonly Point[] = []) {
  // Keep anatomical landmarks on actual mesh vertices. Interpolating a wrist
  // between coarse triangles can visibly detach it even when IK is exact.
  const axis = (extent: number, divisions: number, component: 0 | 1) =>
    [...new Set([...Array.from({ length: divisions + 1 }, (_, n) => n * extent / divisions),
      ...landmarks.map(point => Math.max(0, Math.min(extent, point[component])))])].sort((a, b) => a - b);
  const xs = axis(width, columns, 0), ys = axis(height, rows, 1), stride = xs.length;
  const vertices = new Float32Array(xs.length * ys.length * 2), uv = new Float32Array(vertices.length);
  const indices = new Uint16Array((xs.length - 1) * (ys.length - 1) * 6); let at = 0;
  for (let y = 0; y < ys.length; y++) for (let x = 0; x < xs.length; x++) {
    const n = y * stride + x;
    vertices[n * 2] = xs[x]; vertices[n * 2 + 1] = ys[y];
    uv[n * 2] = uvRect[0] + xs[x] / width * uvRect[2]; uv[n * 2 + 1] = uvRect[1] + ys[y] / height * uvRect[3];
    if (x + 1 < xs.length && y + 1 < ys.length) { indices.set([n, n + 1, n + stride, n + 1, n + stride + 1, n + stride], at); at += 6; }
  }
  return { vertices, uv, indices };
}
function yWeights(names: readonly DragonPuppetBoneName[], y: number, start: number, end: number): Weight[] {
  const p = clamp((y - start) / (end - start)) * (names.length - 1), a = Math.floor(p), b = Math.min(names.length - 1, a + 1), t = ease(p - a);
  return a === b ? [[names[a], 1]] : [[names[a], 1 - t], [names[b], t]];
}
const chain = (prefix: string, count = 4) => Array.from({ length: count }, (_, i) => `${prefix}${i}` as DragonPuppetBoneName);
function alongSource(point: Point, source: readonly Point[]): number {
  let best = Infinity, nearest = 0, offset = 0;
  for (let i = 0; i < source.length - 1; i++) {
    const a = source[i], b = source[i + 1], len = distance(a, b);
    const t = clamp(((point[0] - a[0]) * (b[0] - a[0]) + (point[1] - a[1]) * (b[1] - a[1])) / (len * len));
    const d = Math.hypot(point[0] - a[0] - t * (b[0] - a[0]), point[1] - a[1] - t * (b[1] - a[1]));
    if (d < best) { best = d; nearest = offset + t * len; } offset += len;
  }
  return nearest;
}

/** One asset set, shared by every action. No alternate whole-body pose artwork. */
export async function preloadWhiteDragonPuppetAssets(baseUrl = document.baseURI): Promise<WhiteDragonPuppetAssets> {
  const [original, costume, hair, arms, extras, bodice] = await Promise.all([
    loadImage('./characters/white-dragon.png', baseUrl),
    loadImage('./characters/white-dragon-v4/costume-parts.png', baseUrl),
    loadImage('./characters/white-dragon-v4/hair-parts.png', baseUrl),
    loadImage('./characters/white-dragon-v3/articulated-arms.png', baseUrl),
    loadImage('./characters/white-dragon-v2/walk-layers.png', baseUrl),
    loadImage('./characters/white-dragon-v4/shoulder-bodice.png', baseUrl),
  ]);
  const parts: DragonPuppetPart[] = [], bindings: Binding[] = [];
  const add = (id: string, source: HTMLCanvasElement, rect: Rect,
    weights: (x: number, y: number) => Weight[], options: { face?: boolean; uvRect?: Rect; columns?: number; rows?: number; landmarks?: readonly Point[] } = {}) => {
    const g = grid(source.width, source.height, options.columns, options.rows, options.uvRect, options.landmarks);
    const rest = new Float32Array(g.vertices.length), vertexWeights: Weight[][] = [];
    for (let n = 0; n < g.vertices.length; n += 2) {
      const x = rect[0] + g.vertices[n] / source.width * rect[2], y = rect[1] + g.vertices[n + 1] / source.height * rect[3];
      rest[n] = x; rest[n + 1] = y; vertexWeights.push(weights(x, y));
    }
    const part: DragonPuppetPart = { id, source, sourceWidth: source.width, sourceHeight: source.height, ...g, alphaMask: alpha(source), face: options.face };
    const binding: Binding = { part, rest, weights: vertexWeights, positions: new Float32Array(rest.length) };
    parts.push(part); bindings.push(binding); return binding;
  };
  const cloth = (prefix: string, from: number, to: number, count = 4) => (_x: number, y: number) => yWeights(chain(prefix, count), y, from, to);
  const limb = (id: string, image: HTMLImageElement, crop: Rect,
    boneNames: Limb['bones'], source: Limb['source']) => {
    const cutout = texture(image, crop), item = add(id, cutout, [0, 0, crop[2], crop[3]], () => [], { columns: 10, rows: 38, landmarks: source });
    const upper = distance(source[0], source[1]), lower = distance(source[1], source[2]), tip = distance(source[2], source[3]);
    const isLeg = id.startsWith('leg-'), kneeAxisLength = distance(source[0], source[2]);
    const kneeAxisX = (source[2][0] - source[0][0]) / kneeAxisLength, kneeAxisY = (source[2][1] - source[0][1]) / kneeAxisLength;
    const feather = Math.min(upper, lower) * .34;
    // A tightly folded wrist needs a broad bend field: a short rotational
    // blend reverses opaque hand triangles at its inside edge. Preserve the
    // narrower ankle field and keep all authored joint/tip anchors exact.
    const endFeather = isLeg ? Math.min(lower * .32, tip * .6) : Math.min(lower * .65, tip);
    const weights = new Float32Array(item.part.vertices.length);
    for (let i = 0; i < item.part.vertices.length; i += 2) {
      const x = item.part.vertices[i], y = item.part.vertices[i + 1];
      const along = alongSource([x, y], source);
      // At the knee a nearest-segment projection jumps across the inside of
      // the painted joint. Use one continuous local axis for this blend.
      const knee = isLeg ? (x - source[1][0]) * kneeAxisX + (y - source[1][1]) * kneeAxisY : along - upper;
      weights[i] = ease((knee + feather) / (2 * feather));
      weights[i + 1] = ease((along - upper - lower + endFeather) / (2 * endFeather));
    }
    item.limb = { bones: boneNames, source, weights }; return item;
  };

  // Rear appendages, garment, legs, torso, sleeves/arms, original face. These
  // are stable depth layers, not independent pictures for different actions.
  add('tail', texture(extras, [603, 1219, 294, 313], [[.381, 0], [1, 0], [1, 1], [0, 1], [0, .496], [.381, .496]]), [310, 585, 500, 510], (_x, y) => yWeights(chain('tail', 5), y, 610, 1095));
  add('wing-left-root', texture(extras, [522, 1035, 237, 188]), [70, 390, 270, 214], (_x, y) => yWeights(chain('wingL', 3), y, 425, 713));
  add('wing-left-tip', texture(extras, [522, 1223, 105, 81]), [70, 604, 120, 92], (_x, y) => yWeights(chain('wingL', 3), y, 425, 713));
  add('wing-right-root', texture(extras, [775, 1035, 241, 188]), [542, 390, 274, 214], (_x, y) => yWeights(chain('wingR', 3), y, 423, 711));
  add('wing-right-tip', texture(extras, [947, 1223, 69, 81]), [738, 604, 78, 92], (_x, y) => yWeights(chain('wingR', 3), y, 423, 711));
  const backHair = add('hair-back', texture(hair, [0, 0, 625, 800]), [162, 42, 500, 830], (_x, y) => y < 230 ? [['head', 1]] : yWeights(chain('backHair'), y, 230, 890));
  // Close the open atlas's face aperture behind the neck. The head remains on
  // top; this is a concealed overlap, avoiding straight clipped hair ends.
  for (let i = 0; i < backHair.rest.length; i += 2) {
    const y = backHair.rest[i + 1], amount = ease((y - 145) / 100) * (1 - ease((y - 350) / 200));
    backHair.rest[i] = 425 + (backHair.rest[i] - 425) * (1 - .38 * amount);
  }
  add('skirt-back', texture(costume, [450, 20, 636, 625]), [115, 520, 620, 835], cloth('skirtBack', 550, 1340));
  limb('leg-left', extras, [195, 1033, 104, 494], ['leftThigh', 'leftCalf', 'leftFoot'], [[54, 27], [50, 222], [61, 401], [15, 481]]);
  // Mirror the right leg's source landmarks and UV, not its bone hierarchy.
  const rightLeg = limb('leg-right', extras, [195, 1033, 104, 494], ['rightThigh', 'rightCalf', 'rightFoot'], [[50, 27], [54, 222], [43, 401], [89, 481]]);
  for (let i = 0; i < rightLeg.part.uv.length; i += 2) rightLeg.part.uv[i] = 1 - rightLeg.part.uv[i];
  add('bodice', texture(bodice, [0, 0, bodice.naturalWidth, Math.min(bodice.naturalHeight, 1000)]), [303, 190, 255, 409], (_x, y) =>
    yWeights(['neck', 'chest', 'spine', 'pelvis'], y, 280, 560));
  const ruffleLeft = [[0, 0], [.50, 0], [.40, .16], [.27, .37], [.23, .70], [.29, 1], [0, 1]] as const;
  const ruffleRight = ruffleLeft.map(([x, y]) => [1 - x, y] as Point).reverse();
  add('skirt-left-ruffles', texture(costume, [447, 645, 639, 803], ruffleLeft), [70, 525, 710, 830], cloth('skirtLeft', 550, 1330));
  add('skirt-right-ruffles', texture(costume, [447, 645, 639, 803], ruffleRight), [70, 525, 710, 830], cloth('skirtRight', 550, 1330));
  add('skirt-front', texture(costume, [5, 655, 442, 785]), [270, 527, 320, 830], cloth('skirtFront', 550, 1348));
  add('sleeve-left', texture(arms, [180, 544, 275, 710]), [219, 400, 195, 575], cloth('leftSleeve', 420, 950, 3));
  add('sleeve-right', texture(arms, [810, 544, 275, 710]), [462, 397, 195, 575], cloth('rightSleeve', 418, 950, 3));
  limb('arm-left', arms, [140, 0, 390, 540], ['leftUpperArm', 'leftForearm', 'leftHand'], [[67, 60], [146, 265], [249, 405], [329, 503]]);
  limb('arm-right', arms, [724, 0, 390, 540], ['rightUpperArm', 'rightForearm', 'rightHand'], [[323, 60], [244, 265], [141, 405], [61, 503]]);
  const portrait = prepareDragonArtwork(original);
  // Only the neck/hair overlap is feathered in the runtime texture. Keep the
  // original facial pixels and UVs intact; a hard rectangular shoulder cutoff
  // otherwise reads as a black seam when the head and chest move separately.
  const portraitContext = portrait.getContext('2d', { willReadFrequently: true })!;
  const portraitPixels = portraitContext.getImageData(0, 0, portrait.width, portrait.height);
  for (let y = 250; y < 288; y++) for (let x = 0; x < portrait.width; x++) {
    const offset = (y * portrait.width + x) * 4 + 3;
    portraitPixels.data[offset] *= ease((288 - y) / 38);
  }
  portraitContext.putImageData(portraitPixels, 0, 0);
  add('original-head', portrait, [235, 0, 400, 288], () => [['head', 1]],
    { face: true, uvRect: [235 / 903, 0, 400 / 903, 288 / 1379], columns: 8, rows: 8 });
  add('hair-front-left', texture(hair, [625, 0, 384, 820]), [227, 100, 145, 606], cloth('leftHair', 147, 742));
  add('hair-front-right', texture(hair, [190, 790, 330, 769]), [500, 130, 156, 625], cloth('rightHair', 141, 737));
  add('hair-tips', texture(hair, [620, 900, 350, 600]), [569, 610, 140, 300], cloth('rightHair', 180, 737));
  const placements = bindings.map(item => ({ part: item.part.id, positions: item.positions, opacity: 1 }));
  return { parts, bindings, placements };
}

function poseLimb(binding: Binding, pose: DragonPuppetPose): void {
  const { source, bones, weights } = binding.limb!;
  const upper = pose.bones[bones[0]], lower = pose.bones[bones[1]], end = pose.bones[bones[2]];
  const angles = [angle(upper.start, upper.end) - angle(source[0], source[1]),
    angle(lower.start, lower.end) - angle(source[1], source[2]), angle(end.start, end.end) - angle(source[2], source[3])];
  const scales = [upper.length / distance(source[0], source[1]), lower.length / distance(source[1], source[2]), end.length / distance(source[2], source[3])];
  const vertices = binding.part.vertices, positions = binding.positions;
  for (let i = 0; i < vertices.length; i += 2) {
    const endRegion = weights[i + 1] > 0 && weights[i] > .999;
    const mix = endRegion ? weights[i + 1] : weights[i], a = endRegion ? 1 : 0;
    const rotation = angles[a] + wrap(angles[a + 1] - angles[a]) * mix;
    const scale = scales[a] + (scales[a + 1] - scales[a]) * mix;
    const origin = source[endRegion ? 2 : 1], target = endRegion ? end.start : lower.start;
    const x = (vertices[i] - origin[0]) * scale, y = (vertices[i + 1] - origin[1]) * scale;
    positions[i] = target[0] + Math.cos(rotation) * x - Math.sin(rotation) * y;
    positions[i + 1] = target[1] + Math.sin(rotation) * x + Math.cos(rotation) * y;
  }
}

/** Cached position arrays; texture identity and draw order never change by cue. */
export function sampleWhiteDragonPuppetPlacements(assets: WhiteDragonPuppetAssets, pose: DragonPuppetPose): DragonPuppetPlacement[] {
  for (const binding of assets.bindings) {
    if (binding.limb) { poseLimb(binding, pose); continue; }
    for (let i = 0; i < binding.rest.length; i += 2) {
      const x = binding.rest[i], y = binding.rest[i + 1]; let px = 0, py = 0;
      for (const [name, weight] of binding.weights[i / 2]) {
        const m = pose.bones[name].matrix;
        px += (m[0] * x + m[2] * y + m[4]) * weight;
        py += (m[1] * x + m[3] * y + m[5]) * weight;
      }
      binding.positions[i] = px; binding.positions[i + 1] = py;
    }
  }
  return assets.placements;
}

export function whiteDragonPuppetRestPose(): Pick<DragonPuppetPose, 'bones'> {
  const bones = {} as DragonPuppetPose['bones'];
  for (const name of dragonPuppetBoneNames) {
    const bone = whiteDragonPuppetRestBones[name];
    bones[name] = { start: bone.start, end: bone.end, length: bone.length, rotation: 0, matrix: [1, 0, 0, 1, 0, 0] };
  }
  return { bones };
}
