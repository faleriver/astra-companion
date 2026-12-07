import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useMode } from '@/context/mode-context';
import { companionMotionRuntime, motionIntensity } from '@cubismsdksamples/companionmotion';
import { dragonBlink } from '@/utils/white-dragon-rig';
import { WhiteDragonSpeechMouth } from '@/utils/white-dragon-speech-mouth';
import { localAudioPlayback } from '@/utils/audio-playback';
import { generationSession } from '@/utils/generation-session';
import { whiteDragonDialogueCues } from '@/utils/white-dragon-dialogue-cues';
import { constrainWhiteDragonPerformance, WhiteDragonPerformanceController } from '@/utils/white-dragon-performance-controller';
import {
  whiteDragonPerformanceActions,
  type WhiteDragonPerformanceAction,
  type WhiteDragonPerformancePose,
} from '@/utils/white-dragon-performance-motion';
import { createWhiteDragonFramePacer } from '@/utils/white-dragon-frame-pacer';
import { characterActionLoadingEvent, createCharacterActionLoading } from '@/utils/character-action-loading';
import { characterFacePreferences } from '@/utils/character-face';
import { companionStatus } from '@/utils/companion-status';
import { whiteDragonAttention } from '@/utils/white-dragon-attention';
import { WhiteDragonDesktopLife, type WhiteDragonLifeSample } from '@/utils/white-dragon-desktop-life';
import { useDesktopLife, desktopLifeCommandEvent } from '@/hooks/canvas/use-desktop-life';
import { createWhiteDragonDesktopInput } from '@/utils/white-dragon-desktop-input';
import type { WhiteDragonLifeArtId } from '@/utils/white-dragon-life-art';
import { createWhiteDragonAmbientLife } from '@/utils/white-dragon-ambient-life';
import type { WhiteDragonAttention } from './white-dragon-original';
import {
  companion2DProfiles,
  selectCompanion2DExpression,
  type Companion2DExpressionId,
  type Companion2DModel,
} from '@/utils/companion-2d-profiles';
import { createCompanion2DRenderer } from '@/utils/companion-2d-renderer';
import { createCompanionLifeArt, drawCompanion2DContactShadow } from '@/utils/companion-life-art';
import {
  companionRestAnchors,
  findCompanionVideoClip,
  findEmotionVideoClip,
} from '@/utils/companion-video-catalog';
import { createCompanionVideoPlayer } from '@/utils/companion-video-player';

interface Props {
  model: Companion2DModel;
  hitTestRef: MutableRefObject<((clientX: number, clientY: number) => boolean) | null>;
  attentionRef: MutableRefObject<WhiteDragonAttention | null>;
  still?: boolean;
}

const actions = new Set(whiteDragonPerformanceActions.map(action => action.id));
const clock = () => performance.now() / 1000;
const smoothstep = (value: number) => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};
const idleActions = ['look-around', 'curious', 'ponder', 'wink'] as const;

