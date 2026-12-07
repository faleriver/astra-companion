import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useMode } from '@/context/mode-context';
import { createStaticDragon } from '@/utils/white-dragon-fallback';
import { companionMotionRuntime, motionIntensity } from '@cubismsdksamples/companionmotion';
import { dragonBlink } from '@/utils/white-dragon-rig';
import { WhiteDragonSpeechMouth } from '@/utils/white-dragon-speech-mouth';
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
import { characterAnimationPreferences } from '@/utils/character-animation';
import { characterFacePreferences } from '@/utils/character-face';
import { companionStatus } from '@/utils/companion-status';
import { whiteDragonAttention } from '@/utils/white-dragon-attention';
import { fitWhiteDragonDesktopRest } from '@/utils/white-dragon-delivery-actions';
import { WhiteDragonDesktopLife, type WhiteDragonLifeSample } from '@/utils/white-dragon-desktop-life';
import { useDesktopLife, desktopLifeCommandEvent } from '@/hooks/canvas/use-desktop-life';
import { createWhiteDragonDesktopInput } from '@/utils/white-dragon-desktop-input';
import { drawWhiteDragonContactShadow } from '@/utils/white-dragon-contact-shadow';
import { createWhiteDragonLifeArt, whiteDragonLifeArt, type WhiteDragonLifeArtId } from '@/utils/white-dragon-life-art';
import { createWhiteDragonAmbientLife } from '@/utils/white-dragon-ambient-life';
import {
  companionRestAnchors,
  findCompanionStateVideo,
  findCompanionVideoClip,
  findEmotionVideoClip,
} from '@/utils/companion-video-catalog';
import { createCompanionVideoPlayer } from '@/utils/companion-video-player';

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
const smoothstep = (value: number) => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};
const idleActions = ['look-around', 'curious', 'ponder'] as const;
// Scheme 1 hybrid mode: keep crisp unwarped standing artwork with ultra-subtle breathing
// while preserving gaze, independent blinks, blush, native localFace expressions, and live TTS mouth.
const dampHybridWhiteDragonPose = (source: Readonly<WhiteDragonPerformancePose>): WhiteDragonPerformancePose => ({
  ...neutralWhiteDragonPerformancePose,
  gazeX: source.gazeX,
  gazeY: source.gazeY,
  leftBlink: source.leftBlink,
  rightBlink: source.rightBlink,
  blush: source.blush,
  breath: source.breath * 0.45,
});

