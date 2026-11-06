import { solveDragonLimb, type DragonJointPoint } from './white-dragon-articulation';
import { createGentleGreeting, type GentleGreetingPose } from './white-dragon-gentle-greeting';
import { whiteDragonHeadOffset } from './white-dragon-head-projection';
import { createWhiteDragonPuppetRenderer } from './white-dragon-puppet-renderer';
import { prepareDragonArtwork } from './white-dragon-renderer';
import { createDragonMesh, dragonArtworkCrop, dragonBlink, fitDragon, poseDragon, sampleDragonEffect } from './white-dragon-rig';

type Point = DragonJointPoint;
type View = { width: number; height: number; deviceScale?: number; secondary?: boolean };
const { width: artWidth, height: artHeight } = dragonArtworkCrop;

// Visible anatomical landmarks in the original artwork's 903 × 1379 crop.
// The existing solver uses lengths measured here rather than in the redrawn atlas.
const arm = { root: [510, 308], joint: [574, 495], end: [652, 576], tip: [713, 640] } as const;
const neck: Point = [438, 244];
const head: Point = [421, 171];
const cuff: Point = [638, 563];
const shoulderArea: Point[] = [[476, 307], [530, 294], [553, 352], [598, 430], [616, 495],
  [644, 528], [666, 559], [666, 594], [636, 600], [586, 561], [553, 509], [528, 447], [489, 390]];
const forearmArea: Point[] = [[586, 480], [612, 494], [632, 526], [659, 551], [666, 582], [645, 604],
  [611, 578], [591, 549], [572, 519]];
const handArea: Point[] = [[637, 561], [655, 559], [676, 569], [700, 589], [718, 611], [745, 651],
  [736, 668], [686, 674], [665, 653], [650, 625], [636, 600], [630, 581]];

function ease(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function segmentDistance(x: number, y: number, a: Point, b: Point): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
}

function regionWeight(x: number, y: number, polygon: readonly Point[], feather: number): number {
  let inside = false, edge = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    if ((a[1] > y) !== (b[1] > y) && x < a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])) inside = !inside;
    edge = Math.min(edge, segmentDistance(x, y, a, b));
  }
  return inside ? 1 : ease(1 - edge / feather);
}

function rotate(point: Point, from: Point, to: Point, angle: number): Point {
  const x = point[0] - from[0], y = point[1] - from[1];
  return [to[0] + Math.cos(angle) * x - Math.sin(angle) * y,
    to[1] + Math.sin(angle) * x + Math.cos(angle) * y];
}

function armPose(pose: GentleGreetingPose) {
  // Stay in the original drawing's low greeting range. A larger lift would
  // expose unpainted shoulder/wing regions underneath the sleeve.
  const upper = pose.shoulder * .13;
  const lower = upper + pose.elbow * .22;
  const authoredElbow = rotate(arm.joint, arm.root, arm.root, upper);
  const target = rotate(arm.end, arm.joint, authoredElbow, lower);
  return { target, solved: solveDragonLimb(arm, { target, bend: 1 })! };
}

function loadOriginal(): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('GENTLE_GREETING_ORIGINAL_UNAVAILABLE'));
    image.src = new URL('/characters/white-dragon.png', document.baseURI).href;
  });
}

