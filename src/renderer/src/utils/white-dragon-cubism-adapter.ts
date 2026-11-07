import { companionMotionRuntime, motionIntensity } from '@cubismsdksamples/companionmotion';
import type { ICubismModelSetting } from '@framework/icubismmodelsetting';
import type { CubismModel } from '@framework/model/cubismmodel';
import type { LAppModel } from '../../WebSDK/src/lappmodel';
import type { AstraCubismPackage } from './astra-cubism-types';
import { localAudioPlayback } from './audio-playback';
import { generationSession } from './generation-session';
import { whiteDragonDialogueCues } from './white-dragon-dialogue-cues';
import { bindWhiteDragonCubismParameters } from './white-dragon-cubism-parameters';
import { WhiteDragonPerformanceController } from './white-dragon-performance-controller';
import { dragonBlink, dragonMouth } from './white-dragon-rig';

export interface WhiteDragonCubismDriver {
  bind(model: CubismModel, setting: ICubismModelSetting): void;
  beforeMotion(delta: number): number;
  afterMotion(): void;
  afterExpression(delta: number): void;
  afterPhysics(): void;
  drawn(): void;
  fail(error: unknown): void;
  released(): void;
}

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const clock = () => performance.now() / 1000;

/** Maps cues and RMS into a verified model's authored motions and real IDs.
 * LAppModel owns scheduling of update/draw frames and evaluates physics once. */
