import { armTorsoArt, type Point } from './white-dragon-arm-torso-art';
import { canvas, context, polygon, type Rect } from './white-dragon-arm-torso-assets';
import { placeArmTorsoPoint } from './white-dragon-arm-torso-poses';
import type { DragonPuppetPart, DragonPuppetPlacement } from './white-dragon-puppet-renderer';
import { dragonArtworkCrop } from './white-dragon-rig';
import { waistTrimMeshColumns, waistTrimMeshRows } from './white-dragon-waist-trim';

const { width, height } = dragonArtworkCrop;
const arm = armTorsoArt.right;
export const bodyUpperRegion: Rect = [440, 230, 463, 623];
const [left, top, regionWidth, regionHeight] = bodyUpperRegion;
const bottom = top + regionHeight;
const partId = 'body-upper-continuous';
const wingPartId = 'body-upper-coordinated-wing';
const movingPartId = 'body-upper-coordinated-moving';
const toRadians = Math.PI / 180;
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (value: number) => { const t = clamp(value); return t * t * (3 - 2 * t); };
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mixPoint = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function direction(a: Point, b: Point): Point {
  const length = distance(a, b);
  return [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
}

const upperAxis = direction(arm.shoulder, arm.elbow);
const lowerAxis = direction(arm.elbow, arm.wrist);
const handAxis = direction(arm.wrist, arm.tip);
const elbowAxis = direction([0, 0], [upperAxis[0] + lowerAxis[0], upperAxis[1] + lowerAxis[1]]);
const wristAxis = direction([0, 0], [lowerAxis[0] + handAxis[0], lowerAxis[1] + handAxis[1]]);
const along = (point: Point, start: Point, axis: Point) => (point[0] - start[0]) * axis[0] + (point[1] - start[1]) * axis[1];

// Pins track inside the original wing's leading edge and tip, leaving a
// stationary strip of wing at the perimeter. Forearm and wrist lie on the
// mobile side of the transition, in the wing's inner opening.
const wingPinProfile = [
  [230, 642], [383, 640], [425, 644], [441, 651], [470, 698],
  [500, 744], [522, 768], [565, 797], [600, 813], [638, 827],
  [688, 830], [731, 825], [756, 819], [853, 830],
] as const;

function wingPinBoundary(y: number): number {
  const row = wingPinProfile.findIndex(([height]) => y < height);
  if (row < 0) return wingPinProfile[wingPinProfile.length - 1][1];
  if (!row) return wingPinProfile[0][1];
  const [[a, x], [b, z]] = [wingPinProfile[row - 1], wingPinProfile[row]];
  const t = (y - a) / (b - a);
  return x + (z - x) * t;
}

function wingMobility(clearance: number): number {
  const t = clamp(clearance), easing = .09, span = 1 - easing;
  if (t < easing) return t * t / (2 * easing * span);
  if (t > span) return 1 - (1 - t) ** 2 / (2 * easing * span);
  return (t - easing * .5) / span;
}

/** Neutral and the arm target are in the same cropped artwork coordinates as the reference rig. */
export function sampleBodyUpperPose(amount: number) {
  const t = Number.isFinite(amount) ? clamp(amount) : 0;
  const clavicle: Point = [444, 277];
  const shoulder: Point = [arm.shoulder[0] + t, arm.shoulder[1] - 2 * t];
  const upperRotation = -2.6 * t * toRadians;
  const lowerRotation = -13.5 * t * toRadians;
  const handRotation = lowerRotation - 2 * t * toRadians;
  const elbow = placeArmTorsoPoint(arm.elbow, arm.shoulder, shoulder, upperRotation);
  const wrist = placeArmTorsoPoint(arm.wrist, arm.elbow, elbow, lowerRotation);
  const tip = placeArmTorsoPoint(arm.tip, arm.wrist, wrist, handRotation);
  return { amount: t, clavicle, shoulder, elbow, wrist, tip, upperRotation, lowerRotation, handRotation };
}

type UpperPose = ReturnType<typeof sampleBodyUpperPose>;
type SegmentOffsets = { center: Point; offset: Point; rotation: number };
type SkinWeights = { mobility: number; elbow: number; wrist: number; hand: number; upper: SegmentOffsets;
  lower: SegmentOffsets; distal: SegmentOffsets };

function segmentOffsets(point: Point, start: Point, end: Point, axis: Point): SegmentOffsets {
  const projected = Math.max(0, Math.min(distance(start, end), along(point, start, axis)));
  const center: Point = [start[0] + axis[0] * projected, start[1] + axis[1] * projected];
  const offset: Point = [point[0] - center[0], point[1] - center[1]];
  const far = Math.max(0, Math.hypot(offset[0], offset[1]) - 40) / 52;
  return { center, offset, rotation: 1 / (1 + far * far) };
}

function weights(point: Point): SkinWeights {
  const [x, y] = point;
  const torso = smooth((y - 340) / 260);
  const innerBoundary = left + 6 + 64 * torso;
  // Keep the visible forearm and wrist trim inside the moving strip. Place
  // the outer falloff beyond the fingers, in the opening beside the wing.
  const cuffRoom = 20 * smooth((y - 490) / 60) * smooth((760 - y) / 65);
  const innerTransition = 55 + 74 * smooth((y - 397) / 203) - cuffRoom;
  const wingTransition = 128 - 30 * smooth((y - 500) / 95);
  const mobility = smooth((x - innerBoundary) / innerTransition) * wingMobility((wingPinBoundary(y) - x) / wingTransition)
    * smooth((y - top) / 49) * smooth((bottom - y) / 194);
  const elbow = smooth((along(point, arm.elbow, elbowAxis) + 34) / 68);
  const wrist = along(point, arm.wrist, wristAxis);
  return { mobility, elbow, wrist: smooth((wrist + 32) / 23), hand: smooth((wrist + 14) / 44),
    upper: segmentOffsets(point, arm.shoulder, arm.elbow, upperAxis),
    lower: segmentOffsets(point, arm.elbow, arm.wrist, lowerAxis),
    distal: segmentOffsets(point, arm.wrist, arm.tip, handAxis) };
}

function moveSegment(from: Point, to: Point, rotation: number, section: SegmentOffsets): Point {
  const center = placeArmTorsoPoint(section.center, from, to, rotation);
  const { offset, rotation: radiusWeight } = section;
  const radius = placeArmTorsoPoint(offset, [0, 0], [0, 0], rotation);
  return [center[0] + offset[0] + (radius[0] - offset[0]) * radiusWeight,
    center[1] + offset[1] + (radius[1] - offset[1]) * radiusWeight];
}

function deform(point: Point, pose: UpperPose, skin: SkinWeights): Point {
  if (!pose.amount || !skin.mobility) return point;
  // Sample the visible radius around each moving segment. Remote drape and
  // wing pixels absorb the movement with bounded angular influence.
  const upper = moveSegment(arm.shoulder, pose.shoulder, pose.upperRotation, skin.upper);
  const lower = moveSegment(arm.elbow, pose.elbow, pose.lowerRotation, skin.lower);
  const hand = moveSegment(arm.wrist, pose.wrist, pose.handRotation, skin.distal);
  const elbow = mixPoint(upper, lower, skin.elbow);
  const wrist = mixPoint(lower, hand, skin.hand);
  return mixPoint(point, mixPoint(elbow, wrist, skin.wrist), skin.mobility);
}

export function transformBodyUpperPoint(point: Point, pose: UpperPose): Point {
  return deform(point, pose, weights(point));
}

function axis(start: number, extent: number, guides: number[], required: readonly number[] = []): number[] {
  const divisions = Math.ceil(extent / 9);
  const result = Array.from({ length: divisions + 1 }, (_, i) => start + i * extent / divisions)
    .filter(point => required.every(guide => Math.abs(point - guide) > 2));
  result.push(...required);
  for (const guide of guides) {
    if (guide > start && guide < start + extent && result.every(value => Math.abs(value - guide) > 2)) result.push(guide);
  }
  return result.sort((a, b) => a - b);
}

function signedDistanceToOutline(point: Point, outline: readonly Point[]): number {
  let inside = false, nearest = Infinity;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    if ((a[1] > point[1]) !== (b[1] > point[1])
      && point[0] < a[0] + (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1])) inside = !inside;
    const x = b[0] - a[0], y = b[1] - a[1];
    const at = clamp(((point[0] - a[0]) * x + (point[1] - a[1]) * y) / (x * x + y * y));
    nearest = Math.min(nearest, Math.hypot(point[0] - a[0] - x * at, point[1] - a[1] - y * at));
  }
  return inside ? nearest : -nearest;
}

