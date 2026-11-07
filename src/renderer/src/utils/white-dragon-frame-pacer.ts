/** Keeps rendering on a deadline grid while animation and audio retain their
 * own clocks. A late callback can draw once and never queues missed frames. */
export function createWhiteDragonFramePacer() {
  let last: number | undefined, due: number | undefined, period = 0;
  return (now: number, fps: 30 | 60): boolean => {
    if (!Number.isFinite(now) || (last !== undefined && now <= last)) return false;
    const nextPeriod = 1000 / fps;
    const slack = 1.5;
    if (due === undefined || period !== nextPeriod) {
      period = nextPeriod;
      due = last === undefined ? now : last + period;
    }
    if (now + slack < due) return false;
    due = now + slack >= due + period ? now + period : due + period;
    last = now;
    return true;
  };
}
