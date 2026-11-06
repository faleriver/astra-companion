import { canvas, context, type Rect } from './white-dragon-arm-torso-assets';
import { bodyAnkletMesh, mountBodyAnklet } from './white-dragon-body-attachments';
import { coordinatedPelvisPivot, createCoordinatedLegTransform, sampleCoordinatedLegBend,
  type CoordinatedLegPose } from './white-dragon-coordinated-leg';
import { createFrontLegArt, frontLegRect, frontLegSections } from './white-dragon-front-leg-art';
import { frontLegFlexionDegrees } from './white-dragon-front-leg-shape';
import { fullBodyLegs } from './white-dragon-full-body-poses';
import { correctRetakeKnee, paintRetakeKnee, paintRetakeLining, retakeKneeOutline, retakeKneeWeight } from './white-dragon-retake-paint';
import { waistTrimMeshColumns, waistTrimMeshRows } from './white-dragon-waist-trim';
import type { loadFullBodyArt, FullBodyLayer } from './white-dragon-full-body-assets';
import type { DragonJointPoint as Point } from './white-dragon-articulation';
import type { DragonPuppetPart, DragonPuppetPlacement } from './white-dragon-puppet-renderer';

type LowerArt = Awaited<ReturnType<typeof loadFullBodyArt>>;
type Material = { id: string; label: string; rect: Rect; source: HTMLCanvasElement };
type Bound = { part: DragonPuppetPart; positions: Float32Array };
type PixelPlate = { width: number; height: number; data: Uint8ClampedArray };

const { left: near } = fullBodyLegs;
const unit = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (value: number) => {
  const t = unit(value);
  return t * t * (3 - 2 * t);
};
const band = (value: number, a: number, b: number, c: number, d: number) =>
  smooth((value - a) / (b - a)) * smooth((d - value) / (d - c));
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function followRow(y: number, points: readonly Point[]): number {
  const upper = points.findIndex(point => point[0] >= y);
  if (upper <= 0) return points[upper === 0 ? 0 : points.length - 1][1];
  const a = points[upper - 1], b = points[upper];
  return mix(a[1], b[1], (y - a[0]) / (b[0] - a[0]));
}

export function loadFrontLegPaintGuide() {
  return new Promise<HTMLCanvasElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const source = canvas(image.naturalWidth, image.naturalHeight);
      context(source).drawImage(image, 0, 0);
      resolve(source);
    };
    image.onerror = () => reject(new Error('FRONT_LEG_PAINT_GUIDE_UNAVAILABLE'));
    image.src = new URL('./characters/white-dragon-v1a4/front-leg-hidden-guide.png', document.baseURI).href;
  });
}

export function transformBodyPelvisPoint([x, y]: Point, pose: Pick<CoordinatedLegPose, 'pelvis' | 'pelvisRotation'>): Point {
  const [px, py] = coordinatedPelvisPivot;
  const dx = x - px, dy = y - py;
  const cosine = Math.cos(pose.pelvisRotation), sine = Math.sin(pose.pelvisRotation);
  return [px + pose.pelvis[0] + dx * cosine - dy * sine, py + pose.pelvis[1] + dx * sine + dy * cosine];
}

/** Original apron and lining stay in their painted order. The pleats follow a
 * short contact field around the moving knee, with a pinned hem and waist. */
export function transformLowerCostumePoint([x, y]: Point, pose: CoordinatedLegPose): Point {
  const displaced = unit(pose.kneeForwardPx / 20);
  const kneeBand = band(y, 685, 811, 898, 1036);
  const outerFlounce = band(x, 238, 295, 328, 381);
  const apron = band(x, 344, 380, 406, 440);
  const outward = displaced * kneeBand * (7.5 * outerFlounce + 4.25 * apron);
  const drop = displaced * kneeBand * (outerFlounce * 1.4 + apron * .72);
  return [x - outward, y + drop];
}

/** The artwork plate remains independent of the leg underneath. Activate only
 * the newly uncovered fill and color corrections as the actual knee moves. */
export function lowerReveal({ lift, transfer }: Pick<CoordinatedLegPose, 'lift' | 'transfer'>) {
  const travel = 12 * transfer + 24 * lift;
  return {
    underpaint: smooth(travel / 9),
    correction: smooth(travel / 18),
    lining: smooth(travel / 12),
    closure: 1 - smooth((travel - .32) / 6.2),
  };
}

/** Normalize the gradient along a former skin cut. It is an active material
 * layer over an unchanged original, and never touches the exterior contour. */