function sleeveDrapeWeight(point: Point): number {
  const [, y] = point;
  // Preserve the arm band and existing boundary with the lower illustration.
  // The cuff, hand and forearm keep their own mesh weights at shared edges.
  if (y <= 362 || y >= bottom) return 0;
  const depth = signedDistanceToOutline(point, arm.sleeve);
  if (depth <= 0) return 0;
  const clearOfSkin = Math.min(...[arm.cuff, arm.hand, arm.forearm].map(path => -signedDistanceToOutline(point, path)));
  return .42 * smooth(depth / 44) * smooth(clearOfSkin / 28)
    * smooth((y - 362) / 70) * smooth((bottom - y) / 72);
}

export function createBodyUpperMesh(coordinatedReview = false) {
  const guides = [arm.shoulder, arm.elbow, arm.wrist, arm.tip, ...Object.values(arm.sleeveAnchors)];
  const attachmentGuides = [arm.wrist, arm.sleeveAnchors.shoulder];
  const trimColumns = coordinatedReview ? waistTrimMeshColumns.filter(x => x > left && x < left + regionWidth) : [];
  const trimRows = coordinatedReview ? waistTrimMeshRows.filter(y => y > top && y < bottom) : [];
  const fixedColumns = coordinatedReview ? [...new Set([...trimColumns, ...attachmentGuides.map(point => point[0])])] : [];
  const fixedRows = coordinatedReview ? [...new Set([...trimRows, ...attachmentGuides.map(point => point[1]), 660, 790])] : [660, 790];
  const xs = axis(left, regionWidth, guides.map(point => point[0]), fixedColumns);
  const ys = axis(top, regionHeight, guides.map(point => point[1]), fixedRows);
  const vertices = new Float32Array(xs.length * ys.length * 2);
  const uv = new Float32Array(vertices.length);
  const indices = new Uint16Array((xs.length - 1) * (ys.length - 1) * 6);
  const points: Point[] = [];
  let face = 0;
  for (let row = 0; row < ys.length; row++) for (let col = 0; col < xs.length; col++) {
    const i = row * xs.length + col;
    const point: Point = [xs[col], ys[row]];
    points.push(point);
    vertices.set(point, i * 2);
    // Use the complete original texture so both sides of the pinned boundary
    // sample the same texels, including fractional view scale.
    uv.set([point[0] / width, point[1] / height], i * 2);
    if (col + 1 < xs.length && row + 1 < ys.length) {
      indices.set([i, i + 1, i + xs.length, i + 1, i + xs.length + 1, i + xs.length], face);
      face += 6;
    }
  }
  const skin = points.map(weights);
  const drapeWeights = coordinatedReview ? points.map(sleeveDrapeWeight) : undefined;
  // This visible tail ridge is behind the hand. Reduce inherited forearm motion
  // outside the hand/sleeve contact area without inventing a hidden root.
  const protectedSkin = coordinatedReview ? skin.map((value, i) => {
    const [x, y] = points[i];
    const tail = .62 * smooth((x - 648) / 108) * smooth((y - 660) / 94);
    return { ...value, mobility: value.mobility * (1 - tail) };
  }) : undefined;
  const band = arm.sleeveAnchors.shoulder, bandWeights = weights(band);
  const positions = vertices.slice();
  const area = (p: Float32Array, a: number, b: number, c: number) =>
    (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[a]);
  const restArea = Array.from({ length: indices.length / 3 }, (_, i) =>
    area(vertices, indices[i * 3] * 2, indices[i * 3 + 1] * 2, indices[i * 3 + 2] * 2));
  function pose(amount: number, coordinatedShapes = coordinatedReview) {
    const armPose = sampleBodyUpperPose(amount);
    const bandPosition = deform(band, armPose, bandWeights);
    const bandX = bandPosition[0] - band[0], bandY = bandPosition[1] - band[1];
    for (let i = 0; i < points.length; i++) {
      const point = points[i], posed = deform(point, armPose, (coordinatedShapes ? protectedSkin?.[i] : undefined) ?? skin[i]);
      const weight = coordinatedShapes ? drapeWeights?.[i] ?? 0 : 0;
      if (!weight || !armPose.amount) {
        positions.set(posed, i * 2);
        continue;
      }
      const dx = point[0] + bandX - posed[0], dy = point[1] + bandY - posed[1];
      const influence = weight * 14 / Math.max(14, Math.hypot(dx, dy));
      positions.set([posed[0] + dx * influence, posed[1] + dy * influence], i * 2);
    }
    let minAreaRatio = 1, maxAreaRatio = 1, flippedTriangles = 0;
    for (let i = 0; i < restArea.length; i++) {
      const ratio = area(positions, indices[i * 3] * 2, indices[i * 3 + 1] * 2, indices[i * 3 + 2] * 2) / restArea[i];
      minAreaRatio = Math.min(ratio, minAreaRatio);
      maxAreaRatio = Math.max(ratio, maxAreaRatio);
      if (ratio <= 0) flippedTriangles++;
    }
    return { ...armPose, minAreaRatio, maxAreaRatio, flippedTriangles, triangles: restArea.length,
      cuff: deform(arm.sleeveAnchors.cuff, armPose, weights(arm.sleeveAnchors.cuff)),
      sleeveRoot: deform(arm.sleeveAnchors.shoulder, armPose, weights(arm.sleeveAnchors.shoulder)) };
  }
  return { vertices, uv, indices, positions, pose };
}

