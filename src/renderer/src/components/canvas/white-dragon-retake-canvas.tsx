import { useEffect, useRef, type ComponentProps } from 'react';
import { companionMotionRuntime, CompanionMotionController, motionIntensity } from '@cubismsdksamples/companionmotion';
import { useMode } from '@/context/mode-context';
import { createWhiteDragonBodyReconstruction } from '@/utils/white-dragon-body-reconstruction';
import { createWhiteDragonGreetingPlayback } from '@/utils/white-dragon-greeting-playback';
import { sampleWhiteDragonRetakeAction, sampleWhiteDragonRetakeReturn, whiteDragonRetakeActions,
  whiteDragonRetakeDuration, whiteDragonRetakeReturnDuration, type WhiteDragonRetakeAction } from '@/utils/white-dragon-retake-actions';
import { dragonBlink, dragonMouth, isDragonEffectCue, sampleDragonEffect, type DragonEffectCue } from '@/utils/white-dragon-rig';
import type WhiteDragonCanvas from './white-dragon-canvas';
import type { WhiteDragonMotionPort } from './white-dragon-canvas';

type Props = ComponentProps<typeof WhiteDragonCanvas> & { coordinated?: boolean };
type Reconstruction = Awaited<ReturnType<typeof createWhiteDragonBodyReconstruction>>;
type ActiveAction = { start: number } & (
  { kind: 'greeting'; motion: ReturnType<typeof createWhiteDragonGreetingPlayback> }
  | { kind: 'arm' | 'knee'; returning?: ReturnType<typeof sampleWhiteDragonRetakeAction> });

function audioRms(): number {
  try {
    const manager = (window as Window & { getLive2DManager?: () => {
      getModel(index: number): { _wavFileHandler?: { getRms(): number } } | null;
    } }).getLive2DManager?.();
    return manager?.getModel(0)?._wavFileHandler?.getRms() ?? 0;
  } catch { return 0; }
}

