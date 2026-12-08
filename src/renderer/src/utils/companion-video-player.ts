import type {
  CompanionRestAnchor,
  CompanionStateVideoRole,
  CompanionVideoClip,
  CompanionVideoPoseFamily,
  CompanionVideoSupportKind,
} from './companion-video-catalog';
import { fitWhiteDragonDesktopRest } from './white-dragon-delivery-actions';

export interface CompanionVideoBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CompanionVideoGeometry {
  refWidth: number;
  refHeight: number;
  bounds: readonly [left: number, top: number, right: number, bottom: number];
  sole: readonly [x: number, y: number];
  refStandingHeight?: number;
  supportKind: CompanionVideoSupportKind;
}

export type CompanionVideoPlayerMode = 'none' | 'idle' | 'talk' | 'action';

export interface CompanionVideoPlayerOptions {
  /** Optional externally managed secondary `<video>` element for slot B (created lazily if omitted). */
  secondaryVideo?: HTMLVideoElement;
}

const FADE_IN_MS = 110;
const FADE_OUT_MS = 160;
const CROSSFADE_MS = 110;
const POSE_CROSSFADE_MS = 160;
const LOAD_TIMEOUT_MS = 3500;
const HIT_DOWNSCALE = 4;
const HIT_SAMPLE_INTERVAL_MS = 110; // ~9 Hz on-demand sampling only while pointer hovers inside video box.

function resolveClipPoseFamily(clip: CompanionVideoClip): CompanionVideoPoseFamily {
  return clip.poseFamily ?? (clip.supportKind === 'floor' ? 'seated' : 'a-pose');
}

/**
 * Computes slot-to-slot crossfade duration: stays at 110ms within the same stationary arm pose
 * family (`a-pose` / `relaxed` / `seated`) and widens to 160ms across different pose families.
 */
export function companionCrossfadeMs(
  from: CompanionVideoClip | null | undefined,
  to: CompanionVideoClip | null | undefined,
): number {
  if (!from || !to) return CROSSFADE_MS;
  return resolveClipPoseFamily(from) !== resolveClipPoseFamily(to) ? POSE_CROSSFADE_MS : CROSSFADE_MS;
}

/**
 * Pure sole-anchored placement helper supporting mixed 2:3, 9:16, and 4:3 transparent clips.
 * - For standing clips (`supportKind === 'feet'`), aligns the clip's measured `sole` and nominal
 *   standing height directly onto the active character's live rest sprite so transparent margins
 *   in 9:16 green-screen videos never shrink the character on screen!
 * - For seated floor clips (`supportKind === 'floor'`, e.g. 4:3), fits the opaque silhouette
 *   cleanly inside the viewport resting on the exact desktop floor anchor line.
 */
export function fitCompanionVideoBox(
  viewWidth: number,
  viewHeight: number,
  desktop: boolean,
  restAnchor: CompanionRestAnchor,
  geometry: CompanionVideoGeometry,
): CompanionVideoBox | null {
  if (!(viewWidth > 0 && viewHeight > 0)) return null;
  const rest = fitWhiteDragonDesktopRest(viewWidth, viewHeight, restAnchor.width, restAnchor.height, desktop);
  if (!rest) return null;

  const { refWidth, refHeight, bounds, sole, refStandingHeight, supportKind } = geometry;
  const [left, top, right, bottom] = bounds;
  const [soleX, soleY] = sole;
  if (!(refWidth > 0 && refHeight > 0 && right > left && bottom > top)) return null;

  const anchorX = rest.left + (restAnchor.sole[0] / restAnchor.width) * rest.width;
  const anchorY = rest.top + (restAnchor.sole[1] / restAnchor.height) * rest.height;
  const pad = desktop ? 4 : 8;

  if (supportKind === 'floor') {
    const bw = right - left;
    const bh = bottom - top;
    const maxW = Math.max(1, viewWidth - pad * 2);
    const maxH = Math.max(1, anchorY - pad);
    const scale = Math.min(maxW / bw, (maxH * 0.72) / bh);
    if (!(scale > 0 && Number.isFinite(scale))) return null;
    const visibleCenterX = (left + right) * 0.5;
    return {
      left: viewWidth * 0.5 - visibleCenterX * scale,
      top: anchorY - soleY * scale,
      width: refWidth * scale,
      height: refHeight * scale,
    };
  }

  const restCharH = (restAnchor.standingHeight / restAnchor.height) * rest.height;
  const clipNominalH = refStandingHeight && refStandingHeight > 0 ? refStandingHeight : (bottom - top);
  const naturalScale = restCharH / Math.max(1, clipNominalH);

  const limits = [naturalScale];
  if (soleX > left) limits.push((anchorX - pad) / (soleX - left));
  if (right > soleX) limits.push((viewWidth - anchorX - pad) / (right - soleX));
  if (soleY > top) limits.push((anchorY - pad) / (soleY - top));
  if (bottom > soleY) limits.push((viewHeight - anchorY - pad) / (bottom - soleY));

  const scale = Math.min(...limits);
  if (!(scale > 0 && Number.isFinite(scale))) return null;

  return {
    left: anchorX - soleX * scale,
    top: anchorY - soleY * scale,
    width: refWidth * scale,
    height: refHeight * scale,
  };
}