export function buildLowerSkinSeam(original: PixelPlate, continuation: PixelPlate,
  priorCorrection: PixelPlate, output: Uint8ClampedArray) {
  const { width, height } = original;
  let transferred = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = (y * width + x) * 4;
    const prior = priorCorrection.data[i + 3] / 255;
    if (original.data[i + 3] < 230) continue;
    const source = original.data;
    const pink = source[i] - source[i + 1];
    if (source[i] < (prior ? 140 : 168) || pink < 4 || source[i] - source[i + 2] < 2) continue;
    let total = 0, closest = 1000;
    const tones = [0, 0, 0];
    for (let oy = -5; oy <= 5; oy += 2) {
      const row = y + oy;
      if (row < 0 || row >= height) continue;
      for (let ox = -7; ox <= 7; ox += 2) {
        const col = x + ox;
        const d = ox * ox + oy * oy;
        if (col < 0 || col >= width || d > 57) continue;
        const sample = (row * width + col) * 4;
        if (continuation.data[sample + 3] < 235) continue;
        const weight = Math.exp(-d / 20);
        total += weight;
        closest = Math.min(closest, d);
        for (let c = 0; c < 3; c++) tones[c] += continuation.data[sample + c] * weight;
      }
    }
    const seam = total && .72 * smooth((7.5 - Math.sqrt(closest)) / 6.1);
    const opacity = prior + (1 - prior) * seam;
    if (!opacity) continue;
    for (let c = 0; c < 3; c++) {
      output[i + c] = (priorCorrection.data[i + c] * prior * (1 - seam)
        + (total ? tones[c] / total : 0) * seam) / opacity;
    }
    output[i + 3] = 255 * opacity;
    transferred++;
  }
  return transferred;
}

function bind(layer: Material, xStops: readonly number[] = [], yStops: readonly number[] = [], hole?: Rect): Bound {
  const [x, y, width, height] = layer.rect;
  const stops = (start: number, extent: number, points: readonly number[]) =>
    [start, ...[...new Set(points)].filter(point => point > start && point < start + extent).sort((a, b) => a - b), start + extent];
  const xs = stops(x, width, hole ? [...xStops, hole[0], hole[0] + hole[2]] : xStops);
  const ys = stops(y, height, hole ? [...yStops, hole[1], hole[1] + hole[3]] : yStops);
  const vertices = new Float32Array(xs.length * ys.length * 2), uv = new Float32Array(vertices.length);
  const indices = new Uint16Array((xs.length - 1) * (ys.length - 1) * 6);
  let cursor = 0;
  for (let row = 0; row < ys.length; row++) for (let col = 0; col < xs.length; col++) {
    const i = row * xs.length + col;
    vertices.set([xs[col], ys[row]], i * 2);
    uv.set([(xs[col] - x) / width, (ys[row] - y) / height], i * 2);
    if (row + 1 < ys.length && col + 1 < xs.length) {
      if (hole && xs[col] >= hole[0] && xs[col + 1] <= hole[0] + hole[2]
        && ys[row] >= hole[1] && ys[row + 1] <= hole[1] + hole[3]) continue;
      indices.set([i, i + 1, i + xs.length, i + 1, i + xs.length + 1, i + xs.length], cursor);
      cursor += 6;
    }
  }
  return { part: { id: layer.id, source: layer.source, sourceWidth: width, sourceHeight: height, vertices, uv, indices: indices.subarray(0, cursor) },
    positions: vertices.slice() };
}

function place(bound: Bound, transform?: (point: Point) => Point, opacity = 1): DragonPuppetPlacement {
  const { part: { id, vertices }, positions } = bound;
  if (transform) for (let i = 0; i < vertices.length; i += 2) {
    positions.set(transform([vertices[i], vertices[i + 1]]), i);
  }
  return { part: id, positions, opacity };
}

function material(id: string, label: string, rect: Rect, source: HTMLCanvasElement): Material {
  return { id, label, rect, source };
}

