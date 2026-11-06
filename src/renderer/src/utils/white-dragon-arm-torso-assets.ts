import { armTorsoArt, type ArmArt, type Point } from './white-dragon-arm-torso-art';
import { dragonArtworkCrop } from './white-dragon-rig';
import { prepareDragonArtwork } from './white-dragon-renderer';
import type { ArmTorsoSide } from './white-dragon-arm-torso-poses';

const { width, height } = dragonArtworkCrop;
export type Rect = readonly [number, number, number, number];
export type PartKind = 'sleeve' | 'skin' | 'forearm' | 'hand' | 'cuff' | 'ornament' | 'underlap' | 'plate' | 'reference';
export interface ArmTorsoLayer {
  id: string;
  label: string;
  kind: PartKind;
  side?: ArmTorsoSide;
  source: HTMLCanvasElement;
  rect: Rect;
  path?: readonly Point[];
  generated?: boolean;
}

export function canvas(w: number, h: number): HTMLCanvasElement {
  const element = document.createElement('canvas');
  element.width = w;
  element.height = h;
  return element;
}

export function context(element: HTMLCanvasElement): CanvasRenderingContext2D {
  const result = element.getContext('2d', { willReadFrequently: true });
  if (!result) throw new Error('ARM_TORSO_ART_CANVAS');
  return result;
}

export function polygon(ctx: CanvasRenderingContext2D, points: readonly Point[], x = 0, y = 0): void {
  ctx.beginPath();
  points.forEach(([px, py], index) => index ? ctx.lineTo(px - x, py - y) : ctx.moveTo(px - x, py - y));
  ctx.closePath();
}

export function bounds(points: readonly Point[], pad = 2): Rect {
  const x = Math.max(0, Math.floor(Math.min(...points.map(p => p[0]))) - pad);
  const y = Math.max(0, Math.floor(Math.min(...points.map(p => p[1]))) - pad);
  const right = Math.min(width, Math.ceil(Math.max(...points.map(p => p[0]))) + pad);
  const bottom = Math.min(height, Math.ceil(Math.max(...points.map(p => p[1]))) + pad);
  return [x, y, right - x, bottom - y];
}

function load(path: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('ARM_TORSO_ASSET_UNAVAILABLE: ' + path));
    image.src = new URL(path, document.baseURI).href;
  });
}

const roles = [
  ['sleeve', '飘袖'], ['skin', '可见肩臂'], ['forearm', '前臂'],
  ['ornament', '肩饰'], ['cuff', '腕饰'], ['hand', '手掌'],
] as const;
const sides = ['left', 'right'] as const;
const sideLabel = { left: '画面左', right: '画面右' };
const fullRect: Rect = [0, 0, width, height];

function imageLayer(id: string, label: string, source: HTMLCanvasElement, kind: PartKind = 'plate'): ArmTorsoLayer {
  return { id, label, kind, source, rect: fullRect };
}

function swatch(ctx: CanvasRenderingContext2D, atlas: HTMLImageElement, material: number, rect: Rect): void {
  const cellW = atlas.naturalWidth / 2, cellH = atlas.naturalHeight / 2;
  ctx.drawImage(atlas, (material % 2 + .22) * cellW, (Math.floor(material / 2) + .20) * cellH,
    cellW * .57, cellH * .60, ...rect);
}

/** The backing polygons describe only surfaces that can continue behind a cut.
 * In particular the original hand silhouette is not a hole in the wing. */
const hiddenSurfaces: { material: number; points: readonly Point[] }[] = [
  { material: 3, points: [[35, 694], [87, 547], [170, 464], [249, 426], [331, 438], [332, 551],
    [270, 604], [214, 587], [172, 650], [144, 599], [93, 612]] },
  { material: 3, points: [[497, 414], [595, 405], [670, 428], [744, 462], [815, 523], [848, 642],
    [823, 710], [795, 629], [737, 578], [709, 602], [686, 569], [654, 557], [608, 584], [563, 604]] },
  { material: 1, points: [[304, 287], [373, 270], [444, 251], [478, 258], [506, 277], [518, 307], [515, 341],
    [509, 379], [497, 426], [505, 484], [525, 541], [491, 580], [348, 560], [310, 522], [293, 466],
    [275, 415], [270, 365], [281, 327]] },
  { material: 0, points: [[470, 268], [494, 256], [518, 262], [531, 280], [536, 300], [531, 321],
    [519, 332], [503, 339], [494, 327], [485, 305], [471, 297]] },
];

// The original inner-wing opening contains an opaque white fringe around
// the extended hand. Keep it for the neutral original, clear it when posing.
const rightHandOpening: readonly Point[] = [
  [649, 572], [658, 562], [668, 560], [678, 560], [690, 565], [700, 573],
  [707, 585], [712, 600], [746, 638], [751, 668], [726, 672], [706, 665],
  [688, 661], [664, 657], [667, 647], [658, 631], [649, 611], [645, 596],
];

