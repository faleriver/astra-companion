import { createOriginalDragonFace } from './white-dragon-original-face';
import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';
import { prepareDragonArtwork } from './white-dragon-renderer';
import { dragonArtworkCrop, dragonLandmarks, fitDragon, type DragonLayout } from './white-dragon-rig';

const { width: artWidth, height: artHeight } = dragonArtworkCrop;
const { neck, hips, leftArm, rightArm } = dragonLandmarks;
const columns = 42;
const rows = 40;
const lowerLimit = .61;
type PixelRect = { left: number; top: number; width: number; height: number };

function smooth(start: number, end: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

function oval(x: number, y: number, cx: number, cy: number, rx: number, ry: number): number {
  return 1 - smooth(.08, 1, ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2);
}

/** One continuous warp through the neckline and sleeves. The visible leg,
 * shoes and hem are anchors. No cutout edge or full-body asset is swapped. */
export function sampleWhiteDragonPerformanceSurface(x: number, y: number, pose: WhiteDragonPerformancePose) {
  const { lean, turn, bow, headTilt, headTurn, shrug, breath, settle } = pose;
  const wing = smooth(.29, .36, y) * (1 - smooth(.51, .59, y)) * Math.max(
    1 - smooth(.17, .29, x), smooth(.69, .88, x),
  );
  const nearLeg = oval(x, y, .402, .584, .087, .154) * smooth(.457, .507, y);
  const waist = (1 - smooth(.332, lowerLimit, y)) * (1 - nearLeg);
  const torso = (1 - smooth(.22, .49, y)) * (1 - .64 * wing);
  const head = (1 - smooth(.157, .232, y)) * smooth(.16, .31, x) * (1 - smooth(.57, .72, x));
  const shoulder = Math.max(
    oval(x, y, ...leftArm.shoulder, .16, .10), oval(x, y, ...rightArm.shoulder, .15, .11),
  ) * (1 - wing) * (1 - head);
  const ribs = oval(x, y, .47, .246, .23, .155) * (1 - head);
  const hairEnds = Math.max(oval(x, y, .257, .276, .13, .094), oval(x, y, .657, .255, .125, .115));
  const hipChain = oval(x, y, .483, .404, .090, .048) * smooth(.37, .411, y);
  const waistPendulum = oval(x, y, .555, .471, .032, .077) * smooth(.407, .472, y);
  const earring = oval(x, y, .558, .151, .031, .045) * smooth(.130, .163, y);

  const sway = 44 * lean * torso + 27 * turn * torso - 24 * bow * torso;
  const vertical = 54 * bow * waist - (13 * shrug * shoulder + 7 * breath * ribs);
  const yaw = turn * ribs * (14 + 54 * (x - hips[0]));
  const shoulderRoll = (32 * lean - 45 * turn) * (x - hips[0]) * waist;
  const ripple = settle * (9 * hairEnds + 4 * hipChain + 8 * waistPendulum + 3 * earring);

  // Inverse skin sampling. A rigid head patch turns around the registered neck;
  // the blend reaches zero through hair and collar, clear of the eye contours.
  const headAngle = -.115 * headTilt + .069 * bow;
  const cos = Math.cos(headAngle), sin = Math.sin(headAngle);
  const nx = (x - neck[0]) * artWidth, ny = (y - neck[1]) * artHeight;
  const localX = ((cos - 1) * nx - sin * ny - 13 * headTurn) * head;
  const localY = (sin * nx + (cos - 1) * ny - 15 * bow) * head;
  return [x + (localX - sway - yaw - 15 * breath * (x - hips[0]) * ribs - ripple) / artWidth,
    y + (localY - vertical - shoulderRoll) / artHeight] as const;
}

function prepareMap(pose: WhiteDragonPerformancePose, layout: DragonLayout, left: number, top: number,
  width: number, height: number, map: Float32Array): void {
  for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) {
    const x = left + width * column / columns, y = top + height * row / rows;
    const index = (row * (columns + 1) + column) * 2;
    const [u, v] = sampleWhiteDragonPerformanceSurface((x - layout.left) / layout.width, (y - layout.top) / layout.height, pose);
    map[index] = layout.left + u * layout.width;
    map[index + 1] = layout.top + v * layout.height;
  }
}