const originalRoles = [
  { id: 'upper-right-sleeve', label: '右飘袖', path: arm.sleeve },
  { id: 'upper-right-shoulder', label: '右肩原肤色', path: arm.skin },
  { id: 'upper-right-forearm', label: '右前臂原肤色', path: arm.forearm },
  { id: 'upper-right-shoulder-jewelry', label: '右肩饰', path: arm.ornament },
  { id: 'upper-right-cuff', label: '右袖口和腕饰', path: arm.cuff },
  { id: 'upper-right-hand', label: '右手', path: arm.hand },
] as const;

// Trace the visible picture-right wing in cropped source coordinates. The
// generous exterior margin protects the ink, including the two inner scallops.
// At the left edge, the original sleeve, forearm, wrist trim and hand win.
const visibleWingMatte: readonly Point[] = [
  [602, 411], [611, 405], [638, 418], [682, 442], [743, 475], [790, 511],
  [836, 574], [858, 649], [856, 710], [844, 747], [825, 753], [820, 738],
  [826, 701], [821, 667], [807, 638], [789, 614], [772, 600], [747, 588],
  [729, 584], [720, 590], [713, 611], [706, 612], [700, 591], [688, 576],
  [677, 568], [665, 566], [655, 571], [646, 565], [642, 552], [629, 543],
  [618, 530], [603, 513], [590, 493], [604, 476], [607, 452], [615, 432], [602, 424],
];

