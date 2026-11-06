import { useEffect, useRef, type ComponentProps } from 'react';
import { companionMotionRuntime, CompanionMotionController, motionIntensity,
  type CharacterGesture } from '@cubismsdksamples/companionmotion';
import { useMode } from '@/context/mode-context';
import { dragonBlink, dragonMouth, fitDragon, isDragonEffectCue, sampleDragonEffect,
  type DragonEffectCue, type DragonLayout } from '@/utils/white-dragon-rig';
import { preloadWhiteDragonPuppetAssets, sampleWhiteDragonPuppetPlacements,
  type WhiteDragonPuppetAssets } from '@/utils/white-dragon-puppet';
import { createWhiteDragonPuppetRenderer, type DragonPuppetRenderer } from '@/utils/white-dragon-puppet-renderer';
import { createDragonPuppetMotion, whiteDragonPuppetRest } from '@/utils/white-dragon-puppet-motion';
import { desktopRoaming } from '@/utils/desktop-roaming';
import type WhiteDragonCanvas from './white-dragon-canvas';
import type { WhiteDragonMotionPort } from './white-dragon-canvas';
import type { PetRoamState } from '../../../../shared/astra';

type Props = ComponentProps<typeof WhiteDragonCanvas>;
const previewCues: Record<CharacterGesture, DragonEffectCue> = {
  greet: { gesture: 'wave', emotion: 'warm' },
  nod: { gesture: 'bow', emotion: 'warm' },
  curious: { gesture: 'listen', emotion: 'curious' },
  'look-around': { gesture: 'lookaround' },
};

/** The existing audio manager advances this RMS against audible CPU TTS. */
function currentRms(): number {
  try {
    const manager = (window as Window & { getLive2DManager?: () => {
      getModel(index: number): { _wavFileHandler?: { getRms(): number } } | null;
    } }).getLive2DManager?.();
    const value = manager?.getModel(0)?._wavFileHandler?.getRms() ?? 0;
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  } catch { return 0; }
}

/** One canonical puppet and one GPU context. This adapter never moves the native
 * window or replaces the selected character; the existing hooks own those jobs. */
