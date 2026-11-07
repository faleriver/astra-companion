import { createOriginalDragonFace } from './white-dragon-original-face';
import { armTorsoArt, type Point } from './white-dragon-arm-torso-art';
import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';
import { prepareDragonArtwork } from './white-dragon-renderer';
import { dragonArtworkCrop, dragonLandmarks, fitDragon, type DragonLayout } from './white-dragon-rig';
import { paintWhiteDragonStance, sampleWhiteDragonStance, stancePlate, stanceWaistSource } from './white-dragon-stance';

const { width: artWidth, height: artHeight } = dragonArtworkCrop;
const { neck, hips, leftArm, rightArm } = dragonLandmarks;
const columns = 52;
const rows = 48;
const lowerLimit = .61;
const tailLimit = .955;
type PixelRect = { left: number; top: number; width: number; height: number };
type ArmChannels = Partial<Record<'upperArm' | 'forearm' | 'wrist', number>>;
type AppendageChannels = ArmChannels & Partial<Record<'wing' | 'tail', number>>;
type PerformancePose = WhiteDragonPerformancePose & AppendageChannels;

function smooth(start: number, end: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

function oval(x: number, y: number, cx: number, cy: number, rx: number, ry: number): number {
  return 1 - smooth(.08, 1, ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2);
}

const arm = armTorsoArt.right;
const radians = Math.PI / 180;
const bounded = (value = 0) => Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;

function rotate(x: number, y: number, from: Point, to: Point, cosine: number, sine: number): Point {
  const dx = x - from[0], dy = y - from[1];
  return [to[0] + dx * cosine - dy * sine, to[1] + dx * sine + dy * cosine];
}

function project(x: number, y: number, from: Point, to: Point): number {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  return ((x - from[0]) * dx + (y - from[1]) * dy) / Math.hypot(dx, dy);
}

/** The same anchored arm chain drives shoulder, visible forearm, cuff and fingers. */
export function sampleWhiteDragonPerformanceArm(pose: ArmChannels) {
  const upper = -4.1 * radians * bounded(pose.upperArm);
  const lower = upper - 14.3 * radians * bounded(pose.forearm);
  const distal = lower - 9 * radians * bounded(pose.wrist);
  const elbow = rotate(...arm.elbow, arm.shoulder, arm.shoulder, Math.cos(upper), Math.sin(upper));
  const wrist = rotate(...arm.wrist, arm.elbow, elbow, Math.cos(lower), Math.sin(lower));
  const tip = rotate(...arm.tip, arm.wrist, wrist, Math.cos(distal), Math.sin(distal));
  return { shoulder: arm.shoulder, elbow, wrist, tip, upper, lower, distal };
}

// Authored in the cropped original's pixel coordinates. Include the inner
// scallop and ribs, which a perimeter-only wing pin leaves inside the sleeve.
const rightWingOutline: readonly Point[] = [
  [602, 411], [611, 405], [638, 418], [682, 442], [743, 475], [790, 511],
  [836, 574], [858, 649], [856, 710], [844, 747], [825, 753], [820, 738],
  [826, 701], [821, 667], [807, 638], [789, 614], [772, 600], [747, 588],
  [729, 584], [720, 590], [713, 611], [706, 612], [700, 591], [688, 576],
  [677, 568], [665, 566], [655, 571], [646, 565], [642, 552], [629, 543],
  [618, 530], [603, 513], [590, 493], [604, 476], [607, 452], [615, 432], [602, 424],
];
const armRoles = [arm.forearm, arm.cuff, arm.hand];

function outlineDistance(x: number, y: number, points: readonly Point[]): number {
  let inside = false, nearest = Infinity;
  for (let i = 0; i < points.length; i++) {
    const [ax, ay] = points[i], [bx, by] = points[(i + 1) % points.length];
    const dx = bx - ax, dy = by - ay;
    if ((ay > y) !== (by > y) && x < ax + dx * (y - ay) / dy) inside = !inside;
    const along = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    nearest = Math.min(nearest, (x - ax - dx * along) ** 2 + (y - ay - dy * along) ** 2);
  }
  return (inside ? 1 : -1) * Math.sqrt(nearest);
}

type TailStation = readonly [x: number, y: number, radius: number];
const tailCenterlines: readonly (readonly TailStation[])[] = [
  [[649, 681, 33], [697, 714, 40], [751, 766, 50], [786, 837, 54], [796, 917, 57],
    [786, 987, 53], [757, 1052, 48], [708, 1106, 39]],
  [[79, 1045, 25], [52, 1083, 24], [37, 1128, 23], [40, 1173, 21], [60, 1205, 20],
    [94, 1222, 18], [123, 1211, 16], [121, 1188, 14]],
];

function tailSegments(stations: readonly TailStation[], start: number, end: number) {
  let length = 0;
  const segments = stations.slice(0, -1).map(([x, y, radius], index) => {
    const [nx, ny, nextRadius] = stations[index + 1];
    const dx = nx - x, dy = ny - y;
    const span = Math.hypot(dx, dy);
    const segment = { x, y, dx, dy, radius, nextRadius, span, offset: length };
    length += span;
    return segment;
  });
  return segments.map(segment => ({ ...segment, arc: start + (end - start) * segment.offset / length,
    arcSpan: (end - start) * segment.span / length }));
}

// The visible right arc and the re-emerging left curl are registered as two
// connected material intervals. The dress covers the route in between.
const tail = [...tailSegments(tailCenterlines[0], 0, .75), ...tailSegments(tailCenterlines[1], .79, 1)];

function tailBinding(x: number, y: number) {
  if (y < 637 || y > 1269 || (x > 178 && x < 601)) return;
  let total = 0, strength = 0, progress = 0, normalX = 0, normalY = 0;
  for (const segment of tail) {
    const { x: sx, y: sy, dx, dy, span, radius, nextRadius, arc, arcSpan } = segment;
    const t = Math.max(0, Math.min(1, ((x - sx) * dx + (y - sy) * dy) / (span * span)));
    const distance = Math.hypot(x - sx - dx * t, y - sy - dy * t) / (radius + (nextRadius - radius) * t);
    const influence = 1 - smooth(.37, 1.24, distance);
    if (!influence) continue;
    const weight = influence * influence * influence;
    total += weight;
    strength = Math.max(strength, influence);
    progress += (arc + arcSpan * t) * weight;
    normalX += dy / span * weight;
    normalY -= dx / span * weight;
  }
  if (!total) return;
  return { strength, arc: progress / total, nx: normalX / total, ny: normalY / total };
}

function bindPoint(x: number, y: number) {
  const px = x * artWidth, py = y * artHeight;
  const nearArm = px >= 450 && px <= 831 && py >= 269 && py <= 805;
  const nearWing = px >= 575 && py >= 389 && py <= 770;
  const wingDistance = nearWing ? outlineDistance(px, py, rightWingOutline) : -Infinity;
  const role = nearArm && py >= 419 ? Math.max(...armRoles.map(path => outlineDistance(px, py, path))) : -Infinity;
  const upper = nearArm ? Math.max(
    oval(x, y, .571, .257, .055, .052),
    smooth(-27, 11, outlineDistance(px, py, arm.sleeve)) * smooth(329, 389, py) * (1 - smooth(652, 768, py)),
  ) : 0;
  const forearm = nearArm ? smooth(-81, -12, role) * smooth(419, 507, py) : 0;
  const elbow = forearm ? smooth(-40, 31, project(px, py, arm.elbow, arm.wrist)) : 0;
  const wrist = forearm ? smooth(-13, 27, project(px, py, arm.wrist, arm.tip)) : 0;
  return { x, y, upper, forearm, elbow, wrist, wingDistance, tail: tailBinding(px, py) };
}

type Binding = ReturnType<typeof bindPoint>;
type InverseArm = NonNullable<ReturnType<typeof inverseArm>>;

function inverseArm(pose: ArmChannels) {
  if (!pose.upperArm && !pose.forearm && !pose.wrist) return;
  const chain = sampleWhiteDragonPerformanceArm(pose);
  const upper = [Math.cos(chain.upper), -Math.sin(chain.upper)] as const;
  const lower = [Math.cos(chain.lower), -Math.sin(chain.lower)] as const;
  const hand = [Math.cos(chain.distal), -Math.sin(chain.distal)] as const;
  return { chain, upper, lower, hand };
}

function moveArm(x: number, y: number, bind: Binding, inverse: InverseArm): Point {
  const { upper, forearm, elbow, wrist } = bind;
  const sx = x * artWidth, sy = y * artHeight;
  const u = rotate(sx, sy, arm.shoulder, arm.shoulder, ...inverse.upper);
  let tx = sx + (u[0] - sx) * upper, ty = sy + (u[1] - sy) * upper;
  if (forearm) {
    const f = rotate(sx, sy, inverse.chain.elbow, arm.elbow, ...inverse.lower);
    const h = rotate(sx, sy, inverse.chain.wrist, arm.wrist, ...inverse.hand);
    const fx = f[0] + (h[0] - f[0]) * wrist, fy = f[1] + (h[1] - f[1]) * wrist;
    const ax = u[0] + (fx - u[0]) * elbow, ay = u[1] + (fy - u[1]) * elbow;
    tx += (ax - tx) * forearm;
    ty += (ay - ty) * forearm;
  }
  return [tx / artWidth, ty / artHeight];
}

function evaluateSurface(bind: Binding, pose: PerformancePose, armMap: InverseArm | undefined,
  stance: ReturnType<typeof sampleWhiteDragonStance>) {
  const { x, y } = bind;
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
  const wingDrive = bounded(pose.wing);
  const leftWing = (1 - smooth(.14, .27, x)) * smooth(.30, .36, y) * (1 - smooth(.49, .552, y));
  const rightWing = smooth(-12, 18, bind.wingDistance) * smooth(.69, .93, x);
  const wingX = 12 * wingDrive * (rightWing - leftWing);
  const wingY = -9 * wingDrive * (rightWing + leftWing);
  const tailDrive = bounded(pose.tail);
  const tailWeight = bind.tail ? smooth(0, 1, bind.tail.arc) * bind.tail.strength : 0;
  const tailX = bind.tail ? tailDrive * tailWeight * (17 * bind.tail.nx + 5 * settle) : 0;
  const tailY = bind.tail ? tailDrive * tailWeight * (-9 - 9 * Math.abs(bind.tail.ny)) : 0;
  const [baseX, baseY] = stanceWaistSource(x, y, stance);
  const u = baseX + (localX - sway - yaw - 15 * breath * (x - hips[0]) * ribs - ripple - wingX - tailX) / artWidth;
  const v = baseY + (localY - vertical - shoulderRoll - wingY - tailY) / artHeight;
  return armMap && (bind.upper || bind.forearm) ? moveArm(u, v, bind, armMap) : [u, v] as const;
}

/** Continuous source warp; shoes, hem and the exposed front knee retain their artwork. */
export function sampleWhiteDragonPerformanceSurface(x: number, y: number, pose: PerformancePose) {
  return evaluateSurface(bindPoint(x, y), pose, inverseArm(pose), sampleWhiteDragonStance(pose));
}

function bindMap(layout: DragonLayout, { left, top, width, height }: PixelRect): Binding[] {
  const points: Binding[] = [];
  for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) {
    const x = left + width * column / columns, y = top + height * row / rows;
    points.push(bindPoint((x - layout.left) / layout.width, (y - layout.top) / layout.height));
  }
  return points;
}