export function createWhiteDragonCubismAdapter(model: LAppModel, manifest: AstraCubismPackage,
  { onReady, onError }: { onReady?: () => void; onError?: (error: Error) => void } = {}) {
  const timing = new WhiteDragonPerformanceController();
  const blinkOrigin = clock();
  let parameters: ReturnType<typeof bindWhiteDragonCubismParameters> | undefined;
  let disposed = false, ready = false, dragging = false;
  let pointX = 0, pointY = 0, gazeX = 0, gazeY = 0, opening = 0;
  let lastAction = '', current = '', interrupted = false, manual: string | undefined;
  let currentSource: 'manual' | 'audio' | 'text' | undefined;
  let accent = '', lastEpoch = -1, blockedRequest: string | undefined;
  let previousRequest: string | undefined;
  let recovery: { from: readonly number[]; elapsed: number } | undefined;
  let rendered: readonly number[] | undefined;
  let gain = 1;

  function cleanup(): void {
    if (disposed) return;
    disposed = true;
    window.removeEventListener('astra-original-dragon-action', onPreview);
    window.removeEventListener('astra-stop-audio', onStop);
    window.removeEventListener('astra-backend-offline', onStop);
    parameters = undefined;
    rendered = undefined;
  }

  function preview(action: string): boolean {
    if (disposed || !Object.prototype.hasOwnProperty.call(manifest.motions, action)
      || !motionIntensity(companionMotionRuntime.getProfile())) return false;
    manual = action;
    return true;
  }

  function interrupt(): void {
    if (disposed) return;
    timing.interrupt(clock(), null);
    blockedRequest = generationSession.getSnapshot().active?.request_id;
    interrupted = true;
    manual = undefined;
  }

  function onStop(event: Event): void {
    if ((event as CustomEvent<{ reason?: string }>).detail?.reason !== 'new-turn') interrupt();
  }

  function onPreview(event: Event): void {
    const action = (event as CustomEvent<unknown>).detail;
    if (typeof action === 'string') preview(action);
  }

  function settle(): void {
    model.stopAstraCubismMotions();
    current = '';
    currentSource = undefined;
    recovery = rendered ? { from: rendered, elapsed: 0 } : undefined;
  }

  function play(action: string, source: NonNullable<typeof currentSource>): boolean {
    const motion = manifest.motions[action];
    if (!motion || !model.startAstraCubismMotion(motion.group, motion.index, action === 'explain-hold')) return false;
    current = action;
    currentSource = source;
    recovery = undefined;
    return true;
  }

  const driver: WhiteDragonCubismDriver = {
    bind(cubism, setting) {
      parameters = bindWhiteDragonCubismParameters(cubism, setting, manifest);
      for (const [id, { group, index }] of Object.entries(manifest.motions)) {
        if (index >= setting.getMotionCount(group) || !model.hasAstraCubismMotion(group, index)) {
          throw new Error(`ASTRA_CUBISM_MISSING_MOTION:${id}`);
        }
      }
    },
    beforeMotion(delta) {
      if (!parameters || disposed) return 0;
      const at = clock(), profile = companionMotionRuntime.getProfile();
      gain = motionIntensity(profile);
      const active = generationSession.getSnapshot().active;
      const request = active?.request_id;
      const valid = Boolean(request && request !== blockedRequest && generationSession.accepts(request));
      if (currentSource && currentSource !== 'manual' && (!valid || previousRequest !== request)) settle();
      if (valid) previousRequest = request;
      const candidate = whiteDragonDialogueCues.sample();
      const cue = valid && candidate?.requestId === request ? candidate : null;
      const playing = cue?.source === 'audio' && cue.state === 'playing';
      const voiced = cue?.source === 'audio' && !['ended', 'stopped', 'error'].includes(cue.state);
      const activity = profile.activity === 'listening' ? 'listening' : voiced ? 'speaking'
        : cue?.source === 'text' ? 'text' : profile.activity === 'thinking' ? 'thinking' : 'idle';
      timing.setState(activity, at, valid ? request! : null);
      if (cue?.source === 'audio') timing.playback(cue, at);
      else if (cue) timing.textSegment(cue.requestId, cue.segmentId, cue.intent, at);
      // Keep the existing semantic timing and pause/request checks. The
      // procedural transforms produced by it never enter the Cubism model.
      timing.sample(at, gain);

      if (interrupted) {
        interrupted = false;
        lastAction = '';
        opening = 0;
        settle();
      }
      if (!gain && current) settle();
      if (current && model.isAstraCubismMotionFinished()) settle();
      if (currentSource === 'audio' && cue?.source === 'audio' && cue.state === 'seeking') settle();

      const scheduled = timing.getAction(at);
      let action: string | undefined = manual;
      let key = '';
      if (!action && currentSource !== 'manual' && valid && gain && (!voiced || playing) && scheduled !== 'none') {
        action = scheduled;
        key = `${request}/${cue?.playbackEpoch ?? ''}/${cue?.segmentId ?? ''}/${scheduled}`;
        if (scheduled === 'explain') {
          action = 'explain-hold';
          key = `${request}/explain-hold`;
          if (playing && cue.duration && cue.duration >= 1.35 && cue.playbackEpoch >= lastEpoch) {
            const id = `${request}/${cue.playbackEpoch}/${cue.segmentId}`;
            const elapsed = cue.position - cue.duration * cue.emphasis;
            if (id !== accent && elapsed >= -.16 && elapsed <= .22) {
              action = 'explain-accent';
              key = id;
              accent = id;
            }
            lastEpoch = cue.playbackEpoch;
          }
          if (action === 'explain-hold' && current === 'explain-accent' && !model.isAstraCubismMotionFinished()) action = undefined;
        }
      }
      if (manual) {
        play(manual, 'manual');
        manual = undefined;
      } else if (action && key !== lastAction && play(action, cue?.source === 'audio' ? 'audio' : 'text')) lastAction = key;
      if (current === 'explain-hold' && scheduled !== 'explain' && !voiced) settle();
      if (recovery) {
        recovery.elapsed += delta;
        const t = clamp(recovery.elapsed / .34);
        parameters.recover(recovery.from, t * t * (3 - 2 * t));
        if (t === 1) recovery = undefined;
      }
      return currentSource === 'audio' && voiced && !playing ? 0 : delta;
    },
    afterMotion() {
      // Capture only primary model values. Expressions, pointer gaze, audio
      // and physics are evaluated afresh once when the pose is recovered.
      if (!disposed) rendered = parameters?.capture();
    },
    afterExpression(delta) {
      if (!parameters || disposed) return;
      const smooth = 1 - Math.exp(-delta / .085);
      gazeX += ((dragging ? 0 : pointX) - gazeX) * smooth;
      gazeY += ((dragging ? 0 : pointY) - gazeY) * smooth;
      parameters.attention('gazeX', .64 * gain * gazeX);
      parameters.attention('gazeY', .52 * gain * gazeY);
      if (!current && !recovery) {
        parameters.attention('headYaw', .19 * gain * gazeX);
        parameters.attention('headPitch', .12 * gain * gazeY);
      }
      if (gain && current !== 'wink') parameters.blink(dragonBlink(clock() - blinkOrigin));
      const rms = dragonMouth(localAudioPlayback.getRms());
      opening += (rms - opening) * (1 - Math.exp(-delta / (rms > opening ? .034 : .065)));
      if (!rms && opening < .009) opening = 0;
    },
    afterPhysics() {
      if (!parameters || disposed) return;
      parameters.mouth(opening);
    },
    drawn() {
      if (!ready && !disposed) { ready = true; onReady?.(); }
    },
    fail(error) {
      if (disposed) return;
      cleanup();
      onError?.(error instanceof Error ? error : new Error(String(error)));
    },
    released: cleanup,
  };

  window.addEventListener('astra-original-dragon-action', onPreview);
  window.addEventListener('astra-stop-audio', onStop);
  window.addEventListener('astra-backend-offline', onStop);
  model.setAstraCubismDriver(driver);

  return {
    point(x: number, y: number): void {
      if (!dragging && Number.isFinite(x) && Number.isFinite(y)) { pointX = clamp(x, -1, 1); pointY = clamp(y, -1, 1); }
    },
    leave(): void { pointX = pointY = 0; },
    interact(active: boolean): void { dragging = active; if (active) pointX = pointY = 0; },
    tap(): void { preview('nod'); },
    preview,
    interrupt,
    dispose(): void { cleanup(); model.clearAstraCubismDriver(driver); },
  };
}