function flatMaterial(layer: Material): Material {
  const source = canvas(layer.source.width, layer.source.height), ctx = context(source);
  ctx.drawImage(layer.source, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#c9c9db';
  ctx.fillRect(0, 0, source.width, source.height);
  return { ...layer, id: layer.id + '-flat', source };
}

// The old skin cut holds thin traces of the dress's ink. Refinish those
// narrow marks from the surrounding skin without changing the drawn contour.
function refinishCalfInk(skin: PixelPlate, hidden: PixelPlate) {
  const [left, top, width] = frontLegRect;
  const plates = [skin.data, hidden.data];
  let repainted = 0;
  for (let y = 800; y < 1120; y++) {
    const at = (x: number, row = y) => ((row - top) * width + x - left) * 4;
    let edge = 326;
    while (edge < 385 && plates.every(data => data[at(edge) + 3] < 96)) edge++;
    if (edge === 385) continue;
    const tone = [0, 0, 0];
    let count = 0;
    for (const row of [y - 4, y, y + 4]) for (const col of [edge + 7, edge + 9]) {
      const i = at(col, row);
      const donor = plates.find(data => data[i + 3] >= 235 && data[i] >= 205 && data[i] - data[i + 2] >= 4);
      if (!donor) continue;
      for (let c = 0; c < 3; c++) tone[c] += donor[i + c];
      count++;
    }
    if (!count) continue;
    const vertical = band(y, 800, 834, 1080, 1120);
    for (let x = edge - 1; x <= edge + 4; x++) {
      const i = at(x), inset = smooth((x - edge) / 4);
      const target = tone.map((channel, c) => channel / count - (1 - inset) * [19, 26, 23][c]);
      for (const data of plates) {
        if (!data[i + 3] || data[i] >= target[0]) continue;
        const strength = vertical * (1 - inset) * smooth((target[0] - data[i]) / 28);
        for (let c = 0; c < 3; c++) data[i + c] = mix(data[i + c], target[c], strength);
        repainted++;
      }
    }
  }
  return repainted;
}

function recoverCalfOutline(art: LowerArt, skin: HTMLCanvasElement, hidden: HTMLCanvasElement, coordinatedReview: boolean) {
  const [left, top, width, height] = frontLegRect;
  const skinCtx = context(skin), hiddenCtx = context(hidden);
  const skinPlate = skinCtx.getImageData(0, 0, width, height);
  const hiddenPlate = hiddenCtx.getImageData(0, 0, width, height);
  const image = context(art.reference).getImageData(0, 0, art.width, art.height).data;
  const moved = new Uint8Array(art.width * art.height);
  let pixels = 0;
  // The original matte stops a few pixels inside the calf on this side. Follow
  // the warm edge into the dark contour, and stop as soon as violet lining starts.
  for (let y = 916; y < 1175; y++) {
    const row = y * art.width, local = (y - top) * width - left;
    let last = 420;
    while (last >= 390 && skinPlate.data[(local + last) * 4 + 3] < 235) last--;
    if (last < 390 || image[(row + last) * 4] - image[(row + last) * 4 + 1] < 4) continue;
    let dark = last;
    for (let x = last + 1; x <= last + 7; x++) {
      const i = (row + x) * 4;
      if (art.cutouts[art.ownership[row + x] - 1]?.skirtRole !== 'back' || image[i + 3] < 230
        || image[i] - image[i + 2] < -3) break;
      if (image[i] <= 185) dark = x;
    }
    if (dark === last || ![1, 2, 3, 4].some(offset => {
      const i = (row + dark + offset) * 4;
      return image[i + 2] - image[i] > 4;
    })) continue;
    for (let x = last + 1; x <= dark; x++) {
      const localPixel = (local + x) * 4, originalPixel = (row + x) * 4;
      skinPlate.data.set(image.subarray(originalPixel, originalPixel + 4), localPixel);
      hiddenPlate.data.fill(0, localPixel, localPixel + 4);
      moved[row + x] = 1;
      pixels++;
    }
  }
  // Smooth contour between painted calf, ankle and shoe rather than copy the
  // staircase of the old garment ownership matte into the moving silhouette.
  const revisedEdge: readonly Point[] = [[906, 403.8], [930, 404.5], [960, 406.1], [988, 406.7],
    [1040, 407.3], [1071, 408.4], [1100, 410.1], [1111, 411.2], [1138, 413.9], [1155, 417.1], [1174, 419.6]];
  let softened = 0;
  for (let y = 907; y < 1180; y++) {
    const row = (y - top) * width;
    const edge = followRow(y + .5, revisedEdge);
    const strength = band(y, 907, 942, 1158, 1180);
    for (let x = Math.max(390, Math.floor(edge) - 2); x < left + width; x++) {
      const i = (row + x - left) * 4;
      const trim = 1 - unit(edge + .55 - (x + .5));
      if (trim > 0 && (skinPlate.data[i + 3] || hiddenPlate.data[i + 3])) {
        skinPlate.data[i + 3] *= 1 - trim * strength;
        hiddenPlate.data[i + 3] *= 1 - trim * strength;
        softened++;
      }
      if (x < edge - 2 || x >= edge + 1 || skinPlate.data[i + 3] === 0 || skinPlate.data[i] > 183) continue;
      const inward = i - 12;
      if (skinPlate.data[inward + 3] < 230) continue;
      for (let c = 0; c < 3; c++) skinPlate.data[i + c] = mix(skinPlate.data[i + c], skinPlate.data[inward + c], .46 * strength);
    }
  }
  // Re-author the short medial silhouette where the painted skirt once cut
  // across the knee. A smooth opacity edge is needed before deformation;
  // dragging the old stair-step with a corrective preserves the defect.
  const medialContour: readonly Point[] = [[849, 404.2], [874, 402.3], [895, 401.6],
    [914, 402.1], [936, 403.3], [964, 404.7], [991, 405.7], [1021, 406.4], [1062, 407.2]];
  let retakeEdgePixels = 0;
  for (let y = 850; y < 1062; y++) {
    const row = (y - top) * width, edge = followRow(y + .5, medialContour);
    const blend = band(y, 850, 875, 1038, 1062);
    const index = (x: number) => (row + x - left) * 4;
    const sample = index(Math.floor(edge) - 7);
    const donor = skinPlate.data[sample + 3] > hiddenPlate.data[sample + 3] ? skinPlate.data : hiddenPlate.data;
    if (donor[sample + 3] < 205) continue;
    const outer = Math.min(left + width, Math.ceil(edge) + 5);
    for (let x = Math.floor(edge) - 4; x < outer; x++) {
      const i = index(x);
      const source = skinPlate.data[i + 3] >= hiddenPlate.data[i + 3] ? skinPlate.data : hiddenPlate.data;
      const oldAlpha = source[i + 3], target = 255 * unit(edge - x);
      const alpha = mix(oldAlpha, target, blend);
      if (!alpha && !oldAlpha) continue;
      const ink = unit((x + .5 - (edge - 4)) / 4);
      const tint = [.83, .77, .80];
      const textureBlend = oldAlpha > 128 ? blend * ink * .84 : 1;
      for (let c = 0; c < 3; c++) {
        skinPlate.data[i + c] = mix(source[i + c], donor[sample + c] * mix(1, tint[c], ink), textureBlend);
      }
      skinPlate.data[i + 3] = alpha;
      hiddenPlate.data.fill(0, i, i + 4);
      retakeEdgePixels++;
    }
  }
  const coordinatedInkPixels = coordinatedReview ? refinishCalfInk(skinPlate, hiddenPlate) : 0;
  skinCtx.putImageData(skinPlate, 0, 0);
  hiddenCtx.putImageData(hiddenPlate, 0, 0);
  return { moved, pixels, softened, retakeEdgePixels, coordinatedInkPixels };
}

function splitGarment(art: LowerArt, ink: HTMLCanvasElement, calfOutline: Uint8Array, upperRegion?: Rect) {
  const { width, height, reference, ownership, cutouts } = art;
  const fullRect = [0, 0, width, height] as const;
  const xLeft = upperRegion?.[0] ?? width, xRight = xLeft + (upperRegion?.[2] ?? 0);
  const yTop = upperRegion?.[1] ?? height, yBottom = yTop + (upperRegion?.[3] ?? 0);
  const neutral = canvas(width, height), front = canvas(width, height);
  const back = canvas(width, height), fringe = canvas(width, height);
  const neutralCtx = context(neutral), frontCtx = context(front), backCtx = context(back), fringeCtx = context(fringe);
  const originals = context(reference).getImageData(0, 0, width, height);
  const foreground = frontCtx.createImageData(width, height), background = backCtx.createImageData(width, height);
  const fringePixels = fringeCtx.createImageData(width, height);
  const activeBase = context(art.activeBaseLayer.source).getImageData(0, 0, width, height);
  const shoeOwner = cutouts.findIndex(cut => cut.id === 'left-shoe') + 1;
  for (let i = 0; i < ownership.length; i++) {
    const x = i % width, y = Math.floor(i / width), p = i * 4;
    if (x >= xLeft && x < xRight && y >= yTop && y < yBottom) {
      // Leave the exact original UV neighbors for filtering at the edge of
      // the geometric hole. The other body patch owns the actual triangles.
      foreground.data.set(originals.data.subarray(p, p + 4), p);
      continue;
    }
    const cut = cutouts[ownership[i] - 1];
    if (cut?.side || calfOutline[i]) continue;
    const onShoeFringe = !cut && x >= 397 && x <= 470 && y >= 1300 && y <= 1355
      && activeBase.data[p + 3] < originals.data[p + 3];
    const oldSoleInk = x >= 437 && x <= 441 && y >= 1297 && y <= 1318 && originals.data[p] < 165
      && (ownership[i - 1] === shoeOwner || ownership[i - 2] === shoeOwner);
    const target = onShoeFringe || oldSoleInk ? fringePixels.data
      : cut?.skirtRole === 'back' ? background.data : foreground.data;
    target.set(originals.data.subarray(p, p + 4), p);
  }
  neutralCtx.putImageData(originals, 0, 0);
  frontCtx.putImageData(foreground, 0, 0);
  backCtx.putImageData(background, 0, 0);
  fringeCtx.putImageData(fringePixels, 0, 0);
  frontCtx.drawImage(ink, frontLegRect[0], frontLegRect[1]);
  return {
    neutral: material('body-lower-neutral', '原画连续底板', fullRect, neutral),
    front: material('body-lower-apron', '原画前裙、开衩与未移动部分', fullRect, front),
    back: material('body-lower-rear-skirt', '原画后裙', fullRect, back),
    fringe: material('body-lower-rest-shoe-edge', '原画鞋尖外缘', fullRect, fringe),
  };
}

function restClosure(art: LowerArt) {
  const rect = [214, 625, 347, 741] as const;
  const [x, y, width, height] = rect, source = canvas(width, height), ctx = context(source);
  const pixels = context(art.reference).getImageData(x, y, width, height);
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
    const i = (row * width + col) * 4;
    // Blend only opaque artwork. This avoids doubling the original alpha of
    // the transparent silhouette while the two internal seams ease apart.
    const opaque = pixels.data[i + 3] === 255;
    const edge = Math.min(col, width - 1 - col, row, height - 1 - row);
    pixels.data[i + 3] = opaque ? 255 * smooth(edge / 13) : 0;
  }
  ctx.putImageData(pixels, 0, 0);
  return material('body-lower-rest-closure', '开衩与原腿的静止接续', rect, source);
}

