import { useEffect, useRef, type MutableRefObject } from 'react';
import {
  companionMotionRuntime,
  CompanionMotionController,
  motionIntensity,
} from '@cubismsdksamples/companionmotion';
import { useMode } from '@/context/mode-context';
import {
  createDragonMesh,
  dragonBlink,
  dragonMouth,
  fitDragon,
  hitDragon,
  isDragonEffectCue,
  poseDragon,
  sampleDragonEffect,
  type DragonEffect,
  type DragonEffectCue,
  type DragonLayout,
} from '@/utils/white-dragon-rig';
import { createDragonAlphaMask, createDragonRenderer, prepareDragonArtwork, type DragonRenderer } from '@/utils/white-dragon-renderer';

export interface WhiteDragonMotionPort {
  point(x: number, y: number): void;
  leave(): void;
  interact(active: boolean): void;
  tap(): void;
  playEffect(cue: DragonEffectCue): boolean;
  clearEffect(): void;
}

interface Props {
  onReady(ready: boolean): void;
  hitTestRef: MutableRefObject<((clientX: number, clientY: number) => boolean) | null>;
  motionRef?: MutableRefObject<WhiteDragonMotionPort | null>;
}

interface LipModel {
  _wavFileHandler?: { getRms(): number };
}

/** The mounted Cubism renderer advances its WAV handler against audible playback. */
function currentRms(): number {
  const manager = (window as Window & {
    getLive2DManager?: () => { getModel(index: number): LipModel | null };
  }).getLive2DManager?.();
  return manager?.getModel(0)?._wavFileHandler?.getRms() ?? 0;
}

