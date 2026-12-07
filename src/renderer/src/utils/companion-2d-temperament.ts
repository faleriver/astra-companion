import type {
  Companion2DExpressionId,
  Companion2DIdlePoolEntry,
  Companion2DProfile,
} from './companion-2d-profiles';
import type { Companion2DMicroMotion } from './companion-2d-surface';
import type { WhiteDragonPerformanceAction } from './white-dragon-performance-motion';

export type CompanionParticleKind = 'heart' | 'spark' | 'star4';

export interface CompanionTapReaction {
  stage: number;
  streak: number;
  expression: Companion2DExpressionId;
  duration: number;
  gesture: WhiteDragonPerformanceAction | null;
  gestureIntensity: number;
  side: -1 | 1;
  blushBoost: number;
  earImpulse: number;
  ahogeImpulse: number;
  tailBurst: number;
  /** Optional single-eye playful wink during Grok's repeat-tap teasing stage. */
  winkEye: 'left' | 'right' | null;
  particle: CompanionParticleKind;
  particleCount: number;
}

export interface CompanionTapPoseOverlay {
  active: boolean;
  expression: Companion2DExpressionId | null;
  headRoll: number;
  headPitch: number;
  headYaw: number;
  lean: number;
  tail: number;
  wing: number;
  blush: number;
  leftBlink: number;
  rightBlink: number;
  gazeX: number;
  gazeY: number;
  earLeft: number;
  earRight: number;
  ahoge: number;
}

const zeroTapOverlay: Readonly<CompanionTapPoseOverlay> = Object.freeze({
  active: false,
  expression: null,
  headRoll: 0,
  headPitch: 0,
  headYaw: 0,
  lean: 0,
  tail: 0,
  wing: 0,
  blush: 0,
  leftBlink: 0,
  rightBlink: 0,
  gazeX: 0,
  gazeY: 0,
  earLeft: 0,
  earRight: 0,
  ahoge: 0,
});

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const smooth = (t: number) => {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
};

/**
 * Pure per-character tap streak director:
 * - Grok (`tsundere-two-stage`):
 *   - Tap 1 (within fresh window): cheeky `pout` ("哼，干嘛戳我") + closed pout lip + proud slight tilt + tiny spark
 *   - Tap 2 (within 3.2s): broken-guard `shy` fluster (heavy blush + closed wavering lip + look away + tiny heart)
 *   - Tap 3+: alternates playful single-eye `wink` tease and flustered `shy`
 * - Gemini (`cat-bounce`):
 *   - Elastic happy bounce + `happy_closed` + high-frequency 3-beat tail wag + double cat-ear twitch + ahoge boing + star glint
 */
