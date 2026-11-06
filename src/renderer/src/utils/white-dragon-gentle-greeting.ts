/** Gaze uses the face shader's unitless coordinates. Angles are clockwise in the image. */
export interface GentleGreetingPose {
  gazeX: number;
  gazeY: number;
  yaw: number;
  pitch: number;
  roll: number;
  shoulder: number;
  elbow: number;
  palm: number;
  sleeve: number;
  hair: number;
  tail: number;
}

export const gentleGreetingDuration = 3;
// Leave the final displayed frame neutral at both 30 and 60 FPS.
const greetingSettleTime = gentleGreetingDuration - .05;

type Direction = -1 | 0 | 1;
type Keyframe = readonly [seconds: number, value: number];
interface ChannelState { value: number; velocity: number }

const primaryTracks = {
  gazeX: { keys: [[.02, 0], [.26, .62], [.43, .54], [2.43, .54], [2.87, 0]], directional: true, rate: 15 },
  gazeY: { keys: [[.02, 0], [.24, .085], [.43, .045], [2.43, .045], [2.87, 0]], directional: false, rate: 15 },
  yaw: { keys: [[.12, 0], [.48, .071], [.64, .061], [2.24, .061], [2.73, 0]], directional: true, rate: 12 },
  pitch: { keys: [[.14, 0], [.53, -.030], [.72, -.021], [2.26, -.021], [2.74, 0]], directional: false, rate: 12 },
  roll: { keys: [[.29, 0], [.67, -.024], [1.62, -.018], [2.37, 0]], directional: true, rate: 11 },
  shoulder: { keys: [[.31, 0], [.57, -.039], [.89, -.074], [1.56, -.069], [1.73, -.063], [2.32, 0]], directional: false, rate: 10 },
  elbow: { keys: [[.43, 0], [.64, -.040], [.93, -.125], [1.57, -.120], [1.66, -.113], [2.27, 0]], directional: false, rate: 11 },
  // Lift the wrist to its starting angle, then make two softer waves before lowering it.
  palm: { keys: [[.52, 0], [.82, -.025], [.90, -.025], [1.00, -.095], [1.15, .119], [1.31, -.106], [1.46, .102], [1.65, -.025], [1.80, 0]], directional: false, rate: 16 },
} satisfies Record<string, { keys: Keyframe[]; directional: boolean; rate: number }>;

const secondaryRates = { sleeve: 18, hair: 10, tail: 8 };
type PrimaryChannel = keyof typeof primaryTracks;
type SecondaryChannel = keyof typeof secondaryRates;
type PrimaryState = Record<PrimaryChannel, ChannelState>;
type SecondaryState = Record<SecondaryChannel, ChannelState>;
type PoseState = PrimaryState & SecondaryState;
const primaryChannels = Object.keys(primaryTracks) as PrimaryChannel[];
const secondaryChannels = Object.keys(secondaryRates) as SecondaryChannel[];
const neutral = { value: 0, velocity: 0 };
const neutralState: PoseState = {
  gazeX: neutral, gazeY: neutral, yaw: neutral, pitch: neutral, roll: neutral,
  shoulder: neutral, elbow: neutral, palm: neutral, sleeve: neutral, hair: neutral, tail: neutral,
};

const recoveryDuration = .9;
const secondaryStep = 1 / 120;

/** Quintic ease with its analytical derivative in units per second. */
function ease(seconds: number, from: number, to: number): ChannelState {
  const fraction = Math.max(0, Math.min(1, (seconds - from) / (to - from)));
  return {
    value: fraction ** 3 * (10 + fraction * (6 * fraction - 15)),
    velocity: 30 * fraction ** 2 * (1 - fraction) ** 2 / (to - from),
  };
}

function sampleTrack(seconds: number, keys: readonly Keyframe[]): ChannelState {
  if (seconds <= keys[0][0] || seconds >= keys[keys.length - 1][0]) return neutral;
  for (let index = 1; index < keys.length; index++) {
    const [end, last] = keys[index];
    if (seconds <= end) {
      const [start, first] = keys[index - 1];
      const blend = ease(seconds, start, end);
      return { value: first + (last - first) * blend.value, velocity: (last - first) * blend.velocity };
    }
  }
  return neutral;
}

function sampleAuthoredChannel(name: PrimaryChannel, age: number, direction: Direction): ChannelState {
  const track = primaryTracks[name];
  const sign = track.directional ? direction : 1;
  const state = sampleTrack(age, track.keys);
  if (sign === 0 || state === neutral) return neutral;
  return { value: state.value * sign, velocity: state.velocity * sign };
}

/** Authored targets for a seekable timeline. A zero direction keeps the gaze centered. */
export function sampleDragonGreeting(age: number, direction: Direction = 1): Pick<GentleGreetingPose, PrimaryChannel> {
  const target = {} as Pick<GentleGreetingPose, PrimaryChannel>;
  const inClip = Number.isFinite(age) && age > 0 && age < gentleGreetingDuration;
  for (const name of primaryChannels) {
    target[name] = inClip ? sampleAuthoredChannel(name, age, direction).value : 0;
  }
  return target;
}

/** The puppet motion's critically damped solution, evaluated over a constant target. */
function spring(state: ChannelState, target: number, seconds: number, rate: number): ChannelState {
  const difference = state.value - target;
  const carry = state.velocity + rate * difference;
  const decay = Math.exp(-rate * seconds);
  return {
    value: target + (difference + carry * seconds) * decay,
    velocity: (state.velocity - rate * carry * seconds) * decay,
  };
}