function transfer(source: ImageData, result: ImageData, map: Float32Array, left: number, top: number,
  width: number, height: number): void {
  const { width: pitch, data: input } = source;
  const { data: output } = result;
  const inputPixels = new Uint32Array(input.buffer), outputPixels = new Uint32Array(output.buffer);
  for (let row = 0; row < height; row++) {
    const gridRow = row * rows / height;
    const floorRow = Math.floor(gridRow), rowMix = gridRow - floorRow;
    const rowStart = floorRow * (columns + 1) * 2;
    const rowNext = rowStart + (columns + 1) * 2;
    for (let column = 0; column < columns; column++) {
      const a = rowStart + column * 2, b = rowNext + column * 2;
      const x0 = map[a] + (map[b] - map[a]) * rowMix, y0 = map[a + 1] + (map[b + 1] - map[a + 1]) * rowMix;
      const x1 = map[a + 2] + (map[b + 2] - map[a + 2]) * rowMix;
      const y1 = map[a + 3] + (map[b + 3] - map[a + 3]) * rowMix;
      const span = width / columns;
      for (let col = Math.ceil(column * span); col < Math.ceil((column + 1) * span); col++) {
        const t = (col - column * span) / span;
        const x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
        const pixel = (top + row) * pitch + left + col;
        if (Math.abs(x - left - col) < .0001 && Math.abs(y - top - row) < .0001) {
          outputPixels[pixel] = inputPixels[pixel];
          continue;
        }
        const ix = Math.floor(x), iy = Math.floor(y);
        if (ix < 0 || iy < 0 || ix >= pitch - 1 || iy >= source.height - 1) {
          outputPixels[pixel] = 0;
          continue;
        }
        const a0 = (iy * pitch + ix) * 4, a1 = a0 + pitch * 4, target = pixel * 4;
        const alphaTL = input[a0 + 3], alphaTR = input[a0 + 7], alphaBL = input[a1 + 3], alphaBR = input[a1 + 7];
        if (!(alphaTL || alphaTR || alphaBL || alphaBR)) { outputPixels[pixel] = 0; continue; }
        const dx = x - ix, dy = y - iy;
        if (alphaTL === 255 && alphaTR === 255 && alphaBL === 255 && alphaBR === 255) {
          for (let channel = 0; channel < 3; channel++) {
            const top = input[a0 + channel] + (input[a0 + 4 + channel] - input[a0 + channel]) * dx;
            const bottom = input[a1 + channel] + (input[a1 + 4 + channel] - input[a1 + channel]) * dx;
            output[target + channel] = top + (bottom - top) * dy;
          }
          output[target + 3] = 255;
        } else {
          const p = alphaTL * (1 - dx) * (1 - dy), q = alphaTR * dx * (1 - dy);
          const r = alphaBL * (1 - dx) * dy, s = alphaBR * dx * dy;
          const alpha = p + q + r + s;
          if (alpha <= .5) { outputPixels[pixel] = 0; continue; }
          output[target + 3] = alpha;
          const inverse = 1 / alpha;
          for (let channel = 0; channel < 3; channel++) {
            output[target + channel] = (input[a0 + channel] * p + input[a0 + 4 + channel] * q
              + input[a1 + channel] * r + input[a1 + 4 + channel] * s) * inverse;
          }
        }
      }
    }
  }
}