// A white pocket in the source is enclosed by the inner lobe, cuff and hand.
// Keep its source pixels with the aperture instead of pulling them over the wing.
const innerAperturePaper: readonly Point[] = [
  [652, 566], [667, 559], [684, 564], [703, 580], [715, 606],
  [712, 618], [693, 607], [675, 597], [654, 583],
];

function splitWingPlate(reference: HTMLCanvasElement) {
  const input = context(reference).getImageData(left, top, regionWidth, regionHeight);
  const mask = canvas(regionWidth, regionHeight), ctx = context(mask);
  polygon(ctx, visibleWingMatte, left, top);
  ctx.fill();
  const wingMask = ctx.getImageData(0, 0, regionWidth, regionHeight).data;
  ctx.clearRect(0, 0, regionWidth, regionHeight);
  polygon(ctx, innerAperturePaper, left, top);
  ctx.fill();
  const paperMask = ctx.getImageData(0, 0, regionWidth, regionHeight).data;
  ctx.clearRect(0, 0, regionWidth, regionHeight);
  for (const { path } of originalRoles) {
    polygon(ctx, path, left, top);
    ctx.fill();
  }
  const foreground = ctx.getImageData(0, 0, regionWidth, regionHeight).data;
  const wing = canvas(width, height), moving = canvas(width, height);
  const wingContext = context(wing), movingContext = context(moving);
  const plate = wingContext.createImageData(regionWidth, regionHeight);
  const wingOwner = new Uint8Array(regionWidth * regionHeight);
  for (let i = 0; i < wingOwner.length; i++) {
    const at = i * 4;
    if (foreground[at + 3] >= 128 || !input.data[at + 3]) continue;
    const paper = paperMask[at + 3] >= 128 && Math.min(input.data[at], input.data[at + 1], input.data[at + 2]) >= 245;
    if (wingMask[at + 3] < 128 && !paper) continue;
    wingOwner[i] = 1;
    plate.data.set(input.data.subarray(at, at + 4), at);
  }
  // Continue only the short membrane contact beneath the sleeve/forearm.
  // Keep the outlined lower edge and the open air below both scallops intact.
  for (let y = 479 - top; y <= 558 - top; y++) for (let x = 590 - left; x <= 652 - left; x++) {
    const i = y * regionWidth + x, at = i * 4;
    if (wingOwner[i] || wingMask[at + 3] < 128 || foreground[at + 3] < 128) continue;
    for (let offset = 1; offset <= 4; offset++) {
      const donor = i + offset;
      if (!wingOwner[donor] || input.data[donor * 4 + 3] !== 255) continue;
      plate.data.set(input.data.subarray(donor * 4, donor * 4 + 4), at);
      break;
    }
  }
  // One opaque texel of overlap at the backing seam avoids filtered pinholes
  // without duplicating antialiased pixels on the silhouette.
  for (let y = 1; y < regionHeight - 1; y++) for (let x = 1; x < regionWidth - 1; x++) {
    const i = y * regionWidth + x, at = i * 4;
    if (wingOwner[i] || foreground[at + 3] >= 128 || input.data[at + 3] !== 255) continue;
    if (wingOwner[i - 1] || wingOwner[i + 1] || wingOwner[i - regionWidth] || wingOwner[i + regionWidth]) {
      plate.data.set(input.data.subarray(at, at + 4), at);
    }
  }
  for (let i = 0; i < wingOwner.length; i++) if (wingOwner[i]) input.data.fill(0, i * 4, i * 4 + 4);
  wingContext.putImageData(plate, left, top);
  // The moving region meets other artwork along a filtered shared border.
  movingContext.drawImage(reference, 0, 0);
  movingContext.putImageData(input, left, top);
  return { wing, moving };
}

