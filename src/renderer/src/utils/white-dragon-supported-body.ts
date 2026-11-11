import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';

type Pose = Partial<WhiteDragonPerformancePose>;
const unit = (v = 0) => Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
const smooth = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Inverse placement of the drawn upper body in original-art pixels.
 * The neckline, chest and waist share ONE rigid transform. A turn must not
 * squeeze only the bust while leaving the shoulders at the front-view width.
 * Below the pelvis the independent stance drawing takes over, before shoes.
 */
export function whiteDragonSupportedBodySource(x: number, y: number, pose: Pose): readonly [number, number] {
  const weight = 1 - smooth(555, 740, y);
  if (!weight) return [x, y];
  const dx = 24 * unit(pose.hipShift) + 8 * unit(pose.turn);
  const dy = 4 * Math.abs(unit(pose.hipShift))
    + 9 * Math.max(0, unit(pose.nearKnee), unit(pose.farKnee))
    + 8 * unit(pose.spineFlex ?? pose.bow) - 2 * unit(pose.breath);
  // Canvas Y points down. A positive lean uses a positive clockwise angle
  // so the shoulders travel toward the support shift instead of cancelling it.
  const angle = .085 * unit(pose.lean) + .014 * unit(pose.turn);
  const c = Math.cos(angle), s = Math.sin(angle);
  const px = x - 414 - dx, py = y - 555 - dy;
  const u = 414 + c * px + s * py;
  const v = 555 - s * px + c * py;
  return [x + (u - x) * weight, y + (v - y) * weight];
}
