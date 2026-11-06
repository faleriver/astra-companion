export type WhiteDragonRetakeAction = 'knee' | 'arm' | 'greeting';
type Listener = (action: WhiteDragonRetakeAction) => void;
const listeners = new Set<Listener>();

export const whiteDragonRetakeActions = {
  subscribe(listener: Listener) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  play(action: WhiteDragonRetakeAction): void {
    if (action === 'knee' || action === 'arm' || action === 'greeting') listeners.forEach(listener => listener(action));
  },
};

export const whiteDragonRetakeDuration = 2.4;
export const whiteDragonRetakeReturnDuration = .65;
type Sample = { amount: number; velocity: number };
const clamp = (value: number) => Math.max(0, Math.min(1, value));

/** Same time envelope as the isolated 30/60 Hz evidence. */
export function sampleWhiteDragonRetakeAction(seconds: number): Sample {
  if (!Number.isFinite(seconds)) return { amount: 0, velocity: 0 };
  const half = whiteDragonRetakeDuration / 2;
  const reach = half - .1;
  const t = clamp((Math.min(seconds, whiteDragonRetakeDuration - seconds) - .1) / reach);
  return {
    amount: t * t * t * (10 + t * (-15 + 6 * t)),
    velocity: (seconds <= half ? 1 : -1) * 30 * t * t * (1 - t) * (1 - t) / reach,
  };
}

/** Keep the current rendered amount and its direction when an action is stopped. */
export function sampleWhiteDragonRetakeReturn(from: Sample, seconds: number): number {
  const t = clamp(seconds / whiteDragonRetakeReturnDuration);
  const t2 = t * t, t3 = t2 * t;
  return clamp((2 * t3 - 3 * t2 + 1) * from.amount + (t3 - 2 * t2 + t) * whiteDragonRetakeReturnDuration * from.velocity);
}