export default function WhiteDragonPuppetCanvas({ onReady, hitTestRef, motionRef }: Props): JSX.Element {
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
    const interaction = new CompanionMotionController();
    const puppet = createDragonPuppetMotion();
    let renderer: DragonPuppetRenderer | null = null;
    let assets: WhiteDragonPuppetAssets | null = null;
    let layout: DragonLayout | null = null;
    let viewWidth = 0, viewHeight = 0, renderDeviceScale = 0;
    let request = 0, elapsed = 0, mouth = 0;
    let lastFrame: number | undefined;
    let alive = true, failed = false, ready = false, interacting = false;
    let lastDesktop = desktop.current;
    let previewRevision = companionMotionRuntime.getPreviewRevision();
    let cancelRevision = companionMotionRuntime.getCancelRevision();
    let activeEffect: { cue: DragonEffectCue; start: number } | null = null;
    let travel: { state: PetRoamState; receivedAt: number; sourceDistance: number } | null = null;
    let lastRunId = -1, finishedRunId = -1;
    let observer: ResizeObserver | null = null;
    let ownHitTest: ((clientX: number, clientY: number) => boolean) | null = null;
    const profileKey = () => {
      const profile = companionMotionRuntime.getProfile();
      return `${profile.mode}:${profile.reducedMotion}:${profile.focus}`;
    };
    let lastPolicy = profileKey();

    function stopTravel(notifyNative = true): void {
      if (!travel) return;
      finishedRunId = Math.max(finishedRunId, travel.state.runId);
      travel = null;
      // Native movement has a single owner. No CSS translation is added here.
      if (notifyNative) desktopRoaming.stop();
      schedule();
    }
    function clearEffect(): void {
      activeEffect = null;
      stopTravel();
      // Keep puppet spring positions/velocities so arms, cloth and feet settle.
      schedule();
    }
    function canInteract(): boolean {
      return alive && ready && !failed && !interacting && document.visibilityState === 'visible'
        && motionIntensity(companionMotionRuntime.getProfile()) > 0;
    }
    function playEffect(cue: DragonEffectCue): boolean {
      if (!canInteract() || !isDragonEffectCue(cue)) return false;
      const profile = companionMotionRuntime.getProfile();
      if (cue.choreography && (profile.mode !== 'natural' || profile.focus === 'work')) {
        cue = { emotion: cue.emotion ?? (cue.choreography === 'armsfold' ? 'proud' : 'curious') };
      }
      // Walk is driven solely by an accepted native route. An attention cue may
      // suggest a sway, but cannot invent sliding feet inside a stationary window.
      if (cue.choreography === 'walk') cue = { emotion: cue.emotion, gesture: 'sway' };
      activeEffect = { cue: { ...cue }, start: elapsed };
      schedule();
      return true;
    }
    const port: WhiteDragonMotionPort = {
      point: (x, y) => interaction.point(x, y),
      leave: () => interaction.releasePointer(),
      interact: active => {
        interacting = active; interaction.setInteraction(active);
        if (active) clearEffect();
      },
      tap: () => {
        if (canInteract() && interaction.tap(companionMotionRuntime.getProfile())) {
          stopTravel();
          playEffect(previewCues.nod);
        }
      },
      playEffect,
      clearEffect,
      startTravel: (state, receivedAt) => {
        const profile = companionMotionRuntime.getProfile();
        if (!canInteract() || !desktop.current || !layout || profile.mode !== 'natural'
          || profile.reducedMotion || profile.focus === 'work' || profile.activity !== 'idle'
          || !state || !state.moving || !Number.isSafeInteger(state.runId) || state.runId < 0
          || state.runId <= finishedRunId || state.runId < lastRunId
          || ![state.durationMs, state.elapsedMs, state.distancePx, receivedAt].every(Number.isFinite)
          || state.durationMs <= 0 || state.elapsedMs < 0 || state.elapsedMs >= state.durationMs
          || state.distancePx <= 0 || receivedAt < 0 || !['left', 'right'].includes(state.direction)) return false;
        if (travel?.state.runId === state.runId) return true;
        lastRunId = state.runId;
        travel = { state: { ...state }, receivedAt,
          sourceDistance: state.distancePx * whiteDragonPuppetRest.height / layout.height };
        schedule();
        return true;
      },
      stopTravel: () => stopTravel(),
    };

    function release(): void {
      stopTravel();
      cancelAnimationFrame(request); request = 0;
      observer?.disconnect(); observer = null;
      document.removeEventListener('visibilitychange', visibility);
      renderer?.dispose(); renderer = null; assets = null;
      if (hitTestRef.current === ownHitTest) hitTestRef.current = null;
      if (motionRef?.current === port) motionRef.current = null;
      ownHitTest = null;
      canvas.dataset.ready = 'false';
    }
    function fail(error: unknown): void {
      if (!alive || failed) return;
      failed = true; ready = false;
      release();
      console.warn('White Dragon puppet unavailable; keeping the selected character in static mode.', error);
      readyCallback.current(false);
    }
    function resize(): void {
      if (!alive || failed) return;
      viewWidth = canvas.clientWidth; viewHeight = canvas.clientHeight;
      lastDesktop = desktop.current;
      const next = fitDragon(viewWidth, viewHeight, whiteDragonPuppetRest.width, whiteDragonPuppetRest.height, lastDesktop);
      // The route is measured at the character's accepted CSS size. Resizing
      // mid-route requires a native stop, not a new stride scale halfway through.
      if (travel && (!next || !layout || Math.abs(next.height - layout.height) > .1 || !lastDesktop)) stopTravel();
      layout = next;
      renderDeviceScale = window.devicePixelRatio || 1;
      schedule();
    }
    function schedule(): void {
      if (alive && !failed && renderer && assets && layout && !request && document.visibilityState === 'visible') {
        request = requestAnimationFrame(draw);
      }
    }
    function draw(now: number): void {
      request = 0;
      if (!alive || failed || !renderer || !assets || document.visibilityState !== 'visible') return;
      if (renderer.lost) { fail(new Error('DRAGON_PUPPET_WEBGL_LOST')); return; }
      const profile = companionMotionRuntime.getProfile();
      const animated = profile.mode === 'natural' && !profile.reducedMotion;
      const fps = profile.focus === 'work' ? 15 : animated ? 60 : 30;
      const step = 1000 / fps;
      if (lastFrame !== undefined && now - lastFrame < step - .75) { schedule(); return; }
      const delta = lastFrame === undefined ? step / 1000 : Math.max(0, Math.min(.1, (now - lastFrame) / 1000));
      lastFrame = now; elapsed += delta;
      if (lastDesktop !== desktop.current || renderDeviceScale !== (window.devicePixelRatio || 1)
        || viewWidth !== canvas.clientWidth || viewHeight !== canvas.clientHeight) resize();
      if (!layout) return;
      const nextPreview = companionMotionRuntime.getPreviewRevision(), nextCancel = companionMotionRuntime.getCancelRevision();
      if (nextCancel !== cancelRevision) {
        cancelRevision = nextCancel; previewRevision = nextPreview;
        interaction.cancel(); clearEffect();
      } else if (nextPreview !== previewRevision) {
        previewRevision = nextPreview;
        const gesture = companionMotionRuntime.getPreviewGesture();
        if (interaction.play(gesture, profile)) playEffect(previewCues[gesture]);
      }
      const policy = profileKey();
      if (policy !== lastPolicy) {
        lastPolicy = policy;
        if (!animated || profile.focus === 'work') { interaction.cancel(); clearEffect(); }
      }
      if (travel && (!desktop.current || !animated || profile.focus === 'work' || interacting)) stopTravel();
      const pointer = interaction.sample(delta, { ...profile, desktopIdleEligible: false });
      const effectAge = activeEffect ? elapsed - activeEffect.start : 0;
      if (activeEffect) {
        const choreographyDuration = activeEffect.cue.choreography === 'armsfold' ? 4.8
          : activeEffect.cue.choreography === 'turn' ? 3.2 : 0;
        if (effectAge >= choreographyDuration && !sampleDragonEffect(activeEffect.cue, effectAge, 1)) activeEffect = null;
      }
      const targetMouth = dragonMouth(currentRms());
      const smoothing = targetMouth > mouth ? .032 : .068;
      mouth = targetMouth === 0 && profile.activity !== 'speaking' ? 0
        : mouth + (targetMouth - mouth) * (1 - Math.exp(-delta / smoothing));
      const route = travel;
      const walkElapsed = route ? Math.min(route.state.durationMs,
        route.state.elapsedMs + Math.max(0, now - route.receivedAt)) / 1000 : 0;
      try {
        const pose = puppet.sample({ elapsed, dt: delta,
          cue: activeEffect?.cue, cueAge: effectAge,
          pointer: { x: pointer.eyeX / .42, y: pointer.eyeY / .34 },
          mouth, intensity: motionIntensity(profile), reducedMotion: profile.reducedMotion,
          walk: route ? { elapsed: walkElapsed, duration: route.state.durationMs / 1000,
            distance: route.sourceDistance, direction: route.state.direction === 'left' ? -1 : 1 } : undefined,
        });
        const leftBlink = dragonBlink(elapsed), rightBlink = dragonBlink(elapsed - .011);
        renderer.draw(sampleWhiteDragonPuppetPlacements(assets, pose), {
          width: viewWidth, height: viewHeight, layout, deviceScale: renderDeviceScale,
          face: { eyeX: pose.face.gazeX, eyeY: pose.face.gazeY,
            leftBlink: leftBlink + (1 - leftBlink) * pose.face.leftLid,
            rightBlink: rightBlink + (1 - rightBlink) * pose.face.rightLid,
            blush: pose.face.blush, mouth: pose.face.mouth },
        });
        if (!alive || failed || renderer.lost) return;
        canvas.dataset.action = route ? 'walk' : activeEffect?.cue.choreography ?? activeEffect?.cue.gesture ?? 'idle';
      } catch (error) { fail(error); return; }
      if (route && walkElapsed >= route.state.durationMs / 1000) stopTravel(false);
      if (!ready) { ready = true; canvas.dataset.ready = 'true'; readyCallback.current(true); }
      schedule();
    }
    function visibility(): void {
      lastFrame = undefined;
      previewRevision = companionMotionRuntime.getPreviewRevision();
      if (document.visibilityState !== 'visible') {
        cancelAnimationFrame(request); request = 0;
        interacting = false; interaction.setInteraction(false); interaction.cancel(); interaction.releasePointer();
        clearEffect();
      } else schedule();
    }

    canvas.dataset.ready = 'false';
    observer = new ResizeObserver(resize); observer.observe(canvas);
    document.addEventListener('visibilitychange', visibility);
    void preloadWhiteDragonPuppetAssets().then(loaded => {
      if (!alive || failed) return;
      try {
        assets = loaded;
        const created = createWhiteDragonPuppetRenderer(canvas, loaded.parts, {
          canonicalWidth: whiteDragonPuppetRest.width, canonicalHeight: whiteDragonPuppetRest.height,
          onContextLost: () => fail(new Error('DRAGON_PUPPET_WEBGL_LOST')),
        });
        if (!alive || failed) { created.dispose(); return; }
        renderer = created;
        ownHitTest = (clientX, clientY) => {
          if (!alive || !ready || failed || !renderer || !layout || document.visibilityState !== 'visible') return false;
          if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return false;
          const bounds = canvas.getBoundingClientRect();
          if (clientX < bounds.left || clientX >= bounds.right || clientY < bounds.top || clientY >= bounds.bottom) return false;
          return renderer.hitTest(clientX - bounds.left, clientY - bounds.top);
        };
        hitTestRef.current = ownHitTest;
        if (motionRef) motionRef.current = port;
        resize();
      } catch (error) { fail(error); }
    }).catch(fail);
    return () => { alive = false; release(); };
  }, [hitTestRef, motionRef]);

  return <canvas ref={canvasRef} className="white-dragon-canvas white-dragon-puppet-canvas" aria-hidden="true"
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />;
}