function refinishedLining(art: LowerArt, fallback: FullBodyLayer, calfOutline: Uint8Array,
  upperRegion: Rect | undefined, coordinatedReview: boolean) {
  const [x, y, width, height] = [310, 650, 142, 687];
  const source = canvas(width, height), ctx = context(source);
  const original = context(art.reference).getImageData(0, 0, art.width, art.height).data;
  const lining = context(fallback.source).getImageData(x, y, width, height);
  const textile = (col: number, row: number) => {
    const i = row * art.width + col, cut = art.cutouts[art.ownership[i] - 1], at = i * 4;
    if (cut?.side || calfOutline[i] || original[at + 3] < 240) return false;
    // Only violet lining and its dark folds. Exclude white front ruffles.
    return original[at + 2] - original[at] > 9 && original[at + 2] - original[at + 1] > 8;
  };
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
    const at = (row * width + col) * 4;
    const rx = x + col, ry = y + row;
    if (upperRegion && rx >= upperRegion[0] && rx < upperRegion[0] + upperRegion[2]
      && ry >= upperRegion[1] && ry < upperRegion[1] + upperRegion[3]) {
      lining.data[at + 3] = 0;
      continue;
    }
    // Extend behind the opening by a few pixels so the animated seam always
    // has fabric underneath. Do not add coverage outside the painted gown.
    const originalIndex = ry * art.width + rx, originalAt = originalIndex * 4;
    const existingFill = calfOutline[originalIndex] ? original[originalAt + 3] : lining.data[at + 3];
    lining.data[at + 3] = existingFill;
    const insideGown = original[originalAt + 3] > 240;
    const foldOverlap = band(rx, 312, 337, 417, 439) * band(ry, 720, 789, 917, 1020);
    // Keep violet lining beneath the full travel of the calf. The old fill
    // ended in the middle of the displaced opening and exposed canvas alpha.
    const calfOverlap = coordinatedReview && insideGown
      ? band(rx, 324, 342, 416, 432) * band(ry, 880, 945, 1102, 1164) : 0;
    if (!existingFill && !(insideGown && (foldOverlap || calfOverlap))) continue;
    let total = 0;
    const rgb = [0, 0, 0];
    for (const dy of [-12, -8, -4, 0, 4, 8, 12]) {
      const yy = ry + dy;
      if (yy >= art.height) continue;
      for (const direction of [-1, 1]) {
        let found = 0;
        for (let step = 3; step <= 66 && found < 6; step++) {
          const xx = rx + step * direction;
          if (!textile(xx, yy)) continue;
          const w = 1 / (52 + step ** 1.45 + dy * dy);
          const i = (yy * art.width + xx) * 4;
          for (let c = 0; c < 3; c++) rgb[c] += original[i + c] * w;
          total += w;
          found++;
        }
      }
    }
    if (total) {
      for (let c = 0; c < 3; c++) lining.data[at + c] = rgb[c] / total;
      lining.data[at + 3] = Math.max(existingFill || foldOverlap * 255, calfOverlap * 255);
    }
  }
  const paint = lining.data.slice();
  // Continue the original vertical violet pleat into the newly revealed region.
  // Each scanline samples a narrow strip of the real skirt, away from the white
  // fluttering edges. The fold centers follow the gown's hanging direction.
  const donor: readonly Point[] = [[690, 280], [730, 304], [765, 321], [823, 324], [915, 322],
    [980, 322], [1080, 321], [1178, 321], [1260, 306], [1325, 328]];
  const fold: readonly Point[] = [[730, 359], [785, 363], [850, 370], [920, 373],
    [980, 380], [1060, 386], [1140, 391], [1210, 402]];
  // Filter the reconstructed color field only. Keep the original fabric
  // silhouette and the mask of newly covered areas unchanged.
  for (let row = 0; row < height; row++) {
    const currentY = y + row, center = followRow(currentY, fold), sourceX = Math.round(followRow(currentY, donor));
    const referenceColor = [0, 0, 0];
    let donorWeight = 0;
    for (let dy = -15; dy <= 15; dy += 3) for (let dx = -5; dx <= 5; dx++) {
      if (!textile(sourceX + dx, currentY + dy)) continue;
      const i = ((currentY + dy) * art.width + sourceX + dx) * 4;
      if (original[i] < 144 || original[i] > 231) continue;
      const w = 1 / (18 + Math.abs(dy) + dx * dx);
      for (let c = 0; c < 3; c++) referenceColor[c] += w * original[i + c];
      donorWeight += w;
    }
    for (let col = 0; col < width; col++) {
      const i = (row * width + col) * 4;
      if (!paint[i + 3]) continue;
      let total = 0;
      const rgb = [0, 0, 0];
      for (let oy = -5; oy <= 5; oy++) for (let ox = -4; ox <= 4; ox++) {
        const px = col + ox, py = row + oy;
        if (px < 0 || px >= width || py < 0 || py >= height) continue;
        const j = (py * width + px) * 4;
        const w = paint[j + 3] / (1 + ox * ox + oy * oy);
        if (!w) continue;
        for (let c = 0; c < 3; c++) rgb[c] += paint[j + c] * w;
        total += w;
      }
      const creaseDistance = x + col - center;
      const crest = 8 * Math.exp(-((creaseDistance + 11) ** 2) / 84);
      const shadow = 13 * Math.exp(-((creaseDistance - 4) ** 2) / 53);
      const influence = donorWeight ? .72 * band(currentY, 706, 763, 1176, 1240) : 0;
      for (let c = 0; c < 3; c++) {
        const tone = rgb[c] / total;
        lining.data[i + c] = influence ? mix(tone, referenceColor[c] / donorWeight + crest - shadow, influence) : tone;
      }
    }
  }
  ctx.putImageData(lining, 0, 0);
  return material('body-lower-lining', '活动时露出的裙里补绘', [x, y, width, height], source);
}