export function createWhiteDragonPerformanceRenderer(canvas: HTMLCanvasElement, image: HTMLImageElement) {
  const artwork = prepareDragonArtwork(image);
  const face = createOriginalDragonFace(artwork);
  const scaled = document.createElement('canvas');
  const source = scaled.getContext('2d', { willReadFrequently: true });
  const output = canvas.getContext('2d', { willReadFrequently: true });
  if (!source || !output) throw new Error('DRAGON_PERFORMANCE_CANVAS_UNAVAILABLE');
  let layout: DragonLayout | null = null;
  let baseline: ImageData | undefined;
  let raster: ImageData | undefined;
  let result: ImageData | undefined;
  let faceRect: PixelRect | undefined;
  let activeRect: PixelRect | undefined;
  let faceWasActive = false;
  let previous: WhiteDragonPerformancePose | undefined;
  const map = new Float32Array((columns + 1) * (rows + 1) * 2);
  const neutralFace = { eyeX: 0, eyeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: 0 };

  function paintSource(): void {
    if (!layout) return;
    source!.clearRect(0, 0, scaled.width, scaled.height);
    source!.drawImage(artwork, layout.left, layout.top, layout.width, layout.height);
  }

  // The face compositor writes a small patch on the original-size art. Only
  // refresh its scaled rectangle here, so the body raster is read once per resize.
  function refreshFace(rect: PixelRect, destination: ImageData): void {
    const { left, top, width, height } = rect;
    source!.save();
    source!.beginPath();
    source!.rect(left, top, width, height);
    source!.clip();
    paintSource();
    source!.restore();
    const update = source!.getImageData(left, top, width, height).data;
    for (let row = 0; row < height; row++) {
      const offset = row * width * 4;
      destination.data.set(update.subarray(offset, offset + width * 4), ((top + row) * scaled.width + left) * 4);
    }
  }

  function draw(pose?: WhiteDragonPerformancePose): void {
    if (!layout || !baseline || !raster || !result || !faceRect || !activeRect) return;
    previous = pose;
    if (!pose || !Object.values(pose).some(Boolean)) {
      output!.putImageData(baseline, 0, 0);
      return;
    }
    const { gazeX, gazeY, leftBlink, rightBlink, blush } = pose;
    const hasFace = Boolean(gazeX || gazeY || leftBlink || rightBlink || blush);
    if (hasFace || faceWasActive) {
      face.apply({ eyeX: gazeX, eyeY: gazeY, leftBlink, rightBlink, blush, mouth: 0 });
      refreshFace(faceRect, raster);
      faceWasActive = hasFace;
    }
    const { left, top, width, height } = activeRect;
    prepareMap(pose, layout, left, top, width, height, map);
    transfer(raster, result, map, left, top, width, height);
    output!.putImageData(result, 0, 0, left, top, width, height);
  }

  return {
    resize(dpr: number): void {
      const scale = Number.isFinite(dpr) ? Math.min(2, Math.max(1, dpr)) : 1;
      const width = canvas.clientWidth, height = canvas.clientHeight;
      const placement = fitDragon(width, height, artwork.width, artwork.height, true);
      if (!placement) return;
      canvas.width = scaled.width = Math.round(width * scale);
      canvas.height = scaled.height = Math.round(height * scale);
      layout = { left: placement.left * scale, top: placement.top * scale, width: placement.width * scale, height: placement.height * scale };
      source!.imageSmoothingEnabled = true;
      source!.imageSmoothingQuality = 'high';
      face.apply(neutralFace);
      faceWasActive = false;
      paintSource();
      baseline = source!.getImageData(0, 0, scaled.width, scaled.height);
      raster = source!.createImageData(scaled.width, scaled.height);
      raster.data.set(baseline.data);
      result = source!.createImageData(scaled.width, scaled.height);
      output!.putImageData(baseline, 0, 0);
      const area = (u: number, v: number, right: number, bottom: number) => {
        const left = Math.max(0, Math.floor(layout!.left + layout!.width * u));
        const top = Math.max(0, Math.floor(layout!.top + layout!.height * v));
        return { left, top, width: Math.min(scaled.width, Math.ceil(layout!.left + layout!.width * right)) - left,
          height: Math.min(scaled.height, Math.ceil(layout!.top + layout!.height * bottom)) - top };
      };
      faceRect = area(.375, .088, .555, .185);
      activeRect = area(-.075, -.025, 1.075, lowerLimit + .008);
      draw(previous);
    },
    draw,
  };
}
