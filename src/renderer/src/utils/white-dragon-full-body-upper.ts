import { armTorsoArt, type Point } from './white-dragon-arm-torso-art';
import { canvas, context } from './white-dragon-arm-torso-assets';
import { dragonArtworkCrop } from './white-dragon-rig';

// Local AGG-V1A.3 checkpoint. The entire shoulder-to-torso silhouette stays
// on the original composite. Only the distal arm's continuous mesh is posed.
const right = armTorsoArt.right;
const maxWristDegrees = 6;
const region = { x: 548, y: 464, width: 237, height: 231 } as const;
const divisions = 24;
const vertices = new Float64Array((divisions + 1) ** 2 * 2);
const indices = new Uint16Array(divisions ** 2 * 6);
for (let row = 0; row <= divisions; row++) for (let col = 0; col <= divisions; col++) {
  const i = row * (divisions + 1) + col;
  vertices.set([region.x + col * region.width / divisions, region.y + row * region.height / divisions], i * 2);
  if (row < divisions && col < divisions) {
    indices.set([i, i + 1, i + divisions + 1, i + 1, i + divisions + 2, i + divisions + 1],
      (row * divisions + col) * 6);
  }
}

function ease(value: number): number {
  const clamped = Math.max(0, Math.min(1, value));
  return clamped * clamped * (3 - 2 * clamped);
}

function segment(point: Point, from: Point, to: Point): { fraction: number; distance: number } {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const fraction = ((point[0] - from[0]) * dx + (point[1] - from[1]) * dy) / (dx * dx + dy * dy);
  const projected = Math.max(0, Math.min(1, fraction));
  return { fraction, distance: Math.hypot(point[0] - from[0] - projected * dx, point[1] - from[1] - projected * dy) };
}

function rotate([x, y]: Point, [px, py]: Point, radians: number): Point {
  const sine = Math.sin(radians), cosine = Math.cos(radians);
  return [px + (x - px) * cosine - (y - py) * sine, py + (x - px) * sine + (y - py) * cosine];
}

function deform(point: Point, radians: number): Point {
  const [x, y] = point;
  const edge = ease(Math.min(x - region.x, y - region.y,
    region.x + region.width - x, region.y + region.height - y) / 24);
  if (!edge || !radians) return point;
  const forearm = segment(point, right.elbow, right.wrist);
  const hand = segment(point, right.wrist, right.tip);
  const forearmNear = 1 - ease((forearm.distance - 18) / 33);
  const handNear = 1 - ease((hand.distance - 23) / 27);
  const lowerWeight = edge * Math.max(forearmNear * ease(forearm.fraction * 2.8), handNear);
  // Wrist rotation fades under the cuff rather than splitting its painted edge.
  const wristWeight = edge * handNear * ease((hand.fraction + .10) / .48);
  const lower = rotate(point, right.elbow, radians * .28);
  const rotated = rotate(rotate(point, right.wrist, radians), right.elbow, radians * .28);
  return [x + (lower[0] - x) * lowerWeight + (rotated[0] - lower[0]) * wristWeight,
    y + (lower[1] - y) * lowerWeight + (rotated[1] - lower[1]) * wristWeight];
}

function triangleArea(points: Float64Array, a: number, b: number, c: number): number {
  return (points[b] - points[a]) * (points[c + 1] - points[a + 1])
    - (points[b + 1] - points[a + 1]) * (points[c] - points[a]);
}

export function sampleFullBodyWrist(requestedDegrees = maxWristDegrees) {
  const degrees = Number.isFinite(requestedDegrees)
    ? Math.max(-maxWristDegrees, Math.min(maxWristDegrees, requestedDegrees)) : 0;
  const radians = degrees * Math.PI / 180;
  const positions = vertices.slice();
  for (let i = 0; i < positions.length; i += 2) {
    positions.set(deform([vertices[i], vertices[i + 1]], radians), i);
  }
  let minAreaRatio = 1;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2;
    minAreaRatio = Math.min(minAreaRatio, triangleArea(positions, a, b, c) / triangleArea(vertices, a, b, c));
  }
  const landmarks = { shoulder: right.shoulder, elbow: right.elbow, wrist: right.wrist, tip: right.tip,
    sleeveRoot: right.sleeveAnchors.shoulder, sleeveUpper: right.sleeveAnchors.upper, cuff: right.sleeveAnchors.cuff };
  return { degrees, region, minAreaRatio, vertices: vertices.slice(), positions, indices: indices.slice(),
    landmarks: Object.fromEntries(Object.entries(landmarks).map(([id, source]) => [id, { source, posed: deform(source, radians) }])) };
}

