import { createWhiteDragonLiveShowTile } from './white-dragon-live-show-tile';
import { createOriginalDragonFace, type WhiteDragonFaceExpression } from './white-dragon-original-face';
import { createWhiteDragonGpuWarp, sampleWhiteDragonWarpAlpha, type WhiteDragonWarpFrame } from './white-dragon-gpu-warp';
import { armTorsoArt, type Point } from './white-dragon-arm-torso-art';
import { bindWhiteDragonHead, prepareWhiteDragonHead, whiteDragonHeadSource } from './white-dragon-head-keyforms';
import { createWhiteDragonTurnArt } from './white-dragon-head-yaw-plate';
import { createWhiteDragonMaterialMotion, type WhiteDragonMaterialMotionSample } from './white-dragon-material-motion';
import { blendWhiteDragonUpperBacking, createWhiteDragonPerformanceUpperArt, whiteDragonRightWingMatte, whiteDragonUpperBackingBounds } from './white-dragon-performance-upper-art';
import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';
import type { WhiteDragonLifeTravel } from './white-dragon-desktop-life';
import type { WhiteDragonShowFrame, WhiteDragonShowArt } from './white-dragon-show-types';
import { sampleWhiteDragonFlightSurface, whiteDragonFlightPeakLift } from './white-dragon-flight';
import { prepareDragonArtwork } from './white-dragon-renderer';
import { finishWhiteDragonArtworkPatch } from './white-dragon-art-finish';
import { whiteDragonBeautyScale } from './white-dragon-render-quality';
import { dragonArtworkCrop, dragonLandmarks, fitDragon, type DragonLayout } from './white-dragon-rig';
import { paintWhiteDragonStance, prepareWhiteDragonWalkingAtlas, sampleWhiteDragonStance, stancePlate,
  stanceWaistSource, whiteDragonStanceRect, whiteDragonWalkPlate, whiteDragonWalkFeetFromCss } from './white-dragon-stance';
import { solveWaistTrim } from './white-dragon-waist-trim';
import { createWhiteDragonWaistJewelry, waistJewelryBounds } from './white-dragon-waist-jewelry';
import { whiteDragonSupportedBodySource } from './white-dragon-supported-body';

const { width: artWidth, height: artHeight } = dragonArtworkCrop;
const { hips, leftArm, rightArm } = dragonLandmarks;
const columns = 52;
const rows = 74;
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
const armRoles = [arm.forearm, arm.cuff, arm.hand];
const earPin: Point = [501, 182], waistPendantPin: Point = [501, 568];
const mix = (start: number, end: number, amount: number) => start + (end - start) * amount;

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
  // The tail root plate owns the exposed scales near the sleeve. Its lower
  // join has full shared motion before the split texture ends.
  const rootIsolation = x >= 601 ? 1 - smooth(744, 806, y) : 0;
  return { strength, arc: progress / total, nx: normalX / total, ny: normalY / total, rootIsolation };
}

