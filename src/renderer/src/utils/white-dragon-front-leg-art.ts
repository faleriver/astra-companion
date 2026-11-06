import { canvas, context, type Rect } from './white-dragon-arm-torso-assets';
import type { Point } from './white-dragon-arm-torso-art';
import type { FullBodyLayer, loadFullBodyArt } from './white-dragon-full-body-assets';

/** Cropped original coordinates. The same rectangle registers every source layer. */
export const frontLegRect = [310, 534, 119, 695] as const satisfies Rect;

// Source contours follow the exposed leg below the slit. The buried hip and
// inner thigh above the knee are reconstructed to meet those existing edges.
// y, outer contour, inner contour
export const frontLegSections = [
  [536, 370, 393], [550, 345, 414], [573, 327, 423], [606, 318, 419],
  [640, 315, 413], [676, 317, 407], [708, 323, 403], [740, 330, 401],
  [776, 337, 399], [810, 343, 401], [838, 344, 403], [858, 343, 404],
  [880, 341, 402], [912, 335, 401], [937, 334, 402], [968, 339, 403],
  [1005, 350, 404], [1040, 360, 405], [1074, 369, 406], [1108, 375, 408],
  [1137, 376, 410], [1169, 378, 418], [1192, 376, 419], [1211, 375, 421],
  [1225, 373, 421],
] as const;

type RGB = readonly [number, number, number];
// Shadows and highlights picked against the original at the visible calf,
// patella and ankle. The higher stops extend them into the occluded thigh.
const skinColors: readonly { y: number; outer: RGB; middle: RGB; inner: RGB }[] = [
  { y: 536, outer: [204, 165, 177], middle: [235, 206, 210], inner: [211, 178, 187] },
  { y: 620, outer: [226, 187, 200], middle: [252, 231, 231], inner: [230, 194, 204] },
  { y: 693, outer: [224, 185, 200], middle: [255, 241, 241], inner: [238, 207, 215] },
  { y: 772, outer: [232, 196, 210], middle: [255, 243, 241], inner: [232, 202, 213] },
  { y: 828, outer: [225, 184, 199], middle: [254, 240, 239], inner: [225, 190, 205] },
  { y: 866, outer: [229, 193, 203], middle: [252, 227, 227], inner: [231, 191, 203] },
  { y: 931, outer: [227, 193, 206], middle: [255, 244, 240], inner: [232, 204, 211] },
  { y: 1050, outer: [224, 190, 203], middle: [250, 236, 235], inner: [231, 207, 219] },
  { y: 1120, outer: [218, 180, 196], middle: [248, 233, 237], inner: [224, 198, 212] },
  { y: 1185, outer: [226, 196, 210], middle: [254, 239, 237], inner: [236, 208, 219] },
  { y: 1225, outer: [226, 199, 208], middle: [253, 237, 234], inner: [234, 204, 211] },
];

// Corresponding rows in the ImageGen paint guide (2172 px high). We only
// borrow the cross-section shading, never the guide's silhouette or ink.
const guideLandmarks = [[536, 230], [558, 305], [853, 1007], [934, 1385], [1168, 1910], [1226, 1946]] as const;
// The canonical lower edge of the front apron where it crosses the thigh.
// A boundary of the skin cut alone is insufficient near the silver band.
const apronEdge = [[656, 338], [673, 349], [690, 346], [709, 341], [724, 338], [732, 337],
  [741, 343], [748, 357], [759, 374], [784, 376], [819, 378], [828, 384], [835, 391], [850, 404]] as const;
const oldHemShadow: readonly Point[] = [[319, 683], [337, 660], [347, 676], [345, 699]];

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t); };