/** Developer-only rendering of one original texture through the Puppet renderer. */
export async function createGentleGreetingPreview(canvas: HTMLCanvasElement) {
  const reference = prepareDragonArtwork(await loadOriginal());
  const mesh = createDragonMesh(144, 210);
  const rest = Float32Array.from(mesh.uv, (value, i) => value * (i % 2 ? artHeight : artWidth));
  const positions = rest.slice();
  const weights = new Float32Array(rest.length / 2 * 7);
  for (let i = 0; i < rest.length; i += 2) {
    const x = rest[i], y = rest[i + 1], slot = i / 2 * 7;
    const local = x >= 439 && x <= 770 && y >= 268 && y <= 696;
    const hand = local ? regionWeight(x, y, handArea, 32) : 0;
    const forearm = local ? regionWeight(x, y, forearmArea, 30) * ease((y - 476) / 52) : 0;
    const upper = local ? regionWeight(x, y, shoulderArea, 26) : 0;
    weights[slot] = upper * (1 - forearm) * (1 - hand);
    weights[slot + 1] = forearm * (1 - hand);
    weights[slot + 2] = hand;
    weights[slot + 3] = ease((310 - y) / 65) * ease((x - 233) / 43) * ease((647 - x) / 48);
    weights[slot + 4] = local ? (1 - hand) * ease(1 - segmentDistance(x, y, [587, 548], [606, 650]) / 55) : 0;
    weights[slot + 5] = y > 205 && y < 460 ? ease((y - 205) / 120) * Math.max(
      ease(1 - segmentDistance(x, y, [327, 220], [242, 378]) / 57),
      ease(1 - segmentDistance(x, y, [510, 222], [594, 388]) / 53),
    ) : 0;
    weights[slot + 6] = ease((147 - x) / 100) * ease((y - 1040) / 131) * ease((1306 - y) / 68);
  }
  const placement = [{ part: 'original-portrait', positions }];
  const renderer = createWhiteDragonPuppetRenderer(canvas, [{ id: 'original-portrait', source: reference,
    sourceWidth: artWidth, sourceHeight: artHeight, vertices: rest, uv: mesh.uv, indices: mesh.indices, face: true }],
  { stableEyeSampling: true });
  let controller = createGentleGreeting();

  function draw(seconds: number, view: View, baseline?: { gesture: boolean; cancelAt?: number }) {
    const start = performance.now();
    const layout = fitDragon(view.width, view.height, artWidth, artHeight, true);
    if (!layout || renderer.lost) throw new Error('GENTLE_GREETING_RENDER_UNAVAILABLE');
    const pose = controller.sample(seconds);
    const { target, solved } = armPose(pose);
    const [headX, headY] = whiteDragonHeadOffset(pose.yaw, pose.pitch);
    const rollCos = Math.cos(pose.roll) - 1, rollSin = Math.sin(pose.roll);
    const upperCos = Math.cos(solved.upperRotation), upperSin = Math.sin(solved.upperRotation);
    const lowerCos = Math.cos(solved.lowerRotation), lowerSin = Math.sin(solved.lowerRotation);
    const palmAngle = solved.lowerRotation + pose.palm * .65;
    const palmCos = Math.cos(palmAngle), palmSin = Math.sin(palmAngle);
    const secondary = view.secondary === false ? 0 : 1;
    const active = Object.values(pose).some(value => value !== 0);
    const baselineEffect = baseline?.gesture && (baseline.cancelAt === undefined || seconds < baseline.cancelAt)
      ? sampleDragonEffect({ gesture: 'wave', emotion: 'warm' }, seconds, 1) : null;
    if (baseline) {
      poseDragon(mesh, { angleX: 0, angleY: 0, angleZ: 0, bodyX: 0, eyeX: 0, eyeY: 0,
        breath: seconds > 0 ? .23 + .15 * Math.sin(seconds * Math.PI * 2 / 4.8) : 0 },
      seconds, seconds > 0 ? 1 : 0, baselineEffect);
    }
    let maxDisplacement = 0, minAreaRatio = 1;
    if (!active && !baseline) positions.set(rest);
    else for (let i = 0; i < rest.length; i += 2) {
      const x = rest[i], y = rest[i + 1], slot = i / 2 * 7;
      if (baseline) {
        positions[i] = mesh.positions[i] * artWidth;
        positions[i + 1] = mesh.positions[i + 1] * artHeight;
      } else {
        const a = weights[slot], b = weights[slot + 1], c = weights[slot + 2], h = weights[slot + 3];
        const uX = x - arm.root[0], uY = y - arm.root[1];
        const lX = x - arm.joint[0], lY = y - arm.joint[1];
        const pX = x - arm.end[0], pY = y - arm.end[1];
        const hX = x - neck[0], hY = y - neck[1];
        const sleeve = secondary * weights[slot + 4] * pose.sleeve;
        const hair = secondary * weights[slot + 5] * pose.hair;
        const tail = secondary * weights[slot + 6] * pose.tail;
        positions[i] = x + a * ((upperCos - 1) * uX - upperSin * uY)
          + b * (solved.joint[0] + lowerCos * lX - lowerSin * lY - x)
          + c * (solved.end[0] + palmCos * pX - palmSin * pY - x)
          + h * (headX + rollCos * hX - rollSin * hY) + sleeve * 63 + hair * 55 + tail * 12;
        positions[i + 1] = y + a * (upperSin * uX + (upperCos - 1) * uY)
          + b * (solved.joint[1] + lowerSin * lX + lowerCos * lY - y)
          + c * (solved.end[1] + palmSin * pX + palmCos * pY - y)
          + h * (headY + rollSin * hX + rollCos * hY) + sleeve * 27 + hair * 14;
      }
      maxDisplacement = Math.max(maxDisplacement, Math.hypot(positions[i] - x, positions[i + 1] - y));
    }
    if (active || baseline) for (let i = 0; i < mesh.indices.length; i += 3) {
      const a = mesh.indices[i] * 2, b = mesh.indices[i + 1] * 2, c = mesh.indices[i + 2] * 2;
      const area = (p: Float32Array) => (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[a]);
      minAreaRatio = Math.min(minAreaRatio, area(positions) / area(rest));
    }
    const renderStart = performance.now();
    const blink = baseline ? dragonBlink(seconds) : 0;
    renderer.draw(placement, { ...view, layout, face: {
      eyeX: baseline ? (baselineEffect?.eyeX ?? 0) : pose.gazeX,
      eyeY: baseline ? (baselineEffect?.eyeY ?? 0) : pose.gazeY,
      leftBlink: Math.max(blink, baselineEffect?.leftLid ?? 0),
      rightBlink: Math.max(blink, baselineEffect?.rightLid ?? 0),
      blush: baselineEffect?.blush ?? 0, mouth: 0,
    } });
    const renderEnd = performance.now();
    const css = (p: Point): Point => [layout.left + p[0] * layout.width / artWidth, layout.top + p[1] * layout.height / artHeight];
    const headAt = rotate(head, neck, [neck[0] + headX, neck[1] + headY], pose.roll);
    return { pose, layout, metrics: { minAreaRatio, maxDisplacement },
      timings: { poseMs: renderStart - start, renderSubmitMs: renderEnd - renderStart },
      debug: { shoulder: css(arm.root), elbow: css(solved.joint), wrist: css(solved.end), wristTarget: css(target),
        cuff: css(rotate(cuff, arm.joint, solved.joint, solved.lowerRotation)), head: css(headAt), neck: css(neck),
        gazeTarget: css([headAt[0] + pose.gazeX * 120, headAt[1] + pose.gazeY * 68]) } };
  }

  return { reference, start: (seconds: number, direction?: -1 | 0 | 1) => controller.start(seconds, direction),
    cancel: (seconds: number) => controller.cancel(seconds), reset: () => { controller = createGentleGreeting(); },
    draw: (seconds: number, view: View) => draw(seconds, view),
    drawBaseline: (seconds: number, view: View, baseline: { gesture: boolean; cancelAt?: number }) => draw(seconds, view, baseline),
    dispose: () => renderer.dispose() };
}
