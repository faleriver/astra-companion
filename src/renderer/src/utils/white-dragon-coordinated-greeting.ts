export const whiteDragonCoordinatedGreetingDuration = 3.8;

export const whiteDragonCoordinatedGreetingKeys = [
  { id: 'K0', beat: 'original', seconds: 0, leg: 0, arm: 0 },
  { id: 'K1', beat: 'attention-weight-shift', seconds: .6, leg: .30, arm: 0 },
  { id: 'K2', beat: 'knee-flexion', seconds: 1.2, leg: 1, arm: .12 },
  { id: 'K3', beat: 'low-greeting', seconds: 1.8, leg: .64, arm: 1 },
  { id: 'K4', beat: 'recovery', seconds: 2.8, leg: .08, arm: .15 },
  { id: 'K5', beat: 'settled-original', seconds: whiteDragonCoordinatedGreetingDuration, leg: 0, arm: 0 },
] as const;

// The eyes notice first, then ease back to the source drawing on the last beat.
const gazeKeys = [
  { seconds: 0, eyeX: 0, eyeY: 0, blush: 0 },
  { seconds: .24, eyeX: .28, eyeY: .08, blush: 0 },
  { seconds: .6, eyeX: .20, eyeY: .06, blush: .06 },
  { seconds: 1.2, eyeX: .12, eyeY: .02, blush: .13 },
  { seconds: 1.8, eyeX: .16, eyeY: .04, blush: .20 },
  { seconds: 2.8, eyeX: .05, eyeY: .01, blush: .08 },
  { seconds: whiteDragonCoordinatedGreetingDuration, eyeX: 0, eyeY: 0, blush: 0 },
] as const;

type CurvePoint<K extends string> = { seconds: number } & Readonly<Record<K, number>>;

// Same monotone Hermite slopes as the character rig. Movement carries through
// intermediate keys, while endpoints and reversals have zero velocity.
function velocity<K extends string>(frames: readonly CurvePoint<K>[], index: number, axis: K): number {
  if (index === 0 || index === frames.length - 1) return 0;
  const previous = frames[index - 1];
  const current = frames[index];
  const next = frames[index + 1];
  const before = current.seconds - previous.seconds;
  const after = next.seconds - current.seconds;
  const arriving = (current[axis] - previous[axis]) / before;
  const leaving = (next[axis] - current[axis]) / after;
  if (arriving * leaving <= 0) return 0;
  const arrivingWeight = 2 * after + before;
  const leavingWeight = after + 2 * before;
  return (arrivingWeight + leavingWeight) / (arrivingWeight / arriving + leavingWeight / leaving);
}

function sampleCurve<K extends string>(frames: readonly CurvePoint<K>[], seconds: number, axis: K): number {
  const nextIndex = frames.findIndex(frame => frame.seconds > seconds);
  if (nextIndex < 0) return frames[frames.length - 1][axis];
  if (nextIndex === 0) return frames[0][axis];
  const previous = frames[nextIndex - 1];
  const next = frames[nextIndex];
  const duration = next.seconds - previous.seconds;
  const t = (seconds - previous.seconds) / duration;
  const blend = t * t * (3 - 2 * t);
  const from = velocity(frames, nextIndex - 1, axis) * duration;
  const to = velocity(frames, nextIndex, axis) * duration;
  return previous[axis] + (next[axis] - previous[axis]) * blend + t * (1 - t) * ((1 - t) * from - t * to);
}

export interface WhiteDragonCoordinatedGreetingSample {
  leg: number;
  arm: number;
  face: { eyeX: number; eyeY: number; blush: number };
}

/** Review-only authored targets. Secondary dynamics and attachment solve belong to the renderer. */
export function sampleWhiteDragonCoordinatedGreeting(seconds: number): WhiteDragonCoordinatedGreetingSample {
  const time = Number.isFinite(seconds) ? seconds : 0;
  return {
    leg: sampleCurve(whiteDragonCoordinatedGreetingKeys, time, 'leg'),
    arm: sampleCurve(whiteDragonCoordinatedGreetingKeys, time, 'arm'),
    face: {
      eyeX: sampleCurve(gazeKeys, time, 'eyeX'),
      eyeY: sampleCurve(gazeKeys, time, 'eyeY'),
      blush: sampleCurve(gazeKeys, time, 'blush'),
    },
  };
}

/** Each capture clock independently evaluates its own integer frame timestamps. */
export function sampleWhiteDragonCoordinatedGreetingFrame(frame: number, hz: 30 | 60): WhiteDragonCoordinatedGreetingSample {
  if (!Number.isSafeInteger(frame) || (hz !== 30 && hz !== 60)) {
    throw new RangeError('Invalid coordinated greeting capture frame or rate');
  }
  return sampleWhiteDragonCoordinatedGreeting(frame / hz);
}
