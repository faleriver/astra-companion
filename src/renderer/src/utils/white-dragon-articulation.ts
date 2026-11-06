/** Continuous two-bone articulation for an authored, transparent limb cutout.
 * All coordinates are source-image pixels. The caller supplies body/window
 * transforms after drawing, so travel never changes bone lengths or foot size.
 */
export type DragonJointPoint = readonly [number, number];
export interface DragonLimbRig {
  root: DragonJointPoint;
  joint: DragonJointPoint;
  end: DragonJointPoint;
  /** Toe/fingertip landmark. Its region can retain a stable shoe/hand angle. */
  tip?: DragonJointPoint;
}
export interface DragonLimbPose {
  target: DragonJointPoint;
  root?: DragonJointPoint;
  /** +1 bends toward the left of root→target; -1 toward its right. */
  bend?: 1 | -1;
  /** Radians relative to the painted shoe/hand. Zero plants its original angle. */
  endRotation?: number;
}
export interface DragonLimbSolution {
  root: DragonJointPoint;
  joint: DragonJointPoint;
  end: DragonJointPoint;
  upperRotation: number;
  lowerRotation: number;
  reached: boolean;
}
export interface DragonLimbMesh {
  width: number;
  height: number;
  rig: DragonLimbRig;
  /** Source pixel positions, also used as texture coordinates. */
  source: Float32Array;
  positions: Float32Array;
  indices: Uint16Array;
  /** Lower-bone and end-bone influence for each vertex. */
  weights: Float32Array;
  /** Cached normalized view consumed by the shared choreography renderer. */
  normalized?: { source: Float32Array; destination: Float32Array; triangles: Uint16Array };
}
const finitePoint = (p: DragonJointPoint) => p?.length === 2 && p.every(Number.isFinite);
const distance = (a: DragonJointPoint, b: DragonJointPoint) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const angle = (a: DragonJointPoint, b: DragonJointPoint) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const smooth = (v: number) => { const x = clamp(v, 0, 1); return x * x * (3 - 2 * x); };
const wrap = (v: number) => Math.atan2(Math.sin(v), Math.cos(v));

/** Analytic IK, with a fixed bend side and no lengthening or hyperextension. */
export function solveDragonLimb(rig: DragonLimbRig, pose: DragonLimbPose): DragonLimbSolution | null {
  const root = pose.root ?? rig.root;
  if (![rig.root, rig.joint, rig.end, root, pose.target].every(finitePoint)
    || pose.bend !== undefined && pose.bend !== 1 && pose.bend !== -1
    || pose.endRotation !== undefined && !Number.isFinite(pose.endRotation)) return null;
  const upper = distance(rig.root, rig.joint), lower = distance(rig.joint, rig.end);
  if (upper < .01 || lower < .01) return null;
  const requested = distance(root, pose.target);
  const direction = requested > .000001 ? angle(root, pose.target) : angle(rig.root, rig.end);
  const minimum = Math.abs(upper - lower) + .000001;
  const maximum = upper + lower - .000001;
  const reach = clamp(requested, minimum, maximum);
  const dx = Math.cos(direction), dy = Math.sin(direction);
  const along = (upper * upper - lower * lower + reach * reach) / (2 * reach);
  const height = Math.sqrt(Math.max(0, upper * upper - along * along));
  const restSide = (rig.end[0] - rig.root[0]) * (rig.joint[1] - rig.root[1])
    - (rig.end[1] - rig.root[1]) * (rig.joint[0] - rig.root[0]);
  const side = pose.bend ?? (restSide < 0 ? -1 : 1);
  const joint: DragonJointPoint = [root[0] + along * dx - height * dy * side, root[1] + along * dy + height * dx * side];
  const end: DragonJointPoint = [root[0] + reach * dx, root[1] + reach * dy];
  return { root: [...root], joint, end,
    upperRotation: wrap(angle(root, joint) - angle(rig.root, rig.joint)),
    lowerRotation: wrap(angle(joint, end) - angle(rig.joint, rig.end)),
    reached: Math.abs(reach - requested) < .001 };
}