function fade(state: ChannelState, blend: ChannelState): ChannelState {
  return {
    value: state.value * (1 - blend.value),
    velocity: state.velocity * (1 - blend.value) - state.value * blend.velocity,
  };
}

function blendChannels(from: ChannelState, to: ChannelState, blend: ChannelState): ChannelState {
  return {
    value: from.value + (to.value - from.value) * blend.value,
    velocity: from.velocity + (to.velocity - from.velocity) * blend.value
      + (to.value - from.value) * blend.velocity,
  };
}

interface Segment {
  startedAt: number;
  duration: number;
  direction: Direction | null;
  initial: PoseState;
  secondary: SecondaryFrame[];
}

interface SecondaryFrame {
  state: SecondaryState;
  targets: Record<SecondaryChannel, number>;
}

function samplePrimary(segment: Segment, seconds: number): PrimaryState {
  const result = {} as PrimaryState;
  const release = ease(seconds, .62, recoveryDuration);
  for (const name of primaryChannels) {
    const track = primaryTracks[name];
    const authored = segment.direction === null ? neutral : sampleAuthoredChannel(name, seconds, segment.direction);
    const initial = segment.initial[name];
    if (segment.direction !== null && (name === 'shoulder' || name === 'elbow') && initial.value < -.025) {
      // On a repeat cue, keep a raised arm in the gesture as the next lift takes over.
      const held = spring(initial, initial.value, seconds, track.rate);
      result[name] = blendChannels(held, authored, ease(seconds, .50, .95));
      continue;
    }
    // A limb already returning to rest keeps moving toward it without crossing the rest angle.
    const returnRate = initial.value === 0 ? 0 : -initial.velocity / initial.value;
    const rate = Number.isFinite(returnRate) ? Math.max(track.rate, returnRate) : track.rate;
    const carried = seconds < recoveryDuration ? fade(spring(initial, 0, seconds, rate), release) : neutral;
    result[name] = {
      value: authored.value + carried.value,
      velocity: authored.velocity + carried.velocity,
    };
  }
  return result;
}

function advanceSecondary(frame: SecondaryFrame, seconds: number): SecondaryState {
  const result = {} as SecondaryState;
  for (const name of secondaryChannels) {
    result[name] = spring(frame.state[name], frame.targets[name], seconds, secondaryRates[name]);
  }
  return result;
}

function buildSegment(startedAt: number, direction: Direction | null, initial: PoseState): Segment {
  const duration = direction === null ? recoveryDuration : greetingSettleTime;
  const segment: Segment = { startedAt, duration, direction, initial, secondary: [] };
  let state: SecondaryState = { sleeve: initial.sleeve, hair: initial.hair, tail: initial.tail };
  // Fix the spring integration grid to action time so sampling cadence cannot change the result.
  const stepCount = Math.round(duration / secondaryStep);
  for (let index = 0; index < stepCount; index++) {
    const driver = samplePrimary(segment, index * secondaryStep);
    const frame = { state, targets: {
      sleeve: -.075 * driver.palm.velocity - .055 * driver.elbow.velocity - .035 * driver.shoulder.velocity,
      hair: -.20 * driver.yaw.velocity - .16 * driver.roll.velocity - .13 * driver.pitch.velocity,
      tail: -.24 * driver.roll.velocity - .09 * driver.shoulder.velocity,
    } };
    segment.secondary.push(frame);
    state = advanceSecondary(frame, secondaryStep);
  }
  return segment;
}

function sampleState(segment: Segment | null, seconds: number): PoseState {
  if (!segment || !Number.isFinite(seconds) || seconds < segment.startedAt
    || seconds >= segment.startedAt + segment.duration) return neutralState;
  if (seconds === segment.startedAt) return segment.initial;
  const elapsed = seconds - segment.startedAt;
  const index = Math.min(segment.secondary.length - 1, Math.floor(elapsed / secondaryStep));
  const secondary = advanceSecondary(segment.secondary[index], elapsed - index * secondaryStep);
  const release = ease(elapsed, segment.duration - .27, segment.duration);
  return {
    ...samplePrimary(segment, elapsed),
    sleeve: fade(secondary.sleeve, release),
    hair: fade(secondary.hair, release),
    tail: fade(secondary.tail, release),
  };
}

/** Preview controller. Use one clock in seconds for start, cancel, and sample. */
export function createGentleGreeting() {
  let segment: Segment | null = null;
  return {
    start(seconds: number, direction: Direction = 1): void {
      if (Number.isFinite(seconds)) segment = buildSegment(seconds, direction, sampleState(segment, seconds));
    },
    cancel(seconds: number): void {
      if (!segment || segment.direction === null || !Number.isFinite(seconds)
        || seconds < segment.startedAt || seconds >= segment.startedAt + segment.duration) return;
      segment = buildSegment(seconds, null, sampleState(segment, seconds));
    },
    sample(seconds: number): GentleGreetingPose {
      const pose = sampleState(segment, seconds);
      return {
        gazeX: pose.gazeX.value, gazeY: pose.gazeY.value, yaw: pose.yaw.value, pitch: pose.pitch.value,
        roll: pose.roll.value, shoulder: pose.shoulder.value, elbow: pose.elbow.value, palm: pose.palm.value,
        sleeve: pose.sleeve.value, hair: pose.hair.value, tail: pose.tail.value,
      };
    },
  };
}