export function createCompanionTapDirector(
  style: Companion2DProfile['temperament']['tapStyle'],
  streakWindowSeconds = 3.2,
) {
  let streak = 0;
  let lastTapAt = -Infinity;
  let side: -1 | 1 = 1;
  let current: CompanionTapReaction | null = null;

  function trigger(at: number): CompanionTapReaction {
    const now = Number.isFinite(at) ? at : 0;
    if (now - lastTapAt <= streakWindowSeconds && now >= lastTapAt) {
      streak += 1;
    } else {
      streak = 1;
    }
    lastTapAt = now;
    side = side === 1 ? -1 : 1;

    if (style === 'tsundere-two-stage') {
      if (streak === 1) {
        current = {
          stage: 1,
          streak,
          expression: 'pout',
          duration: 1.55,
          gesture: null,
          gestureIntensity: 0,
          side,
          blushBoost: 0.14,
          earImpulse: 0.72,
          ahogeImpulse: 0,
          tailBurst: 0.22,
          winkEye: null,
          particle: 'spark',
          particleCount: 1,
        };
        return current;
      }
      if (streak === 2 || streak % 2 === 0) {
        current = {
          stage: 2,
          streak,
          expression: 'shy',
          duration: 2.05,
          gesture: null,
          gestureIntensity: 0,
          side: side === 1 ? -1 : 1,
          blushBoost: 0.36,
          earImpulse: 1.0,
          ahogeImpulse: 0,
          tailBurst: 0.30,
          winkEye: null,
          particle: 'heart',
          particleCount: 2,
        };
        return current;
      }
      current = {
        stage: 3,
        streak,
        expression: 'smile',
        duration: 1.55,
        gesture: null,
        gestureIntensity: 0,
        side,
        blushBoost: 0.24,
        earImpulse: 0.85,
        ahogeImpulse: 0,
        tailBurst: 0.28,
        winkEye: side < 0 ? 'left' : 'right',
        particle: 'heart',
        particleCount: 2,
      };
      return current;
    }

    // Gemini lively catgirl bounce (extra twinkle & blush on rapid streak >= 3).
    const excited = streak >= 3;
    current = {
      stage: excited ? 2 : 1,
      streak,
      expression: 'happy_closed',
      duration: excited ? 1.62 : 1.42,
      gesture: null,
      gestureIntensity: 0,
      side,
      blushBoost: excited ? 0.28 : 0.16,
      earImpulse: excited ? 1.0 : 0.86,
      ahogeImpulse: excited ? 1.0 : 0.82,
      tailBurst: excited ? 0.64 : 0.48,
      winkEye: null,
      particle: 'star4',
      particleCount: excited ? 3 : 2,
    };
    return current;
  }

  function sample(at: number, intensity: number, blocked: boolean): CompanionTapPoseOverlay {
    if (!current || blocked || !(intensity > 0) || !Number.isFinite(at)) return zeroTapOverlay;
    const age = at - lastTapAt;
    if (age < 0 || age >= current.duration) {
      if (age >= current.duration) current = null;
      return zeroTapOverlay;
    }

    const scale = clamp(intensity, 0, 1);
    const dur = current.duration;
    const env = smooth(age / 0.13) * (1 - smooth((age - dur * 0.46) / (dur * 0.54))) * scale;

    if (style === 'tsundere-two-stage') {
      if (current.stage === 1) {
        // Stage 1: sharp little hmph head-tilt turning slightly away with side glance back.
        const hmph = smooth(age / 0.11) * (1 - smooth((age - 0.62) / 0.86)) * scale;
        const wingPerk = Math.sin(clamp(age / 0.42, 0, 1) * Math.PI) * current.earImpulse * scale;
        return {
          active: true,
          expression: current.expression,
          headRoll: current.side * 0.22 * hmph,
          headPitch: -0.09 * hmph,
          headYaw: -current.side * 0.18 * hmph,
          lean: -current.side * 0.06 * hmph,
          tail: Math.sin(age * 6.5) * current.tailBurst * hmph,
          wing: 0.18 * hmph,
          blush: current.blushBoost * hmph,
          leftBlink: 0,
          rightBlink: 0,
          gazeX: current.side * 0.24 * hmph,
          gazeY: -0.04 * hmph,
          earLeft: wingPerk,
          earRight: wingPerk,
          ahoge: 0,
        };
      }
      if (current.stage === 2) {
        // Stage 2: broken-guard fluster — cute double-jolt shrink, shy chin tuck, heavy blush, bat wings flutter.
        const fluster = smooth(age / 0.12) * (1 - smooth((age - 1.05) / 0.96)) * scale;
        const jolt = Math.exp(-age * 4.6) * Math.sin(age * 16.5) * scale;
        const wingFlutter = (0.55 + 0.45 * Math.sin(age * 18)) * Math.exp(-age * 2.2) * current.earImpulse * scale;
        return {
          active: true,
          expression: current.expression,
          headRoll: current.side * 0.16 * fluster + jolt * 0.08,
          headPitch: 0.18 * fluster,
          headYaw: -0.22 * fluster,
          lean: current.side * 0.05 * fluster,
          tail: Math.sin(age * 9.5) * current.tailBurst * fluster,
          wing: 0.24 * Math.sin(age * 11) * Math.exp(-age * 1.9) * scale,
          blush: current.blushBoost * fluster,
          leftBlink: 0,
          rightBlink: 0,
          gazeX: -0.18 * fluster,
          gazeY: -0.12 * fluster,
          earLeft: wingFlutter,
          earRight: wingFlutter * 0.9,
          ahoge: 0,
        };
      }
      // Stage 3+: cheeky single-eye wink tease!
      const winkEnv = smooth(age / 0.10) * (1 - smooth((age - 0.56) / 0.34)) * scale;
      const wingPerk = Math.sin(clamp(age / 0.50, 0, 1) * Math.PI) * current.earImpulse * scale;
      return {
        active: true,
        expression: current.expression,
        headRoll: current.side * 0.26 * env,
        headPitch: 0.06 * env,
        headYaw: current.side * 0.12 * env,
        lean: current.side * 0.07 * env,
        tail: Math.sin(age * 8.2) * current.tailBurst * env,
        wing: 0.22 * env,
        blush: current.blushBoost * env,
        leftBlink: current.winkEye === 'left' ? winkEnv : 0,
        rightBlink: current.winkEye === 'right' ? winkEnv : 0,
        gazeX: -current.side * 0.10 * env,
        gazeY: 0.08 * env,
        earLeft: current.winkEye === 'left' ? wingPerk : wingPerk * 0.55,
        earRight: current.winkEye === 'right' ? wingPerk : wingPerk * 0.55,
        ahoge: 0,
      };
    }

    // Gemini `cat-bounce`: elastic spring nod + crisp 3-beat tail wag + double cat-ear twitch + ahoge boing!
    const bounce = Math.exp(-age * 3.8) * Math.sin(age * 14.2) * scale;
    const earDouble = (
      Math.sin(clamp(age / 0.18, 0, 1) * Math.PI)
      + 0.72 * Math.sin(clamp((age - 0.21) / 0.18, 0, 1) * Math.PI)
    ) * current.earImpulse * scale;
    const earRightLag = (
      Math.sin(clamp((age - 0.04) / 0.18, 0, 1) * Math.PI)
      + 0.68 * Math.sin(clamp((age - 0.25) / 0.18, 0, 1) * Math.PI)
    ) * current.earImpulse * scale;
    const ahogeBoing = Math.exp(-age * 2.6) * Math.sin(age * 16.5) * current.ahogeImpulse * scale;
    const wag = Math.sin(age * 14.8) * current.tailBurst * smooth(age / 0.08) * (1 - smooth((age - 0.85) / 0.58)) * scale;

    return {
      active: true,
      expression: current.expression,
      headRoll: current.side * 0.21 * env + bounce * 0.09,
      headPitch: 0.15 * bounce - 0.06 * env,
      headYaw: current.side * 0.10 * env,
      lean: current.side * 0.06 * env,
      tail: wag,
      wing: 0.20 * Math.abs(bounce),
      blush: current.blushBoost * env,
      leftBlink: 0,
      rightBlink: 0,
      gazeX: 0,
      gazeY: 0.10 * env,
      earLeft: clamp(earDouble, -1, 1),
      earRight: clamp(earRightLag, -1, 1),
      ahoge: clamp(ahogeBoing, -1, 1),
    };
  }

  return {
    trigger,
    sample,
    reset() {
      streak = 0;
      lastTapAt = -Infinity;
      current = null;
    },
    get streak() {
      return streak;
    },
  };
}