function contourX(y: number, edge: 1 | 2): number {
  const hi = frontLegSections.findIndex(row => row[0] >= y);
  if (hi <= 0) return frontLegSections[hi === 0 ? 0 : frontLegSections.length - 1][edge];
  const a = frontLegSections[hi - 1], b = frontLegSections[hi];
  const before = frontLegSections[Math.max(0, hi - 2)], after = frontLegSections[Math.min(frontLegSections.length - 1, hi + 1)];
  const span = b[0] - a[0], t = (y - a[0]) / span;
  const m0 = span * (b[edge] - before[edge]) / (b[0] - before[0]);
  const m1 = span * (after[edge] - a[edge]) / (after[0] - a[0]);
  // Cubic Hermite between hand-traced rows gives a continuous calf/knee edge.
  return mix(a[edge], b[edge], smooth(t)) + (1 - t) * t * (m0 * (1 - t) - m1 * t);
}

function colorAt(y: number, u: number): RGB {
  const upper = skinColors.findIndex(stop => stop.y >= y);
  const hi = upper === -1 ? skinColors.length - 1 : Math.max(1, upper);
  const a = skinColors[hi - 1], b = skinColors[hi];
  const t = smooth((y - a.y) / (b.y - a.y));
  const from = u < .45 ? 'outer' : 'middle', to = u < .45 ? 'middle' : 'inner';
  const cross = u < .45 ? 1 - (1 - clamp(u / .45)) ** 2 : clamp((u - .45) / .55) ** 2;
  const shade = (channel: number) => mix(mix(a[from][channel], a[to][channel], cross), mix(b[from][channel], b[to][channel], cross), t);
  return [shade(0), shade(1), shade(2)];
}

function nearPaintedSkin(data: Uint8ClampedArray, width: number, height: number): Int32Array {
  // Pair each x with the closest usable same-row skin sample. Excluding the
  // original dress's dark ink lets us continue tone without copying its edge.
  const nearest = new Int32Array(width * height).fill(-1);
  const isSkin = (p: number) => data[p + 3] >= 224 && data[p] >= 195
    && data[p] >= data[p + 1] + 5 && data[p] >= data[p + 2] + 3;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let seen = -1;
    for (let x = 0; x < width; x++) {
      if (isSkin((row + x) * 4)) seen = x;
      nearest[row + x] = seen;
    }
    seen = -1;
    for (let x = width - 1; x >= 0; x--) {
      if (isSkin((row + x) * 4)) seen = x;
      const previous = nearest[row + x];
      if (seen >= 0 && (previous < 0 || seen - x < x - previous)) nearest[row + x] = seen;
    }
  }
  return nearest;
}

function seamTone(x: number, y: number, width: number, height: number, nearest: Int32Array, data: Uint8ClampedArray) {
  let closest = 18 ** 2, total = 0;
  const shade = [0, 0, 0];
  for (let dy = -10; dy <= 10; dy += 2) {
    const row = y + dy;
    if (row < 0 || row >= height) continue;
    const first = nearest[row * width + x];
    if (first < 0) continue;
    const towardInterior = first < x ? -1 : 1;
    for (let inset = 0; inset <= 6; inset += 3) {
      const px = first + inset * towardInterior;
      if (px < 0 || px >= width || nearest[row * width + px] !== px) continue;
      const distance = (x - px) ** 2 + dy ** 2;
      if (distance >= 22 ** 2) continue;
      const weight = Math.exp(-distance / 80);
      const i = (row * width + px) * 4;
      closest = Math.min(closest, distance);
      total += weight;
      for (let c = 0; c < 3; c++) shade[c] += data[i + c] * weight;
    }
  }
  const weight = total > 0 ? smooth(1 - Math.sqrt(closest) / 18) * .9 : 0;
  return { shade: shade.map(value => total > 0 ? value / total : 0), weight };
}

