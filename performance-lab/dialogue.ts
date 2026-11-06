import {
  neutralWhiteDragonOriginalPose, sampleWhiteDragonOriginalAction,
  type WhiteDragonOriginalAction, type WhiteDragonOriginalPose,
} from '../src/renderer/src/utils/white-dragon-original-motion';
import {
  neutralWhiteDragonPerformancePose, sampleWhiteDragonPerformance, type WhiteDragonPerformancePose,
} from '../src/renderer/src/utils/white-dragon-performance-motion';

export type WhiteDragonDialogueVariant = 'baseline' | 'performance';
type DialogueState = 'idle' | 'notice' | 'explaining' | 'interrupt' | 'listening';
type DialogueDetails = {
  state: DialogueState;
  caption: string;
  interrupted: boolean;
  secondAccent: boolean;
};

export type WhiteDragonDialogueSample = DialogueDetails & (
  | { original: Readonly<WhiteDragonOriginalPose>; performance?: never }
  | { original?: never; performance: Readonly<WhiteDragonPerformancePose> }
);

export const whiteDragonDialogueDuration = 5.2;
const noticeAt = .16;
export const whiteDragonDialogueFirstPointAt = .92;
export const whiteDragonDialogueSecondPointAt = 3.15;
const firstAccentAt = 1.60;
const scriptedInterruptAt = 2.48;
const bodySettle = .62;

export const whiteDragonDialogueKeys = [
  { id: 'rest', seconds: 0, label: '原姿' },
  { id: 'exchange', seconds: .77, label: '交流主姿态' },
  { id: 'accent', seconds: 1.96, label: '第一处强调' },
  { id: 'interrupted', seconds: 2.78, label: '打断后收势' },
] as const;

const smooth = (fraction: number) => {
  const amount = Math.max(0, Math.min(1, fraction));
  return amount * amount * (3 - 2 * amount);
};

type PoseSampler<Pose> = (id: WhiteDragonOriginalAction, seconds: number) => Readonly<Pose>;

function mix<Pose extends Record<keyof Pose, number>>(
  from: Readonly<Pose>, to: Readonly<Pose>, weight: (channel: keyof Pose) => number,
): Readonly<Pose> {
  const result = { ...from } as Pose;
  for (const channel of Object.keys(result) as (keyof Pose)[]) {
    const a = from[channel], b = to[channel];
    result[channel] = (a + (b - a) * weight(channel)) as Pose[typeof channel];
  }
  return result;
}

function poseAt<Pose extends Record<keyof Pose, number>>(
  sample: PoseSampler<Pose>, neutral: Readonly<Pose>, gaze: readonly (keyof Pose)[],
  seconds: number, interruption: number,
): Readonly<Pose> {
  if (seconds <= noticeAt || seconds >= whiteDragonDialogueDuration) return neutral;
  const firstAt = whiteDragonDialogueFirstPointAt, secondAt = whiteDragonDialogueSecondPointAt;
  const brake = .18, age = seconds - noticeAt, holdAt = firstAt - noticeAt - brake;
  const slowing = Math.min(1, Math.max(0, (age - holdAt) / brake));
  const notice = sample('curious', Math.min(age, holdAt) + brake * slowing * (1 - slowing / 2));
  if (seconds <= firstAt) return notice;

  const exchange = mix(notice, neutral, () => .55 * smooth((seconds - firstAt) / .48));
  const accentTime = seconds - firstAccentAt;
  const first = mix(exchange, sample('nod', accentTime),
    () => .83 * smooth(accentTime / .19) * (1 - smooth((accentTime - .51) / .46)));
  const release = () => smooth((seconds - 4.72) / (whiteDragonDialogueDuration - 4.72));
  if (seconds >= interruption) {
    const age = seconds - interruption;
    const listen = sample('listen', age + .10);
    // Fade out only the expression already under way. The next accent is
    // never sampled in this branch, and smoothstep preserves both endpoint slopes.
    const settling = age >= bodySettle ? listen : mix(first, listen,
      channel => smooth(age / (gaze.includes(channel) ? .15 : bodySettle)));
    return mix(settling, neutral, release);
  }
  if (seconds <= secondAt) return first;
  const second = mix(first, sample('proud', (seconds - secondAt) * 1.24), () => smooth((seconds - secondAt) / .29));
  return mix(second, neutral, release);
}

/** A scripted lab exchange. Every result depends only on the three inputs. */
export function sampleWhiteDragonDialogue(
  variant: WhiteDragonDialogueVariant, seconds: number, interrupt: boolean | number = false,
): WhiteDragonDialogueSample {
  const time = Number.isFinite(seconds) ? Math.max(0, Math.min(whiteDragonDialogueDuration, seconds)) : 0;
  const firstAt = whiteDragonDialogueFirstPointAt, secondAt = whiteDragonDialogueSecondPointAt;
  const interruptAt = interrupt === true ? scriptedInterruptAt
    : typeof interrupt === 'number' && interrupt >= firstAt && interrupt < secondAt ? interrupt : Infinity;
  const interrupted = time >= interruptAt;
  const secondAccent = !interrupted && time >= secondAt && time < 4.72;
  let state: DialogueState = 'idle';
  let caption = '原姿';
  if (time > noticeAt && time < firstAt) {
    state = 'notice'; caption = '我在听。我们先看两个重点。';
  } else if (time >= firstAt && time < whiteDragonDialogueDuration) {
    if (interrupted) {
      state = time < interruptAt + bodySettle ? 'interrupt' : 'listening';
      caption = state === 'interrupt' ? '你说。' : '嗯，我在听。';
    } else {
      state = 'explaining';
      caption = time < secondAt ? '第一，先确定你想解决什么。' : '第二，选一个小步骤，试过再调整。';
    }
  }
  const details = { state, caption, interrupted, secondAccent };
  return variant === 'baseline'
    ? { ...details, original: poseAt(sampleWhiteDragonOriginalAction, neutralWhiteDragonOriginalPose, ['eyeX', 'eyeY'], time, interruptAt) }
    : { ...details, performance: poseAt(sampleWhiteDragonPerformance, neutralWhiteDragonPerformancePose, ['gazeX', 'gazeY'], time, interruptAt) };
}
