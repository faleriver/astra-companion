import { canvas, context, type Rect } from './white-dragon-arm-torso-assets';
import type { DragonJointPoint as Point } from './white-dragon-articulation';
import type { CoordinatedLegPose } from './white-dragon-coordinated-leg';

// Bind-pixel stations for the authored knee shape. Values are signed offsets
// of the outside and inside edges in the posed calf's lateral direction.
export const retakeKneeOutline = [
  [774, 0, 0], [800, -.9, .2], [823, -2.6, .8], [843, -3.7, -.6],
  [861, -3.1, -1.8], [880, -1.7, -2.3], [902, -.5, -1.25],
  [926, .55, -.4], [954, .25, -.7], [972, .15, -1.3],
  [986, -1, 1.55], [1000, -.45, .75], [1014, 0, 0],
] as const;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Read the knee's local forward motion, in original-pixel 3D scale. This
 * weight is independent of the playback rate and returns zero at rest. */
export function retakeKneeWeight(pose: Pick<CoordinatedLegPose, 'kneeForwardPx'>): number {
  return smooth((pose.kneeForwardPx - 1.5) / 18);
}

/** Apply the drawn contour after ordinary skinning. The original knee
 * center, hip and ankle never receive a corrective offset. */
export function correctRetakeKnee(point: Point, skinned: Point, knee: Point, ankle: Point, weight: number): Point {
  const [x, y] = point;
  const row = retakeKneeOutline.findIndex(entry => entry[0] > y);
  if (!weight || row < 1) return skinned;
  const a = retakeKneeOutline[row - 1], b = retakeKneeOutline[row];
  const edge = x < 374 ? 1 : 2;
  const strength = smooth(Math.abs(x - 374) / 29) * weight;
  const offset = mix(a[edge], b[edge], smooth((y - a[0]) / (b[0] - a[0]))) * strength;
  const dx = ankle[0] - knee[0], dy = ankle[1] - knee[1], length = Math.hypot(dx, dy);
  return [skinned[0] + dy * offset / length, skinned[1] - dx * offset / length];
}

function croppedPaint(rect: Rect, mask: HTMLCanvasElement,
  paint: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const [x, y, width, height] = rect, result = canvas(width, height), ctx = context(result);
  ctx.save();
  ctx.translate(-x, -y);
  paint(ctx);
  ctx.restore();
  const coverage = canvas(width, height), coverageContext = context(coverage);
  const pixels = context(mask).getImageData(0, 0, width, height);
  // New paint colors the opaque material. Repeated antialiased edge alpha
  // would darken a second time when drawn over the original layer.
  for (let i = 3; i < pixels.data.length; i += 4) pixels.data[i] = 255 * smooth((pixels.data[i] - 224) / 31);
  coverageContext.putImageData(pixels, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(coverage, 0, 0);
  return result;
}

/** Repaint the kneecap as a convex volume with a narrow compression on
 * the rear side. The brush fades into existing thigh/calf paint, away from
 * the metalwork and the translucent outside edge. */
export function paintRetakeKnee(rect: Rect, mask: HTMLCanvasElement): HTMLCanvasElement {
  return croppedPaint(rect, mask, ctx => {
    const light = ctx.createLinearGradient(343, 851, 410, 856);
    light.addColorStop(0, '#d7abb8');
    light.addColorStop(.24, '#f1cdd0');
    light.addColorStop(.50, '#fae6e4');
    light.addColorStop(.68, '#f5d9d9');
    light.addColorStop(.87, '#e3b9c3');
    light.addColorStop(1, '#c79bae');
    ctx.fillStyle = light;
    ctx.fillRect(336, 775, 83, 178);

    const round = ctx.createRadialGradient(372, 837, 2, 372, 846, 37);
    round.addColorStop(0, 'rgba(255,246,241,.67)');
    round.addColorStop(.46, 'rgba(255,240,235,.36)');
    round.addColorStop(1, 'rgba(255,233,230,0)');
    ctx.fillStyle = round;
    ctx.fillRect(336, 793, 78, 100);

    const crease = ctx.createLinearGradient(380, 864, 408, 875);
    crease.addColorStop(0, 'rgba(139,76,104,0)');
    crease.addColorStop(.65, 'rgba(163,100,127,.18)');
    crease.addColorStop(1, 'rgba(150,99,124,.29)');
    ctx.fillStyle = crease;
    ctx.beginPath();
    ctx.moveTo(408, 844);
    ctx.bezierCurveTo(396, 858, 389, 868, 386, 888);
    ctx.bezierCurveTo(394, 880, 400, 874, 408, 874);
    ctx.closePath();
    ctx.fill();

    const feather = ctx.createLinearGradient(0, 775, 0, 953);
    feather.addColorStop(0, 'transparent');
    feather.addColorStop(.25, 'rgba(255,255,255,.88)');
    feather.addColorStop(.65, 'rgba(255,255,255,.87)');
    feather.addColorStop(1, 'transparent');
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = feather;
    ctx.fillRect(336, 775, 83, 178);
  });
}

/** A short contact crease and long, tapered adjacent pleats. Their source
 * pixels share the lining grid, so the paint travels with the fabric. */
export function paintRetakeLining(rect: Rect, mask: HTMLCanvasElement): HTMLCanvasElement {
  return croppedPaint(rect, mask, ctx => {
    const pleat = ctx.createLinearGradient(321, 0, 402, 0);
    pleat.addColorStop(0, 'rgba(77,64,107,0)');
    pleat.addColorStop(.29, 'rgba(99,82,132,.22)');
    pleat.addColorStop(.52, 'rgba(223,210,240,.22)');
    pleat.addColorStop(.71, 'rgba(101,87,137,.17)');
    pleat.addColorStop(1, 'rgba(112,92,146,0)');
    ctx.fillStyle = pleat;
    ctx.beginPath();
    ctx.moveTo(326, 715);
    ctx.bezierCurveTo(326, 790, 345, 840, 351, 908);
    ctx.bezierCurveTo(358, 976, 360, 1055, 379, 1130);
    ctx.bezierCurveTo(387, 1053, 373, 967, 378, 896);
    ctx.bezierCurveTo(379, 825, 355, 780, 326, 715);
    ctx.fill();

    const contact = ctx.createRadialGradient(354, 855, 0, 354, 855, 59);
    contact.addColorStop(0, 'rgba(89,71,118,.35)');
    contact.addColorStop(1, 'rgba(89,71,118,0)');
    ctx.fillStyle = contact;
    ctx.beginPath();
    ctx.moveTo(341, 790);
    ctx.bezierCurveTo(345, 819, 343, 850, 341, 881);
    ctx.bezierCurveTo(344, 907, 356, 919, 369, 931);
    ctx.bezierCurveTo(359, 891, 373, 862, 357, 823);
    ctx.closePath();
    ctx.fill();
  });
}
