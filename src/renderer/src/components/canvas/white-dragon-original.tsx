import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useMode } from '@/context/mode-context';
import { createStaticDragon } from '@/utils/white-dragon-fallback';
import { companionMotionRuntime, motionIntensity } from '@cubismsdksamples/companionmotion';
import { dragonBlink, dragonMouth } from '@/utils/white-dragon-rig';
import { localAudioPlayback } from '@/utils/audio-playback';
import { generationSession } from '@/utils/generation-session';
import { whiteDragonDialogueCues } from '@/utils/white-dragon-dialogue-cues';
import { neutralWhiteDragonOriginalPose } from '@/utils/white-dragon-original-motion';
import { constrainWhiteDragonPerformance, WhiteDragonPerformanceController } from '@/utils/white-dragon-performance-controller';
import { neutralWhiteDragonPerformancePose, whiteDragonPerformanceActions, type WhiteDragonPerformanceAction,
  type WhiteDragonPerformancePose } from '@/utils/white-dragon-performance-motion';
import { createWhiteDragonPerformanceRenderer } from '@/utils/white-dragon-performance-renderer';
import { createWhiteDragonFramePacer } from '@/utils/white-dragon-frame-pacer';
import { whiteDragonShows, WhiteDragonShowPlayer } from '@/utils/white-dragon-shows';
import { WhiteDragonFaceDirector, composeWhiteDragonLocalFace, type WhiteDragonLocalFaceId } from '@/utils/white-dragon-face-director';
import type { WhiteDragonFaceExpression } from '@/utils/white-dragon-original-face';
import { characterActionLoadingEvent, createCharacterActionLoading } from '@/utils/character-action-loading';
import { characterFacePreferences } from '@/utils/character-face';

export interface WhiteDragonAttention {
  point(x: number, y: number): void;
  leave(): void;
  interact(active: boolean): void;
  tap(): void;
}

interface Props {
  hitTestRef: MutableRefObject<((clientX: number, clientY: number) => boolean) | null>;
  attentionRef: MutableRefObject<WhiteDragonAttention | null>;
  still?: boolean;
}

const actions = new Set(whiteDragonPerformanceActions.map(action => action.id));
const shows = new Set(whiteDragonShows.map(action => action.id));
const poseChannels = Object.keys(neutralWhiteDragonPerformancePose) as (keyof WhiteDragonPerformancePose)[];
const clock = () => performance.now() / 1000;
const coarseAxis = (value: number) => value < -.34 ? -.58 : value > .34 ? .58 : 0;