export interface CompanionVideoPlayCallbacks {
  onReady?: () => void;
  onError?: () => void;
  onEnded?: () => void;
}

type ClipSource = { url: string; geometry: CompanionVideoGeometry };

interface VideoSlot {
  id: 'A' | 'B';
  el: HTMLVideoElement;
  owned: boolean;
  clip: CompanionVideoClip | null;
  role: 'idle' | 'talk' | 'action' | null;
  geometry: CompanionVideoGeometry | null;
  sources: ClipSource[];
  sourceIndex: number;
  box: CompanionVideoBox | null;
  callbacks: CompanionVideoPlayCallbacks;
  token: number;
  timer: number;
  callbackId: number | undefined;
  lastCallbackAt: number;
  stagedKey: string;
  frameRevision: number;
  ready: boolean;
  /** Optional offscreen canvas used strictly when a clip sets `scrubAlpha: true`. */
  scrubCanvas: HTMLCanvasElement | null;
  scrubCtx: CanvasRenderingContext2D | null;
  onEnded: () => void;
  onError: () => void;
  onPlaying: () => void;
}

type TransitionKind = 'none' | 'from-live' | 'to-live' | 'slot-to-slot';

function buildClipSources(clip: CompanionVideoClip): ClipSource[] {
  const sources: ClipSource[] = [
    {
      url: new URL(clip.file, document.baseURI).href,
      geometry: {
        refWidth: clip.refWidth,
        refHeight: clip.refHeight,
        bounds: clip.bounds,
        sole: clip.sole,
        refStandingHeight: clip.refStandingHeight,
        supportKind: clip.supportKind,
      },
    },
  ];
  if (clip.fallbackFile) {
    const fb = clip.fallbackGeometry;
    sources.push({
      url: new URL(clip.fallbackFile, document.baseURI).href,
      geometry: {
        refWidth: fb?.refWidth ?? clip.refWidth,
        refHeight: fb?.refHeight ?? clip.refHeight,
        bounds: fb?.bounds ?? clip.bounds,
        sole: fb?.sole ?? clip.sole,
        refStandingHeight: fb?.refStandingHeight ?? clip.refStandingHeight,
        supportKind: clip.supportKind,
      },
    });
  }
  return sources;
}

function createHiddenVideoElement(anchor: HTMLVideoElement): HTMLVideoElement {
  const el = document.createElement('video');
  el.muted = true;
  el.playsInline = true;
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';
  anchor.parentElement?.insertBefore(el, anchor.nextSibling);
  return el;
}

/**
 * Pure A/B dual-`<video>` seamless transparent VP9+Alpha `.webm` state machine for all 3 characters:
 * - Zero `front.png` flash between `idle_loop` ↔ `talk_loop` ↔ `action_*` ↔ `sit_loop` via
 *   premultiplied (`source-over` + `lighter`) A/B crossfades (110ms within same pose family,
 *   160ms across differing pose families such as relaxed ↔ A-pose or standing ↔ seated).
 * - Steady-state single-decoder CPU: the outgoing slot is `pause()`d immediately once the 110ms/160ms
 *   crossfade completes.
 * - Strict PSS memory cap (15 GiB laptop-friendly): at most 2 `<video>` elements ever exist;
 *   one-shot `action_*` clips immediately call `removeAttribute('src'); load()` after fading out,
 *   while only an active persistent base loop (`idle_loop` / `talk_loop`) stays warm in standby.
 * - Zero per-frame `getImageData` overhead: direct `drawImage(video)` onto `presentation`, with
 *   on-demand 1/4-resolution (`180×270`) `hitAlpha()` throttled to ~9 Hz only while hovering inside
 *   the video bounding box.
 * - Supports `setPaused(true)` when the window is hidden / locked to drop decode CPU to 0%.
 */
