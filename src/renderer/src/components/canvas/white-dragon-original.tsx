import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useMode } from '@/context/mode-context';
import { createStaticDragon } from '@/utils/white-dragon-fallback';
import { companionMotionRuntime, motionIntensity } from '@cubismsdksamples/companionmotion';
import { dragonBlink, dragonMouth } from '@/utils/white-dragon-rig';
import { neutralWhiteDragonOriginalPose, sampleWhiteDragonOriginalAction, whiteDragonOriginalActionForActivity,
  whiteDragonOriginalActions, type WhiteDragonOriginalAction, type WhiteDragonOriginalPose } from '@/utils/white-dragon-original-motion';

interface Props {
  hitTestRef: MutableRefObject<((clientX: number, clientY: number) => boolean) | null>;
}

function audioRms(): number {
  try {
    const app = window as Window & { getLive2DManager?: () => { getModel(index: number): {
      _wavFileHandler?: { getRms(): number };
    } | null } };
    return app.getLive2DManager?.()?.getModel(0)?._wavFileHandler?.getRms() ?? 0;
  } catch { return 0; }
}

const duration = new Map(whiteDragonOriginalActions.map(action => [action.id, action.duration]));
const channels = Object.keys(neutralWhiteDragonOriginalPose) as (keyof WhiteDragonOriginalPose)[];
function mix(from: Readonly<WhiteDragonOriginalPose>, to: Readonly<WhiteDragonOriginalPose>, t: number): Readonly<WhiteDragonOriginalPose> {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const weight = t * t * (3 - 2 * t), pose = { ...to };
  for (const channel of channels) pose[channel] = from[channel] + (to[channel] - from[channel]) * weight;
  return pose;
}

export default function WhiteDragonOriginal({ hitTestRef }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef<ReturnType<typeof createStaticDragon> | null>(null);
  const { mode } = useMode();
  const desktopRef = useRef(mode === 'pet');
  desktopRef.current = mode === 'pet';
  const [fallback, setFallback] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let alive = true;
    const image = new Image();
    let reported = false;
    let request = 0, start = 0, previous = 0, mouth = 0;
    let activity = companionMotionRuntime.getProfile().activity;
    let pose = neutralWhiteDragonOriginalPose;
    let action: { id: WhiteDragonOriginalAction; started: number; from: Readonly<WhiteDragonOriginalPose> } | null = null;
    let returnToRest: { started: number; from: Readonly<WhiteDragonOriginalPose> } | null = null;
    const begin = (id: WhiteDragonOriginalAction, now: number) => {
      returnToRest = null;
      action = { id, started: now, from: pose };
    };
    const preview = (event: Event) => {
      const id = (event as CustomEvent<WhiteDragonOriginalAction>).detail;
      if (duration.has(id) && motionIntensity(companionMotionRuntime.getProfile()) > 0) begin(id, performance.now());
    };
    const stop = () => {
      if (action) returnToRest = { started: performance.now(), from: pose };
      action = null;
    };
    const tick = (now: number) => {
      if (!alive) return;
      request = requestAnimationFrame(tick);
      if (document.visibilityState !== 'visible' || now - previous < 1000 / 30 - 1) return;
      const elapsed = Math.min(.12, (now - previous) / 1000);
      previous = now;
      const profile = companionMotionRuntime.getProfile(), intensity = motionIntensity(profile);
      if (!intensity) { action = null; returnToRest = null; }
      if (activity !== profile.activity) {
        activity = profile.activity;
        const automatic = whiteDragonOriginalActionForActivity(activity);
        if (!action && !returnToRest && automatic && intensity > 0) begin(automatic, now);
      }
      pose = neutralWhiteDragonOriginalPose;
      if (action) {
        const age = (now - action.started) / 1000;
        if (age >= duration.get(action.id)!) { action = null; start = now; }
        else pose = mix(action.from, sampleWhiteDragonOriginalAction(action.id, age, intensity), age / .20);
      } else if (returnToRest) {
        const progress = (now - returnToRest.started) / 200;
        pose = mix(returnToRest.from, neutralWhiteDragonOriginalPose, progress);
        if (progress >= 1) { returnToRest = null; start = now; }
      }
      const blink = !action && !returnToRest && !profile.reducedMotion ? dragonBlink((now - start) / 1000) : 0;
      const target = profile.activity === 'speaking' ? dragonMouth(audioRms()) : 0;
      mouth += (target - mouth) * (1 - Math.exp(-elapsed / (target > mouth ? .034 : .065)));
      if (mouth < .009 && !target) mouth = 0;
      try {
        drawingRef.current?.draw(pose === neutralWhiteDragonOriginalPose && !blink && !mouth ? undefined
          : { ...pose, leftBlink: Math.max(blink, pose.leftBlink), rightBlink: Math.max(blink, pose.rightBlink), mouth });
      } catch {
        cancelAnimationFrame(request);
        setFallback(image.src);
      }
      if (canvas.dataset.action !== (action?.id ?? 'idle')) canvas.dataset.action = action?.id ?? 'idle';
      const mouthLevel = mouth > .009 ? mouth.toFixed(3) : '0';
      if (canvas.dataset.mouth !== mouthLevel) canvas.dataset.mouth = mouthLevel;
    };
    const resize = () => {
      if (!drawingRef.current?.resize(desktopRef.current, window.devicePixelRatio)) return;
      canvas.dataset.ready = 'true';
      if (!reported) {
        reported = true;
        void window.astra?.reportOriginalDragonFrame?.({ width: canvas.width, height: canvas.height }).catch(() => {});
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    image.onload = () => {
      if (!alive) return;
      try {
        const drawing = createStaticDragon(canvas, image);
        drawingRef.current = drawing;
        hitTestRef.current = drawing.hitTest;
        resize();
        start = previous = performance.now();
        request = requestAnimationFrame(tick);
      } catch { setFallback(image.src); }
    };
    image.onerror = () => { if (alive) setUnavailable(true); };
    image.src = new URL('./characters/white-dragon.png', document.baseURI).href;
    window.addEventListener('astra-original-dragon-action', preview);
    window.addEventListener('astra-stop-audio', stop);
    return () => {
      alive = false;
      cancelAnimationFrame(request);
      window.removeEventListener('astra-original-dragon-action', preview);
      window.removeEventListener('astra-stop-audio', stop);
      image.onload = null;
      image.onerror = null;
      observer.disconnect();
      const drawing = drawingRef.current;
      if (drawing && hitTestRef.current === drawing.hitTest) hitTestRef.current = null;
      drawing?.dispose();
      drawingRef.current = null;
    };
  }, [hitTestRef]);
  useEffect(() => { drawingRef.current?.resize(mode === 'pet', window.devicePixelRatio); }, [mode]);

  return <>
    <canvas ref={canvasRef} className="white-dragon-static" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
    {fallback && <img src={fallback} alt="白龙原画" draggable={false} style={{ position: 'absolute', left: '50%',
      bottom: mode === 'pet' ? 52 : 6, transform: 'translateX(-50%)', width: '92%', height: '85%',
      objectFit: 'contain', objectPosition: 'bottom center', clipPath: 'inset(1.5% .34% 0 0)', pointerEvents: 'none' }} />}
    {unavailable && <p role="status">白龙原画暂时无法读取</p>}
  </>;
}