function bindPoint(x: number, y: number) {
  const px = x * artWidth, py = y * artHeight;
  const nearArm = px >= 450 && px <= 831 && py >= 269 && py <= 805;
  const nearWing = px >= 575 && py >= 389 && py <= 770;
  const wingDistance = nearWing ? outlineDistance(px, py, whiteDragonRightWingMatte) : -Infinity;
  const wing = smooth(.29, .36, y) * (1 - smooth(.51, .59, y)) * Math.max(
    1 - smooth(.17, .29, x), smooth(.69, .88, x),
  );
  const nearLeg = oval(x, y, .402, .584, .087, .154) * smooth(.457, .507, y);
  const waist = (1 - smooth(.332, lowerLimit, y)) * (1 - nearLeg);
  const torso = (1 - smooth(.22, .49, y)) * (1 - .64 * wing);
  const headRegion = (1 - smooth(.157, .232, y)) * smooth(.16, .31, x) * (1 - smooth(.57, .72, x));
  const shoulder = Math.max(
    oval(x, y, ...leftArm.shoulder, .16, .10), oval(x, y, ...rightArm.shoulder, .15, .11),
  ) * (1 - wing) * (1 - headRegion);
  const ribs = oval(x, y, .47, .246, .23, .155) * (1 - headRegion);
  const leftWing = (1 - smooth(.14, .27, x)) * smooth(.30, .36, y) * (1 - smooth(.49, .552, y));
  const rightWing = smooth(-12, 18, wingDistance) * smooth(.69, .93, x);
  const role = nearArm && py >= 419 ? Math.max(...armRoles.map(path => outlineDistance(px, py, path))) : -Infinity;
  const sleeveShape = nearArm ? outlineDistance(px, py, arm.sleeve) : -Infinity;
  const wingClearance = 1 - smooth(-26, 0, wingDistance);
  const upper = nearArm ? Math.max(
    oval(x, y, .571, .257, .055, .052),
    smooth(-20, 10, sleeveShape) * smooth(329, 389, py) * (1 - smooth(652, 768, py)),
  ) : 0;
  const forearm = nearArm ? smooth(-52, -5, role) * smooth(419, 507, py) * (1 - smooth(652, 684, py)) : 0;
  const elbow = forearm ? smooth(-40, 31, project(px, py, arm.elbow, arm.wrist)) : 0;
  const wrist = forearm ? smooth(-13, 27, project(px, py, arm.wrist, arm.tip)) : 0;
  const hair = Math.max(oval(x, y, .257, .276, .13, .094), oval(x, y, .657, .255, .125, .115));
  const hairLength = smooth(206, 472, py);
  const sleeve = smooth(-10, 17, sleeveShape) * smooth(353, 417, py) * (1 - smooth(703, 799, py));
  const sleeveLength = smooth(367, 748, py);
  const ear = (1 - smooth(7, 22, Math.abs(px - mix(501, 514, smooth(182, 226, py)))))
    * smooth(173, 181, py) * (1 - smooth(225, 243, py));
  const pendant = (1 - smooth(13, 28, Math.abs(px - 502))) * smooth(568, 584, py) * (1 - smooth(731, 754, py));
  const waistTrim = px > 352 && px < 536 && py > 504 && py < 636;
  return { x, y, upper, forearm, elbow, wrist, torso, waist, ribs, shoulder, leftWing, rightWing, wingClearance,
    head: bindWhiteDragonHead(x, y), hair, hairLength, sleeve, sleeveLength, ear, pendant, waistTrim,
    tail: tailBinding(px, py) };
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

function moveArm(x: number, y: number, bind: Binding, inverse: InverseArm, clearance: number): Point {
  const { elbow, wrist } = bind;
  const upper = bind.upper * clearance, forearm = bind.forearm * clearance;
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

function waistTrimFor({ waistChain: { sag }, pendant: { angle } }: WhiteDragonMaterialMotionSample) {
  return sag || angle ? solveWaistTrim({ sway: sag, angles: [angle * .46, angle * .68, angle * .38] }) : undefined;
}

function prepareSurface(pose: PerformancePose, materials: WhiteDragonMaterialMotionSample, separated = false,
  localTurn = false, independentWaist = false, trim = waistTrimFor(materials), show?: WhiteDragonShowFrame) {
  const jewelry = (angle: number) => [Math.cos(angle) - 1, -Math.sin(angle)] as const;
  const [[earCos, earSin], [pendantCos, pendantSin]] = [jewelry(materials.earring.angle), jewelry(materials.pendant.angle)];
  const pendantMount = trim?.deform(waistPendantPin)[1] ?? waistPendantPin[1];
  return {
    bow: pose.spineFlex || pose.bow,
    head: prepareWhiteDragonHead({
      headPitch: pose.headPitch,
      headYaw: localTurn ? 0 : pose.headYaw || pose.headTurn,
      headRoll: pose.headRoll || pose.headTilt,
    }),
    arm: inverseArm(pose),
    materials, show,
    separated, withSleeve: true,
    earCos, earSin, pendantCos, pendantSin,
    independentWaist, trim: independentWaist ? undefined : trim, pendantDrop: pendantMount - waistPendantPin[1],
  };
}

function evaluateSurface(bind: Binding, pose: PerformancePose, surface: ReturnType<typeof prepareSurface>,
  stance: ReturnType<typeof sampleWhiteDragonStance>) {
  const { x, y, torso, waist, shoulder, ribs, leftWing, rightWing } = bind;
  const { lean, turn, shrug, breath } = pose;
  const { bow, materials, arm: armMap, show } = surface;
  const clearance = surface.separated ? 1 : bind.wingClearance;

  const sway = 44 * lean * torso + 27 * turn * torso - 24 * bow * torso;
  // A bow must not shorten the corset over a stationary skirt/leg mask.
  // Keep the chest and waist on one shallow translation, then distribute
  // its release below the bodice. The old 54px drop multiplied by `waist`
  // compressed the inner skirt to ~63% height beside the pinned leg.
  const bowSupport = 1 - smooth(.418, lowerLimit, y);
  const vertical = 10 * bow * bowSupport - (13 * shrug * shoulder + 7 * breath * ribs);
  const chestDepth = (show?.turnDepth ?? 0) * ribs * (1 - .75 * Math.max(leftWing, rightWing));
  const yaw = turn * ribs * (14 + 54 * (x - hips[0])) - 150 * chestDepth * (x - hips[0]);
  const shoulderRoll = (32 * lean - 45 * turn) * (x - hips[0]) * waist;
  const [headX, headY] = whiteDragonHeadSource(bind.head, surface.head);
  const wingDrive = bounded(pose.wing);
  const flight = show?.flight && sampleWhiteDragonFlightSurface(x, y, leftWing, rightWing, show.flight);
  const wingX = 12 * wingDrive * (rightWing - leftWing) + (flight?.x ?? 0);
  const wingY = -9 * wingDrive * (rightWing + leftWing) + (flight?.y ?? 0);
  let materialX = 0, materialY = 0;
  if (materials.active) {
    const { hair, hairLength, sleeveLength, ear } = bind;
    const sleeve = surface.withSleeve ? bind.sleeve * clearance : 0;
    materialX += hair * trailAt(materials.hair, hairLength, 0) + sleeve * trailAt(materials.sleeve, sleeveLength, 0);
    materialY += hair * trailAt(materials.hair, hairLength, 1) + sleeve * trailAt(materials.sleeve, sleeveLength, 1);
    const px = x * artWidth, py = y * artHeight;
    const earX = px - earPin[0], earY = py - earPin[1];
    const pendantX = px - waistPendantPin[0], pendantY = py - waistPendantPin[1];
    // Keep the original long pendant control within its own painted band.
    // The short tassels in the replacement patch already have their own motion.
    // This long pendant is still part of the original texture. Large angles
    // across a narrow feather duplicate its silhouette and fold the dress.
    // The separately painted short tassels retain their full spring motion.
    const pendant = bind.pendant * .12
      * (surface.independentWaist ? smooth(484, 490, px) * (1 - smooth(515, 520, px)) : 1);
    if (bind.waistTrim && surface.trim) {
      const [trimX, trimY] = surface.trim.deform([px, py]);
      materialX += trimX - px;
      materialY += trimY - py;
    }
    materialX += ear * (surface.earSin * earY - surface.earCos * earX)
      + pendant * (surface.pendantSin * pendantY - surface.pendantCos * pendantX);
    materialY -= ear * (surface.earSin * earX + surface.earCos * earY)
      + pendant * (surface.pendantSin * pendantX + surface.pendantCos * pendantY - surface.pendantDrop);
    if (bind.tail) {
      const { arc, strength, nx, ny, rootIsolation } = bind.tail;
      const influence = surface.separated && surface.withSleeve ? 1 - rootIsolation : 1;
      const drive = (arc < .56 ? mix(materials.tail.root, materials.tail.mid, smooth(0, .56, arc))
        : mix(materials.tail.mid, materials.tail.tip, smooth(.56, 1, arc))) * strength * influence;
      materialX += drive * 17 * nx;
      materialY += drive * (-9 - 9 * Math.abs(ny));
    }
  }
  const supported = Math.max(0, Math.min(1, show?.bodySupport ?? 0));
  const body = supported ? whiteDragonSupportedBodySource(x * artWidth, y * artHeight, pose) : undefined;
  const [stanceX, stanceY] = stanceWaistSource(x, y, stance);
  const baseX = body ? mix(stanceX, body[0] / artWidth, supported) : stanceX;
  const baseY = body ? mix(stanceY, body[1] / artHeight, supported) : stanceY;
  const u = baseX + headX - ((1 - supported) * (sway + yaw + 15 * breath * (x - hips[0]) * ribs) + wingX + materialX) / artWidth;
  const v = baseY + headY - ((1 - supported) * (vertical + shoulderRoll) + wingY + materialY) / artHeight;
  return armMap && (bind.upper || bind.forearm) ? moveArm(u, v, bind, armMap, clearance) : [u, v] as const;
}

function trailAt(trail: WhiteDragonMaterialMotionSample['hair'], length: number, axis: 0 | 1): number {
  return length < .5 ? mix(trail.root[axis], trail.mid[axis], length * 2)
    : mix(trail.mid[axis], trail.tip[axis], length * 2 - 1);
}

/** Continuous source warp; shoes, hem and the exposed front knee retain their artwork. */
const stillMaterials = createWhiteDragonMaterialMotion().sample({}, 0);
export function sampleWhiteDragonPerformanceSurface(x: number, y: number, pose: PerformancePose, show?: WhiteDragonShowFrame) {
  const materials = pose.tail ? createWhiteDragonMaterialMotion().sample(pose, 0) : stillMaterials;
  return evaluateSurface(bindPoint(x, y), pose, prepareSurface(pose, materials, true, false, false, undefined, show), sampleWhiteDragonStance(pose));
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
  stance: ReturnType<typeof sampleWhiteDragonStance>, surface: ReturnType<typeof prepareSurface>, count: number): void {
  for (let index = 0; index < count; index++) {
    const [u, v] = evaluateSurface(points[index], pose, surface, stance);
    map[index * 2] = layout.left + u * layout.width;
    map[index * 2 + 1] = layout.top + v * layout.height;
  }
}

function transfer(source: ImageData, result: ImageData, map: Float32Array, left: number, top: number,
  width: number, height: number, gridHeight: number, clip?: PixelRect): void {
  const { width: pitch, data: input } = source;
  const { data: output } = result;
  const inputPixels = new Uint32Array(input.buffer), outputPixels = new Uint32Array(output.buffer);
  const span = width / columns;
  const x0Clip = clip ? Math.max(0, clip.left - left) : 0, y0Clip = clip ? Math.max(0, clip.top - top) : 0;
  const x1Clip = clip ? Math.min(width, clip.left + clip.width - left) : width;
  const y1Clip = clip ? Math.min(height, clip.top + clip.height - top) : height;
  const firstColumn = Math.floor(x0Clip / span), lastColumn = Math.ceil(x1Clip / span);
  for (let row = y0Clip; row < y1Clip; row++) {
    const gridRow = row * rows / gridHeight;
    const floorRow = Math.floor(gridRow), rowMix = gridRow - floorRow;
    const rowStart = floorRow * (columns + 1) * 2;
    const rowNext = rowStart + (columns + 1) * 2;
    const screenY = top + row, rowPixel = screenY * pitch + left;
    let copyFrom = -1;
    for (let column = firstColumn; column < lastColumn; column++) {
      const a = rowStart + column * 2, b = rowNext + column * 2;
      const x0 = map[a] + (map[b] - map[a]) * rowMix, y0 = map[a + 1] + (map[b + 1] - map[a + 1]) * rowMix;
      const x1 = map[a + 2] + (map[b + 2] - map[a + 2]) * rowMix;
      const y1 = map[a + 3] + (map[b + 3] - map[a + 3]) * rowMix;
      const cell = column * span, from = Math.max(x0Clip, Math.ceil(cell));
      const to = Math.min(x1Clip, Math.ceil((column + 1) * span));
      if (Math.abs(x0 - left - cell) < .0001 && Math.abs(x1 - left - cell - span) < .0001
        && Math.abs(y0 - screenY) < .0001 && Math.abs(y1 - screenY) < .0001) {
        if (copyFrom < 0) copyFrom = from;
        continue;
      }
      if (copyFrom >= 0) {
        outputPixels.set(inputPixels.subarray(rowPixel + copyFrom, rowPixel + from), rowPixel + copyFrom);
        copyFrom = -1;
      }
      for (let col = from; col < to; col++) {
        const t = (col - cell) / span;
        const x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
        const pixel = rowPixel + col;
        if (Math.abs(x - left - col) < .0001 && Math.abs(y - screenY) < .0001) {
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
    if (copyFrom >= 0) outputPixels.set(inputPixels.subarray(rowPixel + copyFrom, rowPixel + x1Clip), rowPixel + copyFrom);
  }
}

type StanceCache = { pose: PerformancePose; source: ImageData; stance: ReturnType<typeof sampleWhiteDragonStance> };

function matchesStance(cache: StanceCache | undefined, source: ImageData, pose: PerformancePose,
  stance: ReturnType<typeof sampleWhiteDragonStance>): boolean {
  const previous = cache?.pose;
  return Boolean(cache?.source === source && previous
    && previous.hipShift === pose.hipShift && previous.hipTurn === pose.hipTurn
    && previous.nearKnee === pose.nearKnee && previous.farKnee === pose.farKnee
    && previous.nearAnkle === pose.nearAnkle && previous.farAnkle === pose.farAnkle
    && cache!.stance.walking === stance.walking
    && cache!.stance.near.shift[0] === stance.near.shift[0] && cache!.stance.near.shift[1] === stance.near.shift[1]
    && cache!.stance.far.shift[0] === stance.far.shift[0] && cache!.stance.far.shift[1] === stance.far.shift[1]);
}

const hasShowBody = (frame: WhiteDragonShowFrame | undefined) => Boolean(frame && (frame.art || frame.pose
  || frame.lift || frame.x || frame.turnDepth || frame.bodySupport || frame.flight));

export function createWhiteDragonPerformanceRenderer(canvas: HTMLCanvasElement, image: HTMLImageElement,
  { mode = 'auto', waistJewelryUrl, stanceMode = 'auto', fit = fitDragon, refineEdges = false, beauty = false }: {
    mode?: 'auto' | 'canvas2d' | 'webgl2'; waistJewelryUrl?: string; stanceMode?: 'auto' | 'cpu';
    fit?: typeof fitDragon;
    refineEdges?: boolean;
    beauty?: boolean;
  } = {}) {
  const artwork = prepareDragonArtwork(image, { refineEdges, beauty });
  const face = createOriginalDragonFace(artwork, { beauty });
  const turnArt = createWhiteDragonTurnArt(artwork);
  const upperArt = createWhiteDragonPerformanceUpperArt(artwork);
  const scaled = document.createElement('canvas');
  const source = scaled.getContext('2d', { willReadFrequently: true });
  const output = canvas.getContext('2d');
  // Isolate mutable show art from the full desktop-sized CPU source surface.
  // Otherwise a bounded arm draw/readback can flush the entire canvas.
  const showSurface = document.createElement('canvas');
  const showSource = showSurface.getContext('2d', { willReadFrequently: true });
  if (!source || !output || !showSource) throw new Error('DRAGON_PERFORMANCE_CANVAS_UNAVAILABLE');
  let layout: DragonLayout | null = null;
  let baseline: ImageData | undefined;
  let raster: ImageData | undefined;
  let stanceRaster: ImageData | undefined;
  let stanceRasterSource: ImageData | undefined;
  let cachedStance: StanceCache | undefined;
  let cachedGpuStance: StanceCache | undefined;
  let stanceArt: ImageData | undefined;
  let walkingArt: ImageData | undefined;
  let walkingFailed = false;
  let result: ImageData | undefined;
  let upperRaster: ImageData | undefined, backingRaster: ImageData | undefined, backingResult: ImageData | undefined;
  let faceRect: PixelRect | undefined;
  let headRect: PixelRect | undefined;
  let activeRect: PixelRect | undefined;
  let tailRect: PixelRect | undefined;
  let backingRect: PixelRect | undefined;
  let stanceRect: PixelRect | undefined;
  let waistRect: PixelRect | undefined, neutralWaistPatch: ImageData | undefined;
  let pendingWaistJewelry: ReturnType<typeof createWhiteDragonWaistJewelry>;
  let waistJewelry: ReturnType<typeof createWhiteDragonWaistJewelry>;
  let appliedWaist: { sag: number; angle: number } | undefined;
  let surfaceBinding: Binding[] = [];
  let tailWasActive = false;
  let stanceWasActive = false;
  let previous: PerformancePose | undefined;
  let previousMouth = 0;
  let previousAt = 0;
  let previousShow: WhiteDragonShowFrame | undefined;
  let previousLocomotion: WhiteDragonLifeTravel | undefined;
  let liveShow: ReturnType<typeof createWhiteDragonLiveShowTile> | undefined;
  let showPatch: { rect: PixelRect; original: ImageData; foreground: ImageData; stance?: ImageData } | undefined;
  let displacement = { x: 0, y: 0 };
  let materialWasActive = false;
  let displayed: ImageData | undefined;
  let displayedWarp: WhiteDragonWarpFrame | undefined;
  let previousSize: { width: number; height: number; scale: number; desktop: boolean } | undefined;
  let disposed = false;
  const materialMotion = createWhiteDragonMaterialMotion();
  const frameCosts = { faceMs: 0, sourcePatchMs: 0, stanceMs: 0, mapMs: 0, uploadMs: 0, pixelsMs: 0, commitMs: 0 };
  const map = new Float32Array((columns + 1) * (rows + 1) * 2);
  const backingMap = new Float32Array(map.length);
  const neutralFace = { eyeX: 0, eyeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: 0 };
  let previousFace = neutralFace;
  let previousFaceExpression: WhiteDragonFaceExpression | undefined;
  let previousYaw = 0;
  let gpu: ReturnType<typeof createWhiteDragonGpuWarp>;
  let gpuShowSupported = true;
  if (mode !== 'canvas2d') {
    try { gpu = createWhiteDragonGpuWarp(columns, rows, mode === 'webgl2', onGpuLost, stanceMode !== 'cpu'); }
    catch { gpu = undefined; }
  }
  canvas.dataset.warpBackend = gpu ? 'webgl2' : 'canvas2d';
  canvas.dataset.stanceBackend = 'cpu';

  function releaseGpu(): void {
    liveShow?.dispose();
    liveShow = undefined;
    gpu?.dispose();
    gpu = undefined;
    cachedGpuStance = undefined;
    displayedWarp = undefined;
    displayed = undefined;
    canvas.dataset.warpBackend = 'canvas2d';
  }

  function onGpuLost(): void {
    releaseGpu();
    if (!disposed) draw(previous, previousMouth, previousAt, previousShow, previousLocomotion);
  }

  function paintSource(layer = artwork): void {
    if (!layout) return;
    source!.clearRect(0, 0, scaled.width, scaled.height);
    source!.drawImage(layer, layout.left, layout.top, layout.width, layout.height);
  }

  function updateSourcePatch(rect: PixelRect, patch: ImageData, foreground = patch, stance = foreground): void {
    const { left, top, width, height } = rect;
    if (liveShow && left < liveShow.rect.left + liveShow.rect.width && left + width > liveShow.rect.left
      && top < liveShow.rect.top + liveShow.rect.height && top + height > liveShow.rect.top) {
      liveShow.dispose();
      liveShow = undefined;
    }
    for (let row = 0; row < height; row++) {
      const offset = row * width * 4;
      const start = ((top + row) * scaled.width + left) * 4;
      const end = offset + width * 4;
      raster!.data.set(patch.data.subarray(offset, end), start);
      upperRaster?.data.set(foreground.data.subarray(offset, end), start);
      stanceRaster?.data.set(stance.data.subarray(offset, end), start);
    }
    if (stanceRect && left < stanceRect.left + stanceRect.width && left + width > stanceRect.left
      && top < stanceRect.top + stanceRect.height && top + height > stanceRect.top) cachedStance = cachedGpuStance = undefined;
    if (gpu) {
      const start = performance.now();
      gpu.updateSourcePatch(left, top, patch, foreground);
      frameCosts.uploadMs += performance.now() - start;
    }
  }

  function copySourcePatch(input: ImageData, rect: PixelRect): ImageData {
    const { left, top, width, height } = rect;
    const patch = source!.createImageData(width, height);
    for (let row = 0; row < height; row++) {
      const offset = ((top + row) * input.width + left) * 4;
      patch.data.set(input.data.subarray(offset, offset + width * 4), row * width * 4);
    }
    return patch;
  }

  function restoreShowPatch(): void {
    if (!showPatch) return;
    const { rect, original, foreground, stance } = showPatch;
    updateSourcePatch(rect, original, foreground, stance);
    if (stance) cachedStance = undefined;
    showPatch = undefined;
  }

  function paintLiveShowTile(art: WhiteDragonShowArt) {
    if (!layout || !raster) return;
    const start = performance.now();
    try {
      const sx = layout.width / artWidth, sy = layout.height / artHeight;
      const x = Math.max(0, Math.floor(layout.left + art.bounds.left * sx));
      const y = Math.max(0, Math.floor(layout.top + art.bounds.top * sy));
      const right = Math.min(scaled.width, Math.ceil(layout.left + (art.bounds.left + art.bounds.width) * sx));
      const bottom = Math.min(scaled.height, Math.ceil(layout.top + (art.bounds.top + art.bounds.height) * sy));
      if (!(right > x && bottom > y)) return;
      const rect = { left: x, top: y, width: right - x, height: bottom - y };
      if (!liveShow || Object.keys(rect).some(key => rect[key as keyof PixelRect] !== liveShow!.rect[key as keyof PixelRect])) {
        liveShow?.dispose();
        liveShow = createWhiteDragonLiveShowTile(copySourcePatch(raster, rect), rect);
      }
      return [liveShow.paint(art, { scaleX: sx, scaleY: sy, left: layout.left, top: layout.top })];
    } catch {
      liveShow?.dispose();
      liveShow = undefined;
      return;
    } finally { frameCosts.sourcePatchMs += performance.now() - start; }
  }

  function paintShowPatch(art: WhiteDragonShowArt): void {
    if (!layout || !raster || !upperRaster) return;
    const sx = layout.width / artWidth, sy = layout.height / artHeight;
    const { left, top, width, height } = art.bounds;
    const x = Math.max(0, Math.floor(layout.left + left * sx));
    const y = Math.max(0, Math.floor(layout.top + top * sy));
    const right = Math.min(scaled.width, Math.ceil(layout.left + (left + width) * sx));
    const bottom = Math.min(scaled.height, Math.ceil(layout.top + (top + height) * sy));
    if (!(right > x && bottom > y)) return;
    const rect = { left: x, top: y, width: right - x, height: bottom - y };
    const original = copySourcePatch(raster, rect);
    if (showSurface.width !== rect.width || showSurface.height !== rect.height) {
      showSurface.width = rect.width;
      showSurface.height = rect.height;
      showSource!.imageSmoothingEnabled = true;
      showSource!.imageSmoothingQuality = 'high';
    }
    showSource!.putImageData(original, 0, 0);
    showSource!.save();
    try {
      showSource!.setTransform(sx, 0, 0, sy, layout.left - x, layout.top - y);
      art.paint(showSource!);
      const patch = showSource!.getImageData(0, 0, rect.width, rect.height);
      showPatch = { rect, original, foreground: copySourcePatch(upperRaster, rect),
        stance: stanceRaster && copySourcePatch(stanceRaster, rect) };
      updateSourcePatch(rect, patch);
    } finally { showSource!.restore(); }
  }

  function applyShowPatch(art: WhiteDragonShowArt): void {
    const start = performance.now(), uploadBefore = frameCosts.uploadMs;
    paintShowPatch(art);
    frameCosts.sourcePatchMs += Math.max(0, performance.now() - start - (frameCosts.uploadMs - uploadBefore));
  }

  function bakeCpuStance(body: ImageData, pose: PerformancePose, stance: ReturnType<typeof sampleWhiteDragonStance>,
    rect: PixelRect, artwork: ImageData, placement: DragonLayout): ImageData {
    if (stanceRaster && matchesStance(cachedStance, body, pose, stance)) return stanceRaster;
    const start = performance.now();
    stanceRaster ??= source!.createImageData(body.width, body.height);
    if (stanceRasterSource === body) {
      const pitch = body.width * 4, span = rect.width * 4;
      for (let row = 0; row < rect.height; row++) {
        const offset = (rect.top + row) * pitch + rect.left * 4;
        stanceRaster.data.set(body.data.subarray(offset, offset + span), offset);
      }
    } else {
      stanceRaster.data.set(body.data);
      stanceRasterSource = body;
    }
    paintWhiteDragonStance(stanceRaster, artwork, placement, stance);
    cachedStance = { pose, source: body, stance };
    frameCosts.stanceMs += performance.now() - start;
    if (gpu) {
      const uploadStart = performance.now();
      gpu.updateStance(stanceRaster, rect);
      frameCosts.uploadMs += performance.now() - uploadStart;
    }
    return stanceRaster;
  }

  // Scale a native-resolution patch with the same placement as the body.
  function readSourcePatch(rect: PixelRect, overlay?: HTMLCanvasElement): ImageData {
    const { left, top, width, height } = rect;
    source!.save();
    try {
      source!.beginPath();
      source!.rect(left, top, width, height);
      source!.clip();
      paintSource();
      if (overlay && layout) {
        const sx = layout.width / artWidth, sy = layout.height / artHeight;
        source!.drawImage(overlay, layout.left + waistJewelryBounds.left * sx, layout.top + waistJewelryBounds.top * sy,
          waistJewelryBounds.width * sx, waistJewelryBounds.height * sy);
      }
      return source!.getImageData(left, top, width, height);
    } finally { source!.restore(); }
  }

  function refreshWaist(materials: WhiteDragonMaterialMotionSample, trim: ReturnType<typeof waistTrimFor>): boolean {
    if (!waistRect || !neutralWaistPatch) return false;
    const { waistChain: { sag }, pendant: { angle } } = materials;
    if (pendingWaistJewelry && !trim) {
      waistJewelry = pendingWaistJewelry;
      pendingWaistJewelry = undefined;
      canvas.dataset.waistJewelry = 'ready';
    }
    if (waistJewelry && trim) {
      if (appliedWaist?.sag === sag && appliedWaist.angle === angle) return true;
      try {
        const patch = readSourcePatch(waistRect, waistJewelry.draw(trim, angle));
        appliedWaist = { sag, angle };
        updateSourcePatch(waistRect, patch);
        canvas.dataset.waistJewelryActive = 'true';
        return true;
      } catch {
        waistJewelry = undefined;
        canvas.dataset.waistJewelry = 'fallback';
      }
    }
    if (appliedWaist) {
      updateSourcePatch(waistRect, neutralWaistPatch);
      appliedWaist = undefined;
      canvas.dataset.waistJewelryActive = 'false';
    }
    return Boolean(waistJewelry);
  }

  function draw(pose?: PerformancePose, mouth = 0, at = performance.now() / 1000, show?: WhiteDragonShowFrame,
    locomotion?: WhiteDragonLifeTravel): void {
    if (disposed || !layout || !baseline || !raster || !result || !faceRect || !headRect || !activeRect || !tailRect) return;
    frameCosts.faceMs = frameCosts.sourcePatchMs = frameCosts.stanceMs = frameCosts.mapMs = frameCosts.uploadMs = frameCosts.pixelsMs = frameCosts.commitMs = 0;
    const wasShown = hasShowBody(previousShow);
    if (showPatch) {
      const patchStart = performance.now();
      restoreShowPatch();
      frameCosts.sourcePatchMs = Math.max(0, performance.now() - patchStart - frameCosts.uploadMs);
    }
    if (!pose) materialMotion.reset();
    const materials = materialMotion.sample(pose ?? {}, at);
    const trim = waistTrimFor(materials);
    const independentWaist = refreshWaist(materials, trim);
    const opening = Number.isFinite(mouth) && mouth > .01 ? Math.min(1, mouth) : 0;
    if (!locomotion && !previousLocomotion && !show && !wasShown && (displayed || displayedWarp) && !materials.active && !materialWasActive && opening === previousMouth && (previous === pose
      || previous && pose && Object.keys(pose).every(key => pose[key as keyof typeof pose] === previous?.[key as keyof typeof pose]))) return;
    previous = pose;
    previousMouth = opening;
    previousAt = at;
    previousShow = show;
    previousLocomotion = locomotion;
    const rise = Math.min(layout.height, Math.max(0, layout.top - layout.height * .009) / whiteDragonFlightPeakLift);
    // Keep subpixel flight travel on the GPU path. Rounding every frame made
    // the otherwise continuous ascent advance in visible one-pixel steps.
    const travel = { x: (show?.x ?? 0) * layout.height, y: -(show?.lift ?? 0) * rise };
    displacement = gpu ? travel : { x: Math.round(travel.x), y: Math.round(travel.y) };
    materialWasActive = materials.active;
    const { gazeX = 0, gazeY = 0, leftBlink = 0, rightBlink = 0, blush = 0 } = pose ?? {};
    const hasFace = Boolean(gazeX || gazeY || leftBlink || rightBlink || blush || opening || show?.face);
    const turn = bounded(pose?.headYaw || pose?.headTurn);
    const yaw = Math.abs(turn) > .001 ? turn : 0;
    // Keep one material across the existing continuous head projection.
    // A yaw threshold must not suddenly replace a smiling/shy face. This is
    // still original-view artwork; no new side-view keyform is certified.
    const expression = show?.face;
    if (expression !== previousFaceExpression || yaw !== previousYaw || gazeX !== previousFace.eyeX || gazeY !== previousFace.eyeY
      || leftBlink !== previousFace.leftBlink || rightBlink !== previousFace.rightBlink
      || blush !== previousFace.blush || opening !== previousFace.mouth) {
      const faceStart = performance.now(), uploadBefore = frameCosts.uploadMs;
      // The neutral face compositor supplies live lids, gaze and PCM lips.
      // The authored left/right shapes carry those pixels into the new view.
      const restored = turnArt.restore();
      previousFace = { eyeX: gazeX, eyeY: gazeY, leftBlink, rightBlink, blush, mouth: opening };
      face.apply(previousFace, expression);
      previousFaceExpression = expression;
      const turned = turnArt.apply(yaw);
      const rect = restored || turned ? headRect : faceRect;
      updateSourcePatch(rect, readSourcePatch(rect));
      previousYaw = yaw;
      frameCosts.faceMs = Math.max(0, performance.now() - faceStart - (frameCosts.uploadMs - uploadBefore));
    }
    if (locomotion && stanceArt && !walkingArt && !walkingFailed) {
      try {
        const prepared = artwork.getContext('2d', { willReadFrequently: true });
        if (!prepared) throw new Error('DRAGON_WALK_SOURCE_UNAVAILABLE');
        const original = prepared.getImageData(0, 0, artWidth, artHeight);
        walkingArt = prepared.createImageData(whiteDragonWalkPlate.width * 5, whiteDragonWalkPlate.height);
        prepareWhiteDragonWalkingAtlas(stanceArt, original, walkingArt);
      } catch { walkingArt = undefined; walkingFailed = true; }
    }
    const feet = locomotion && walkingArt && pose
      ? whiteDragonWalkFeetFromCss(locomotion, layout, previousSize?.scale ?? 1) : undefined;
    const stance = sampleWhiteDragonStance(pose ?? {}, feet);
    const activeAtlas = stance.walking ? walkingArt : stanceArt;
    const activeRegion = stance.walking ? whiteDragonStanceRect(raster, layout, true) : stanceRect;
    const activeStanceRect = stance.active && activeAtlas && activeRegion?.width && activeRegion.height ? activeRegion : undefined;
    if (canvas.dataset.locomotion !== (locomotion ? stance.walking ? 'grounded' : 'fixed-fallback' : 'idle')) {
      canvas.dataset.locomotion = locomotion ? stance.walking ? 'grounded' : 'fixed-fallback' : 'idle';
    }
    const { left: artLeft, top: artTop, width: fittedWidth, height: fittedHeight } = layout;
    // Prepared heart replacements are sampled directly during the GPU warp.
    // If a leg bake needs the composed torso input, retain the normal patch path.
    const showTiles = gpu && gpuShowSupported && pose && !activeStanceRect && (show?.art?.liveTile
      ? paintLiveShowTile(show.art) : show?.art?.tiles?.map(tile => {
      const { left, top, width, height } = tile.bounds;
      return { ...tile, placement: {
        left: artLeft + left * fittedWidth / artWidth, top: artTop + top * fittedHeight / artHeight,
        width: width * fittedWidth / artWidth, height: height * fittedHeight / artHeight,
      } };
    }));
    if (show?.art && !showTiles) applyShowPatch(show.art);
    const hasBody = pose && Boolean(hasShowBody(show) || pose.lean || pose.turn || pose.spineFlex || pose.bow || pose.headPitch || pose.headRoll
      || pose.headYaw || pose.headTilt || pose.headTurn || pose.shrug || pose.breath || pose.upperArm || pose.forearm
      || pose.wrist || pose.wing || stance.active || materials.active);
    if (!pose || !hasBody) {
      const commitStart = performance.now();
      if (displayed !== baseline && displayed !== raster) {
        // An upper-only draw can follow this neutral frame. Keep its cached
        // lower hit coverage in sync with the whole-frame visual reset.
        if (displayed === result) result.data.set(baseline.data);
        output!.putImageData(baseline, 0, 0);
      }
      if (hasFace || displayed === raster) {
        const { left, top, width, height } = faceRect;
        output!.putImageData(raster, 0, 0, left, top, width, height);
      }
      displayed = hasFace ? raster : baseline;
      displayedWarp = undefined;
      tailWasActive = false;
      stanceWasActive = false;
      frameCosts.commitMs = performance.now() - commitStart;
      return;
    }
    const standing = Boolean(activeStanceRect);
    const sleeve = materials.sleeve;
    const movingTail = Boolean(materials.tail.mid || materials.tail.tip);
    const separateUpper = !show?.art && Boolean(pose.upperArm || pose.forearm || pose.wrist || materials.tail.mid
      || sleeve.mid[0] || sleeve.mid[1] || sleeve.tip[0] || sleeve.tip[1]);
    const bodyRaster = separateUpper && upperRaster ? upperRaster : raster;
    const bodyLayer = separateUpper ? 'foreground' : 'original';
    if (activeStanceRect && activeAtlas && gpu) {
      if (!matchesStance(cachedGpuStance, bodyRaster, pose, stance)) {
        const stanceStart = performance.now();
        cachedGpuStance = gpu.paintStance(bodyLayer, activeAtlas, activeStanceRect, layout, stance)
          ? { pose, source: bodyRaster, stance } : undefined;
        frameCosts.stanceMs += performance.now() - stanceStart;
        if (!cachedGpuStance) bakeCpuStance(bodyRaster, pose, stance, activeStanceRect, activeAtlas, layout);
      }
      const backend = cachedGpuStance ? 'webgl2' : 'cpu';
      if (canvas.dataset.stanceBackend !== backend) canvas.dataset.stanceBackend = backend;
    }
    const skirtMoving = Boolean(show?.flight?.skirtDrift || show?.flight?.airTuck);
    const usesLower = movingTail || tailWasActive || standing || stanceWasActive || skirtMoving || wasShown;
    const { left, top, width, height } = usesLower ? tailRect : activeRect;
    const mapStart = performance.now();
    // One lattice for every action. Extending the dirty region must never
    // change the samples used to draw the face, arm or shoulder.
    const gridRows = Math.min(rows, Math.ceil(rows * height / tailRect.height)) + 1;
    const count = gridRows * (columns + 1);
    const surface = prepareSurface(pose, materials, separateUpper, Boolean(yaw), independentWaist, trim, show);
    prepareMap(pose, layout, surfaceBinding, map, stance, surface, count);
    const backing = separateUpper && backingRaster && backingRect ? { source: backingRaster, map: backingMap, clip: backingRect } : undefined;
    if (backing) prepareMap(pose, layout, surfaceBinding, backingMap, stance, { ...surface, arm: undefined, withSleeve: false }, count);
    const pixelsStart = performance.now();
    frameCosts.mapMs = pixelsStart - mapStart;
    if (gpu) {
      const bottom = movingTail || standing || skirtMoving ? top + height : activeRect.top + activeRect.height;
      // Stance only changes RGB on the opaque gown. Hit-testing can sample
      // the same source alpha without a GPU readback or duplicate CPU bake.
      const frame: WhiteDragonWarpFrame = { original: raster, body: bodyRaster, backing, grid: tailRect, bottom,
        bodyMap: map, showTiles: showTiles || undefined };
      let drawn = gpu.draw(bodyLayer, frame, activeStanceRect);
      if (!drawn && showTiles && show?.art) {
        // If this GPU cannot upload ImageBitmaps, keep normal GPU drawing
        // available and use the registered Canvas patch for this art.
        gpuShowSupported = false;
        applyShowPatch(show.art);
        frame.showTiles = undefined;
        drawn = gpu.draw(bodyLayer, frame, activeStanceRect);
      }
      if (drawn) {
        const commitStart = performance.now();
        output!.save();
        try {
          output!.globalCompositeOperation = 'copy';
          output!.drawImage(gpu.canvas, displacement.x, displacement.y);
        } catch {
          releaseGpu();
        } finally { output!.restore(); }
        if (gpu) {
          displayedWarp = frame;
          displayed = undefined;
          tailWasActive = movingTail;
          stanceWasActive = standing;
          frameCosts.pixelsMs = commitStart - pixelsStart;
          frameCosts.commitMs = performance.now() - commitStart;
          return;
        }
      }
      releaseGpu();
      if (showTiles && !showPatch && show?.art) applyShowPatch(show.art);
    }
    if (canvas.dataset.stanceBackend !== 'cpu') canvas.dataset.stanceBackend = 'cpu';
    const body = activeStanceRect && activeAtlas ? bakeCpuStance(bodyRaster, pose, stance, activeStanceRect, activeAtlas, layout) : bodyRaster;
    transfer(body, result, map, left, top, width, height, tailRect.height);
    if (backing && backingResult) {
      transfer(backing.source, backingResult, backingMap, left, top, width, height, tailRect.height, backing.clip);
      blendWhiteDragonUpperBacking(result, backingResult, layout, top + height);
    }
    if (usesLower && !movingTail && !standing && !skirtMoving) {
      // The expanded dirty area gets one final update when lower motion
      // ends. Restore the unsplit art below the upper area so a held arm
      // cannot leave lower-tail pixels from its split sampling path behind.
      const from = (activeRect.top + activeRect.height) * result.width * 4;
      const to = (top + height) * result.width * 4;
      result.data.set(raster.data.subarray(from, to), from);
    }
    const commitStart = performance.now();
    if (displacement.x || displacement.y || wasShown) {
      output!.clearRect(0, 0, result.width, result.height);
      output!.putImageData(result, displacement.x, displacement.y);
    } else output!.putImageData(result, 0, 0, left, top, width, height);
    frameCosts.pixelsMs = commitStart - pixelsStart;
    frameCosts.commitMs = performance.now() - commitStart;
    displayed = result;
    tailWasActive = movingTail;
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
      if (beauty) {
        const { left, top, width, height, layers } = stancePlate;
        for (let tile = 0; tile < layers; tile++) {
          const pixels = layerContext.getImageData(tile * width, 0, width, height);
          finishWhiteDragonArtworkPatch(pixels.data, width, height, left, top);
          layerContext.putImageData(pixels, tile * width, 0);
        }
      }
      stanceArt = layerContext.getImageData(0, 0, surface.width, surface.height);
      canvas.dataset.stanceReady = 'true';
      const latest = previous;
      previous = undefined;
      draw(latest, previousMouth, previousAt, previousShow, previousLocomotion);
    } catch { canvas.dataset.stanceReady = 'false'; }
  };
  stanceImage.onerror = () => { canvas.dataset.stanceReady = 'false'; };
  stanceImage.src = new URL('../assets/white-dragon-stance.png', import.meta.url).href;

  const waistImage = waistJewelryUrl ? new Image() : undefined;
  if (waistImage && waistJewelryUrl) {
    canvas.dataset.waistJewelry = 'loading';
    canvas.dataset.waistJewelryActive = 'false';
    waistImage.onload = () => {
      if (disposed) return;
      try {
        const { left, top, width, height } = waistJewelryBounds;
        const sourceWaist = artwork.getContext('2d')?.getImageData(left, top, width, height).data;
        const upperWaist = upperArt.body.getContext('2d')?.getImageData(left, top, width, height).data;
        if (sourceWaist && upperWaist && sourceWaist.every((byte, i) => byte === upperWaist[i]
          && (i % 4 !== 3 || byte === 255))) pendingWaistJewelry = createWhiteDragonWaistJewelry(waistImage,
            beauty ? data => finishWhiteDragonArtworkPatch(data, width, height, left, top) : undefined);
      } catch { /* The original raster is available independently of this optional layer. */ }
      if (!pendingWaistJewelry) { canvas.dataset.waistJewelry = 'fallback'; return; }
      const latest = previous;
      previous = undefined;
      draw(latest, previousMouth, previousAt, previousShow, previousLocomotion);
    };
    waistImage.onerror = () => { if (!disposed) canvas.dataset.waistJewelry = 'fallback'; };
    waistImage.src = waistJewelryUrl;
  }

  return {
    async prepareShow(art: WhiteDragonShowArt): Promise<void> {
      if (disposed || !art.liveTile || !gpu || !gpuShowSupported || !layout || !raster || !tailRect) return;
      // A quick replay may prepare a new pose while the previous palm is
      // still visibly settling. Preserve its lazy hit mask before reusing
      // the mutable canvas; only preparation needs this one-time readback.
      for (const tile of displayedWarp?.showTiles ?? []) {
        if (typeof tile.alpha === 'function') tile.alpha();
      }
      const tiles = paintLiveShowTile(art);
      if (!tiles) return;
      const frame = displayedWarp ?? { original: raster, body: raster, bodyMap: map, grid: tailRect, bottom: 0 };
      const preparingGpu = gpu;
      try {
        const ready = await preparingGpu.prepareShowTiles(tiles, frame);
        if (gpu === preparingGpu && !ready) gpuShowSupported = false;
      } catch { if (gpu === preparingGpu) gpuShowSupported = false; }
      // Preparation must not alter the visible pixels, live hit coverage,
      // material history, or the user's currently playing performance.
    },
    primeMaterials(sample: (seconds: number) => PerformancePose | undefined, at: number): void {
      if (disposed || !Number.isFinite(at)) return;
      materialMotion.reset();
      // Rebuild the same material history for a seek as playback would have.
      // Leave the requested frame to draw so it is evaluated exactly once.
      for (let frame = 0; frame / 60 < at; frame++) {
        const seconds = frame / 60;
        materialMotion.sample(sample(seconds) ?? {}, seconds);
      }
      displayed = undefined;
      displayedWarp = undefined;
    },
    resize(dpr: number, desktop = true): boolean {
      if (disposed) return false;
      const width = canvas.clientWidth, height = canvas.clientHeight;
      const scale = beauty ? whiteDragonBeautyScale(width, height, dpr)
        : Number.isFinite(dpr) ? Math.min(2, Math.max(1, dpr)) : 1;
      if (layout && previousSize?.width === width && previousSize.height === height
        && previousSize.scale === scale && previousSize.desktop === desktop) return true;
      const placement = fit(width, height, artwork.width, artwork.height, desktop);
      if (!placement) {
        layout = null;
        displayed = undefined;
        displayedWarp = undefined;
        return false;
      }
      previousSize = { width, height, scale, desktop };
      canvas.width = scaled.width = Math.round(width * scale);
      canvas.height = scaled.height = Math.round(height * scale);
      layout = { left: placement.left * scale, top: placement.top * scale, width: placement.width * scale, height: placement.height * scale };
      source!.imageSmoothingEnabled = true;
      source!.imageSmoothingQuality = 'high';
      turnArt.restore();
      face.apply(neutralFace);
      previousFace = neutralFace;
      previousFaceExpression = undefined;
      previousYaw = 0;
      tailWasActive = false;
      stanceWasActive = false;
      stanceRaster = undefined;
      stanceRasterSource = undefined;
      cachedStance = cachedGpuStance = undefined;
      showPatch = undefined;
      liveShow?.dispose();
      liveShow = undefined;
      paintSource(upperArt.body);
      upperRaster = source!.getImageData(0, 0, scaled.width, scaled.height);
      paintSource(upperArt.backing);
      backingRaster = source!.getImageData(0, 0, scaled.width, scaled.height);
      backingResult = source!.createImageData(scaled.width, scaled.height);
      paintSource();
      baseline = source!.getImageData(0, 0, scaled.width, scaled.height);
      raster = source!.createImageData(scaled.width, scaled.height);
      raster.data.set(baseline.data);
      if (gpu && !gpu.resize(raster, upperRaster, backingRaster)) releaseGpu();
      result = source!.createImageData(scaled.width, scaled.height);
      result.data.set(baseline.data);
      output!.putImageData(baseline, 0, 0);
      displayed = undefined;
      displayedWarp = undefined;
      const area = (u: number, v: number, right: number, bottom: number) => {
        const left = Math.max(0, Math.floor(layout!.left + layout!.width * u));
        const top = Math.max(0, Math.floor(layout!.top + layout!.height * v));
        return { left, top, width: Math.min(scaled.width, Math.ceil(layout!.left + layout!.width * right)) - left,
          height: Math.min(scaled.height, Math.ceil(layout!.top + layout!.height * bottom)) - top };
      };
      faceRect = area(.375, .088, .555, .185);
      if (waistImage) {
        const { left, top, width, height } = waistJewelryBounds;
        waistRect = area(left / artWidth, top / artHeight, (left + width) / artWidth, (top + height) / artHeight);
        const { left: x, top: y, width: w, height: h } = waistRect;
        neutralWaistPatch = w > 0 && h > 0 ? source!.getImageData(x, y, w, h) : undefined;
        appliedWaist = undefined;
        canvas.dataset.waistJewelryActive = 'false';
      }
      const { left: headLeft, top: headTop, width: headWidth, height: headHeight } = turnArt.rect;
      headRect = area((headLeft - 3) / artWidth, (headTop - 3) / artHeight,
        (headLeft + headWidth + 3) / artWidth, (headTop + headHeight + 3) / artHeight);
      activeRect = area(-.075, -.025, 1.075, lowerLimit + .008);
      tailRect = area(-.075, -.025, 1.075, tailLimit);
      const backing = whiteDragonUpperBackingBounds;
      backingRect = area(backing.left / artWidth, backing.top / artHeight, backing.right / artWidth, backing.bottom / artHeight);
      stanceRect = whiteDragonStanceRect(raster, layout);
      surfaceBinding = bindMap(layout, tailRect);
      draw(previous, previousMouth, previousAt, previousShow, previousLocomotion);
      return true;
    },
    draw,
    frameCosts,
    hitTest(clientX: number, clientY: number): boolean {
      const frame = displayedWarp?.original ?? displayed;
      if (!frame || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return false;
      const bounds = canvas.getBoundingClientRect();
      if (clientX < bounds.left || clientX >= bounds.right || clientY < bounds.top || clientY >= bounds.bottom) return false;
      const x = Math.floor((clientX - bounds.left) * frame.width / bounds.width - displacement.x);
      const y = Math.floor((clientY - bounds.top) * frame.height / bounds.height - displacement.y);
      if (!(x >= 0 && x < frame.width && y >= 0 && y < frame.height)) return false;
      if (displayedWarp) return sampleWhiteDragonWarpAlpha(displayedWarp, x, y, columns, rows) >= 31.5;
      return frame.data[(y * frame.width + x) * 4 + 3] >= 32;
    },
    dispose(): void {
      disposed = true;
      showSurface.width = showSurface.height = 0;
      releaseGpu();
      layout = null;
      baseline = raster = result = displayed = stanceRaster = stanceArt = walkingArt = undefined;
      previousLocomotion = undefined;
      stanceRasterSource = undefined;
      cachedStance = cachedGpuStance = undefined;
      upperRaster = backingRaster = backingResult = undefined;
      stanceImage.onload = stanceImage.onerror = null;
      if (waistImage) waistImage.onload = waistImage.onerror = null;
      waistJewelry = pendingWaistJewelry = undefined;
      neutralWaistPatch = undefined;
      showPatch = undefined;
      surfaceBinding = [];
      scaled.width = scaled.height = 1;
    },
  };
}