export default function WhiteDragonOriginal({ hitTestRef, attentionRef, still = false }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shadowRef = useRef<HTMLCanvasElement>(null);
  const lifeArtRef = useRef<HTMLCanvasElement>(null);
  const videoCanvasRef = useRef<HTMLCanvasElement>(null);
  const videoElRef = useRef<HTMLVideoElement>(null);
  const lifeBlocked = useRef(true);
  const resizeRef = useRef<(() => void) | null>(null);
  const { mode, chatOpen } = useMode();
  const windowRef = useRef({ desktop: mode === 'pet', chatOpen, passThrough: false });
  const desktopStatus = useDesktopLife({ active: mode === 'pet' && !still, chatOpen,
    canMove: () => false,
    onCue: cue => window.dispatchEvent(new CustomEvent('astra-desktop-life-cue', { detail: cue })),
  });
  windowRef.current = { desktop: mode === 'pet', chatOpen, passThrough: desktopStatus.world?.capabilities.passThrough === true };
  const [fallback, setFallback] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const shadow = shadowRef.current, lifeCanvas = lifeArtRef.current;
    const videoCanvas = videoCanvasRef.current, videoEl = videoElRef.current;
    if (!canvas || !shadow || !lifeCanvas || !videoCanvas || !videoEl) return;
    const life = new WhiteDragonDesktopLife();
    const lifeArt = createWhiteDragonLifeArt(lifeCanvas, canvas, () => windowRef.current.desktop);
    const videoPlayer = createCompanionVideoPlayer(
      videoEl,
      canvas,
      videoCanvas,
      () => windowRef.current.desktop,
      companionRestAnchors['white-dragon'],
    );
    const ambientLife = createWhiteDragonAmbientLife();
    let lifeActive = false, clickId = 0;
    let lifeBlend = 0, lifeExiting = false, lifeExitDuration = .34, lifeTapAt = -Infinity;
    let lastAutoVideoAt = -Infinity, lastAutoVideoKey = '';
    const applyLifeCrossfade = (blend: number) => {
      if (videoPlayer.visible) {
        lifeCanvas.style.opacity = '0';
        shadow.style.opacity = videoPlayer.supportKind === 'floor' ? '0' : '1';
        return;
      }
      if (blend <= .001) {
        lifeCanvas.style.opacity = '0';
        canvas.style.opacity = '1';
        shadow.style.opacity = '1';
      } else if (blend >= .999) {
        lifeCanvas.style.opacity = '1';
        canvas.style.opacity = '0';
        shadow.style.opacity = '0';
      } else {
        const inAlpha = smoothstep(Math.min(1, blend / .86));
        const outAlpha = 1 - smoothstep(Math.max(0, (blend - .14) / .86));
        lifeCanvas.style.opacity = inAlpha.toFixed(4);
        canvas.style.opacity = outAlpha.toFixed(4);
        shadow.style.opacity = outAlpha.toFixed(4);
      }
    };
    const clearLifeImmediate = () => {
      lifeArt.clear();
      lifeBlend = 0;
      lifeExiting = false;
      applyLifeCrossfade(0);
    };
    const beginLifeExit = (fast = false) => {
      if (!lifeArt.active && lifeBlend <= .001) {
        clearLifeImmediate();
        return;
      }
      if (document.visibilityState !== 'visible') {
        clearLifeImmediate();
        return;
      }
      lifeExiting = true;
      lifeExitDuration = fast ? .18 : .34;
    };
    void window.astra?.stopPetRoam?.().catch(() => {});
    let alive = true, actionPreparing = false;
    const actionLoading = createCharacterActionLoading(detail => {
      actionPreparing = detail.phase === 'loading';
      window.dispatchEvent(new CustomEvent(characterActionLoadingEvent, { detail }));
    });
    const image = new Image();
    const controller = new WhiteDragonPerformanceController();
    const speechMouth = new WhiteDragonSpeechMouth();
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
    let animationMode = characterAnimationPreferences.getSnapshot().mode;
    const updateAnimationMode = () => {
      animationMode = characterAnimationPreferences.getSnapshot().mode;
      canvas.dataset.animationMode = animationMode;
      if (animationMode !== 'video') {
        videoPlayer.syncBaseLoop(null, 'idle');
      }
    };
    const unsubscribeAnimation = characterAnimationPreferences.subscribe(updateAnimationMode);
    updateAnimationMode();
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
    let pointer: { x: number; y: number } | null = null;
    let lastTextSegment = '';
    let idleAt = 0, lastIdle = -1;
    let queuedGesture: WhiteDragonPerformanceAction | 'listen-greet' | undefined;
    const mark = (key: string, value: string) => {
      if (canvas.dataset[key] !== value) canvas.dataset[key] = value;
    };
    const playGesture = (id: NonNullable<typeof queuedGesture>, at: number) => {
      if (id === 'listen-greet') controller.previewGreeting(at);
      else controller.preview(id, at);
    };
    const allowIdleActions = () => {
      const profile = companionMotionRuntime.getProfile();
      return !still && !dragging && document.visibilityState === 'visible'
        && profile.mode === 'natural' && !profile.reducedMotion && profile.focus !== 'work'
        && profile.activity !== 'listening' && companionStatus.getSnapshot().pendingCount === 0;
    };
    function playVideoClip(clipId: string, automatic = false) {
      if (still) return;
      const clip = findCompanionVideoClip('white-dragon', clipId);
      if (!clip) return;
      if (!automatic && videoPlayer.mode === 'action' && videoPlayer.action === clip.id) {
        actionLoading.clear();
        videoPlayer.stop(false);
        return;
      }
      queuedGesture = undefined;
      manualFaceAction = null;
      showPlayer.clear();
      life.cancel();
      clearLifeImmediate();
      const token = automatic ? null : actionLoading.begin(clip.label);
      videoPlayer.play(clip, {
        onReady() {
          if (token !== null) actionLoading.finish(token, true);
          if (alive) mark('videoAction', clip.id);
        },
        onEnded() {
          if (alive) mark('videoAction', '');
        },
        onError() {
          if (alive) mark('videoAction', '');
          if (token !== null) actionLoading.clear();
          if (automatic || !alive) return;
          if (clip.fallbackLifeArt && Object.prototype.hasOwnProperty.call(whiteDragonLifeArt, clip.fallbackLifeArt)) {
            playLifeArt(clip.fallbackLifeArt);
          } else if (clip.id === 'shy') {
            manualFaceAction = { id: 'shy', at: clock() };
            controller.preview('shy', clock());
          }
        },
      });
    }
    const preview = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (motionIntensity(companionMotionRuntime.getProfile()) <= 0) return;
      if (typeof id === 'string' && (id.startsWith('video-') || id.startsWith('delivery-'))) {
        const clipId = id.startsWith('video-') ? id.slice(6) : id.slice(9);
        playVideoClip(clipId, false);
        return;
      }
      if (typeof id === 'string' && id.startsWith('life-')) {
        playLifeArt(id.slice(5));
        return;
      }
      videoPlayer.stop(true);
      mark('videoAction', '');
      life.cancel();
      beginLifeExit(true);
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
      videoPlayer.stop(true);
      mark('videoAction', '');
      life.cancel();
      beginLifeExit(true);
      speechMouth.reset();
      mouth = 0;
      actionLoading.clear();
      idleAt = 0;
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
        const clampedX = Math.max(-1, Math.min(1, x));
        const clampedY = Math.max(-1, Math.min(1, y));
        pointer = { x: clampedX, y: clampedY };
        ambientLife.setPointer(clampedX, clampedY);
      },
      leave() {
        pointer = null;
        ambientLife.clearPointer();
      },
      interact(active) {
        dragging = active;
        if (active) {
          pointer = null;
          ambientLife.clearPointer();
          idleAt = 0;
        }
      },
      tap() {
        clickId++;
        const at = clock();
        attentionUntil = at + 1.38;
        if (lifeArt.active && lifeArt.ready && !lifeExiting) {
          lifeTapAt = at;
        } else {
          ambientLife.tap(at);
        }
      },
    };
    attentionRef.current = attention;
    const input = createWhiteDragonDesktopInput(
      () => (videoPlayer.visible ? videoCanvas : lifeArt.active && lifeArt.ready && !lifeExiting ? lifeCanvas : canvas),
      {
        dragging: () => dragging, chatOpen: () => windowRef.current.chatOpen,
        enabled: () => windowRef.current.desktop && !still && windowRef.current.passThrough,
      },
    );
    const hitTest = (x: number, y: number) => {
      if (videoPlayer.visible) {
        const box = videoCanvas.getBoundingClientRect();
        return videoPlayer.hitAlpha(x - box.left, y - box.top) >= 24;
      }
      if (lifeArt.active && lifeBlend > .2) {
        const box = lifeCanvas.getBoundingClientRect();
        return lifeArt.hitAlpha(x - box.left, y - box.top) >= 24;
      }
      return drawing?.hitTest(x, y) ?? safeDrawing?.hitTest(x, y) ?? false;
    };
    function playLifeArt(scene: string) {
      if (still || !Object.prototype.hasOwnProperty.call(whiteDragonLifeArt, scene)) return;
      videoPlayer.stop(true);
      mark('videoAction', '');
      const id = scene as WhiteDragonLifeArtId;
      if (lifeArt.active === id && !lifeExiting) {
        actionLoading.clear();
        beginLifeExit(false);
        return;
      }
      queuedGesture = undefined;
      manualFaceAction = null;
      lifeExiting = false;
      showPlayer.clear(); life.cancel();
      const token = actionLoading.begin(whiteDragonLifeArt[id].label);
      void lifeArt.show(id).then(ready => {
        if (!alive || !actionLoading.finish(token, ready)) return;
        if (ready) {
          lifeExiting = false;
          mark('lifePoseReview', 'candidate');
        } else {
          mark('lifeError', 'POSE_NOT_READY');
        }
      });
    }
    const lifeCommand = (event: Event) => {
      const command = (event as CustomEvent<{ command?: string; scene?: string }>).detail;
      if (command?.command !== 'preview' || still) return;
      if (command.scene === 'quiet') {
        actionLoading.clear();
        videoPlayer.stop(false);
        life.cancel();
        beginLifeExit(false);
      } else if (command.scene) playLifeArt(command.scene);
    };
    const lifeCue = (event: Event) => {
      const cue = (event as CustomEvent<{ gesture?: string }>).detail;
      const name = cue?.gesture;
      const action = name === 'bow' ? 'greet' : name === 'lookaround' ? 'look-around'
        : name === 'stretch' ? 'ponder' : name === 'listen' ? 'listen' : 'warm';
      if (!lifeBlocked.current) controller.preview(action, clock(), .42);
    };

    const resize = () => {
      const desktop = windowRef.current.desktop;
      const ready = drawing?.resize(window.devicePixelRatio, desktop)
        || safeDrawing?.resize(desktop, window.devicePixelRatio);
      if (!ready) return;
      videoPlayer.resize();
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
        safeDrawing = createStaticDragon(canvas, image, fitWhiteDragonDesktopRest, false, true);
        hitTestRef.current = hitTest;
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
      const fps = fastEnough && !profile.reducedMotion && profile.mode !== 'off' ? 60 : 30;
      if (document.visibilityState !== 'visible' || !frameDue(now, fps)) return;
      // A queued rAF can retain a timestamp from before an awaited bitmap
      // load. Keep that stamp for pacing only; action, audio and Stop share
      // the current monotonic clock so the next frame cannot skip the entry.
      const wallAt = performance.now();
      const intervalMs = Math.max(0, wallAt - previous);
      previous = wallAt;
      const dt = Math.min(.1, intervalMs / 1000);
      const at = wallAt / 1000, intensity = motionIntensity(profile);
      const poseStarted = performance.now();
      const busy = Boolean(active && generationSession.isBusy() && !active.stopping && !active.invalidated);
      const requestId = active && generationSession.accepts(active.request_id) ? active.request_id : null;
      if (windowRef.current.chatOpen !== panelOpen) {
        panelOpen = windowRef.current.chatOpen;
        if (panelOpen && !busy) attentionUntil = at + 1.15;
      }
      const speaking = voiced || profile.activity === 'speaking' || (busy && cue?.source === 'audio');
      const answering = busy && (active?.state === 'answering' || cue?.source === 'text');
      const activity = profile.activity === 'listening' || (!speaking && !answering && at < listeningUntil) ? 'listening'
        : speaking ? 'speaking'
          : answering ? 'text'
            : busy || profile.activity === 'thinking' ? 'thinking'
              : at < attentionUntil ? 'attention' : 'idle';
      controller.setState(activity, at, requestId);
      if (cue) controller.observeEmotion(cue, at);
      const canIdle = allowIdleActions() && windowRef.current.desktop && !panelOpen && !busy && !pointer && !lifeActive
        && !lifeArt.active && !videoPlayer.active && whiteDragonAttention.getSnapshot() && activity === 'idle' && !showPlayer.playing;
      if (!canIdle) idleAt = 0;
      else if (!idleAt) idleAt = at + 18 + Math.random() * 12;
      else if (at >= idleAt && controller.getAction(at) === 'none') {
        lastIdle = (lastIdle + 1 + Math.floor(Math.random() * (idleActions.length - 1))) % idleActions.length;
        controller.preview(idleActions[lastIdle], at, .31);
        idleAt = at + 35 + Math.random() * 24;
      }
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
        if (videoPlayer.active) videoPlayer.stop(true);
      }
      const show = showPlayer.sample(at);
      if (!show && queuedGesture) {
        const gesture = queuedGesture;
        queuedGesture = undefined;
        playGesture(gesture, at);
      }
      const owned = speaking || answering || busy || showPlayer.playing
        || Boolean(manualFaceAction) || dragging || profile.activity === 'listening';
      lifeBlocked.current = owned || Boolean(lifeArt.active) || videoPlayer.active || panelOpen || still || profile.reducedMotion
        || profile.mode !== 'natural' || document.visibilityState !== 'visible';
      const lifeSample: WhiteDragonLifeSample = life.sample({ at, roam: null,
        renderHeight: canvas.clientHeight, pointer: null, clickId,
        dragging, work: profile.focus === 'work', blocked: owned || Boolean(lifeArt.active) || videoPlayer.active,
        enabled: windowRef.current.desktop && !still && profile.mode === 'natural', reducedMotion: profile.reducedMotion,
        flightHeight: show?.frame.lift ? show.frame.lift * canvas.clientHeight : 0 });
      lifeActive = lifeSample.active;
      const action = show?.id ?? controller.getAction(at);
      const ambient = { ...controller.sample(at, intensity) };
      if (intensity && !owned) for (const [key, value] of Object.entries(lifeSample.pose)) {
        const channel = key as keyof WhiteDragonPerformancePose;
        if (typeof value === 'number') ambient[channel] += value * intensity;
      }
      const liveSample = ambientLife.sample({
        at,
        intensity,
        idle: activity === 'idle' && action === 'none',
        acting: action !== 'none',
        owned,
        dragging,
        work: profile.focus === 'work',
        reducedMotion: profile.reducedMotion,
      });
      if (intensity) {
        for (const [key, value] of Object.entries(liveSample.pose)) {
          const channel = key as keyof WhiteDragonPerformancePose;
          if (typeof value === 'number') {
            if (channel === 'leftBlink' || channel === 'rightBlink') {
              ambient[channel] = Math.max(ambient[channel], value);
            } else {
              ambient[channel] += value;
            }
          }
        }
      }
      constrainWhiteDragonPerformance(ambient);
      let sampled = ambient;
      if (show) {
        const blended = { ...ambient };
        for (const channel of poseChannels) {
          blended[channel] = ambient[channel] * (1 - show.blend) + (show.frame.pose?.[channel] ?? 0) * show.blend;
        }
        sampled = constrainWhiteDragonPerformance(blended);
      }
      const blink = intensity ? Math.max(dragonBlink(at - blinkOrigin), liveSample.blink) : 0;
      const pose: Readonly<WhiteDragonPerformancePose> = blink ? {
        ...sampled, leftBlink: Math.max(blink, sampled.leftBlink), rightBlink: Math.max(blink, sampled.rightBlink),
      } : sampled;
      mouth = speechMouth.sample(localAudioPlayback.getRms(), at);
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
      const modelEmotion = controller.getEmotion(at);
      const drawStarted = performance.now();
      try {
        const allowBaseVideo = !still
          && animationMode === 'video'
          && intensity > 0
          && !profile.reducedMotion
          && !lifeArt.active
          && !showPlayer.playing
          && !manualFaceAction;
        if (allowBaseVideo) {
          const wantTalk = speaking || mouth > .03;
          const idleClip = findCompanionStateVideo('white-dragon', 'idle', true);
          const talkClip = wantTalk ? findCompanionStateVideo('white-dragon', 'talk', true) : undefined;
          const targetBase = talkClip ?? idleClip ?? null;
          videoPlayer.syncBaseLoop(targetBase, talkClip ? 'talk' : 'idle');
        } else {
          videoPlayer.syncBaseLoop(null, 'idle');
        }
        if (
          videoPlayer.mode === 'action' && videoEl.dataset.state !== 'ending'
          && (speaking || answering || busy || mouth > .025 || showPlayer.playing)
        ) {
          videoPlayer.stop(false);
        }
        if (
          !still && intensity > 0 && profile.mode === 'natural' && !profile.reducedMotion
          && profile.focus !== 'work' && !dragging && !speaking && !answering && !busy && mouth <= .02
          && !showPlayer.playing && videoPlayer.mode !== 'action' && !lifeArt.active && modelEmotion && at - lastAutoVideoAt >= 20
        ) {
          const key = `${requestId ?? 'idle'}:${modelEmotion}`;
          if (key !== lastAutoVideoKey) {
            const clip = findEmotionVideoClip('white-dragon', modelEmotion, true);
            if (clip) {
              lastAutoVideoAt = at;
              lastAutoVideoKey = key;
              playVideoClip(clip.id, true);
            }
          }
        }
        if (lifeArt.active && !lifeExiting && (speaking || answering || busy || showPlayer.playing)) {
          beginLifeExit(true);
        }
        if (lifeExiting) {
          lifeBlend = profile.reducedMotion ? 0 : Math.max(0, lifeBlend - dt / lifeExitDuration);
          if (lifeBlend <= .001) {
            clearLifeImmediate();
          }
        } else if (lifeArt.active && lifeArt.ready) {
          lifeBlend = profile.reducedMotion ? 1 : Math.min(1, lifeBlend + dt / .36);
        } else {
          lifeBlend = 0;
        }
        const videoPlayingOpaque = videoPlayer.visible && videoEl.dataset.state === 'playing';
        const liveVisible = lifeBlend < .999;
        drawWhiteDragonContactShadow(shadow, canvas, lifeSample.shadow, windowRef.current.desktop,
          !still && liveVisible && !(videoPlayer.visible && videoPlayer.supportKind === 'floor') && document.visibilityState === 'visible');
        if (liveVisible && !videoPlayingOpaque) {
          const drawPose = intensity ? dampHybridWhiteDragonPose(composed?.pose ?? pose) : undefined;
          drawing?.draw(drawPose, mouth, at, composed?.frame ?? showFrame);
          safeDrawing?.draw({ ...neutralWhiteDragonOriginalPose, eyeX: pose.gazeX, eyeY: pose.gazeY,
            leftBlink: pose.leftBlink, rightBlink: pose.rightBlink, blush: pose.blush, mouth });
        }
        if (videoPlayer.active) {
          videoPlayer.render(performance.now());
        }
        if (!videoPlayer.visible && lifeArt.active && lifeArt.ready && lifeBlend > .001) {
          const holdExitFrame = lifeExiting && (speaking || mouth > .0001);
          if (!holdExitFrame) {
            const drawn = lifeArt.draw(at, {
              speaking: false,
              mouth: 0,
              reducedMotion: profile.reducedMotion,
              crossfadeSeconds: .36,
              tapAge: at - lifeTapAt,
            });
            if (!drawn) clearLifeImmediate();
          }
        }
        applyLifeCrossfade(lifeBlend);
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
      mark('modelEmotion', modelEmotion ?? '');
      mark('showPhase', show?.frame.phase ?? '');
      if (canvas.hasAttribute('data-measure-animation')) mark('showTime', show?.seconds.toFixed(3) ?? '');
      mark('mouth', mouth > .009 ? mouth.toFixed(3) : '0');
      mark('arm', pose.forearm.toFixed(2));
      mark('tail', pose.tail.toFixed(2));
      mark('lifePhase', lifeSample.phase);
      if (canvas.hasAttribute('data-measure-animation') && drawing) {
        canvas.dataset.faceMotion = JSON.stringify({ leftBlink: composed?.pose.leftBlink ?? pose.leftBlink,
          rightBlink: composed?.pose.rightBlink ?? pose.rightBlink, transitionBlink: selection?.blink ?? 0,
          modulation: selection?.modulation });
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
          fit: fitWhiteDragonDesktopRest,
          refineEdges: false,
          beauty: true,
        });
        mark('appearance', 'beauty-v1');
        hitTestRef.current = hitTest;
        mark('renderer', 'performance');
        mark('bodyMode', 'hybrid-static');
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
    window.addEventListener(desktopLifeCommandEvent, lifeCommand);
    window.addEventListener('astra-desktop-life-cue', lifeCue);
    const onVisibility = () => {
      idleAt = 0;
      if (document.visibilityState !== 'visible') {
        if (videoPlayer.hasBaseLoop) {
          videoPlayer.setPaused(true);
        } else {
          videoPlayer.clear();
        }
        mark('videoAction', '');
        life.cancel();
        ambientLife.clearPointer();
        pointer = null;
        clearLifeImmediate();
      } else {
        videoPlayer.setPaused(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive = false;
      faceLoadEpoch += 1;
      unsubscribeFace();
      unsubscribeAnimation();
      actionLoading.dispose();
      cancelAnimationFrame(request);
      window.removeEventListener('astra-original-dragon-action', preview);
      window.removeEventListener('astra-stop-audio', stop);
      window.removeEventListener('astra-backend-offline', stop);
      window.removeEventListener(desktopLifeCommandEvent, lifeCommand);
      window.removeEventListener('astra-desktop-life-cue', lifeCue);
      input.dispose(); videoPlayer.dispose(); lifeArt.dispose(); life.cancel();
      document.removeEventListener('visibilitychange', onVisibility);
      image.onload = null;
      image.onerror = null;
      observer.disconnect();
      if (hitTestRef.current === hitTest) hitTestRef.current = null;
      if (attentionRef.current === attention) attentionRef.current = null;
      drawing?.dispose();
      safeDrawing?.dispose();
      showPlayer.dispose();
      resizeRef.current = null;
    };
  }, [hitTestRef, attentionRef, still]);
  useEffect(() => { resizeRef.current?.(); }, [mode]);

  return <>
    <video ref={videoElRef} muted playsInline aria-hidden="true"
      style={{ position: 'fixed', width: 1, height: 1, opacity: 0, pointerEvents: 'none', left: -9999, top: -9999 }} />
    <canvas ref={shadowRef} className="astra-contact-shadow" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
    <canvas ref={canvasRef} className="white-dragon-static" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
    <canvas ref={lifeArtRef} className="astra-life-art" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, pointerEvents: 'none' }} />
    <canvas ref={videoCanvasRef} className="astra-video-art" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, pointerEvents: 'none' }} />
    {desktopStatus.notice && <output className="astra-life-notice" role="status"
      style={{ position: 'absolute', left: 12, right: 12, top: 12, padding: '8px 12px', borderRadius: 12,
        background: '#201b2ee8', color: '#f4edff', fontSize: 12, pointerEvents: 'none' }}>{desktopStatus.notice}</output>}
    {fallback && <img src={fallback} alt="白龙原画" draggable={false} style={{ position: 'absolute', left: '50%',
      bottom: mode === 'pet' ? 52 : 6, transform: 'translateX(-50%)', width: '92%', height: '85%',
      objectFit: 'contain', objectPosition: 'bottom center', clipPath: 'inset(1.5% .34% 0 0)', pointerEvents: 'none' }} />}
    {unavailable && <p role="status">白龙原画暂时无法读取</p>}
  </>;
}
