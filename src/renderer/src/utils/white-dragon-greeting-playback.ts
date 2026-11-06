import { sampleCoordinatedLegBend } from './white-dragon-coordinated-leg';
import { sampleWhiteDragonCoordinatedGreeting, whiteDragonCoordinatedGreetingDuration } from './white-dragon-coordinated-greeting';
import { sampleWhiteDragonRetakeReturn, whiteDragonRetakeReturnDuration } from './white-dragon-retake-actions';
import { createWaistTrimMotion, stillWaistTrim, type WaistTrimState } from './white-dragon-waist-trim';

const settleSeconds = .9;
const snapTail = .16;
const unit = (x: number) => Math.min(1, Math.max(0, x));

/** Used by both the desktop and the isolated recorder. Stops keep the current
 * body pose, velocity and metal response, then use the same neutral artwork. */
export function createWhiteDragonGreetingPlayback() {
  const trim = createWaistTrimMotion();
  type Body = ReturnType<typeof sampleWhiteDragonCoordinatedGreeting>;
  let release: { at: number; body: Body; legSpeed: number; armSpeed: number } | undefined;

  function bodyAt(age: number): Body {
    if (!release || age < release.at) return sampleWhiteDragonCoordinatedGreeting(age);
    const after = age - release.at;
    const { body, legSpeed, armSpeed } = release;
    const t = unit(after / whiteDragonRetakeReturnDuration), fade = 1 - t * t * (3 - 2 * t);
    return { leg: sampleWhiteDragonRetakeReturn({ amount: body.leg, velocity: legSpeed }, after),
      arm: sampleWhiteDragonRetakeReturn({ amount: body.arm, velocity: armSpeed }, after),
      face: { eyeX: body.face.eyeX * fade, eyeY: body.face.eyeY * fade, blush: body.face.blush * fade } };
  }

  return {
    stop(age: number): void {
      if (release || age >= whiteDragonCoordinatedGreetingDuration) return;
      const epsilon = .001;
      const previous = bodyAt(age - epsilon), next = bodyAt(age + epsilon);
      release = { at: age, body: bodyAt(age), legSpeed: (next.leg - previous.leg) / (2 * epsilon),
        armSpeed: (next.arm - previous.arm) / (2 * epsilon) };
    },
    sample(age: number) {
      const bodyEnd = release ? release.at + whiteDragonRetakeReturnDuration : whiteDragonCoordinatedGreetingDuration;
      const end = bodyEnd + settleSeconds, done = age >= end - 1e-9;
      const body = bodyAt(age);
      if (done) return { ...body, waist: stillWaistTrim, done };
      const waist = trim.advance(age, at => sampleCoordinatedLegBend(bodyAt(at).leg).pelvis[0]);
      const t = unit((end - age) / snapTail), fade = t * t * (3 - 2 * t);
      const settled: WaistTrimState = { sway: waist.sway * fade,
        angles: [waist.angles[0] * fade, waist.angles[1] * fade, waist.angles[2] * fade] };
      return { ...body, waist: settled, done };
    },
  };
}

export const whiteDragonGreetingPlaybackDuration = whiteDragonCoordinatedGreetingDuration + settleSeconds;