/** Closest source-chain point defines influence along the actual bent anatomy. */
function chainDistance(point: DragonJointPoint, rig: DragonLimbRig): number {
  const chain = [rig.root, rig.joint, rig.end, ...(rig.tip ? [rig.tip] : [])];
  let nearest = Infinity, along = 0, total = 0;
  for (let i = 0; i < chain.length - 1; i++) {
    const a = chain[i], b = chain[i + 1];
    const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
    if (length < .000001) continue;
    const t = clamp(((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (length * length), 0, 1);
    const error = Math.hypot(point[0] - a[0] - t * dx, point[1] - a[1] - t * dy);
    if (error < nearest) { nearest = error; along = total + t * length; }
    total += length;
  }
  return along;
}

export function createDragonLimbMesh(width: number, height: number, rig: DragonLimbRig,
  columns = 8, rows = 32): DragonLimbMesh {
  if (![width, height].every(v => Number.isFinite(v) && v > 0)
    || ![columns, rows].every(v => Number.isInteger(v) && v >= 2 && v <= 128)
    || (columns + 1) * (rows + 1) > 65535
    || ![rig.root, rig.joint, rig.end, ...(rig.tip ? [rig.tip] : [])].every(finitePoint)
    || !solveDragonLimb(rig, { target: rig.end })) throw new Error('DRAGON_LIMB_RIG');
  const vertices = (columns + 1) * (rows + 1);
  const source = new Float32Array(vertices * 2), positions = new Float32Array(vertices * 2);
  const indices = new Uint16Array(columns * rows * 6), weights = new Float32Array(vertices * 2);
  const upper = distance(rig.root, rig.joint), lower = distance(rig.joint, rig.end);
  const jointFeather = Math.min(upper, lower) * .32;
  const endFeather = rig.tip ? Math.min(lower * .30, distance(rig.end, rig.tip) * .60) : 1;
  let triangle = 0;
  for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) {
    const index = row * (columns + 1) + column, x = column / columns * width, y = row / rows * height;
    source[index * 2] = x; source[index * 2 + 1] = y;
    const along = chainDistance([x, y], rig);
    weights[index * 2] = smooth((along - upper + jointFeather) / (jointFeather * 2));
    weights[index * 2 + 1] = rig.tip ? smooth((along - upper - lower + endFeather) / (endFeather * 2)) : 0;
    if (row === rows || column === columns) continue;
    const below = index + columns + 1;
    indices.set([index, index + 1, below, index + 1, below + 1, below], triangle); triangle += 6;
  }
  positions.set(source);
  return { width, height, rig, source, positions, indices, weights };
}

/** Blend joint angles, not affine matrices: a bending knee keeps its volume. */
export function poseDragonLimbMesh(mesh: DragonLimbMesh, pose: DragonLimbPose): DragonLimbSolution | null {
  const solved = solveDragonLimb(mesh.rig, pose);
  if (!solved) return null;
  const { rig, source, positions, weights } = mesh;
  const bend = wrap(solved.lowerRotation - solved.upperRotation);
  const endRotation = pose.endRotation ?? solved.lowerRotation;
  const endBend = wrap(endRotation - solved.lowerRotation);
  for (let index = 0; index < source.length; index += 2) {
    const endWeight = weights[index + 1];
    const aroundEnd = endWeight > 0 && weights[index] > .999;
    const origin = aroundEnd ? rig.end : rig.joint;
    const destination = aroundEnd ? solved.end : solved.joint;
    const rotation = aroundEnd ? solved.lowerRotation + endBend * endWeight
      : solved.upperRotation + bend * weights[index];
    const x = source[index] - origin[0], y = source[index + 1] - origin[1];
    const cos = Math.cos(rotation), sin = Math.sin(rotation);
    positions[index] = destination[0] + cos * x - sin * y;
    positions[index + 1] = destination[1] + sin * x + cos * y;
  }
  if (mesh.normalized) {
    for (let index = 0; index < positions.length; index += 2) {
      mesh.normalized.destination[index] = positions[index] / mesh.width;
      mesh.normalized.destination[index + 1] = positions[index + 1] / mesh.height;
    }
  }
  return solved;
}

/** A stable no-allocation adapter for the choreography turn/limb mesh renderer. */
export function normalizedDragonLimbMesh(mesh: DragonLimbMesh): {
  source: Float32Array; destination: Float32Array; triangles: Uint16Array;
} {
  if (!mesh.normalized) {
    const source = new Float32Array(mesh.source.length), destination = new Float32Array(mesh.positions.length);
    for (let index = 0; index < source.length; index += 2) {
      source[index] = mesh.source[index] / mesh.width;
      source[index + 1] = mesh.source[index + 1] / mesh.height;
      destination[index] = mesh.positions[index] / mesh.width;
      destination[index + 1] = mesh.positions[index + 1] / mesh.height;
    }
    mesh.normalized = { source, destination, triangles: mesh.indices };
  }
  return mesh.normalized;
}

/** Triangle texture mapping in source-pixel space; outer caller handles scale. */
export function drawDragonLimbMesh(context: CanvasRenderingContext2D, image: CanvasImageSource,
  mesh: DragonLimbMesh): void {
  const { source, positions, indices } = mesh;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2;
    const sx1 = source[b] - source[a], sy1 = source[b + 1] - source[a + 1];
    const sx2 = source[c] - source[a], sy2 = source[c + 1] - source[a + 1];
    const dx1 = positions[b] - positions[a], dy1 = positions[b + 1] - positions[a + 1];
    const dx2 = positions[c] - positions[a], dy2 = positions[c + 1] - positions[a + 1];
    const determinant = sx1 * sy2 - sy1 * sx2;
    if (Math.abs(determinant) < .000001) continue;
    const ma = (dx1 * sy2 - dx2 * sy1) / determinant;
    const mb = (dy1 * sy2 - dy2 * sy1) / determinant;
    const mc = (dx2 * sx1 - dx1 * sx2) / determinant;
    const md = (dy2 * sx1 - dy1 * sx2) / determinant;
    context.save();
    context.beginPath();
    const centerX = (positions[a] + positions[b] + positions[c]) / 3;
    const centerY = (positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3;
    for (const [corner, index] of [a, b, c].entries()) {
      const dx = positions[index] - centerX, dy = positions[index + 1] - centerY;
      const length = Math.hypot(dx, dy) || 1;
      const x = positions[index] + dx / length * .3, y = positions[index + 1] + dy / length * .3;
      if (corner === 0) context.moveTo(x, y); else context.lineTo(x, y);
    }
    context.closePath(); context.clip();
    context.transform(ma, mb, mc, md,
      positions[a] - ma * source[a] - mc * source[a + 1],
      positions[a + 1] - mb * source[a] - md * source[a + 1]);
    context.drawImage(image, 0, 0);
    context.restore();
  }
}

/** Returns the source UV for alpha sampling; no bounding-box click shortcuts. */
export function hitDragonLimbMesh(mesh: DragonLimbMesh, x: number, y: number): DragonJointPoint | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const { source, positions, indices } = mesh;
  for (let i = indices.length - 3; i >= 0; i -= 3) {
    const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2;
    const dx1 = positions[b] - positions[a], dy1 = positions[b + 1] - positions[a + 1];
    const dx2 = positions[c] - positions[a], dy2 = positions[c + 1] - positions[a + 1];
    const determinant = dx1 * dy2 - dy1 * dx2;
    if (Math.abs(determinant) < .000001) continue;
    const px = x - positions[a], py = y - positions[a + 1];
    const u = (px * dy2 - py * dx2) / determinant, v = (dx1 * py - dy1 * px) / determinant;
    if (u < -.000001 || v < -.000001 || u + v > 1.000001) continue;
    return [(source[a] + u * (source[b] - source[a]) + v * (source[c] - source[a])) / mesh.width,
      (source[a + 1] + u * (source[b + 1] - source[a + 1]) + v * (source[c + 1] - source[a + 1])) / mesh.height];
  }
  return null;
}

/** Existing complete straight leg, calibrated in its 104×494 atlas cell. */
export const whiteDragonStraightLegRig: DragonLimbRig = {
  root: [54, 27], joint: [50, 222], end: [61, 401], tip: [15, 481],
};

/** New full arm cutouts; wrist and hand stay separate from the hanging cloth. */
export const whiteDragonLeftArmRig: DragonLimbRig = {
  root: [67, 60], joint: [146, 265], end: [249, 405], tip: [329, 503],
};
export const whiteDragonRightArmRig: DragonLimbRig = {
  root: [323, 60], joint: [244, 265], end: [141, 405], tip: [61, 503],
};