export default function WhiteDragonCanvas({ onReady, hitTestRef, motionRef }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const readyCallback = useRef(onReady);
  readyCallback.current = onReady;
  const { mode } = useMode();
  const desktop = useRef(mode === 'pet');
  desktop.current = mode === 'pet';

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const image = new Image();
    const mesh = createDragonMesh();
    const motion = new CompanionMotionController();
    let renderer: DragonRenderer | null = null;
    let artwork: HTMLCanvasElement | null = null;
    let layout: DragonLayout | null = null;
    let viewWidth = 0;
    let viewHeight = 0;
    let request = 0;
    let lastFrame: number | undefined;
    let elapsed = 0;
    let mouth = 0;
    let interacting = false;
    let activeEffect: { cue: DragonEffectCue; start: number; from: DragonEffect | null } | null = null;
    let renderedEffect: DragonEffect | null = null;
    let appendageIntensity = motionIntensity(companionMotionRuntime.getProfile());
    let ready = false;
    let alive = true;
    let failed = false;
    let lastDesktop = desktop.current;
    let previewRevision = companionMotionRuntime.getPreviewRevision();
    let cancelRevision = companionMotionRuntime.getCancelRevision();

    const clearEffect = () => {
      activeEffect = null;
      renderedEffect = null;
    };
    const port: WhiteDragonMotionPort = {
      point: (x, y) => motion.point(x, y),
      leave: () => motion.releasePointer(),
      interact: (active) => {
        interacting = active;
        motion.setInteraction(active);
        if (active) clearEffect();
      },
      tap: () => {
        if (motion.tap(companionMotionRuntime.getProfile())) clearEffect();
      },
      playEffect: (cue) => {
        if (!ready || failed || interacting || document.visibilityState !== 'visible'
          || !motionIntensity(companionMotionRuntime.getProfile()) || !isDragonEffectCue(cue)) return false;
        activeEffect = { cue: { ...cue }, start: elapsed, from: renderedEffect };
        return true;
      },
      clearEffect,
    };

    const release = () => {
      cancelAnimationFrame(request);
      request = 0;
      renderer?.dispose();
      renderer = null;
      hitTestRef.current = null;
      if (motionRef?.current === port) motionRef.current = null;
    };
    const fail = (error: unknown) => {
      if (!alive || failed) return;
      failed = true;
      release();
      console.warn('White Dragon renderer fell back to the original character.', error);
      readyCallback.current(false);
    };
    const resize = () => {
      viewWidth = canvas.clientWidth;
      viewHeight = canvas.clientHeight;
      lastDesktop = desktop.current;
      layout = artwork ? fitDragon(viewWidth, viewHeight, artwork.width, artwork.height, lastDesktop) : null;
      if (!layout) return;
      const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
      const width = Math.round(viewWidth * dpr);
      const height = Math.round(viewHeight * dpr);
      if (width !== canvas.width) canvas.width = width;
      if (height !== canvas.height) canvas.height = height;
      schedule();
    };
    function schedule(): void {
      if (renderer && layout && !request && document.visibilityState === 'visible') {
        request = requestAnimationFrame(draw);
      }
    }
    function draw(now: number): void {
      request = 0;
      if (!renderer || document.visibilityState !== 'visible') return;
      const profile = companionMotionRuntime.getProfile();
      const animated = profile.mode === 'natural' && !profile.reducedMotion;
      const targetFps = profile.focus === 'work' ? 15 : animated ? 60 : 30;
      const step = 1000 / targetFps;
      if (lastFrame !== undefined && now - lastFrame < step - .75) {
        schedule();
        return;
      }
      const delta = lastFrame === undefined ? step / 1000 : Math.min(.1, (now - lastFrame) / 1000);
      lastFrame = now;
      elapsed += delta;
      if (lastDesktop !== desktop.current) resize();
      if (!layout) {
        schedule();
        return;
      }
      const nextPreview = companionMotionRuntime.getPreviewRevision();
      const nextCancel = companionMotionRuntime.getCancelRevision();
      if (cancelRevision !== nextCancel) {
        cancelRevision = nextCancel;
        previewRevision = nextPreview;
        motion.cancel();
        clearEffect();
      } else if (previewRevision !== nextPreview) {
        previewRevision = nextPreview;
        if (motion.play(companionMotionRuntime.getPreviewGesture(), profile)) clearEffect();
      }
      const pose = motion.sample(delta, { ...profile, desktopIdleEligible: false });
      const intensity = motionIntensity(profile);
      appendageIntensity += (intensity - appendageIntensity) * (1 - Math.exp(-delta / .18));
      const age = activeEffect ? elapsed - activeEffect.start : 0;
      const effect = activeEffect && sampleDragonEffect(activeEffect.cue, age, intensity);
      if (!effect) {
        clearEffect();
      } else if (activeEffect?.from && age < .22) {
        const progress = age / .22;
        const weight = progress * progress * (3 - 2 * progress);
        for (const key of Object.keys(effect) as (keyof DragonEffect)[]) {
          effect[key] = activeEffect.from[key] * (1 - weight) + effect[key] * weight;
        }
      }
      renderedEffect = effect;
      poseDragon(mesh, pose, elapsed, appendageIntensity, effect);
      const targetMouth = dragonMouth(currentRms());
      const speed = targetMouth > mouth ? .032 : .068;
      mouth = targetMouth === 0 && profile.activity !== 'speaking'
        ? 0 : mouth + (targetMouth - mouth) * (1 - Math.exp(-delta / speed));
      const leftBlink = dragonBlink(elapsed);
      const rightBlink = dragonBlink(elapsed - .011);
      try {
        renderer.draw({
          layout, viewWidth, viewHeight,
          eyeX: pose.eyeX + (effect?.eyeX ?? 0),
          eyeY: pose.eyeY + (effect?.eyeY ?? 0),
          leftBlink: leftBlink + (1 - leftBlink) * (effect?.leftLid ?? 0),
          rightBlink: rightBlink + (1 - rightBlink) * (effect?.rightLid ?? 0),
          blush: effect?.blush ?? 0,
          mouth,
        });
      } catch (error) {
        fail(error);
        return;
      }
      if (!ready) {
        ready = true;
        readyCallback.current(true);
      }
      schedule();
    }
    const visibility = () => {
      lastFrame = undefined;
      previewRevision = companionMotionRuntime.getPreviewRevision();
      if (document.visibilityState !== 'visible') {
        cancelAnimationFrame(request);
        request = 0;
        interacting = false;
        motion.setInteraction(false);
        motion.cancel();
        motion.releasePointer();
        clearEffect();
      } else {
        schedule();
      }
    };
    const contextLost = () => fail(new Error('DRAGON_WEBGL_LOST'));
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    document.addEventListener('visibilitychange', visibility);
    canvas.addEventListener('webglcontextlost', contextLost);
    image.onload = () => {
      if (!alive || failed) return;
      try {
        artwork = prepareDragonArtwork(image);
        const mask = createDragonAlphaMask(artwork);
        renderer = createDragonRenderer(canvas, artwork, mesh);
        hitTestRef.current = (clientX, clientY) => {
          if (!ready || !layout) return false;
          const bounds = canvas.getBoundingClientRect();
          if (clientX < bounds.left || clientX >= bounds.right || clientY < bounds.top || clientY >= bounds.bottom) return false;
          const x = (clientX - bounds.left - layout.left) / layout.width;
          const y = (clientY - bounds.top - layout.top) / layout.height;
          return hitDragon(mesh, mask, x, y);
        };
        if (motionRef) motionRef.current = port;
        resize();
        schedule();
      } catch (error) {
        fail(error);
      }
    };
    image.onerror = () => fail(new Error('DRAGON_ARTWORK_UNAVAILABLE'));
    image.src = new URL('./characters/white-dragon.png', document.baseURI).href;
    return () => {
      alive = false;
      image.onload = null;
      image.onerror = null;
      observer.disconnect();
      document.removeEventListener('visibilitychange', visibility);
      canvas.removeEventListener('webglcontextlost', contextLost);
      release();
    };
  }, [hitTestRef, motionRef]);

  return <canvas ref={canvasRef} className="white-dragon-canvas" aria-hidden="true"
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />;
}