function copySample(input: ImageData, output: Uint8ClampedArray, offset: number, x: number, y: number): void {
  const px = Math.max(0, Math.min(region.width - 1, x - region.x - .5));
  const py = Math.max(0, Math.min(region.height - 1, y - region.y - .5));
  const x0 = Math.floor(px), y0 = Math.floor(py), x1 = Math.min(x0 + 1, region.width - 1), y1 = Math.min(y0 + 1, region.height - 1);
  const u = px - x0, v = py - y0;
  const samples = [4 * (y0 * region.width + x0), 4 * (y0 * region.width + x1),
    4 * (y1 * region.width + x0), 4 * (y1 * region.width + x1)];
  const weights = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
  let alpha = 0, red = 0, green = 0, blue = 0;
  for (let i = 0; i < samples.length; i++) {
    const index = samples[i], amount = input.data[index + 3] * weights[i];
    alpha += amount;
    red += input.data[index] * amount;
    green += input.data[index + 1] * amount;
    blue += input.data[index + 2] * amount;
  }
  output[offset + 3] = alpha;
  output[offset] = alpha ? red / alpha : 0;
  output[offset + 1] = alpha ? green / alpha : 0;
  output[offset + 2] = alpha ? blue / alpha : 0;
}

function rasterizeWrist(input: ImageData, output: ImageData, positions: Float64Array): void {
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2;
    if ([a, b, c].every(j => positions[j] === vertices[j] && positions[j + 1] === vertices[j + 1])) continue;
    const ax = positions[a], ay = positions[a + 1], bx = positions[b], by = positions[b + 1], cx = positions[c], cy = positions[c + 1];
    const area = triangleArea(positions, a, b, c);
    const startX = Math.max(region.x, Math.floor(Math.min(ax, bx, cx)));
    const startY = Math.max(region.y, Math.floor(Math.min(ay, by, cy)));
    const endX = Math.min(region.x + region.width, Math.ceil(Math.max(ax, bx, cx)));
    const endY = Math.min(region.y + region.height, Math.ceil(Math.max(ay, by, cy)));
    for (let y = startY; y < endY; y++) for (let x = startX; x < endX; x++) {
      const dx = x + .5 - ax, dy = y + .5 - ay;
      const u = (dx * (cy - ay) - dy * (cx - ax)) / area;
      const v = ((bx - ax) * dy - (by - ay) * dx) / area;
      if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
      const sx = vertices[a] + u * (vertices[b] - vertices[a]) + v * (vertices[c] - vertices[a]);
      const sy = vertices[a + 1] + u * (vertices[b + 1] - vertices[a + 1]) + v * (vertices[c + 1] - vertices[a + 1]);
      copySample(input, output.data, ((y - region.y) * region.width + x - region.x) * 4, sx, sy);
    }
  }
}

export function createFullBodyUpper(reference: HTMLCanvasElement) {
  const { width, height } = dragonArtworkCrop;
  if (reference.width !== width || reference.height !== height) throw new Error('FULL_BODY_UPPER_REFERENCE_SIZE');
  const input = context(reference).getImageData(region.x, region.y, region.width, region.height);
  return {
    torsoArmsBase: reference,
    wristNeutral: right.wrist,
    renderLocalWrist(degrees = maxWristDegrees) {
      const debug = sampleFullBodyWrist(degrees);
      if (!debug.degrees) return { source: reference, debug };
      if (debug.minAreaRatio <= 0) throw new Error('FULL_BODY_UPPER_WARP_FOLD');
      // Recompose before the lab submits the original-size texture to WebGL2.
      // Inverse sampling keeps the attached sleeve, cuff and hand seam-free.
      const source = canvas(width, height), ctx = context(source);
      ctx.drawImage(reference, 0, 0);
      const patch = ctx.createImageData(region.width, region.height);
      patch.data.set(input.data);
      rasterizeWrist(input, patch, debug.positions);
      ctx.putImageData(patch, region.x, region.y);
      return { source, debug };
    },
    report: {
      model: 'TorsoArms_Base',
      coordinateSpace: 'cropped original 903×1379 source pixels',
      movingRegion: region,
      maxWristDegrees,
      source: 'original pixels only',
      limitation: 'Original adjacent cloth/wing pixels share the local transition. Raising or crossing arms needs hidden anatomy and a separate occlusion pose.',
    },
  };
}