export default function CompanionCharacter2D({ model, hitTestRef, attentionRef, still = false }: Props): JSX.Element {
  const profile = companion2DProfiles[model];
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shadowRef = useRef<HTMLCanvasElement>(null);
  const lifeArtRef = useRef<HTMLCanvasElement>(null);
  const videoCanvasRef = useRef<HTMLCanvasElement>(null);
  const videoElRef = useRef<HTMLVideoElement>(null);
  const lifeBlocked = useRef(true);
  const resizeRef = useRef<(() => void) | null>(null);
  const { mode, chatOpen } = useMode();
  const windowRef = useRef({ desktop: mode === 'pet', chatOpen, passThrough: false });
  const desktopStatus = useDesktopLife({
    active: mode === 'pet' && !still,
    chatOpen,
    canMove: () => false,
    onCue: cue => window.dispatchEvent(new CustomEvent('astra-desktop-life-cue', { detail: cue })),
  });
  windowRef.current = {
    desktop: mode === 'pet',
    chatOpen,
    passThrough: desktopStatus.world?.capabilities.passThrough === true,
  };
  const [fallback, setFallback] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    setFallback(null);
    setUnavailable(false);
    const canvas = canvasRef.current;
    const shadow = shadowRef.current;
    const lifeCanvas = lifeArtRef.current;
    const videoCanvas = videoCanvasRef.current;
    const videoEl = videoElRef.current;
    if (!canvas || !shadow || !lifeCanvas || !videoCanvas || !videoEl) return;

    const life = new WhiteDragonDesktopLife();
    const lifeArt = createCompanionLifeArt(lifeCanvas, canvas, () => windowRef.current.desktop, profile);
    const videoPlayer = createCompanionVideoPlayer(
      videoEl,
      canvas,
      videoCanvas,
      () => windowRef.current.desktop,
      companionRestAnchors[model],
    );
    const ambientLife = createWhiteDragonAmbientLife();
    let lifeActive = false;
    let clickId = 0;
    let lifeBlend = 0;
    let lifeExiting = false;
    let lifeExitDuration = 0.34;
    let lifeTapAt = -Infinity;
    let lastAutoVideoAt = -Infinity;
    let lastAutoVideoKey = '';
    let overrideExpression: { id: Companion2DExpressionId; until: number } | null = null;

    const applyLifeCrossfade = (blend: number) => {
      if (videoPlayer.visible) {
        lifeCanvas.style.opacity = '0';
        shadow.style.opacity = videoPlayer.looping ? '0' : '1';
        return;
      }
      if (blend <= 0.001) {
        lifeCanvas.style.opacity = '0';
        canvas.style.opacity = '1';
        shadow.style.opacity = '1';
      } else if (blend >= 0.999) {
        lifeCanvas.style.opacity = '1';
        canvas.style.opacity = '0';
        shadow.style.opacity = '0';
      } else {
        const inAlpha = smoothstep(Math.min(1, blend / 0.86));
        const outAlpha = 1 - smoothstep(Math.max(0, (blend - 0.14) / 0.86));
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
      if (!lifeArt.active && lifeBlend <= 0.001) {
        clearLifeImmediate();
        return;
      }
      if (document.visibilityState !== 'visible') {
        clearLifeImmediate();
        return;
      }
      lifeExiting = true;
      lifeExitDuration = fast ? 0.18 : 0.34;
    };

    void window.astra?.stopPetRoam?.().catch(() => {});
    let alive = true;
    const actionLoading = createCharacterActionLoading(detail => {
      window.dispatchEvent(new CustomEvent(characterActionLoadingEvent, { detail }));
    });
    const image = new Image();
    const controller = new WhiteDragonPerformanceController();
    const speechMouth = new WhiteDragonSpeechMouth();
    const frameDue = createWhiteDragonFramePacer();
    let drawing: ReturnType<typeof createCompanion2DRenderer> | null = null;
    let reported = false;
    let request = 0;
    let previous = 0;
    let lastDrawCost = 0;
    let mouth = 0;
    let fastEnough = true;
    let listeningUntil = 0;
    let attentionUntil = 0;
    let blinkOrigin = clock();
    let panelOpen = windowRef.current.chatOpen;
    let dragging = false;
    let pointer: { x: number; y: number } | null = null;
    let lastTextSegment = '';
    let idleAt = 0;
    let lastIdle = -1;
    let autoIdleActive = false;
    let naturalFace = !still && characterFacePreferences.getSnapshot().mode !== 'basic';

    const mark = (key: string, value: string) => {
      if (canvas.dataset[key] !== value) canvas.dataset[key] = value;
    };

    const updateFaceMode = () => {
      naturalFace = !still && characterFacePreferences.getSnapshot().mode !== 'basic';
      mark('localFace', naturalFace ? 'ready' : 'basic');
    };
    const unsubscribeFace = characterFacePreferences.subscribe(updateFaceMode);
    updateFaceMode();

    const playGesture = (id: WhiteDragonPerformanceAction | 'listen-greet', at: number) => {
      if (id === 'listen-greet') controller.previewGreeting(at);
      else controller.preview(id, at);
    };

    const allowIdleActions = () => {
      const motionProfile = companionMotionRuntime.getProfile();
      return !still && !dragging && document.visibilityState === 'visible'
        && motionProfile.mode === 'natural' && !motionProfile.reducedMotion && motionProfile.focus !== 'work'
        && motionProfile.activity !== 'listening' && companionStatus.getSnapshot().pendingCount === 0;
    };

    function playVideoClip(clipId: string, automatic = false) {
      if (still) return;
      const clip = findCompanionVideoClip(model, clipId);
      if (!clip) return;
      if (!automatic && videoPlayer.active && videoPlayer.action === clip.id) {
        actionLoading.clear();
        videoPlayer.stop(false);
        return;
      }
      life.cancel();
      clearLifeImmediate();
      overrideExpression = null;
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
          // Graceful hybrid fallback until the transparent `.webm` file is placed in public/characters/<id>/videos/.
          if (clip.fallbackLifeArt && lifeArt.has(clip.fallbackLifeArt)) {
            playLifeArt(clip.fallbackLifeArt);
          } else if (clip.id === 'shy') {
            overrideExpression = { id: 'shy', until: clock() + 3.0 };
            controller.preview('wink', clock());
          } else if (clip.fallbackLifeArt) {
            playLifeArt(clip.fallbackLifeArt);
          }
        },
      });
    }

    function playLifeArt(scene: string) {
      if (still) return;
      videoPlayer.stop(true);
      mark('videoAction', '');
      const id = scene as WhiteDragonLifeArtId;
      if (lifeArt.has(scene)) {
        if (lifeArt.active === id && !lifeExiting) {
          actionLoading.clear();
          beginLifeExit(false);
          return;
        }
        lifeExiting = false;
        life.cancel();
        overrideExpression = null;
        const entry = profile.lifeArt[id];
        const token = actionLoading.begin(entry?.label ?? '精选姿态');
        void lifeArt.show(id).then(ready => {
          if (!alive || !actionLoading.finish(token, ready)) return;
          if (ready) {
            lifeExiting = false;
            mark('lifePoseReview', 'candidate');
          } else {
            mark('lifeError', 'POSE_NOT_READY');
          }
        });
        return;
      }

      // Graceful expressive performance fallback when a dedicated pose still is not present.
      const fallbackPose = profile.lifeArtFallback[id];
      if (fallbackPose) {
        life.cancel();
        beginLifeExit(true);
        actionLoading.clear();
        const at = clock();
        overrideExpression = { id: fallbackPose.expression, until: at + 3.2 };
        controller.preview(fallbackPose.action, at);
      }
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
      overrideExpression = null;
      if (id === 'listen-greet' || actions.has(id as WhiteDragonPerformanceAction)) {
        actionLoading.clear();
        autoIdleActive = false;
        playGesture(id as WhiteDragonPerformanceAction | 'listen-greet', clock());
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
      overrideExpression = null;
      idleAt = 0;
      autoIdleActive = false;
      const at = clock();
      const newTurn = (event as CustomEvent<{ reason?: string }>).detail?.reason === 'new-turn';
      if (newTurn) {
        listeningUntil = 0;
        return;
      }
      listeningUntil = Math.max(listeningUntil, at + 1.45);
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
      () => (videoPlayer.visible
        ? videoCanvas
        : lifeArt.active && lifeArt.ready && !lifeExiting
          ? lifeCanvas
          : canvas),
      {
        dragging: () => dragging,
        chatOpen: () => windowRef.current.chatOpen,
        enabled: () => windowRef.current.desktop && !still && windowRef.current.passThrough,
      },
    );

    const hitTest = (x: number, y: number) => {
      if (videoPlayer.visible) {
        const box = videoCanvas.getBoundingClientRect();
        return videoPlayer.hitAlpha(x - box.left, y - box.top) >= 24;
      }
      if (lifeArt.active && lifeBlend > 0.2) {
        const box = lifeCanvas.getBoundingClientRect();
        return lifeArt.hitAlpha(x - box.left, y - box.top) >= 24;
      }
      return drawing?.hitTest(x, y) ?? false;
    };

    const lifeCommand = (event: Event) => {
      const command = (event as CustomEvent<{ command?: string; scene?: string }>).detail;
      if (command?.command !== 'preview' || still) return;
      if (command.scene === 'quiet') {
        actionLoading.clear();
        videoPlayer.stop(false);
        life.cancel();
        beginLifeExit(false);
      } else if (command.scene) {
        playLifeArt(command.scene);
      }
    };

    const lifeCue = (event: Event) => {
      const cue = (event as CustomEvent<{ gesture?: string }>).detail;
      const name = cue?.gesture;
      const action: WhiteDragonPerformanceAction = name === 'bow' ? 'greet'
        : name === 'lookaround' ? 'look-around'
          : name === 'stretch' ? 'ponder'
            : name === 'listen' ? 'listen'
              : 'warm';
      if (!lifeBlocked.current) {
        autoIdleActive = true;
        controller.preview(action, clock(), 0.42);
      }
    };

    const resize = () => {
      const desktop = windowRef.current.desktop;
      const ready = drawing?.resize(window.devicePixelRatio, desktop);
      if (!ready) return;
      videoPlayer.resize();
      canvas.dataset.ready = 'true';
      if (!reported) {
        reported = true;
        void window.astra?.reportOriginalDragonFrame?.({ width: canvas.width, height: canvas.height }).catch(() => {});
      }
    };
    resizeRef.current = resize;

    const tick = (now: number) => {
      if (!alive) return;
      request = requestAnimationFrame(tick);
      const motionProfile = companionMotionRuntime.getProfile();
      const active = generationSession.getSnapshot().active;
      const cues = whiteDragonDialogueCues.sample();
      const cue = cues && generationSession.accepts(cues.requestId) ? cues : null;
      const voiced = cue?.source === 'audio' && !['ended', 'stopped', 'error'].includes(cue.state);
      const fps = fastEnough && !motionProfile.reducedMotion && motionProfile.mode !== 'off' ? 60 : 30;
      if (document.visibilityState !== 'visible' || !frameDue(now, fps)) return;

      const wallAt = performance.now();
      const intervalMs = Math.max(0, wallAt - previous);
      previous = wallAt;
      const dt = Math.min(0.1, intervalMs / 1000);
      const at = wallAt / 1000;
      const intensity = motionIntensity(motionProfile);

      const busy = Boolean(active && generationSession.isBusy() && !active.stopping && !active.invalidated);
      const requestId = active && generationSession.accepts(active.request_id) ? active.request_id : null;
      if (windowRef.current.chatOpen !== panelOpen) {
        panelOpen = windowRef.current.chatOpen;
        if (panelOpen && !busy) attentionUntil = at + 1.15;
      }
      const speaking = voiced || motionProfile.activity === 'speaking' || (busy && cue?.source === 'audio');
      const answering = busy && (active?.state === 'answering' || cue?.source === 'text');
      const activity = motionProfile.activity === 'listening' || (!speaking && !answering && at < listeningUntil)
        ? 'listening'
        : speaking ? 'speaking'
          : answering ? 'text'
            : busy || motionProfile.activity === 'thinking' ? 'thinking'
              : at < attentionUntil ? 'attention' : 'idle';

      controller.setState(activity, at, requestId);
      if (cue) controller.observeEmotion(cue, at);

      const canIdle = allowIdleActions() && !busy && !pointer && !lifeActive
        && !lifeArt.active && !videoPlayer.active && whiteDragonAttention.getSnapshot() && activity === 'idle';
      if (!canIdle) {
        idleAt = 0;
        if (busy || speaking || answering || pointer || dragging) autoIdleActive = false;
      } else if (!idleAt) {
        idleAt = at + 6 + Math.random() * 5;
      } else if (at >= idleAt && controller.getAction(at) === 'none') {
        lastIdle = (lastIdle + 1 + Math.floor(Math.random() * (idleActions.length - 1))) % idleActions.length;
        const chosen = idleActions[lastIdle];
        autoIdleActive = true;
        controller.preview(chosen, at, chosen === 'wink' ? 0.82 : 0.38);
        idleAt = at + 12 + Math.random() * 10;
      }
      if (autoIdleActive && controller.getAction(at) === 'none') autoIdleActive = false;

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
        if (videoPlayer.active) videoPlayer.stop(true);
      }

      const owned = speaking || answering || busy || dragging || motionProfile.activity === 'listening';
      lifeBlocked.current = owned || Boolean(lifeArt.active) || videoPlayer.active || panelOpen || still || motionProfile.reducedMotion
        || motionProfile.mode !== 'natural' || document.visibilityState !== 'visible';

      const lifeSample: WhiteDragonLifeSample = life.sample({
        at,
        roam: null,
        renderHeight: canvas.clientHeight,
        pointer: null,
        clickId,
        dragging,
        work: motionProfile.focus === 'work',
        blocked: owned || Boolean(lifeArt.active) || videoPlayer.active,
        enabled: windowRef.current.desktop && !still && motionProfile.mode === 'natural',
        reducedMotion: motionProfile.reducedMotion,
        flightHeight: 0,
      });
      lifeActive = lifeSample.active;

      const action = controller.getAction(at);
      const ambient = { ...controller.sample(at, intensity) };
      if (intensity && !owned) {
        for (const [key, value] of Object.entries(lifeSample.pose)) {
          const channel = key as keyof WhiteDragonPerformancePose;
          if (typeof value === 'number') ambient[channel] += value * intensity;
        }
      }
      const liveSample = ambientLife.sample({
        at,
        intensity,
        idle: activity === 'idle' && action === 'none',
        acting: action !== 'none',
        owned,
        dragging,
        work: motionProfile.focus === 'work',
        reducedMotion: motionProfile.reducedMotion,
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
        // Subtle organic idle micro-sway & soft eye glance drift (White-Dragon-grade living presence).
        if (!motionProfile.reducedMotion && !dragging && !owned && action === 'none' && activity === 'idle') {
          const workGain = motionProfile.focus === 'work' ? 0.35 : 1;
          const restGain = intensity * workGain;
          ambient.headRoll += (Math.sin(at * 0.72 + 1.1) * 0.085 + Math.sin(at * 0.37 + 2.4) * 0.045) * restGain;
          ambient.headPitch += Math.sin(at * 1.48 - 0.55) * 0.042 * restGain;
          ambient.lean += Math.sin(at * 0.53 + 0.4) * 0.042 * restGain;
          ambient.turn += Math.sin(at * 0.39 + 1.9) * 0.040 * restGain;
          ambient.tail += (Math.sin(at * 0.88 + 0.6) * 0.16 + Math.sin(at * 1.62 + 2.2) * 0.06) * restGain;
          ambient.wing += Math.sin(at * 1.12 - 0.35) * 0.11 * restGain;
          if (!pointer) {
            const glanceGate = Math.max(0, Math.sin(at * 0.41 + 0.8) - 0.35) / 0.65;
            const glanceWave = glanceGate * glanceGate * (3 - 2 * glanceGate);
            ambient.gazeX += Math.sin(at * 0.67 + 1.3) * 0.22 * glanceWave * restGain;
            ambient.gazeY += Math.sin(at * 0.52 + 2.7) * 0.11 * glanceWave * restGain;
          }
        }
      }
      constrainWhiteDragonPerformance(ambient);

      const blink = intensity ? Math.max(dragonBlink(at - blinkOrigin), liveSample.blink) : 0;
      const pose: Readonly<WhiteDragonPerformancePose> = blink
        ? {
          ...ambient,
          leftBlink: Math.max(blink, ambient.leftBlink),
          rightBlink: Math.max(blink, ambient.rightBlink),
        }
        : ambient;

      mouth = speechMouth.sample(localAudioPlayback.getRms(), at);

      if (overrideExpression && at >= overrideExpression.until) overrideExpression = null;
      const modelEmotion = controller.getEmotion(at);
      // Keep calm automatic idle micro-actions on the character's pristine original face (`base`)
      // just like White Dragon's face director; explicit user actions, taps, chat emotions & speech modulate smoothly in-place.
      const faceAction = autoIdleActive ? 'none' : action;
      const expression = selectCompanion2DExpression({
        action: faceAction,
        emotion: modelEmotion,
        activity,
        speaking: speaking || mouth > 0.03,
        tapActive: liveSample.tapActive,
        naturalFace,
        overrideExpression: overrideExpression?.id ?? null,
      });

      const drawStarted = performance.now();
      try {
        if (videoPlayer.active && videoEl.dataset.state !== 'ending' && (speaking || answering || busy || mouth > 0.025)) {
          videoPlayer.stop(false);
        }
        if (
          !still && intensity > 0 && motionProfile.mode === 'natural' && !motionProfile.reducedMotion
          && motionProfile.focus !== 'work' && !dragging && !speaking && !answering && !busy && mouth <= 0.02
          && !videoPlayer.active && !lifeArt.active && modelEmotion && at - lastAutoVideoAt >= 20
        ) {
          const key = `${requestId ?? 'idle'}:${modelEmotion}`;
          if (key !== lastAutoVideoKey) {
            const clip = findEmotionVideoClip(model, modelEmotion, true);
            if (clip) {
              lastAutoVideoAt = at;
              lastAutoVideoKey = key;
              playVideoClip(clip.id, true);
            }
          }
        }
        if (lifeArt.active && !lifeExiting && (speaking || answering || busy)) {
          beginLifeExit(true);
        }
        if (lifeExiting) {
          lifeBlend = motionProfile.reducedMotion ? 0 : Math.max(0, lifeBlend - dt / lifeExitDuration);
          if (lifeBlend <= 0.001) clearLifeImmediate();
        } else if (lifeArt.active && lifeArt.ready) {
          lifeBlend = motionProfile.reducedMotion ? 1 : Math.min(1, lifeBlend + dt / 0.36);
        } else {
          lifeBlend = 0;
        }

        const videoPlayingOpaque = videoPlayer.visible && videoEl.dataset.state === 'playing';
        const liveVisible = lifeBlend < 0.999;
        drawCompanion2DContactShadow(
          shadow,
          canvas,
          profile,
          lifeSample.shadow,
          windowRef.current.desktop,
          !still && liveVisible && !(videoPlayer.visible && videoPlayer.looping) && document.visibilityState === 'visible',
        );
        if (liveVisible && !videoPlayingOpaque) {
          drawing?.draw({
            pose: intensity ? pose : undefined,
            mouth,
            expression,
            at,
          });
        }
        if (videoPlayer.active) {
          videoPlayer.render(performance.now());
        }
        if (!videoPlayer.visible && lifeArt.active && lifeArt.ready && lifeBlend > 0.001) {
          const holdExitFrame = lifeExiting && (speaking || mouth > 0.0001);
          if (!holdExitFrame) {
            const drawn = lifeArt.draw(at, {
              speaking: false,
              mouth: 0,
              reducedMotion: motionProfile.reducedMotion,
              crossfadeSeconds: 0.36,
              tapAge: at - lifeTapAt,
            });
            if (!drawn) clearLifeImmediate();
          }
        }
        applyLifeCrossfade(lifeBlend);
      } catch {
        cancelAnimationFrame(request);
        setFallback(image.src);
      }

      lastDrawCost += ((performance.now() - drawStarted) - lastDrawCost) * 0.18;
      fastEnough = lastDrawCost < (fastEnough ? 15 : 10);
      mark('activity', activity);
      mark('action', action);
      mark('modelEmotion', modelEmotion ?? '');
      mark('localFaceId', expression);
      mark('mouth', mouth > 0.009 ? mouth.toFixed(3) : '0');
      mark('lifePhase', lifeSample.phase);
    };

    const observer = new ResizeObserver(() => {
      try { resize(); } catch { setFallback(image.src); }
    });
    observer.observe(canvas);

    image.onload = () => {
      if (!alive) return;
      try {
        drawing = createCompanion2DRenderer(canvas, image, profile);
        hitTestRef.current = hitTest;
        mark('renderer', 'companion-2d');
        mark('character', profile.id);
        resize();
        drawing.draw({ at: clock() });
      } catch {
        setFallback(image.src);
        return;
      }
      if (!still) {
        blinkOrigin = clock();
        previous = performance.now();
        request = requestAnimationFrame(tick);
      }
    };
    image.onerror = () => { if (alive) setUnavailable(true); };
    image.src = new URL(`./${profile.front.file}`, document.baseURI).href;

    window.addEventListener('astra-original-dragon-action', preview);
    window.addEventListener('astra-stop-audio', stop);
    window.addEventListener('astra-backend-offline', stop);
    window.addEventListener(desktopLifeCommandEvent, lifeCommand);
    window.addEventListener('astra-desktop-life-cue', lifeCue);

    const onVisibility = () => {
      idleAt = 0;
      if (document.visibilityState !== 'visible') {
        videoPlayer.clear();
        mark('videoAction', '');
        life.cancel();
        ambientLife.clearPointer();
        pointer = null;
        clearLifeImmediate();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      alive = false;
      unsubscribeFace();
      actionLoading.dispose();
      cancelAnimationFrame(request);
      window.removeEventListener('astra-original-dragon-action', preview);
      window.removeEventListener('astra-stop-audio', stop);
      window.removeEventListener('astra-backend-offline', stop);
      window.removeEventListener(desktopLifeCommandEvent, lifeCommand);
      window.removeEventListener('astra-desktop-life-cue', lifeCue);
      input.dispose();
      videoPlayer.dispose();
      lifeArt.dispose();
      life.cancel();
      document.removeEventListener('visibilitychange', onVisibility);
      image.onload = null;
      image.onerror = null;
      observer.disconnect();
      if (hitTestRef.current === hitTest) hitTestRef.current = null;
      if (attentionRef.current === attention) attentionRef.current = null;
      drawing?.dispose();
      resizeRef.current = null;
    };
  }, [model, profile, hitTestRef, attentionRef, still]);

  useEffect(() => { resizeRef.current?.(); }, [mode]);

  return <>
    <video ref={videoElRef} muted playsInline aria-hidden="true"
      style={{ position: 'fixed', width: 1, height: 1, opacity: 0, pointerEvents: 'none', left: -9999, top: -9999 }} />
    <canvas ref={shadowRef} className="astra-contact-shadow" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
    <canvas ref={canvasRef} className="white-dragon-static companion-2d-stage" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />
    <canvas ref={lifeArtRef} className="astra-life-art" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, pointerEvents: 'none' }} />
    <canvas ref={videoCanvasRef} className="astra-video-art" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, pointerEvents: 'none' }} />
    {desktopStatus.notice && <output className="astra-life-notice" role="status"
      style={{ position: 'absolute', left: 12, right: 12, top: 12, padding: '8px 12px', borderRadius: 12,
        background: '#201b2ee8', color: '#f4edff', fontSize: 12, pointerEvents: 'none' }}>{desktopStatus.notice}</output>}
    {fallback && <img src={fallback} alt={profile.name} draggable={false} style={{ position: 'absolute', left: '50%',
      bottom: mode === 'pet' ? 52 : 6, transform: 'translateX(-50%)', width: '92%', height: '85%',
      objectFit: 'contain', objectPosition: 'bottom center', pointerEvents: 'none' }} />}
    {unavailable && <p role="status">{profile.name}形象暂时无法读取</p>}
  </>;
}