export function createCompanionVideoPlayer(
  primaryVideo: HTMLVideoElement,
  liveCanvas: HTMLCanvasElement,
  presentation: HTMLCanvasElement,
  desktop: () => boolean,
  restAnchor: CompanionRestAnchor,
  options: CompanionVideoPlayerOptions = {},
) {
  const context = presentation.getContext('2d', { alpha: true });
  const entrySnapshot = document.createElement('canvas');
  const entryContext = entrySnapshot.getContext('2d', { alpha: true });

  // Lazily sampled 1/4-scale hit-test buffer (zero work when pointer is not hovering inside box).
  const hitCanvas = document.createElement('canvas');
  const hitContext = hitCanvas.getContext('2d', { alpha: true, willReadFrequently: true });
  let hitAlphaData: Uint8ClampedArray | null = null;
  let hitW = 0;
  let hitH = 0;
  let hitSampledAt = -Infinity;
  let hitSampledSlotId: 'A' | 'B' | null = null;
  let hitSampledRevision = -1;

  const secondaryEl = options.secondaryVideo ?? createHiddenVideoElement(primaryVideo);
  const missingUrls = new Set<string>();

  let disposed = false;
  let paused = false;
  let baseTarget: { clip: CompanionVideoClip; role: CompanionStateVideoRole } | null = null;

  let activeSlot: VideoSlot | null = null;
  let pendingSlot: VideoSlot | null = null;
  let fromSlot: VideoSlot | null = null;
  let transition: TransitionKind = 'none';
  let transitionStarted = 0;
  let transitionDuration = CROSSFADE_MS;
  let paintedRevisionA = -1;
  let paintedRevisionB = -1;
  let paintedBlend = -1;
  let exitTimer = 0;
  let hasCanvasInk = false;

  const invalidateHitCache = () => {
    hitSampledAt = -Infinity;
    hitSampledSlotId = null;
    hitSampledRevision = -1;
  };

  const resetHitBuffer = () => {
    invalidateHitCache();
    hitAlphaData = null;
    hitW = hitH = 0;
    hitCanvas.width = hitCanvas.height = 1;
  };

  const cancelSlotRvfc = (slot: VideoSlot) => {
    if (slot.callbackId !== undefined) slot.el.cancelVideoFrameCallback?.(slot.callbackId);
    slot.callbackId = undefined;
  };

  const unloadSlot = (slot: VideoSlot, notifyEnded = false) => {
    const onEnded = notifyEnded ? slot.callbacks.onEnded : undefined;
    slot.token += 1;
    cancelSlotRvfc(slot);
    clearTimeout(slot.timer);
    slot.timer = 0;
    slot.clip = null;
    slot.role = null;
    slot.geometry = null;
    slot.sources = [];
    slot.sourceIndex = 0;
    slot.box = null;
    slot.callbacks = {};
    slot.lastCallbackAt = -Infinity;
    slot.stagedKey = '';
    slot.frameRevision = 0;
    slot.ready = false;
    if (slot.scrubCanvas) {
      slot.scrubCanvas.width = slot.scrubCanvas.height = 1;
      slot.scrubCanvas = null;
      slot.scrubCtx = null;
    }
    slot.el.loop = false;
    slot.el.pause();
    if (slot.el.hasAttribute('src')) {
      slot.el.removeAttribute('src');
      slot.el.load();
    }
    if (hitSampledSlotId === slot.id) invalidateHitCache();
    onEnded?.();
  };

  const pauseStandbySlot = (slot: VideoSlot) => {
    cancelSlotRvfc(slot);
    clearTimeout(slot.timer);
    slot.timer = 0;
    slot.el.pause();
  };

  const isPersistentBaseClip = (slot: VideoSlot): boolean => {
    if (!slot.clip || !slot.role || slot.role === 'action') return false;
    if (!baseTarget) return false;
    return slot.clip.id === baseTarget.clip.id && slot.clip.file === baseTarget.clip.file;
  };

  const syncDomMetadata = () => {
    const shown = activeSlot ?? pendingSlot;
    if (!shown?.clip) {
      delete primaryVideo.dataset.action;
      delete primaryVideo.dataset.state;
      delete primaryVideo.dataset.mode;
      return;
    }
    primaryVideo.dataset.action = shown.clip.id;
    primaryVideo.dataset.mode = shown.role ?? 'action';
    if (transition === 'to-live') {
      primaryVideo.dataset.state = 'ending';
    } else if (activeSlot?.ready) {
      primaryVideo.dataset.state = 'playing';
    } else {
      primaryVideo.dataset.state = 'loading';
    }
  };

  const hidePresentation = () => {
    presentation.style.opacity = '0';
    liveCanvas.style.opacity = '1';
    if (hasCanvasInk) {
      context?.clearRect(0, 0, presentation.width, presentation.height);
      hasCanvasInk = false;
    }
    entrySnapshot.width = entrySnapshot.height = 1;
    resetHitBuffer();
    paintedRevisionA = paintedRevisionB = paintedBlend = -1;
  };

  const sizePresentation = (): boolean => {
    const cssW = liveCanvas.clientWidth;
    const cssH = liveCanvas.clientHeight;
    if (!(cssW > 0 && cssH > 0)) return false;
    if (presentation.width !== liveCanvas.width || presentation.height !== liveCanvas.height) {
      presentation.width = Math.max(1, liveCanvas.width);
      presentation.height = Math.max(1, liveCanvas.height);
      paintedRevisionA = paintedRevisionB = paintedBlend = -1;
    }
    return true;
  };

  const updateSlotBox = (slot: VideoSlot): boolean => {
    if (!slot.clip || !slot.geometry) return false;
    const cssW = liveCanvas.clientWidth;
    const cssH = liveCanvas.clientHeight;
    if (!(cssW > 0 && cssH > 0)) return false;
    const nextBox = fitCompanionVideoBox(cssW, cssH, desktop(), restAnchor, slot.geometry);
    if (!nextBox) return false;
    slot.box = nextBox;
    return sizePresentation();
  };

  const fallbackFrameKey = (el: HTMLVideoElement): string => {
    const quality = el.getVideoPlaybackQuality?.();
    if (quality && quality.totalVideoFrames > 0) {
      return `q:${quality.totalVideoFrames - quality.droppedVideoFrames}`;
    }
    return `t:${Math.floor(el.currentTime * 30 + 0.0001)}`;
  };

  const stageSlotFrame = (slot: VideoSlot, key: string): void => {
    const { el, clip } = slot;
    if (!clip || !el.videoWidth || !el.videoHeight || key === slot.stagedKey) return;
    // Direct zero-copy draw by default; only run alpha<=2 pixel scrub when explicitly requested by a clip flag.
    if (clip.scrubAlpha) {
      if (!slot.scrubCanvas) {
        slot.scrubCanvas = document.createElement('canvas');
        slot.scrubCtx = slot.scrubCanvas.getContext('2d', { alpha: true, willReadFrequently: true });
      }
      const sc = slot.scrubCanvas;
      const sctx = slot.scrubCtx;
      if (sc && sctx) {
        if (sc.width !== el.videoWidth || sc.height !== el.videoHeight) {
          sc.width = el.videoWidth;
          sc.height = el.videoHeight;
        }
        sctx.clearRect(0, 0, sc.width, sc.height);
        sctx.drawImage(el, 0, 0);
        const rgba = sctx.getImageData(0, 0, sc.width, sc.height);
        const data = rgba.data;
        for (let off = 0; off < data.length; off += 4) {
          if (data[off + 3] <= 2) {
            data[off] = data[off + 1] = data[off + 2] = data[off + 3] = 0;
          }
        }
        sctx.putImageData(rgba, 0, 0);
      }
    }
    slot.stagedKey = key;
    slot.frameRevision += 1;
  };

  const drawableForSlot = (slot: VideoSlot): CanvasImageSource | null => {
    if (slot.clip?.scrubAlpha && slot.scrubCanvas && slot.scrubCanvas.width > 1) {
      return slot.scrubCanvas;
    }
    if (slot.el.videoWidth > 0 && slot.el.videoHeight > 0) {
      return slot.el;
    }
    return null;
  };

  const drawSlot = (slot: VideoSlot, scale: number, alpha: number, op: GlobalCompositeOperation): void => {
    if (!context || !slot.box || alpha <= 0.001) return;
    const src = drawableForSlot(slot);
    if (!src) return;
    context.globalCompositeOperation = op;
    context.globalAlpha = alpha;
    context.drawImage(
      src,
      slot.box.left * scale,
      slot.box.top * scale,
      slot.box.width * scale,
      slot.box.height * scale,
    );
  };

  const finishSlotTransition = () => {
    const outgoing = fromSlot;
    fromSlot = null;
    transition = 'none';
    paintedBlend = -1;
    if (!outgoing || outgoing === activeSlot) return;
    const endedCb = outgoing.role === 'action' ? outgoing.callbacks.onEnded : undefined;
    // Keep only the current character's persistent `idle_loop` warm in paused standby (~0.2ms return from
    // `talk_loop` or `action_*`); immediately unload every one-shot `action_*` and superseded `talk_loop`
    // (`removeAttribute('src'); load()`) to keep total PSS memory strictly bounded on 15 GiB machines.
    if (outgoing.role === 'idle' && baseTarget !== null && (isPersistentBaseClip(outgoing) || activeSlot?.role !== 'idle')) {
      outgoing.callbacks = {};
      pauseStandbySlot(outgoing);
    } else {
      unloadSlot(outgoing, false);
      endedCb?.();
    }
    syncDomMetadata();
  };

  const finishToLiveExit = (notifyEnded: boolean) => {
    clearTimeout(exitTimer);
    exitTimer = 0;
    const outgoing = activeSlot;
    activeSlot = null;
    fromSlot = null;
    transition = 'none';
    if (outgoing) unloadSlot(outgoing, notifyEnded);
    if (!pendingSlot) {
      hidePresentation();
    }
    syncDomMetadata();
  };

  const paint = (now: number): void => {
    if (!context || !activeSlot || !activeSlot.ready || !activeSlot.frameRevision) return;
    const cssW = liveCanvas.clientWidth;
    if (!(cssW > 0)) return;
    if (!sizePresentation()) return;

    const scale = presentation.width / cssW;
    const isTransitioning = transition !== 'none';
    const progress = isTransitioning
      ? Math.max(0, Math.min(1, (now - transitionStarted) / Math.max(1, transitionDuration)))
      : 1;
    const blend = progress * progress * (3 - 2 * progress);

    const revA = slotA.frameRevision;
    const revB = slotB.frameRevision;
    if (transition !== 'to-live' && revA === paintedRevisionA && revB === paintedRevisionB && blend === paintedBlend) {
      return;
    }

    context.clearRect(0, 0, presentation.width, presentation.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';

    if (transition === 'from-live') {
      if (1 - blend > 0.001 && entrySnapshot.width > 1) {
        context.globalCompositeOperation = 'source-over';
        context.globalAlpha = 1 - blend;
        context.drawImage(entrySnapshot, 0, 0, presentation.width, presentation.height);
      }
      drawSlot(activeSlot, scale, blend, 'lighter');
      if (progress >= 1) {
        transition = 'none';
        entrySnapshot.width = entrySnapshot.height = 1;
      }
    } else if (transition === 'to-live') {
      if (blend > 0.001) {
        context.globalCompositeOperation = 'source-over';
        context.globalAlpha = blend;
        context.drawImage(liveCanvas, 0, 0, presentation.width, presentation.height);
      }
      drawSlot(activeSlot, scale, 1 - blend, 'lighter');
    } else if (transition === 'slot-to-slot' && fromSlot) {
      // Direct premultiplied A/B video crossfade: `liveCanvas` (`front.png`) stays strictly hidden (`opacity: 0`).
      drawSlot(fromSlot, scale, 1 - blend, 'source-over');
      drawSlot(activeSlot, scale, blend, 'lighter');
      if (progress >= 1) {
        finishSlotTransition();
      }
    } else {
      drawSlot(activeSlot, scale, 1, 'source-over');
    }

    context.globalCompositeOperation = 'source-over';
    context.globalAlpha = 1;
    hasCanvasInk = true;
    paintedRevisionA = revA;
    paintedRevisionB = revB;
    paintedBlend = transition === 'none' ? 1 : blend;

    if (transition === 'to-live' && progress >= 1) {
      finishToLiveExit(true);
    }
  };

  const watchSlotFrames = (slot: VideoSlot, run: number): void => {
    if (!slot.el.requestVideoFrameCallback) return;
    cancelSlotRvfc(slot);
    slot.callbackId = slot.el.requestVideoFrameCallback((now, metadata) => {
      if (disposed || run !== slot.token || paused) return;
      if (slot !== activeSlot && slot !== fromSlot) return;
      slot.callbackId = undefined;
      slot.lastCallbackAt = now;
      try {
        stageSlotFrame(slot, `m:${metadata.mediaTime}`);
        paint(now);
      } catch {
        handleSlotFailure(slot);
        return;
      }
      watchSlotFrames(slot, run);
    });
  };

  const captureLiveSnapshot = () => {
    if (!entryContext) return;
    entrySnapshot.width = Math.max(1, liveCanvas.width);
    entrySnapshot.height = Math.max(1, liveCanvas.height);
    entryContext.clearRect(0, 0, entrySnapshot.width, entrySnapshot.height);
    if (liveCanvas.width > 0 && liveCanvas.height > 0) {
      entryContext.drawImage(liveCanvas, 0, 0);
    }
  };

  const captureCurrentPresentationToEntry = () => {
    if (!entryContext || !hasCanvasInk || presentation.width <= 1) {
      captureLiveSnapshot();
      return;
    }
    entrySnapshot.width = Math.max(1, presentation.width);
    entrySnapshot.height = Math.max(1, presentation.height);
    entryContext.clearRect(0, 0, entrySnapshot.width, entrySnapshot.height);
    entryContext.drawImage(presentation, 0, 0);
  };

  const activateReadySlot = (slot: VideoSlot) => {
    if (disposed || !slot.clip) return;
    clearTimeout(slot.timer);
    slot.timer = 0;
    clearTimeout(exitTimer);
    exitTimer = 0;

    if (!updateSlotBox(slot)) {
      handleSlotFailure(slot);
      return;
    }

    const now = performance.now();
    slot.ready = true;
    slot.lastCallbackAt = now;
    stageSlotFrame(slot, fallbackFrameKey(slot.el));

    const prev = activeSlot;
    if (pendingSlot === slot) pendingSlot = null;

    if (prev && prev !== slot && prev.ready && prev.frameRevision > 0) {
      // Seamless A/B video-to-video crossfade — never exposes `front.png`.
      if (fromSlot && fromSlot !== prev && fromSlot !== slot) {
        unloadSlot(fromSlot, false);
      }
      fromSlot = prev;
      activeSlot = slot;
      transition = 'slot-to-slot';
      transitionStarted = now;
      transitionDuration = companionCrossfadeMs(prev.clip, slot.clip);
    } else if (hasCanvasInk && presentation.style.opacity === '1') {
      // Seamless transition from frozen presentation snapshot (e.g. rapid slot reuse).
      activeSlot = slot;
      fromSlot = null;
      transition = 'from-live';
      transitionStarted = now;
      transitionDuration = CROSSFADE_MS;
    } else {
      captureLiveSnapshot();
      activeSlot = slot;
      fromSlot = null;
      transition = 'from-live';
      transitionStarted = now;
      transitionDuration = FADE_IN_MS;
    }

    presentation.style.opacity = '1';
    liveCanvas.style.opacity = '0';
    invalidateHitCache();
    paintedBlend = -1;
    paint(now);
    syncDomMetadata();
    slot.callbacks.onReady?.();
    if (!paused) {
      watchSlotFrames(slot, slot.token);
    } else {
      slot.el.pause();
    }
  };

  const tryCurrentSource = (slot: VideoSlot, run: number) => {
    while (slot.sourceIndex < slot.sources.length && missingUrls.has(slot.sources[slot.sourceIndex].url)) {
      slot.sourceIndex += 1;
    }
    const candidate = slot.sources[slot.sourceIndex];
    if (!candidate) {
      const onError = slot.callbacks.onError;
      if (pendingSlot === slot) pendingSlot = null;
      const wasActive = activeSlot === slot;
      unloadSlot(slot, false);
      if (wasActive) {
        activeSlot = null;
        if (baseTarget && slot.role === 'action') {
          startClip(baseTarget.clip, baseTarget.role, {});
        } else {
          hidePresentation();
        }
      }
      syncDomMetadata();
      onError?.();
      return;
    }
    slot.geometry = candidate.geometry;
    if (!updateSlotBox(slot)) {
      const onError = slot.callbacks.onError;
      if (pendingSlot === slot) pendingSlot = null;
      unloadSlot(slot, false);
      syncDomMetadata();
      onError?.();
      return;
    }
    clearTimeout(slot.timer);
    slot.ready = false;
    slot.stagedKey = '';
    slot.frameRevision = 0;
    slot.el.muted = true;
    slot.el.playsInline = true;
    slot.el.loop = Boolean(slot.clip?.loop);
    slot.el.src = candidate.url;
    slot.timer = window.setTimeout(() => {
      if (run !== slot.token || disposed) return;
      slot.sourceIndex += 1;
      tryCurrentSource(slot, run);
    }, LOAD_TIMEOUT_MS);
    syncDomMetadata();
    void slot.el.play().catch(() => {
      if (run !== slot.token || disposed) return;
      // Ignore AbortError when advancing sources; media error or timeout handles fallback.
    });
  };

  function handleSlotFailure(slot: VideoSlot): void {
    if (!slot.clip || disposed) return;
    const failed = slot.sources[slot.sourceIndex];
    if (failed) missingUrls.add(failed.url);
    const run = slot.token;
    slot.sourceIndex += 1;
    tryCurrentSource(slot, run);
  }

  const returnToBaseOrLive = (immediate: boolean) => {
    if (baseTarget && !disposed && document.visibilityState === 'visible') {
      // Crossfade straight back into persistent `idle_loop` / `talk_loop` (no `front.png` flash!).
      const started = startClip(baseTarget.clip, baseTarget.role, {});
      if (started) return;
    }
    if (!activeSlot) {
      if (pendingSlot) {
        unloadSlot(pendingSlot, false);
        pendingSlot = null;
      }
      hidePresentation();
      syncDomMetadata();
      return;
    }
    if (immediate || !activeSlot.ready || document.visibilityState !== 'visible') {
      if (pendingSlot) {
        unloadSlot(pendingSlot, false);
        pendingSlot = null;
      }
      if (fromSlot && fromSlot !== activeSlot) {
        unloadSlot(fromSlot, false);
        fromSlot = null;
      }
      finishToLiveExit(false);
      return;
    }
    if (transition === 'to-live') return;
    if (pendingSlot) {
      unloadSlot(pendingSlot, false);
      pendingSlot = null;
    }
    if (fromSlot && fromSlot !== activeSlot) {
      unloadSlot(fromSlot, false);
      fromSlot = null;
    }
    cancelSlotRvfc(activeSlot);
    activeSlot.el.pause();
    transition = 'to-live';
    transitionStarted = performance.now();
    transitionDuration = FADE_OUT_MS;
    syncDomMetadata();
    clearTimeout(exitTimer);
    exitTimer = window.setTimeout(() => finishToLiveExit(true), FADE_OUT_MS + 40);
  };

  function makeSlot(id: 'A' | 'B', el: HTMLVideoElement, owned: boolean): VideoSlot {
    const slot: VideoSlot = {
      id,
      el,
      owned,
      clip: null,
      role: null,
      geometry: null,
      sources: [],
      sourceIndex: 0,
      box: null,
      callbacks: {},
      token: 0,
      timer: 0,
      callbackId: undefined,
      lastCallbackAt: -Infinity,
      stagedKey: '',
      frameRevision: 0,
      ready: false,
      scrubCanvas: null,
      scrubCtx: null,
      onEnded() {
        if (disposed || slot !== activeSlot || !slot.clip || slot.clip.loop || !slot.el.ended) return;
        returnToBaseOrLive(false);
      },
      onError() {
        if (slot.el.error) handleSlotFailure(slot);
      },
      onPlaying() {
        if (disposed || !slot.clip || slot.el.readyState < slot.el.HAVE_CURRENT_DATA) return;
        if (slot === pendingSlot) {
          activateReadySlot(slot);
        } else if (slot === activeSlot && !slot.ready) {
          activateReadySlot(slot);
        }
      },
    };
    el.addEventListener('ended', slot.onEnded);
    el.addEventListener('error', slot.onError);
    el.addEventListener('playing', slot.onPlaying);
    return slot;
  }

  const slotA = makeSlot('A', primaryVideo, false);
  const slotB = makeSlot('B', secondaryEl, !options.secondaryVideo);
  const otherSlot = (slot: VideoSlot | null): VideoSlot => (slot === slotA ? slotB : slotA);

  function startClip(
    clip: CompanionVideoClip,
    role: 'idle' | 'talk' | 'action',
    nextCallbacks: CompanionVideoPlayCallbacks,
  ): boolean {
    if (disposed || !context || !entryContext) {
      nextCallbacks.onError?.();
      return false;
    }
    const sources = buildClipSources(clip);
    if (sources.every(item => missingUrls.has(item.url))) {
      nextCallbacks.onError?.();
      return false;
    }

    // Already playing the exact same clip & role cleanly (cancel any pending exit-to-live).
    if (activeSlot?.clip && activeSlot.clip.id === clip.id && activeSlot.clip.file === clip.file && activeSlot.ready) {
      if (transition === 'to-live') {
        clearTimeout(exitTimer);
        exitTimer = 0;
        transition = 'none';
        if (!paused) {
          void activeSlot.el.play().catch(() => {});
          watchSlotFrames(activeSlot, activeSlot.token);
        }
      }
      activeSlot.role = role;
      if (pendingSlot && pendingSlot !== activeSlot) {
        unloadSlot(pendingSlot, false);
        pendingSlot = null;
      }
      syncDomMetadata();
      nextCallbacks.onReady?.();
      return true;
    }

    // Already loading this exact clip in pending slot.
    if (pendingSlot?.clip && pendingSlot.clip.id === clip.id && pendingSlot.clip.file === clip.file) {
      pendingSlot.role = role;
      pendingSlot.callbacks = nextCallbacks;
      syncDomMetadata();
      return true;
    }

    const target = otherSlot(activeSlot);

    // Warm-standby fast path (~0.2ms): target slot already holds this exact looping clip paused at HAVE_CURRENT_DATA!
    if (
      clip.loop
      && target !== activeSlot
      && target.clip?.id === clip.id
      && target.clip.file === clip.file
      && target.el.readyState >= target.el.HAVE_CURRENT_DATA
      && target.el.videoWidth > 0
    ) {
      target.role = role;
      target.callbacks = nextCallbacks;
      target.el.loop = true;
      target.el.muted = true;
      pendingSlot = target;
      if (paused) {
        activateReadySlot(target);
      } else {
        void target.el.play().then(() => {
          if (!disposed && pendingSlot === target && target.el.readyState >= target.el.HAVE_CURRENT_DATA) {
            activateReadySlot(target);
          }
        }).catch(() => {
          if (!disposed && pendingSlot === target) handleSlotFailure(target);
        });
      }
      return true;
    }

    // If both slots are currently mid-crossfade, freeze the visible output into `entrySnapshot` before reusing `target`.
    if (target === fromSlot) {
      captureCurrentPresentationToEntry();
      fromSlot = null;
      transition = 'none';
    }

    unloadSlot(target, false);
    target.clip = clip;
    target.role = role;
    target.sources = sources;
    target.sourceIndex = 0;
    target.callbacks = nextCallbacks;
    pendingSlot = target;
    tryCurrentSource(target, target.token);
    return true;
  }

  const resize = (): boolean => {
    let ok = false;
    for (const slot of [slotA, slotB]) {
      if (slot.clip && slot.geometry && updateSlotBox(slot)) {
        ok = true;
      }
    }
    paintedRevisionA = paintedRevisionB = paintedBlend = -1;
    invalidateHitCache();
    return ok;
  };

  const clearAll = (notifyEnded = false) => {
    clearTimeout(exitTimer);
    exitTimer = 0;
    baseTarget = null;
    pendingSlot = null;
    fromSlot = null;
    const prev = activeSlot;
    activeSlot = null;
    transition = 'none';
    unloadSlot(slotA, notifyEnded && prev === slotA);
    unloadSlot(slotB, notifyEnded && prev === slotB);
    hidePresentation();
    syncDomMetadata();
  };

  return {
    get action() { return (activeSlot ?? pendingSlot)?.clip?.id ?? null; },
    get active() { return activeSlot !== null || pendingSlot !== null; },
    get visible() {
      return activeSlot !== null && activeSlot.ready;
    },
    get looping() { return Boolean((activeSlot ?? pendingSlot)?.clip?.loop); },
    get supportKind(): CompanionVideoSupportKind | null {
      return (activeSlot ?? pendingSlot)?.clip?.supportKind ?? null;
    },
    get mode(): CompanionVideoPlayerMode {
      const slot = activeSlot ?? pendingSlot;
      if (!slot?.clip) return 'none';
      return slot.role ?? 'action';
    },
    get hasBaseLoop() { return baseTarget !== null; },

    /**
     * Play an explicit one-shot or seated action clip (e.g. `heart`, `bow`, `sit-loop`).
     * Crossfades directly from any currently visible video slot without exposing `front.png`.
     */
    play(clip: CompanionVideoClip, nextCallbacks: CompanionVideoPlayCallbacks = {}): boolean {
      return startClip(clip, 'action', nextCallbacks);
    },

    /**
     * Declaratively synchronize the active standing base loop (`idle_loop` or `talk_loop`).
     * - Pass `null` when switching to `interactive-2d` mode, `reducedMotion`, or when no loop clip is bundled.
     * - Never interrupts an explicit `action_*` or `sit-loop`; updates the queued return target instead.
     */
    syncBaseLoop(clip: CompanionVideoClip | null, role: CompanionStateVideoRole = 'idle'): void {
      if (disposed) return;
      if (!clip) {
        if (!baseTarget) return;
        baseTarget = null;
        if (pendingSlot && pendingSlot.role !== 'action') {
          unloadSlot(pendingSlot, false);
          pendingSlot = null;
        }
        if (activeSlot && activeSlot.role !== 'action') {
          returnToBaseOrLive(false);
        } else {
          // Drop paused standby base slot so PSS RAM drops immediately when switching to 2D mode.
          const idleSlot = otherSlot(activeSlot);
          if (idleSlot !== activeSlot && idleSlot !== fromSlot && idleSlot.role !== 'action') {
            unloadSlot(idleSlot, false);
          }
        }
        return;
      }

      baseTarget = { clip, role };
      // While an explicit action (e.g. `heart`, `sit-loop`) is playing or loading, wait until it exits.
      if (activeSlot?.role === 'action' || pendingSlot?.role === 'action') return;
      if (
        activeSlot?.clip?.id === clip.id
        && activeSlot.clip.file === clip.file
        && transition !== 'to-live'
      ) {
        activeSlot.role = role;
        return;
      }
      if (pendingSlot?.clip?.id === clip.id && pendingSlot.clip.file === clip.file) {
        pendingSlot.role = role;
        return;
      }
      startClip(clip, role, {});
    },

    /** Pause/resume video decoding (e.g. window hidden / lock screen) to achieve 0% idle CPU. */
    setPaused(nextPaused: boolean): void {
      if (disposed || paused === nextPaused) return;
      paused = nextPaused;
      if (paused) {
        // Release any transient one-shot action immediately; pause persistent base loop cleanly.
        if (pendingSlot?.role === 'action') {
          unloadSlot(pendingSlot, false);
          pendingSlot = null;
        }
        if (activeSlot?.role === 'action') {
          unloadSlot(activeSlot, false);
          activeSlot = null;
          fromSlot = null;
          transition = 'none';
          if (!baseTarget) hidePresentation();
        }
        for (const slot of [slotA, slotB]) {
          cancelSlotRvfc(slot);
          slot.el.pause();
        }
        syncDomMetadata();
        return;
      }
      if (activeSlot?.clip && activeSlot.ready && transition !== 'to-live') {
        void activeSlot.el.play().catch(() => {});
        watchSlotFrames(activeSlot, activeSlot.token);
      } else if (baseTarget && !activeSlot && !pendingSlot) {
        startClip(baseTarget.clip, baseTarget.role, {});
      }
      syncDomMetadata();
    },

    render(now: number): void {
      if (disposed || paused) return;
      if (activeSlot?.ready && transition !== 'to-live') {
        if (!activeSlot.el.requestVideoFrameCallback || now - activeSlot.lastCallbackAt > 150) {
          stageSlotFrame(activeSlot, fallbackFrameKey(activeSlot.el));
        }
      }
      if (activeSlot?.ready) {
        paint(now);
      }
    },

    /**
     * On-demand 1/4-downsampled (`180×270`) alpha hit test throttled to ~9 Hz.
     * Performs ZERO `getImageData` calls when the pointer is outside the video bounding box.
     */
    hitAlpha(localX: number, localY: number): number {
      const slot = activeSlot;
      if (!slot?.clip || !slot.ready || !slot.box || !hitContext) return 0;
      if (!Number.isFinite(localX) || !Number.isFinite(localY)) return 0;
      const { box } = slot;
      if (localX < box.left || localY < box.top || localX >= box.left + box.width || localY >= box.top + box.height) {
        return 0;
      }
      const src = drawableForSlot(slot);
      const vw = slot.el.videoWidth;
      const vh = slot.el.videoHeight;
      if (!src || !(vw > 0 && vh > 0)) return 0;

      const now = performance.now();
      const stale = !hitAlphaData
        || hitSampledSlotId !== slot.id
        || (hitSampledRevision !== slot.frameRevision && now - hitSampledAt >= HIT_SAMPLE_INTERVAL_MS);
      if (stale) {
        const nextW = Math.max(1, Math.ceil(vw / HIT_DOWNSCALE));
        const nextH = Math.max(1, Math.ceil(vh / HIT_DOWNSCALE));
        if (hitCanvas.width !== nextW || hitCanvas.height !== nextH) {
          hitCanvas.width = nextW;
          hitCanvas.height = nextH;
          hitW = nextW;
          hitH = nextH;
        }
        hitContext.clearRect(0, 0, hitW, hitH);
        hitContext.drawImage(src, 0, 0, hitW, hitH);
        hitAlphaData = hitContext.getImageData(0, 0, hitW, hitH).data;
        hitSampledAt = now;
        hitSampledSlotId = slot.id;
        hitSampledRevision = slot.frameRevision;
      }
      if (!hitAlphaData || !(hitW > 0 && hitH > 0)) return 0;
      const col = Math.min(hitW - 1, Math.max(0, Math.floor(((localX - box.left) / box.width) * hitW)));
      const row = Math.min(hitH - 1, Math.max(0, Math.floor(((localY - box.top) / box.height) * hitH)));
      return hitAlphaData[(row * hitW + col) * 4 + 3] ?? 0;
    },

    resize,

    /** Stop the current action clip cleanly (crossfading straight back to `baseLoop` if set, else to 2D). */
    stop(immediate = false): void {
      if (pendingSlot?.role === 'action') {
        unloadSlot(pendingSlot, false);
        pendingSlot = null;
      }
      if (!activeSlot) {
        syncDomMetadata();
        return;
      }
      if (activeSlot.role !== 'action' && baseTarget) {
        // Explicit stop when only base loop is running: keep seamless base loop intact unless `clear()` is called.
        return;
      }
      returnToBaseOrLive(immediate);
    },

    /** Stop and unload both video slots (including any persistent base loop). */
    clear(): void {
      clearAll(false);
    },

    dispose(): void {
      disposed = true;
      for (const slot of [slotA, slotB]) {
        slot.el.removeEventListener('ended', slot.onEnded);
        slot.el.removeEventListener('error', slot.onError);
        slot.el.removeEventListener('playing', slot.onPlaying);
      }
      clearAll(false);
      if (slotB.owned) {
        slotB.el.remove();
      }
      presentation.width = presentation.height = 1;
    },
  };
}