function sampleGuide(source: HTMLCanvasElement) {
  const { width, height } = source;
  const rgba = context(source).getImageData(0, 0, width, height).data;
  return (y: number) => {
    const upper = Math.max(1, guideLandmarks.findIndex(([py]) => py >= y));
    const [a, b] = [guideLandmarks[upper - 1], guideLandmarks[upper]];
    const row = Math.round(mix(a[1], b[1], clamp((y - a[0]) / (b[0] - a[0]))) * height / 2172);
    const start = row * width * 4;
    let left = 0, right = width - 1;
    while (left <= right && rgba[start + left * 4 + 3] < 224) left++;
    while (right >= left && rgba[start + right * 4 + 3] < 224) right--;
    if (right - left < 4) return null;
    const read = (u: number, channel: number) => rgba[start + Math.round(mix(left, right, .035 + .93 * u)) * 4 + channel];
    const center = colorAt(y, .45);
    return (u: number, channel: number) => center[channel] + read(u, channel) - read(.45, channel);
  };
}

function splitSlitInk(original: ImageData, foreground: ImageData, leftBound: number, top: number): number {
  const { width, height, data } = original;
  let transferred = 0;
  for (let row = Math.max(0, 656 - top); row < Math.min(height, 850 - top); row++) {
    const y = top + row + .5;
    const start = row * width * 4;
    const upper = apronEdge.findIndex(([py]) => py >= y);
    const [a, b] = [apronEdge[upper - 1], apronEdge[upper]];
    const apronX = mix(a[1], b[1], (y - a[0]) / (b[0] - a[0]));
    let left = 0, right = width - 1;
    while (left <= right && !data[start + left * 4 + 3]) left++;
    while (right >= left && !data[start + right * 4 + 3]) right--;
    for (let x = left; x <= right; x++) {
      // The apron traces the image-right side of the visible thigh. Its
      // opposite upper corner touches the exposed leg only through y≈688.
      const onApron = x >= right - 3 && Math.abs(leftBound + x + .5 - apronX) < 4;
      const onUpperFold = y < 688 && x <= left + 2;
      if (!onApron && !onUpperFold) continue;
      const i = start + x * 4;
      const red = data[i], blue = data[i + 2];
      if (!data[i + 3] || !(red < 174 || (red < 222 && red - blue < 19))) continue;
      foreground.data.set(data.subarray(i, i + 4), i);
      data.fill(0, i, i + 4);
      transferred++;
    }
  }
  return transferred;
}

function hemShadowWeight(x: number, y: number, outside: number): number {
  let nearest = Infinity;
  for (let i = 1; i < oldHemShadow.length; i++) {
    const a = oldHemShadow[i - 1], b = oldHemShadow[i];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy));
    nearest = Math.min(nearest, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
  }
  const aroundHem = 1 - smooth((nearest - 4) / 14);
  const avoidJewelry = smooth((y - 644) / 11) * smooth((708 - y) / 12);
  const protectOutline = smooth((x - outside - 1.2) / 3.8);
  return aroundHem * avoidJewelry * protectOutline;
}

/** One canonical RGBA surface and separate editable ownership plates.
 * Neither the source skin pixels nor the existing F0 reassembly are modified.
 */