/** Pick an idle action via weighted distribution while avoiding immediate consecutive repeats. */
export function pickWeightedIdleAction(
  pool: readonly Companion2DIdlePoolEntry[],
  lastAction: WhiteDragonPerformanceAction | null,
  randomValue = Math.random(),
): Companion2DIdlePoolEntry {
  const candidates = pool.length > 1 && lastAction
    ? pool.filter(entry => entry.action !== lastAction)
    : pool;
  const total = candidates.reduce((sum, entry) => sum + Math.max(0, entry.weight), 0);
  if (!(total > 0)) return candidates[0] ?? pool[0];
  let cursor = clamp(randomValue, 0, 0.999999) * total;
  for (const entry of candidates) {
    cursor -= Math.max(0, entry.weight);
    if (cursor <= 0) return entry;
  }
  return candidates[candidates.length - 1];
}

/** Crisp cat-ear twitch pulse envelope inside a periodic cycle. */
function twitchPulse(at: number, period: number, offset: number, width = 0.26): number {
  if (!(period > 0)) return 0;
  const phase = (((at + offset) % period) + period) % period;
  if (phase >= width) return 0;
  const u = phase / width;
  // Fast flick down + crisp elastic rebound.
  return Math.sin(u * Math.PI) * (1 - 0.28 * Math.sin(u * Math.PI * 2));
}

export interface CompanionMicroMotionInput {
  at: number;
  intensity: number;
  reducedMotion: boolean;
  work: boolean;
  speaking: boolean;
  listening: boolean;
  curious: boolean;
  concerned: boolean;
  happy: boolean;
  tapOverlay: Readonly<CompanionTapPoseOverlay>;
  headPitch: number;
  breath: number;
}