function visibleTriangles(bound: Bound, layers: readonly HTMLCanvasElement[]) {
  const { indices, uv, sourceWidth: width, sourceHeight: height } = bound.part;
  const sources = layers.map(layer => context(layer).getImageData(0, 0, width, height).data);
  const visible: number[] = [];
  const coverage = (u: number, v: number) => {
    const i = (Math.min(height - 1, Math.floor(v * height)) * width + Math.min(width - 1, Math.floor(u * width))) * 4 + 3;
    return sources.some(source => source[i] > 24);
  };
  for (let i = 0; i < indices.length; i += 3) {
    const corners = indices.subarray(i, i + 3);
    const u = corners.reduce((sum, index) => sum + uv[index * 2] / 3, 0);
    const v = corners.reduce((sum, index) => sum + uv[index * 2 + 1] / 3, 0);
    if (coverage(u, v) || corners.some(index => coverage(.25 * u + .75 * uv[index * 2], .25 * v + .75 * uv[index * 2 + 1]))) {
      visible.push(...corners);
    }
  }
  return visible;
}

function areaStats(bound: Bound, visible: readonly number[], active = true) {
  const area = (points: Float32Array, a: number, b: number, c: number) =>
    (points[b * 2] - points[a * 2]) * (points[c * 2 + 1] - points[a * 2 + 1])
    - (points[b * 2 + 1] - points[a * 2 + 1]) * (points[c * 2] - points[a * 2]);
  let minimumAreaRatio = 1, flipped = 0;
  if (active) for (let i = 0; i < visible.length; i += 3) {
    const a = visible[i], b = visible[i + 1], c = visible[i + 2];
    const ratio = area(bound.positions, a, b, c) / area(bound.part.vertices, a, b, c);
    if (ratio <= 0) flipped++;
    minimumAreaRatio = Math.min(minimumAreaRatio, ratio);
  }
  return { triangles: visible.length / 3, minimumAreaRatio, flipped };
}