function materialLayers(reference: HTMLCanvasElement) {
  const input = context(reference).getImageData(left, top, regionWidth, regionHeight).data;
  const ownership = new Uint8Array(regionWidth * regionHeight);
  const mask = canvas(regionWidth, regionHeight), ctx = context(mask);
  originalRoles.forEach(({ path }, index) => {
    ctx.clearRect(0, 0, regionWidth, regionHeight);
    polygon(ctx, path, left, top);
    ctx.fill();
    const alpha = ctx.getImageData(0, 0, regionWidth, regionHeight).data;
    for (let i = 0; i < ownership.length; i++) if (alpha[i * 4 + 3] >= 128) ownership[i] = index + 1;
  });
  return [{ id: 'upper-torso-and-backing', label: '躯干与固定背景', path: [] as readonly Point[] }, ...originalRoles]
    .map(({ id, label, path }, index) => {
      const source = canvas(regionWidth, regionHeight), layerContext = context(source);
      const image = layerContext.createImageData(regionWidth, regionHeight);
      for (let i = 0; i < ownership.length; i++) if (ownership[i] === index) {
        const p = i * 4;
        image.data.set(input.subarray(p, p + 4), p);
      }
      layerContext.putImageData(image, 0, 0);
      return { id, label, path, rect: bodyUpperRegion, source };
    });
}

/** A continuous dressed patch for the modest low forearm path. All role
 * boundaries are still independently editable in the source export. */
export function createWhiteDragonBodyUpper(reference: HTMLCanvasElement, coordinatedReview = false) {
  if (reference.width !== width || reference.height !== height) throw new Error('BODY_UPPER_REFERENCE_SIZE');
  const mesh = createBodyUpperMesh(coordinatedReview);
  const original: DragonPuppetPart = { id: partId, source: reference, sourceWidth: width, sourceHeight: height,
    vertices: mesh.vertices, uv: mesh.uv, indices: mesh.indices };
  const parts = [original];
  const placements: DragonPuppetPlacement[] = [{ part: partId, positions: mesh.positions }];
  const separated: DragonPuppetPlacement[] = [
    { part: wingPartId, positions: mesh.vertices },
    { part: movingPartId, positions: mesh.positions },
  ];
  const exposedPartId = 'body-upper-exposed-review';
  if (coordinatedReview) {
    const { wing, moving } = splitWingPlate(reference);
    parts.push({ ...original, id: wingPartId, source: wing }, { ...original, id: movingPartId, source: moving });
    const source = canvas(width, height), ctx = context(source);
    const shown = new Set(['upper-right-shoulder', 'upper-right-forearm', 'upper-right-shoulder-jewelry', 'upper-right-cuff', 'upper-right-hand']);
    for (const layer of materialLayers(reference)) if (shown.has(layer.id)) ctx.drawImage(layer.source, left, top);
    parts.push({ ...parts[0], id: exposedPartId, source });
  }
  return { parts, region: bodyUpperRegion,
    pose(amount: number, coordinatedShapes = coordinatedReview) {
      const metrics = mesh.pose(amount, coordinatedShapes);
      if (metrics.flippedTriangles) throw new Error('BODY_UPPER_FOLD');
      return {
        placements: coordinatedReview && coordinatedShapes ? separated : placements,
        exposed: coordinatedReview ? [{ part: exposedPartId, positions: mesh.positions }] : [],
        metrics,
      };
    },
    exportArt: () => materialLayers(reference),
  };
}