/** Native evaluation of the approved input drawing with manual body actions. */
export default function WhiteDragonRetakeCanvas({ onReady, hitTestRef, motionRef, coordinated = false }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const readyCallback = useRef(onReady);
  readyCallback.current = onReady;
  const { mode } = useMode();
  const desktop = useRef(mode === 'pet');
  desktop.current = mode === 'pet';

  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;
    const canvas: HTMLCanvasElement = element;
    const controller = new AbortController();
    const pointer = new CompanionMotionController();
    let renderer: Reconstruction | null = null;
    let active: ActiveAction | null = null;
    let queued: WhiteDragonRetakeAction | null = null;
    let expression: { cue: DragonEffectCue; start: number } | null = null;
    let request = 0, elapsed = 0, mouth = 0, lastFrame: number | undefined;
    let ready = false, interacting = false, failed = false;
    let cancelRevision = companionMotionRuntime.getCancelRevision();
    let ownHitTest: ((clientX: number, clientY: number) => boolean) | null = null;

    function canAcceptAction(): boolean {
      return !failed && !controller.signal.aborted && !interacting
        && document.visibilityState === 'visible' && motionIntensity(companionMotionRuntime.getProfile()) > 0;
    }

    function canInteract(): boolean {
      return ready && canAcceptAction();
    }

    function startAction(kind: WhiteDragonRetakeAction): ActiveAction {
      return kind === 'greeting' ? { kind, start: elapsed, motion: createWhiteDragonGreetingPlayback() } : { kind, start: elapsed };
    }

    function finishAction(): void {
      active = queued && canInteract() ? startAction(queued) : null;
      queued = null;
    }

    function settleAction(): void {
      if (!active) return;
      if (active.kind === 'greeting') { active.motion.stop(elapsed - active.start); return; }
      if (active.returning) return;
      const current = sampleWhiteDragonRetakeAction(elapsed - active.start);
      if (current.amount > 0) active = { kind: active.kind, start: elapsed, returning: current };
      else finishAction();
    }

    function interruptMotion(): void {
      expression = null;
      queued = null;
      settleAction();
    }

    const port: WhiteDragonMotionPort = {
      point: (x, y) => pointer.point(x, y),
      leave: () => pointer.releasePointer(),
      interact: value => {
        interacting = value;
        pointer.setInteraction(value);
        if (value) interruptMotion();
      },
      tap: () => { if (canInteract()) pointer.tap(companionMotionRuntime.getProfile()); },
      playEffect(cue) {
        if (!canInteract() || !isDragonEffectCue(cue) || (!cue.gesture && !cue.emotion)) return false;
        expression = { cue: { ...cue }, start: elapsed };
        return true;
      },
      clearEffect: () => { expression = null; },
      startTravel: () => false,
      stopTravel: () => {},
    };

    function schedule(): void {
      if (!controller.signal.aborted && !failed && renderer && !request && document.visibilityState === 'visible') {
        request = requestAnimationFrame(draw);
      }
    }

    const unsubscribe = whiteDragonRetakeActions.subscribe(kind => {
      if ((kind === 'greeting') !== coordinated) return;
      if (!canAcceptAction()) return;
      if (!ready) { queued = kind; return; }
      if (!active) active = startAction(kind);
      else {
        queued = kind;
        settleAction();
      }
      schedule();
    });

    function release(): void {
      cancelAnimationFrame(request); request = 0;
      unsubscribe();
      document.removeEventListener('visibilitychange', visibility);
      renderer?.dispose(); renderer = null;
      if (hitTestRef.current === ownHitTest) hitTestRef.current = null;
      if (motionRef?.current === port) motionRef.current = null;
      ownHitTest = null;
      canvas.dataset.ready = 'false';
    }

    function fail(error: unknown): void {
      if (controller.signal.aborted || failed) return;
      failed = true;
      release();
      console.warn('White Dragon retake unavailable; using the original static character.', error);
      readyCallback.current(false);
    }

    function draw(now: number): void {
      request = 0;
      if (controller.signal.aborted || failed || !renderer || document.visibilityState !== 'visible') return;
      if (renderer.lost) { fail(new Error('DRAGON_RETAKE_WEBGL_LOST')); return; }
      const width = canvas.clientWidth, height = canvas.clientHeight;
      // The layout reserves headroom and a bottom inset even at tiny sizes.
      const minimumHeight = desktop.current ? 10 : 15;
      if (width <= 0 || height < minimumHeight) { lastFrame = undefined; schedule(); return; }
      const profile = companionMotionRuntime.getProfile();
      const intensity = motionIntensity(profile);
      const step = 1000 / (profile.focus === 'work' ? 15 : intensity > .3 ? 60 : 30);
      if (lastFrame !== undefined && now - lastFrame < step - .75) { schedule(); return; }
      const interval = lastFrame === undefined ? 0 : Math.max(0, (now - lastFrame) / 1000);
      const delta = Math.min(.1, interval);
      lastFrame = now;
      elapsed += interval;
      if (!intensity) {
        active = null; queued = null; expression = null;
      }
      const nextCancel = companionMotionRuntime.getCancelRevision();
      if (nextCancel !== cancelRevision) {
        cancelRevision = nextCancel;
        pointer.cancel();
        interruptMotion();
      }
      if (active && active.kind !== 'greeting' && elapsed - active.start >= (active.returning ? whiteDragonRetakeReturnDuration : whiteDragonRetakeDuration)) {
        finishAction();
      }
      const age = active ? elapsed - active.start : 0;
      const greeting = active?.kind === 'greeting' ? active.motion.sample(age) : null;
      const amount = !active || active.kind === 'greeting' ? 0 : active.returning
        ? sampleWhiteDragonRetakeReturn(active.returning, age) : sampleWhiteDragonRetakeAction(age).amount;
      const arm = greeting?.arm ?? (active?.kind === 'arm' ? amount : 0);
      const leg = greeting?.leg ?? (active?.kind === 'knee' ? amount : 0);
      const pose = pointer.sample(delta, { ...profile, desktopIdleEligible: false });
      const cue = expression ? sampleDragonEffect(expression.cue, elapsed - expression.start, intensity) : null;
      if (!cue) expression = null;
      const targetMouth = dragonMouth(audioRms());
      mouth = targetMouth === 0 && profile.activity !== 'speaking' ? 0
        : mouth + (targetMouth - mouth) * (1 - Math.exp(-delta / (targetMouth > mouth ? .032 : .068)));
      const leftBlink = dragonBlink(elapsed), rightBlink = dragonBlink(elapsed - .011);
      const view = {
        width, height, deviceScale: window.devicePixelRatio || 1, desktop: desktop.current,
        face: { eyeX: pose.eyeX + (cue?.eyeX ?? 0) + (greeting?.face.eyeX ?? 0),
          eyeY: pose.eyeY + (cue?.eyeY ?? 0) + (greeting?.face.eyeY ?? 0),
          leftBlink: leftBlink + (1 - leftBlink) * (cue?.leftLid ?? 0),
          rightBlink: rightBlink + (1 - rightBlink) * (cue?.rightLid ?? 0),
          blush: Math.max(cue?.blush ?? 0, greeting?.face.blush ?? 0), mouth },
      };
      try {
        if ((!greeting || greeting.done) && arm === 0 && leg === 0) renderer.drawNeutral(view);
        else renderer.draw(arm, leg, view, { waist: greeting?.waist });
        if (failed || renderer.lost) return;
        canvas.dataset.action = active?.kind ?? 'idle';
        canvas.dataset.poseAmount = String(Math.max(arm, leg));
      } catch (error) { fail(error); return; }
      if (!ready) {
        ready = true;
        canvas.dataset.ready = 'true';
        finishAction();
        readyCallback.current(true);
        void window.astra?.reportLive2DFrame({
          width: canvas.width, height: canvas.height, webgl: true,
          character: coordinated ? 'white-dragon-coordinated' : 'white-dragon-retake',
        }).catch(() => {});
      }
      if (greeting?.done) finishAction();
      schedule();
    }

    function visibility(): void {
      lastFrame = undefined;
      if (document.visibilityState === 'visible') { schedule(); return; }
      cancelAnimationFrame(request); request = 0;
      active = null; queued = null; expression = null; interacting = false;
      pointer.cancel(); pointer.releasePointer(); pointer.setInteraction(false);
    }

    canvas.dataset.ready = 'false';
    document.addEventListener('visibilitychange', visibility);
    void createWhiteDragonBodyReconstruction(canvas, {
      interactive: true, coordinatedReview: coordinated, signal: controller.signal,
      onContextLost: () => fail(new Error('DRAGON_RETAKE_WEBGL_LOST')),
    }).then(loaded => {
      if (controller.signal.aborted || failed) { loaded.dispose(); return; }
      renderer = loaded;
      ownHitTest = (clientX, clientY) => {
        if (!ready || !renderer || renderer.lost || failed || document.visibilityState !== 'visible') return false;
        if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return false;
        const bounds = canvas.getBoundingClientRect();
        if (clientX < bounds.left || clientX >= bounds.right || clientY < bounds.top || clientY >= bounds.bottom) return false;
        return renderer.hitTest(clientX - bounds.left, clientY - bounds.top);
      };
      hitTestRef.current = ownHitTest;
      if (motionRef) motionRef.current = port;
      schedule();
    }).catch(fail);
    return () => { controller.abort(); release(); };
  }, [coordinated, hitTestRef, motionRef]);

  return <canvas ref={canvasRef} className="white-dragon-canvas white-dragon-retake-canvas" aria-hidden="true"
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />;
}