// Residual paper and outline immediately beside the old wrist. The narrow
// strip also overlaps the original cuff and sleeve, so clear it only when
// those layers have moved away from the backing plate.
const rightHandFringe: readonly Point[] = [
  [644, 592], [650, 600], [659, 625], [656, 628], [652, 624], [641, 597],
];

function backingAtlas(atlas: HTMLImageElement, reference: HTMLCanvasElement): HTMLCanvasElement {
  const result = canvas(width, height), ctx = context(result);
  for (const { material, points } of hiddenSurfaces) {
    ctx.save();
    polygon(ctx, points);
    ctx.clip();
    swatch(ctx, atlas, material, bounds(points, 0));
    ctx.restore();
  }
  // Continue only the skirt side under the moving chiffon. Sample an existing
  // uninterrupted fold from the same dress so the exposed edge has linework.
  const skirtSides = [
    { outline: [[256, 450], [331, 448], [335, 540], [314, 630], [310, 735],
      [301, 854], [298, 1006], [279, 1050], [219, 1042], [226, 942], [230, 815],
      [238, 700], [239, 595]], rect: [222, 445, 114, 607] },
    { outline: [[503, 477], [543, 491], [568, 539], [567, 603], [570, 681], [576, 762],
      [586, 843], [597, 931], [613, 1015], [635, 1078], [588, 1065], [546, 1049],
      [514, 990], [497, 866], [486, 734], [487, 598]], rect: [486, 477, 150, 603] },
  ] satisfies { outline: Point[]; rect: Rect }[];
  for (const { outline, rect } of skirtSides) {
    ctx.save();
    polygon(ctx, outline);
    ctx.clip();
    ctx.drawImage(reference, 402, 721, 88, 296, ...rect);
    ctx.restore();
  }
  return result;
}

function endpointNormal(from: Point, to: Point, radius: number): Point {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  return [-(to[1] - from[1]) * radius / length, (to[0] - from[0]) * radius / length];
}

function underlap(art: ArmArt, side: ArmTorsoSide, atlas: HTMLImageElement): ArmTorsoLayer {
  // Tapered buried skin, with overlap extending into the shoulder, elbow and cuff.
  const [a, b, c] = [art.shoulder, art.elbow, art.wrist];
  const r = side === 'left' ? [20, 17, 13] : [23, 16, 13];
  const normals = [endpointNormal(a, b, r[0]), endpointNormal(a, c, r[1]), endpointNormal(b, c, r[2])];
  const points = [a, b, c].map(([x, y], i): Point => [x + normals[i][0], y + normals[i][1]])
    .concat([a, b, c].map(([x, y], i): Point => [x - normals[i][0], y - normals[i][1]]).reverse());
  const rect = bounds(points, 22), [x, y, w, h] = rect;
  const source = canvas(w, h), ctx = context(source);
  ctx.save();
  polygon(ctx, points, x, y);
  ctx.moveTo(a[0] - x + r[0], a[1] - y);
  ctx.arc(a[0] - x, a[1] - y, r[0], 0, 2 * Math.PI);
  ctx.moveTo(b[0] - x + r[1], b[1] - y);
  ctx.arc(b[0] - x, b[1] - y, r[1], 0, 2 * Math.PI);
  ctx.moveTo(c[0] - x + r[2], c[1] - y);
  ctx.arc(c[0] - x, c[1] - y, r[2], 0, 2 * Math.PI);
  ctx.clip();
  swatch(ctx, atlas, 0, [0, 0, w, h]);
  ctx.restore();
  if (side === 'left') {
    // The left shoulder and proximal upper arm are buried in the original
    // bodice. Only expose the lower overlap where the elbow needs support.
    ctx.globalCompositeOperation = 'destination-in';
    const fade = ctx.createLinearGradient(0, 365 - y, 0, 421 - y);
    fade.addColorStop(0, 'transparent');
    fade.addColorStop(1, '#fff');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, w, h);
  }
  return { id: side + '-underlap', label: sideLabel[side] + '隐藏关节搭接', source, rect, kind: 'underlap', side, generated: true };
}