function prepareMap(pose: PerformancePose, layout: DragonLayout, points: readonly Binding[], map: Float32Array,
  stance: ReturnType<typeof sampleWhiteDragonStance>): void {
  const armMap = inverseArm(pose);
  for (let index = 0; index < points.length; index++) {
    const [u, v] = evaluateSurface(points[index], pose, armMap, stance);
    map[index * 2] = layout.left + u * layout.width;
    map[index * 2 + 1] = layout.top + v * layout.height;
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
  let stanceRaster: ImageData | undefined;
  let stanceArt: ImageData | undefined;
  let result: ImageData | undefined;
  let faceRect: PixelRect | undefined;
  let activeRect: PixelRect | undefined;
  let tailRect: PixelRect | undefined;
  let activeBinding: Binding[] = [];
  let tailMapBinding: Binding[] = [];
  let faceWasActive = false;
  let tailWasActive = false;
  let stanceWasActive = false;
  let previous: PerformancePose | undefined;
  let previousMouth = 0;
  let displayed: ImageData | undefined;
  let previousSize: { width: number; height: number; scale: number; desktop: boolean } | undefined;
  let disposed = false;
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

  function draw(pose?: PerformancePose, mouth = 0): void {
    if (disposed || !layout || !baseline || !raster || !result || !faceRect || !activeRect || !tailRect) return;
    const opening = Number.isFinite(mouth) && mouth > .01 ? Math.min(1, mouth) : 0;
    if (displayed && opening === previousMouth && (previous === pose
      || previous && pose && Object.keys(pose).every(key => pose[key as keyof typeof pose] === previous?.[key as keyof typeof pose]))) return;
    previous = pose;
    previousMouth = opening;
    const { gazeX = 0, gazeY = 0, leftBlink = 0, rightBlink = 0, blush = 0 } = pose ?? {};
    const hasFace = Boolean(gazeX || gazeY || leftBlink || rightBlink || blush || opening);
    if (hasFace || faceWasActive) {
      face.apply({ eyeX: gazeX, eyeY: gazeY, leftBlink, rightBlink, blush, mouth: opening });
      refreshFace(faceRect, raster);
      faceWasActive = hasFace;
    }
    const stance = sampleWhiteDragonStance(pose ?? {});
    const hasBody = pose && Boolean(pose.lean || pose.turn || pose.bow || pose.headTilt || pose.headTurn || pose.shrug
      || pose.breath || pose.settle || pose.upperArm || pose.forearm || pose.wrist || pose.wing || pose.tail || stance.active);
    if (!hasBody) {
      if (displayed !== baseline && displayed !== raster) output!.putImageData(baseline, 0, 0);
      if (hasFace || displayed === raster) {
        const { left, top, width, height } = faceRect;
        output!.putImageData(raster, 0, 0, left, top, width, height);
      }
      displayed = hasFace ? raster : baseline;
      tailWasActive = false;
      stanceWasActive = false;
      return;
    }
    const standing = Boolean(stance.active && stanceArt);
    if (standing && stanceArt) {
      stanceRaster ??= source!.createImageData(raster.width, raster.height);
      stanceRaster.data.set(raster.data);
      paintWhiteDragonStance(stanceRaster, stanceArt, layout, stance);
    }
    const usesLower = Boolean(pose.tail || tailWasActive || standing || stanceWasActive);
    const { left, top, width, height } = usesLower ? tailRect : activeRect;
    prepareMap(pose, layout, usesLower ? tailMapBinding : activeBinding, map, stance);
    transfer(standing && stanceRaster ? stanceRaster : raster, result, map, left, top, width, height);
    output!.putImageData(result, 0, 0, left, top, width, height);
    displayed = result;
    tailWasActive = Boolean(pose.tail);
    stanceWasActive = standing;
  }

  const stanceImage = new Image();
  stanceImage.onload = () => {
    if (disposed || stanceImage.naturalWidth !== stancePlate.width * stancePlate.layers
      || stanceImage.naturalHeight !== stancePlate.height) return;
    try {
      const surface = document.createElement('canvas');
      surface.width = stanceImage.naturalWidth;
      surface.height = stanceImage.naturalHeight;
      const layerContext = surface.getContext('2d', { willReadFrequently: true });
      if (!layerContext) return;
      layerContext.drawImage(stanceImage, 0, 0);
      stanceArt = layerContext.getImageData(0, 0, surface.width, surface.height);
      canvas.dataset.stanceReady = 'true';
      const latest = previous;
      previous = undefined;
      draw(latest, previousMouth);
    } catch { canvas.dataset.stanceReady = 'false'; }
  };
  stanceImage.onerror = () => { canvas.dataset.stanceReady = 'false'; };
  stanceImage.src = new URL('../assets/white-dragon-stance.png', import.meta.url).href;

  return {
    resize(dpr: number, desktop = true): boolean {
      if (disposed) return false;
      const scale = Number.isFinite(dpr) ? Math.min(2, Math.max(1, dpr)) : 1;
      const width = canvas.clientWidth, height = canvas.clientHeight;
      if (layout && previousSize?.width === width && previousSize.height === height
        && previousSize.scale === scale && previousSize.desktop === desktop) return true;
      const placement = fitDragon(width, height, artwork.width, artwork.height, desktop);
      if (!placement) {
        layout = null;
        displayed = undefined;
        return false;
      }
      previousSize = { width, height, scale, desktop };
      canvas.width = scaled.width = Math.round(width * scale);
      canvas.height = scaled.height = Math.round(height * scale);
      layout = { left: placement.left * scale, top: placement.top * scale, width: placement.width * scale, height: placement.height * scale };
      source!.imageSmoothingEnabled = true;
      source!.imageSmoothingQuality = 'high';
      face.apply(neutralFace);
      faceWasActive = false;
      tailWasActive = false;
      stanceWasActive = false;
      stanceRaster = undefined;
      paintSource();
      baseline = source!.getImageData(0, 0, scaled.width, scaled.height);
      raster = source!.createImageData(scaled.width, scaled.height);
      raster.data.set(baseline.data);
      result = source!.createImageData(scaled.width, scaled.height);
      result.data.set(baseline.data);
      output!.putImageData(baseline, 0, 0);
      displayed = undefined;
      const area = (u: number, v: number, right: number, bottom: number) => {
        const left = Math.max(0, Math.floor(layout!.left + layout!.width * u));
        const top = Math.max(0, Math.floor(layout!.top + layout!.height * v));
        return { left, top, width: Math.min(scaled.width, Math.ceil(layout!.left + layout!.width * right)) - left,
          height: Math.min(scaled.height, Math.ceil(layout!.top + layout!.height * bottom)) - top };
      };
      faceRect = area(.375, .088, .555, .185);
      activeRect = area(-.075, -.025, 1.075, lowerLimit + .008);
      tailRect = area(-.075, -.025, 1.075, tailLimit);
      activeBinding = bindMap(layout, activeRect);
      tailMapBinding = bindMap(layout, tailRect);
      draw(previous, previousMouth);
      return true;
    },
    draw,
    hitTest(clientX: number, clientY: number): boolean {
      if (!displayed || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return false;
      const bounds = canvas.getBoundingClientRect();
      const x = Math.floor((clientX - bounds.left) * displayed.width / bounds.width);
      const y = Math.floor((clientY - bounds.top) * displayed.height / bounds.height);
      if (!(x >= 0 && x < displayed.width && y >= 0 && y < displayed.height)) return false;
      return displayed.data[(y * displayed.width + x) * 4 + 3] >= 32;
    },
    dispose(): void {
      disposed = true;
      layout = null;
      baseline = raster = result = displayed = stanceRaster = stanceArt = undefined;
      stanceImage.onload = stanceImage.onerror = null;
      activeBinding = tailMapBinding = [];
      scaled.width = scaled.height = 1;
    },
  };
}
