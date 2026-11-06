import type { DragonJointPoint as Point } from './white-dragon-articulation';

type Transform = (point: Point) => Point;

// Coordinates of the painted ankle band and the two pendants in the original
// white-dragon crop. The gap between the pendants is transparent below y=1138.
const pendantPivots = [[369, 1136], [385, 1136]] as const satisfies readonly Point[];
export const bodyAnkletMesh = {
  columns: [352, 359, 369, 374, 378, 385, 393, 402, 411, 417],
  rows: [1110, 1120, 1125, 1131, 1136, 1140, 1145, 1155, 1162, 1176, 1192, 1206, 1216],
} as const;

function smooth(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

/** Keep the band on the skin and both pendants hanging from their own loops.
 * The swing is a deterministic gravity-biased pose, sampled without history. */
export function mountBodyAnklet(skinTransform: Transform): Transform {
  const hang = pendantPivots.map(([x, y]) => {
    const [px, py] = skinTransform([x, y]), [dx, dy] = skinTransform([x, y + 8]);
    const tilt = Math.atan2(px - dx, dy - py) / 3;
    const cos = Math.cos(tilt), sin = Math.sin(tilt);
    return ([u, v]: Point): Point => [px + (u - x) * cos - (v - y) * sin, py + (u - x) * sin + (v - y) * cos];
  });
  return point => {
    const [x, y] = point, bound = skinTransform(point);
    const hanging = smooth((y - 1136) / 19);
    if (!hanging) return bound;
    const across = smooth((x - 374) / 4);
    const a = hang[0](point), b = hang[1](point);
    const xHang = a[0] + (b[0] - a[0]) * across;
    const yHang = a[1] + (b[1] - a[1]) * across;
    return [bound[0] + (xHang - bound[0]) * hanging, bound[1] + (yHang - bound[1]) * hanging];
  };
}