export async function loadArmTorsoArt() {
  const [original, atlas] = await Promise.all([
    load('/characters/white-dragon.png'), load('/characters/white-dragon-v1a/underpaint.png'),
  ]);
  const reference = prepareDragonArtwork(original);
  const pixels = context(reference).getImageData(0, 0, width, height).data;
  const cutouts: ArmTorsoLayer[] = sides.flatMap(side => roles.flatMap(([kind, label]) => {
    const path = armTorsoArt[side][kind];
    if (!path.length) return [];
    const rect = bounds(path);
    return [{ id: side + '-' + kind, label: sideLabel[side] + label, kind, side, path, rect,
      source: canvas(rect[2], rect[3]) } satisfies ArmTorsoLayer];
  }));
  const ownership = new Uint8Array(width * height);
  // At rest each original pixel belongs to exactly one source layer. The
  // forearm and trim win over chiffon at enclosed openings and small overlaps.
  for (const [index, item] of cutouts.entries()) {
    const [x, y, w, h] = item.rect, ctx = context(item.source);
    polygon(ctx, item.path!, x, y);
    ctx.fill();
    const mask = ctx.getImageData(0, 0, w, h).data;
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
      if (mask[(py * w + px) * 4 + 3] >= 128) ownership[(py + y) * width + px + x] = index + 1;
    }
  }
  for (const [index, item] of cutouts.entries()) {
    const [x, y, w, h] = item.rect, ctx = context(item.source), image = ctx.createImageData(w, h);
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
      const originalIndex = (py + y) * width + px + x;
      if (ownership[originalIndex] === index + 1) {
        const p = originalIndex * 4;
        image.data.set(pixels.subarray(p, p + 4), (py * w + px) * 4);
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  const paintedBacking = backingAtlas(atlas, reference);
  const backingPixels = context(paintedBacking).getImageData(0, 0, width, height).data;
  const opening = canvas(width, height), openingContext = context(opening);
  polygon(openingContext, rightHandOpening);
  openingContext.fill();
  const openingMask = openingContext.getImageData(0, 0, width, height).data;
  function makePlates(name: string, remove: (part: ArmTorsoLayer) => boolean) {
    const erased = canvas(width, height), hidden = canvas(width, height);
    const art = context(erased).createImageData(width, height);
    const fill = context(hidden).createImageData(width, height);
    const removable = cutouts.map(remove);
    const clearOpening = removable[cutouts.findIndex(part => part.id === 'right-hand')];
    art.data.set(pixels);
    let restored = 0;
    for (let i = 0; i < ownership.length; i++) {
      if (!ownership[i] || !removable[ownership[i] - 1]) continue;
      const p = i * 4;
      art.data[p + 3] = 0;
      // Hidden underpaint cannot extend into pixels outside the cutout.
      if (pixels[p + 3] > 0 && backingPixels[p + 3] > 0 && !(clearOpening && openingMask[p + 3] > 127)) {
        fill.data.set(backingPixels.subarray(p, p + 4), p);
        fill.data[p + 3] = Math.min(fill.data[p + 3], pixels[p + 3]);
        restored++;
      }
    }
    context(erased).putImageData(art, 0, 0);
    context(hidden).putImageData(fill, 0, 0);
    const clean = canvas(width, height), ctx = context(clean);
    ctx.drawImage(hidden, 0, 0);
    ctx.drawImage(erased, 0, 0);
    if (clearOpening) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.drawImage(opening, 0, 0);
      if (removable[cutouts.findIndex(part => part.id === 'right-sleeve')]) {
        polygon(ctx, rightHandFringe);
        ctx.fill();
      }
    }
    return { clean: imageLayer(name, '躯干干净底板', clean), erased, hidden, restored };
  }
  const both = makePlates('base-both', () => true);
  const right = makePlates('base-right', part => part.side === 'right');
  const wrist = makePlates('base-wrist', part => part.side === 'right' && part.kind === 'hand');
  const neutral = canvas(width, height), neutralContext = context(neutral);
  // Reassemble disjoint source pixels before raster filtering. There is no
  // hidden fill in the reconstructed rest image.
  const neutralPixels = context(both.erased).getImageData(0, 0, width, height);
  for (const part of cutouts) {
    const [x, y, w, h] = part.rect, data = context(part.source).getImageData(0, 0, w, h).data;
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
      const from = (py * w + px) * 4;
      if (data[from + 3]) neutralPixels.data.set(data.subarray(from, from + 4), ((py + y) * width + px + x) * 4);
    }
  }
  neutralContext.putImageData(neutralPixels, 0, 0);
  const hiddenLayers = sides.map(side => underlap(armTorsoArt[side], side, atlas));
  const referenceLayer = imageLayer('reference', '原画参照', reference, 'reference');
  const neutralLayer = imageLayer('reconstructed-neutral', '原画裁片静止合成', neutral);
  const torsoLayer = imageLayer('torso-source', '原画躯干与未拆分区域', both.erased);
  const cleanPlateLayer = { ...imageLayer('hidden-clean-plate', '躯干隐藏补绘', both.hidden), generated: true };
  return { reference, referenceLayer, neutralLayer, torsoLayer, cleanPlateLayer, cutouts, hiddenLayers,
    plates: { both, right, wrist }, ownership, width, height };
}