export function createWhiteDragonBodyLower(art: LowerArt, guide?: HTMLCanvasElement, upperRegion?: Rect,
  coordinatedReview = false) {
  const completed = createFrontLegArt(art, guide);
  const get = (id: string) => {
    const found = [...art.cutouts, ...art.hiddenLayers].find(layer => layer.id === id);
    if (!found) throw new Error('BODY_LOWER_MISSING_LAYER: ' + id);
    return found;
  };
  const recovered = recoverCalfOutline(art, completed.original, completed.hidden, coordinatedReview);
  const garments = splitGarment(art, completed.skirtInk, recovered.moved, upperRegion);
  const closure = restClosure(art);
  const lining = refinishedLining(art, get('skirt-hidden-lining'), recovered.moved, upperRegion, coordinatedReview);
  const skin = material('body-lower-skin-original', '原画前腿皮肤', frontLegRect, completed.original);
  const hidden = material('body-lower-skin-hidden', '前腿隐藏结构', frontLegRect, completed.hidden);
  const correction = material('body-lower-skin-correction', '开衩旧阴影与皮肤接缝校色', frontLegRect,
    canvas(frontLegRect[2], frontLegRect[3]));
  const pixels = (layer: HTMLCanvasElement) => context(layer).getImageData(0, 0, layer.width, layer.height);
  const corrected = context(correction.source).createImageData(correction.source.width, correction.source.height);
  const seamPixels = buildLowerSkinSeam(pixels(skin.source), pixels(hidden.source),
    pixels(completed.shadowCorrection), corrected.data);
  context(correction.source).putImageData(corrected, 0, 0);
  const thigh = get('left-thigh-ornament'), anklet = get('left-anklet'), shoe = get('left-shoe');
  const rearAnkle = get('right-skin'), rearShoe = get('right-shoe');
  const skinColumns = [318, 328, 338, 346, 356, 365, 375, 383, 392, 400, 411, 420];
  const skinRows = [...frontLegSections.map(row => row[0]), ...retakeKneeOutline.map(row => row[0]),
    794, 825, 846, 853, 867, 894, 967, 1152, 1168, 1200];
  const skinMask = canvas(frontLegRect[2], frontLegRect[3]), skinMaskContext = context(skinMask);
  skinMaskContext.drawImage(hidden.source, 0, 0);
  skinMaskContext.drawImage(skin.source, 0, 0);
  const kneePaint = material('body-retake-knee-paint', '屈膝姿态独立皮肤修色', frontLegRect, paintRetakeKnee(frontLegRect, skinMask));
  const liningPaint = material('body-retake-lining-paint', '膝侧接触阴影和裙里纵褶', lining.rect, paintRetakeLining(lining.rect, lining.source));
  const thighSource = canvas(frontLegRect[2], frontLegRect[3]);
  context(thighSource).drawImage(thigh.source, thigh.rect[0] - frontLegRect[0], thigh.rect[1] - frontLegRect[1]);
  const thighOnSkin = material(thigh.id, thigh.label, frontLegRect, thighSource);
  const [boundSkin, boundHidden, boundCorrection, boundThigh, boundKneePaint, flatSkin] =
    [skin, hidden, correction, thighOnSkin, kneePaint, flatMaterial(material('body-leg-silhouette', '前腿纯色轮廓', frontLegRect, skinMask))]
      .map(item => bind(item, skinColumns, skinRows));
  const [boundFringe, boundShoe, boundRearShoe, flatShoe, flatRearShoe] =
    [garments.fringe, shoe, rearShoe, flatMaterial(shoe), flatMaterial(rearShoe)].map(item => bind(item));
  const boundAnklet = bind(anklet, bodyAnkletMesh.columns, bodyAnkletMesh.rows);
  const [boundRearAnkle, flatRearAnkle] = [rearAnkle, flatMaterial(rearAnkle)]
    .map(item => bind(item, [454, 469, 484, 493], [1186, 1198, 1218, 1235, 1251]));
  const trimColumns = coordinatedReview ? waistTrimMeshColumns : [];
  const trimRows = coordinatedReview ? waistTrimMeshRows : [];
  const boundNeutral = bind(garments.neutral, trimColumns, [660, 790, ...trimRows], upperRegion);
  const boundClosure = bind(closure, [], [660, 790], upperRegion);
  const clothColumns = [238, 265, 285, 302, 318, 335, 351, 366, 381, 398, 416, 428, 440, ...trimColumns];
  const clothRows = [486, 535, 559, 580, 630, 660, 684, 700, 720, 750, 788, 790, 811,
    835, 852, 872, 898, 916, 952, 985, 1022, 1036, ...trimRows];
  // The plates keep their depth around the leg, while the two sides of
  // their shared painted edge use exactly the same fabric mesh.
  const [boundBack, boundFront] = [garments.back, garments.front]
    .map(plate => bind(plate, clothColumns, clothRows, upperRegion));
  const [boundLining, boundLiningPaint] = [lining, liningPaint].map(plate => bind(plate, clothColumns, clothRows));
  const skinTriangles = visibleTriangles(boundSkin, [skin.source, hidden.source]);
  const frontTriangles = visibleTriangles(boundFront, [garments.front.source]);
  const parts = [boundNeutral, boundBack, boundLining, boundFringe, boundFront, boundClosure, boundSkin, boundHidden, boundCorrection,
    boundThigh, boundAnklet, boundShoe, boundRearAnkle, boundRearShoe, boundKneePaint, boundLiningPaint,
    flatSkin, flatShoe, flatRearShoe, flatRearAnkle].map(layer => layer.part);

  function draw(amount: number, corrective = true) {
    const pose = sampleCoordinatedLegBend(amount), leg = pose.legs.left, rear = pose.legs.right, reveal = lowerReveal(pose);
    const active = reveal.closure < 1;
    const skinning = createCoordinatedLegTransform('left', leg);
    const weight = corrective ? retakeKneeWeight(pose) : 0;
    const transform = (point: Point) => correctRetakeKnee(point, skinning(point), leg.joint, leg.ankle, weight);
    const mountShoe = createCoordinatedLegTransform('left', leg, 'shoe');
    const rearTransform = createCoordinatedLegTransform('right', rear);
    const drape = (point: Point) => transformLowerCostumePoint(point, pose);
    const placed = [
      place(boundSkin, transform),
      place(boundCorrection, transform, reveal.correction),
      place(boundKneePaint, transform, weight),
      place(boundThigh, transform),
      place(boundAnklet, mountBodyAnklet(transform)),
      place(boundShoe, mountShoe),
    ];
    const exposed = place(boundHidden, transform);
    const rearFoot = [place(boundRearAnkle, rearTransform), place(boundRearShoe)];
    const diagnostic = [...rearFoot, exposed, placed[0], { ...placed[1], opacity: 1 }, ...placed.slice(2)];
    const silhouette = [place(flatRearAnkle, rearTransform), place(flatRearShoe), place(flatSkin, transform), place(flatShoe, mountShoe)];
    const behind = active ? [
      place(boundBack, drape), place(boundLining, drape, reveal.lining), place(boundLiningPaint, drape, weight),
      ...rearFoot, place(boundFringe, undefined, 1 - reveal.lining),
      { ...exposed, opacity: reveal.underpaint }, ...placed,
    ] : [];
    const foreground = [active
      ? place(boundFront, drape) : place(boundNeutral)];
    if (active && reveal.closure > 0) foreground.push(place(boundClosure, undefined, reveal.closure));
    const shoeTip = near.toe;
    const shoeOpening = [[371, 1204], [401, 1187], [425, 1199]] as const;
    const gapPx = Math.max(...shoeOpening.map(point => distance(transform(point), mountShoe(point))));
    const shoeRigidErrorPx = Math.abs(distance(leg.ankle, leg.toe) - distance(near.ankle, shoeTip));
    return { behind, foreground, diagnostic, silhouette, metrics: { hip: leg.root, knee: leg.joint, ankle: leg.ankle, pelvis: pose.pelvis,
      pelvisRotation: pose.pelvisRotation, rearHip: rear.root, rearKnee: rear.joint, rearAnkle: rear.ankle,
      transfer: pose.transfer, lift: pose.lift, kneeForwardPx: pose.kneeForwardPx, frontSupporting: leg.supporting, correctiveWeight: weight,
      rearContactDriftPx: distance(rear.ball, fullBodyLegs.right.ball), flexion: frontLegFlexionDegrees(leg), reveal, gapPx, shoeRigidErrorPx,
      shoeRotationDegrees: leg.footRotation * 180 / Math.PI, shinRotationDegrees: leg.lowerRotation * 180 / Math.PI,
      shoeTip: leg.toe, soleClearancePx: leg.supportY - Math.max(leg.heel[1], leg.ball[1], leg.toe[1]),
      skinMesh: areaStats(boundSkin, skinTriangles), skirtMesh: areaStats(boundFront, frontTriangles, active) } };
  }

  function exportArt() {
    const layers = [garments.back, lining, liningPaint, rearAnkle, rearShoe, hidden, skin, correction, kneePaint, thigh, anklet, shoe, garments.front].map(
      ({ id, label, rect, source }) => ({ id, label, rect, png: source.toDataURL('image/png') }));
    return { layers, corrective: { geometry: 'Bind Y stations; offset along posed calf normal after skinning',
      paint: 'Bind-local RGBA skin and lining layers; same mesh as the attached material',
      driver: 'Knee forward depth, 1.5–19.5 canonical 3D pixels', outline: retakeKneeOutline },
    metrics: { seamPixels, recoveredCalfOutlinePixels: recovered.pixels, retakeMedialEdgePixels: recovered.retakeEdgePixels,
      ...(coordinatedReview ? { coordinatedCalfInkPixels: recovered.coordinatedInkPixels } : {}),
      softenedCalfContourPixels: recovered.softened, ...completed.stats } };
  }
  return { parts, draw, exportArt };
}
