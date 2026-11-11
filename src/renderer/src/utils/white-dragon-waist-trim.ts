import type { Point } from './white-dragon-arm-torso-art';

export const waistTrimMeshColumns = Array.from({ length: 47 }, (_, i) => 352 + i * 4);
export const waistTrimMeshRows = Array.from({ length: 34 }, (_, i) => 504 + i * 4);

export type WaistTrimState = { sway: number; angles: readonly [number, number, number] };
export const stillWaistTrim: WaistTrimState = { sway: 0, angles: [0, 0, 0] };
const unit = (x: number) => Math.min(1, Math.max(0, x));
const limit = (x: number, magnitude: number) => Math.max(-magnitude, Math.min(magnitude, x));
const smooth = (x: number) => { const t = unit(x); return t * t * (3 - 2 * t); };

const dt = 1 / 120;
const springs = [
  { frequency: 11, damping: .84, drive: .36, limit: 1.45 },
  { frequency: 9.5, damping: .64, drive: .060, limit: .13 },
  { frequency: 8.1, damping: .60, drive: .057, limit: .14 },
  { frequency: 10.2, damping: .70, drive: .045, limit: .09 },
] as const;

/** One local clock for the four metal responses. Anchor motion supplies the
 * acceleration; a late RAF or another display cadence cannot alter the solve. */
export function createWaistTrimMotion() {
  const positions = springs.map(() => 0), velocities = springs.map(() => 0);
  let tick = 0, last = 0, speed = 0;
  return {
    advance(seconds: number, waistX: (seconds: number) => number): WaistTrimState {
      const to = Math.max(tick, Math.floor(seconds / dt + 1e-7));
      if (!tick) last = waistX(0);
      while (tick < to) {
        const x = waistX(++tick * dt);
        const nextSpeed = (x - last) / dt;
        const acceleration = limit((nextSpeed - speed) / dt, 440);
        last = x; speed = nextSpeed;
        for (const [i, spring] of springs.entries()) {
          const { frequency, damping, drive } = spring;
          velocities[i] += (-acceleration * drive - frequency ** 2 * positions[i]
            - 2 * damping * frequency * velocities[i]) * dt;
          const next = positions[i] + velocities[i] * dt;
          positions[i] = limit(next, spring.limit);
          if (next !== positions[i]) velocities[i] = 0;
        }
      }
      return { sway: positions[0], angles: [positions[1], positions[2], positions[3]] };
    },
  };
}

// Centres traced from the cropped original. The middle mounts are covered by
// the corset fitting and the long diamond pendant from the right rosette.
const chainRuns: readonly (readonly Point[])[] = [
  [[365, 516], [374, 525], [385, 534], [397, 542], [410, 548], [422, 553], [431, 555.5]],
  [[431, 555.5], [444, 560], [456, 563], [468, 565.5], [480, 567.5], [490, 568], [499, 567.5]],
  [[499, 567.5], [507, 567.8], [515, 566.2], [523, 565.8], [529, 562]],
];
const arcLength = (points: readonly Point[]) => points.slice(1).reduce((length, point, i) =>
  length + Math.hypot(point[0] - points[i][0], point[1] - points[i][1]), 0);
const restLengths = chainRuns.map(arcLength);

export function solveWaistTrim(state: WaistTrimState) {
  const runs = chainRuns.map((points, index) => {
    const [x0, y0] = points[0], [x1, y1] = points[points.length - 1];
    const map = (scale: number, sway: number): Point[] => points.map(([x, y]) => {
      const t = (x - x0) / (x1 - x0), chord = y0 + (y1 - y0) * t;
      return [x, chord + (y - chord) * scale + sway * Math.sin(2 * Math.PI * t) * Math.sin(Math.PI * t)];
    });
    let sway = limit(state.sway, 1.45) * [1, .65, .29][index];
    if (Math.abs(sway) < 1e-7) return points;
    const length = restLengths[index];
    // Leave the fixed mounts in place when a short segment has little slack.
    for (let pass = 0; pass < 8 && (arcLength(map(.5, sway)) > length || arcLength(map(1.5, sway)) < length); pass++) sway *= .5;
    if (arcLength(map(.5, sway)) > length || arcLength(map(1.5, sway)) < length) return points;
    let lo = .5, hi = 1.5;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (arcLength(map(mid, sway)) < length) lo = mid;
      else hi = mid;
    }
    return map((lo + hi) / 2, sway);
  });
  function chainAt(x: number): { y: number; offset: number } {
    for (let run = 0; run < chainRuns.length; run++) {
      const rest = chainRuns[run];
      for (let i = 1; i < rest.length; i++) {
        const a = rest[i - 1], b = rest[i];
        if (x < a[0] || x > b[0]) continue;
        const t = (x - a[0]) / (b[0] - a[0]);
        const y = a[1] + (b[1] - a[1]) * t;
        const shifted = runs[run][i - 1][1] + (runs[run][i][1] - runs[run][i - 1][1]) * t;
        return { y, offset: shifted - y };
      }
    }
    return { y: 0, offset: 0 };
  }
  const tassels = [
    { x: 431.4, y: 574, foot: 614, half: 7.2 },
    { x: 475.1, y: 579, foot: 619, half: 7.7 },
    { x: 525, y: 575, foot: 616, half: 7 },
  ].map((tassel, i) => ({ ...tassel, offset: chainAt(tassel.x).offset,
    sin: Math.sin(state.angles[i]), cos: Math.cos(state.angles[i]) }));
  return {
    lengths: runs.map(arcLength),
    restLengths,
    mounts: runs.map(run => [run[0], run[run.length - 1]]),
    chainOffsetAt: (x: number) => chainAt(x).offset,
    deform(point: Point): Point {
      const [x, y] = point;
      if (x <= 352 || x >= 536 || y <= 504 || y >= 636) return point;
      const chain = chainAt(x);
      const chainOffset = chain.offset * smooth((12 - Math.abs(y - chain.y)) / 7);
      let dx = 0, dy = chainOffset;
      for (const tassel of tassels) {
        const localX = x - tassel.x, localY = y - tassel.y;
        const weight = smooth((tassel.half + 7 - Math.abs(localX)) / 7)
          * smooth((localY + 3) / 5) * smooth((tassel.foot + 11 - y) / 11)
          * smooth((536 - x) / 5);
        dx += weight * (tassel.cos * localX - tassel.sin * localY - localX);
        dy += weight * (tassel.sin * localX + tassel.cos * localY - localY + tassel.offset - chainOffset);
      }
      return [x + dx, y + dy];
    },
  };
}