/**
 * Evaluates character-specific secondary micro-motion channels:
 * - Gemini: periodic asymmetric cat-ear micro-twitches, perked attentive ears, drooped worried ears, & springy top ahoge bounce.
 * - Grok: subtle bat hair-wing flutter synced to breath & tap reactions.
 * Returns exact zeros when `reducedMotion` or `intensity <= 0`.
 */
export function sampleCompanionMicroMotion(
  profile: Companion2DProfile,
  input: CompanionMicroMotionInput,
): Companion2DMicroMotion {
  const { at, intensity, reducedMotion, work, speaking, listening, curious, concerned, happy, tapOverlay } = input;
  if (reducedMotion || !(intensity > 0) || !Number.isFinite(at)) {
    return { earLeft: 0, earRight: 0, ahoge: 0 };
  }
  const { earTwitch, ahogeBounce } = profile.temperament.cadence;
  const gain = clamp(intensity, 0, 1) * (work ? 0.35 : 1);

  let earLeft = tapOverlay.earLeft;
  let earRight = tapOverlay.earRight;
  if (earTwitch.enabled) {
    const eg = earTwitch.gain * gain;
    if (earTwitch.asymmetric) {
      // Gemini: alternate crisp left/right single-ear flicks + occasional happy double twitch.
      const leftFlick = twitchPulse(at, earTwitch.period, 1.1, 0.25) * 0.85;
      const rightFlick = twitchPulse(at, earTwitch.period * 1.37, 3.4, 0.24) * 0.88;
      const doubleFlick = twitchPulse(at, earTwitch.period * 2.6, 5.2, 0.22) * 0.65;
      const breathRipple = Math.sin(at * 1.9 + 0.4) * 0.08;
      const moodBase = concerned ? 0.58 : (listening || curious) ? -0.26 : happy ? Math.sin(at * 6.4) * 0.26 : 0;
      const speakTwitch = speaking ? Math.sin(at * 8.2) * 0.14 : 0;
      earLeft += (leftFlick + doubleFlick + breathRipple + moodBase + speakTwitch) * eg;
      earRight += (rightFlick + doubleFlick * 0.92 - breathRipple * 0.5 + moodBase * (curious ? -0.4 : 1) + speakTwitch * 0.8) * eg;
    } else {
      // Grok: subtle gothic bat hair-wing perk & languid breath flutter.
      const idlePerk = twitchPulse(at, earTwitch.period, 2.3, 0.42) * 0.45;
      const breathLag = (input.breath * 0.55 + Math.sin(at * 1.25 - 0.5) * 0.12);
      const speakLift = speaking ? 0.16 * Math.sin(at * 5.2) : 0;
      earLeft += (idlePerk + breathLag + speakLift) * eg;
      earRight += (idlePerk + breathLag + speakLift) * eg;
    }
  }

  let ahoge = tapOverlay.ahoge;
  if (ahogeBounce.enabled) {
    const ag = ahogeBounce.gain * gain;
    const baseBob = Math.sin(at * ahogeBounce.freq) * 0.34 + Math.sin(at * ahogeBounce.freq * 2.08 + 0.7) * 0.14;
    const pitchCouple = -input.headPitch * 0.75;
    const livelyBoost = happy ? Math.sin(at * 9.6) * 0.42 : speaking ? Math.sin(at * 7.8) * 0.28 : curious ? 0.26 : 0;
    const worryDroop = concerned ? -0.35 + Math.sin(at * 11.2) * 0.18 : 0;
    ahoge += (baseBob + pitchCouple + livelyBoost + worryDroop) * ag;
  }

  return {
    earLeft: clamp(earLeft, -1, 1),
    earRight: clamp(earRight, -1, 1),
    ahoge: clamp(ahoge, -1, 1),
  };
}

/** Character-specific periodic double-blink (higher rate on lively Gemini, rarer on sultry Grok). */
export function companionDoubleBlinkAt(at: number, period: number): number {
  if (!(period > 0) || !Number.isFinite(at)) return 0;
  const offset = period * 0.48;
  const age = ((at % period) + period) % period - offset;
  if (age < 0 || age >= 0.21) return 0;
  if (age < 0.06) return smooth(age / 0.06);
  if (age < 0.095) return 1;
  return 1 - smooth((age - 0.095) / 0.115);
}