export function createFrontLegArt(art: Awaited<ReturnType<typeof loadFullBodyArt>>, hiddenGuide?: HTMLCanvasElement) {
  const [left, top, width, height] = frontLegRect;
  const layer = art.cutouts.find(item => item.id === 'left-skin');
  if (!layer) throw new Error('FRONT_LEG_SOURCE_MISSING');
  const original = canvas(width, height), originalCtx = context(original);
  originalCtx.drawImage(layer.source, layer.rect[0] - left, layer.rect[1] - top);
  const originalImage = originalCtx.getImageData(0, 0, width, height);
  const skirtInk = canvas(width, height), inkCtx = context(skirtInk), foreground = inkCtx.createImageData(width, height);
  const transferredSkirtPixels = splitSlitInk(originalImage, foreground, left, top);
  originalCtx.putImageData(originalImage, 0, 0);
  inkCtx.putImageData(foreground, 0, 0);
  const hidden = canvas(width, height), hiddenCtx = context(hidden), hiddenImage = hiddenCtx.createImageData(width, height);
  const shadowCorrection = canvas(width, height), shadowCtx = context(shadowCorrection);
  const shadow = shadowCtx.createImageData(width, height);
  const completed = canvas(width, height), completedCtx = context(completed);
  const pixels = originalImage.data;
  const nearest = nearPaintedSkin(pixels, width, height);
  const guide = hiddenGuide && sampleGuide(hiddenGuide);
  const inkColor = [117, 85, 108];
  let originalPixels = 0, hiddenPixels = 0;
  for (let y = 0; y < height; y++) {
    const py = top + y + .5;
    const leftEdge = contourX(py, 1), rightEdge = contourX(py, 2);
    const guideRow = guide?.(py);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (pixels[i + 3]) { originalPixels++; continue; }
      const px = x + left + .5;
      const edge = Math.min(px - leftEdge, rightEdge - px);
      const alpha = Math.round(255 * clamp(edge + .5) * clamp(py - 536) * clamp(1226 - py));
      if (!alpha) continue;
      const u = clamp((px - leftEdge) / (rightEdge - leftEdge));
      const tone = colorAt(py, u);
      const neighbor = seamTone(x, y, width, height, nearest, pixels);
      const ink = smooth(1 - edge / 1.8) * (1 - neighbor.weight) * .56;
      for (let c = 0; c < 3; c++) {
        const anatomy = guideRow ? mix(tone[c], guideRow(u, c), .55) : tone[c];
        const joined = mix(anatomy, neighbor.shade[c], neighbor.weight);
        hiddenImage.data[i + c] = mix(joined, inkColor[c], ink);
      }
      hiddenImage.data[i + 3] = alpha;
      hiddenPixels++;
    }
  }
  hiddenCtx.putImageData(hiddenImage, 0, 0);
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) pixels.set(hiddenImage.data.subarray(i, i + 4), i);
  }
  // The old hem's triangular cast shadow belonged to the stationary dress.
  // Keep the source layer available and blend only a localized active paint
  // layer. Apply its color without expanding the preserved skin alpha.
  let shadowCorrectedPixels = 0;
  for (let py = 644; py < 708; py++) {
    const y = py + .5, outer = contourX(y, 1), inner = contourX(y, 2);
    const guideRow = guide?.(y);
    for (let px = 310; px < 367; px++) {
      const i = ((py - top) * width + px - left) * 4;
      if (pixels[i + 3] < 224) continue;
      const weight = Math.round(255 * hemShadowWeight(px + .5, y, outer));
      if (!weight) continue;
      const u = clamp((px + .5 - outer) / (inner - outer)), tone = colorAt(y, u);
      for (let c = 0; c < 3; c++) {
        shadow.data[i + c] = guideRow ? mix(tone[c], guideRow(u, c), .55) : tone[c];
        pixels[i + c] = mix(pixels[i + c], shadow.data[i + c], weight / 255);
      }
      shadow.data[i + 3] = weight;
      shadowCorrectedPixels++;
    }
  }
  shadowCtx.putImageData(shadow, 0, 0);
  completedCtx.putImageData(originalImage, 0, 0);
  const contour: readonly Point[] = [
    ...frontLegSections.map(([y, x]): Point => [x, y]),
    ...[...frontLegSections].reverse().map(([y, , x]): Point => [x, y]),
  ];
  const skin: FullBodyLayer = { id: 'left-continuous-skin', label: '画面左连续前腿 · 原画与隐藏结构', kind: 'skin',
    side: 'left', source: completed, rect: frontLegRect, path: contour };
  return { skin, hidden, original, skirtInk, shadowCorrection, contour, sections: frontLegSections,
    stats: { originalPixels, hiddenPixels, transferredSkirtPixels, shadowCorrectedPixels, guide: !!guide } };
}