export default function WhiteDragonOriginal({ hitTestRef, attentionRef, still = false }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const resizeRef = useRef<(() => void) | null>(null);
  const { mode, chatOpen } = useMode();
  const windowRef = useRef({ desktop: mode === 'pet', chatOpen });
  windowRef.current = { desktop: mode === 'pet', chatOpen };
  const [fallback, setFallback] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let alive = true, actionPreparing = false;
    const actionLoading = createCharacterActionLoading(detail => {
      actionPreparing = detail.phase === 'loading';
      window.dispatchEvent(new CustomEvent(characterActionLoadingEvent, { detail }));
    });
    const image = new Image();
    const controller = new WhiteDragonPerformanceController();
    let faceDirector: WhiteDragonFaceDirector | null = null;
    let faceLibrary: Readonly<Record<WhiteDragonLocalFaceId, WhiteDragonFaceExpression>> | null = null;
    let manualFaceAction: { id: string; at: number } | null = null;
    let faceLoadEpoch = 0;
    const updateFaceMode = () => {
      const epoch = ++faceLoadEpoch;
      faceLibrary = null;
      faceDirector = null;
      canvas.dataset.localFaceId = '';
      canvas.dataset.localFacePending = '';
      if (still || characterFacePreferences.getSnapshot().mode === 'basic') {
        canvas.dataset.localFace = 'basic';
        return;
      }
      faceDirector = new WhiteDragonFaceDirector();
      canvas.dataset.localFace = 'loading';
      void import('@/utils/white-dragon-local-face-presets').then(async ({ loadWhiteDragonLocalFace }) => {
        const ids = ['neutral', 'soft_smile', 'listening', 'shy'] as const;
        const entries = await Promise.all(ids.map(async id => [id, await loadWhiteDragonLocalFace(id)]));
        if (alive && epoch === faceLoadEpoch) {
          faceLibrary = Object.fromEntries(entries);
          canvas.dataset.localFace = 'ready';
        }
      }).catch(() => {
        if (alive && epoch === faceLoadEpoch) {
          faceDirector = null;
          canvas.dataset.localFace = 'unavailable';
        }
      });
    };
    const unsubscribeFace = characterFacePreferences.subscribe(updateFaceMode);
    updateFaceMode();
    const showPlayer = new WhiteDragonShowPlayer(playback => {
      const art = playback.sample(.049).art;
      if (art?.liveTile) return drawing?.prepareShow(art);
    });
    const frameDue = createWhiteDragonFramePacer();
    let drawing: ReturnType<typeof createWhiteDragonPerformanceRenderer> | null = null;
    let safeDrawing: ReturnType<typeof createStaticDragon> | null = null;
    let reported = false;
    let request = 0, previous = 0, lastDrawCost = 0, mouth = 0;
    let fastEnough = true;
    let listeningUntil = 0, attentionUntil = 0, blinkOrigin = clock();
    let panelOpen = windowRef.current.chatOpen, dragging = false;
    let pointer: { x: number; y: number; since: number; applied: boolean } | null = null;
    let lastTextSegment = '';
    let queuedGesture: WhiteDragonPerformanceAction | 'listen-greet' | undefined;
    const mark = (key: string, value: string) => {
      if (canvas.dataset[key] !== value) canvas.dataset[key] = value;
    };
    const playGesture = (id: NonNullable<typeof queuedGesture>, at: number) => {
      if (id === 'listen-greet') controller.previewGreeting(at);
      else controller.preview(id, at);
    };
    const preview = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (motionIntensity(companionMotionRuntime.getProfile()) <= 0) return;
      if (shows.has(id) || id === 'listen-greet' || actions.has(id as WhiteDragonPerformanceAction)) {
        manualFaceAction = { id, at: clock() };
      }
      if (shows.has(id)) {
        queuedGesture = undefined;
        const token = actionLoading.begin(whiteDragonShows.find(show => show.id === id)!.label);
        void showPlayer.play(id).then(ready => {
          if (actionLoading.finish(token, ready) && alive) mark('showArtwork', ready ? 'ready' : 'unavailable');
        }).catch(() => actionLoading.finish(token, false));
      } else if (id === 'listen-greet' || actions.has(id as WhiteDragonPerformanceAction)) {
        actionLoading.clear();
        const action = id as NonNullable<typeof queuedGesture>;
        const at = clock();
        const wasShowing = showPlayer.playing;
        showPlayer.stop(at);
        queuedGesture = wasShowing ? action : undefined;
        if (!wasShowing) playGesture(action, at);
      }
    };
    const stop = (event: Event) => {
      actionLoading.clear();
      const at = clock();
      const wasShowing = showPlayer.playing;
      manualFaceAction = null;
      faceDirector?.interrupt(at);
      const newTurn = (event as CustomEvent<{ reason?: string }>).detail?.reason === 'new-turn';
      queuedGesture = undefined;
      showPlayer.stop(at);
      if (newTurn && !wasShowing) {
        listeningUntil = 0;
        return;
      }
      listeningUntil = newTurn ? at + .64 : Math.max(listeningUntil, at + 1.45);
      controller.interrupt(at, null);
    };
    const attention: WhiteDragonAttention = {
      point(x, y) {
        if (dragging || !Number.isFinite(x) || !Number.isFinite(y)) return;
        const targetX = coarseAxis(x), targetY = coarseAxis(y);
        if (!pointer || pointer.x !== targetX || pointer.y !== targetY) {
          pointer = { x: targetX, y: targetY, since: clock(), applied: false };
        }
      },
      leave() { pointer = null; },
      interact(active) { dragging = active; if (active) pointer = null; },
      tap() {
        const at = clock();
        attentionUntil = at + 1.25;
        controller.attend(0, .12, at);
      },
    };
    attentionRef.current = attention;

    const resize = () => {
      const desktop = windowRef.current.desktop;
      const ready = drawing?.resize(window.devicePixelRatio, desktop)
        || safeDrawing?.resize(desktop, window.devicePixelRatio);
      if (!ready) return;
      canvas.dataset.ready = 'true';
      if (!reported) {
        reported = true;
        void window.astra?.reportOriginalDragonFrame?.({ width: canvas.width, height: canvas.height }).catch(() => {});
      }
    };
    resizeRef.current = resize;

    const useSafeDrawing = () => {
      if (safeDrawing) return false;
      const failed = drawing;
      drawing = null;
      failed?.dispose();
      try {
        safeDrawing = createStaticDragon(canvas, image);
        hitTestRef.current = safeDrawing.hitTest;
        mark('renderer', 'original-fallback');
        resize();
        return true;
      } catch { return false; }
    };
    const tick = (now: number) => {
      if (!alive) return;
      request = requestAnimationFrame(tick);
      const profile = companionMotionRuntime.getProfile();
      const active = generationSession.getSnapshot().active;
      const cues = whiteDragonDialogueCues.sample();
      const cue = cues && generationSession.accepts(cues.requestId) ? cues : null;
      const voiced = cue?.source === 'audio' && !['ended', 'stopped', 'error'].includes(cue.state);
      const fast = fastEnough && (showPlayer.playing || voiced || profile.activity !== 'idle' || !windowRef.current.desktop);
      const fps = fast ? 60 : 30;
      if (document.visibilityState !== 'visible' || !frameDue(now, fps)) return;
      // A queued rAF can retain a timestamp from before an awaited bitmap
      // load. Keep that stamp for pacing only; action, audio and Stop share
      // the current monotonic clock so the next frame cannot skip the entry.
      const wallAt = performance.now();
      const intervalMs = Math.max(0, wallAt - previous);
      const elapsed = Math.min(.12, intervalMs / 1000);
      previous = wallAt;
      const at = wallAt / 1000, intensity = motionIntensity(profile);
      const poseStarted = performance.now();
      const busy = Boolean(active && generationSession.isBusy() && !active.stopping && !active.invalidated);
      const requestId = active && generationSession.accepts(active.request_id) ? active.request_id : null;
      if (windowRef.current.chatOpen !== panelOpen) {
        panelOpen = windowRef.current.chatOpen;
        if (panelOpen && !busy) attentionUntil = at + 1.15;
      }
      if (!busy && pointer && !pointer.applied && at - pointer.since >= .16 && !dragging && intensity > 0) {
        pointer.applied = true;
        attentionUntil = at + 1.35;
        controller.attend(pointer.x, pointer.y, at);
      }
      const speaking = voiced || profile.activity === 'speaking' || (busy && cue?.source === 'audio');
      const answering = busy && (active?.state === 'answering' || cue?.source === 'text');
      const activity = profile.activity === 'listening' || (!speaking && !answering && at < listeningUntil) ? 'listening'
        : speaking ? 'speaking'
          : answering ? 'text'
            : busy || profile.activity === 'thinking' ? 'thinking'
              : at < attentionUntil ? 'attention' : 'idle';
      controller.setState(activity, at, requestId);
      if (cue?.source === 'audio') {
        controller.playback(cue, at);
      } else if (cue?.source === 'text') {
        const id = `${cue.requestId}/${cue.segmentId}`;
        if (lastTextSegment !== id) {
          lastTextSegment = id;
          controller.textSegment(cue.requestId, cue.segmentId, cue.intent, at);
        }
      }
      if (!intensity) {
        actionLoading.clear();
        queuedGesture = undefined;
        showPlayer.clear();
      }
      const show = showPlayer.sample(at);
      if (!show && queuedGesture) {
        const gesture = queuedGesture;
        queuedGesture = undefined;
        playGesture(gesture, at);
      }
      const ambient = controller.sample(at, intensity);
      let sampled = ambient;
      if (show) {
        const blended = { ...ambient };
        for (const channel of poseChannels) {
          blended[channel] = ambient[channel] * (1 - show.blend) + (show.frame.pose?.[channel] ?? 0) * show.blend;
        }
        sampled = constrainWhiteDragonPerformance(blended);
      }
      const action = show?.id ?? controller.getAction(at);
      const blink = intensity ? dragonBlink(at - blinkOrigin) : 0;
      const idle = activity === 'idle' && action === 'none';
      const pose: Readonly<WhiteDragonPerformancePose> = idle || blink ? {
        ...sampled, leftBlink: Math.max(blink, sampled.leftBlink), rightBlink: Math.max(blink, sampled.rightBlink),
        // At rest, breath changes by hundredths of a screen pixel. Reuse
        // that raster between visible changes instead of repainting at 30 Hz.
        breath: idle ? Math.round(sampled.breath * 40) / 40 : sampled.breath,
      } : sampled;
      const target = dragonMouth(localAudioPlayback.getRms());
      mouth += (target - mouth) * (1 - Math.exp(-elapsed / (target > mouth ? .034 : .065)));
      if (mouth < .009 && !target) mouth = 0;
      const showFrame = show?.frame.bodySupport
        ? { ...show.frame, bodySupport: show.frame.bodySupport * show.blend }
        : show?.frame;
      if (manualFaceAction && !actionPreparing && !queuedGesture && !showPlayer.playing && at - manualFaceAction.at > .10
        && !(manualFaceAction.id === 'listen-greet' ? action === 'listen' || action === 'greet' : action === manualFaceAction.id)) manualFaceAction = null;
      const selection = faceDirector && faceLibrary && intensity ? faceDirector.sample({
        at, requestId, activity: controller.getActivity(), cue, manualAction: manualFaceAction?.id,
        leftBlink: pose.leftBlink, rightBlink: pose.rightBlink,
      }) : null;
      const composed = selection && faceLibrary ? composeWhiteDragonLocalFace(pose, showFrame, selection, faceLibrary) : null;
      if (selection) { mark('localFaceId', selection.id); mark('localFacePending', selection.pending ?? ''); }
      const drawStarted = performance.now();
      try {
        drawing?.draw(intensity ? composed?.pose ?? pose : undefined, mouth, at, composed?.frame ?? showFrame);
        safeDrawing?.draw({ ...neutralWhiteDragonOriginalPose, eyeX: pose.gazeX, eyeY: pose.gazeY,
          leftBlink: pose.leftBlink, rightBlink: pose.rightBlink, blush: pose.blush, mouth });
      } catch {
        if (!useSafeDrawing()) {
          cancelAnimationFrame(request);
          setFallback(image.src);
        }
      }
      lastDrawCost += ((performance.now() - drawStarted) - lastDrawCost) * .18;
      // Keep adjacent costly and cheap poses from changing the cadence twice.
      fastEnough = lastDrawCost < (fastEnough ? 15 : 10);
      mark('activity', activity);
      mark('action', action);
      mark('showPhase', show?.frame.phase ?? '');
      if (canvas.hasAttribute('data-measure-animation')) mark('showTime', show?.seconds.toFixed(3) ?? '');
      mark('mouth', mouth > .009 ? mouth.toFixed(3) : '0');
      mark('arm', pose.forearm.toFixed(2));
      mark('tail', pose.tail.toFixed(2));
      if (canvas.hasAttribute('data-measure-animation') && drawing) {
        canvas.dataset.animationCosts = JSON.stringify({ at: wallAt, rafAt: now, intervalMs, fps,
          poseMs: drawStarted - poseStarted, ...drawing.frameCosts });
        canvas.dataset.playbackMotion = cue?.source === 'audio' ? cue.state : '';
      }
    };
    const observer = new ResizeObserver(() => {
      try { resize(); } catch { if (!useSafeDrawing()) setFallback(image.src); }
    });
    observer.observe(canvas);
    image.onload = () => {
      if (!alive) return;
      if (still) {
        if (!useSafeDrawing()) setFallback(image.src);
        return;
      }
      try {
        drawing = createWhiteDragonPerformanceRenderer(canvas, image, {
          waistJewelryUrl: new URL('../../assets/white-dragon-waist-jewelry.png', import.meta.url).href,
        });
        hitTestRef.current = drawing.hitTest;
        mark('renderer', 'performance');
        resize();
      } catch { if (!useSafeDrawing()) { setFallback(image.src); return; } }
      blinkOrigin = clock();
      previous = performance.now();
      request = requestAnimationFrame(tick);
    };
    image.onerror = () => { if (alive) setUnavailable(true); };
    image.src = new URL('./characters/white-dragon.png', document.baseURI).href;
    window.addEventListener('astra-original-dragon-action', preview);
    window.addEventListener('astra-stop-audio', stop);
    window.addEventListener('astra-backend-offline', stop);
    return () => {
      alive = false;
      faceLoadEpoch += 1;
      unsubscribeFace();
      actionLoading.dispose();
      cancelAnimationFrame(request);
      window.removeEventListener('astra-original-dragon-action', preview);
      window.removeEventListener('astra-stop-audio', stop);
      window.removeEventListener('astra-backend-offline', stop);
      image.onload = null;
      image.onerror = null;
      observer.disconnect();
      if (hitTestRef.current === drawing?.hitTest || hitTestRef.current === safeDrawing?.hitTest) hitTestRef.current = null;
      if (attentionRef.current === attention) attentionRef.current = null;
      drawing?.dispose();
      safeDrawing?.dispose();
      showPlayer.dispose();
      resizeRef.current = null;
    };
  }, [hitTestRef, attentionRef, still]);
  useEffect(() => { resizeRef.current?.(); }, [mode]);

  return <>
    <canvas ref={canvasRef} className="white-dragon-static" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
    {fallback && <img src={fallback} alt="白龙原画" draggable={false} style={{ position: 'absolute', left: '50%',
      bottom: mode === 'pet' ? 52 : 6, transform: 'translateX(-50%)', width: '92%', height: '85%',
      objectFit: 'contain', objectPosition: 'bottom center', clipPath: 'inset(1.5% .34% 0 0)', pointerEvents: 'none' }} />}
    {unavailable && <p role="status">白龙原画暂时无法读取</p>}
  </>;
}
