import type { CompanionRestAnchor, CompanionVideoClip, CompanionVideoSupportKind } from './companion-video-catalog';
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

const FADE_IN_MS = 110;
const FADE_OUT_MS = 160;
const LOAD_TIMEOUT_MS = 3500;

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

/**
 * Universal single-decoder transparent VP9+Alpha `.webm` video player for all 3 characters.
 * Modeled after White Dragon's delivery player:
 * - Scrubs lossy WebM `alpha <= 2` edge noise before premultiplied crossfade
 * - Uses `requestVideoFrameCallback` when available with throttled fallback
 * - Automatically falls back from `clip.file` (e.g. upgraded 9:16 `.webm`) to `clip.fallbackFile` (e.g. legacy 2:3 `.webm`)
 * - Caches missing URLs for the session to avoid repeated 404 probes
 * - Exposes live `hitAlpha(localX, localY)` matching the active video frame for pixel-accurate click-through
 */
export function createCompanionVideoPlayer(
  video: HTMLVideoElement,
  liveCanvas: HTMLCanvasElement,
  presentation: HTMLCanvasElement,
  desktop: () => boolean,
  restAnchor: CompanionRestAnchor,
) {
  const context = presentation.getContext('2d', { alpha: true });
  const entry = document.createElement('canvas');
  const entryContext = entry.getContext('2d', { alpha: true });
  const frame = document.createElement('canvas');
  const frameContext = frame.getContext('2d', { alpha: true, willReadFrequently: true });

  const missingUrls = new Set<string>();
  let activeClip: CompanionVideoClip | null = null;
  let activeGeometry: CompanionVideoGeometry | null = null;
  let activeSources: { url: string; geometry: CompanionVideoGeometry }[] = [];
  let sourceIndex = 0;
  let callbacks: CompanionVideoPlayCallbacks = {};
  let releaseTimer = 0;
  let token = 0;
  let blendStarted = 0;
  let callbackId: number | undefined;
  let lastCallbackAt = -Infinity;
  let stagedKey = '';
  let frameRevision = 0;
  let paintedRevision = -1;
  let paintedBlend = -1;
  let frameAlpha: Uint8ClampedArray | null = null;
  let frameW = 0;
  let frameH = 0;
  let box: CompanionVideoBox | null = null;
  let disposed = false;

  const cancelFrameCallback = () => {
    if (callbackId !== undefined) video.cancelVideoFrameCallback?.(callbackId);
    callbackId = undefined;
  };

  const resetVisuals = () => {
    presentation.style.opacity = '0';
    liveCanvas.style.opacity = '1';
    context?.clearRect(0, 0, presentation.width, presentation.height);
    entry.width = entry.height = 1;
    frame.width = frame.height = 1;
    frameAlpha = null;
    frameW = frameH = 0;
    box = null;
  };

  const release = (notifyEnded = false) => {
    const onEnded = notifyEnded ? callbacks.onEnded : undefined;
    token += 1;
    cancelFrameCallback();
    clearTimeout(releaseTimer);
    activeClip = null;
    activeGeometry = null;
    activeSources = [];
    sourceIndex = 0;
    callbacks = {};
    delete video.dataset.action;
    delete video.dataset.state;
    lastCallbackAt = -Infinity;
    stagedKey = '';
    frameRevision = 0;
    paintedRevision = -1;
    paintedBlend = -1;
    resetVisuals();
    video.loop = false;
    video.pause();
    if (video.hasAttribute('src')) {
      video.removeAttribute('src');
      video.load();
    }
    onEnded?.();
  };

  const resize = (): boolean => {
    if (!activeClip || !activeGeometry) return false;
    const cssW = liveCanvas.clientWidth;
    const cssH = liveCanvas.clientHeight;
    if (!(cssW > 0 && cssH > 0)) return false;
    const nextBox = fitCompanionVideoBox(cssW, cssH, desktop(), restAnchor, activeGeometry);
    if (!nextBox) return false;
    box = nextBox;
    if (presentation.width !== liveCanvas.width || presentation.height !== liveCanvas.height) {
      presentation.width = liveCanvas.width;
      presentation.height = liveCanvas.height;
    }
    paintedRevision = -1;
    return true;
  };

  const tryCurrentSource = (run: number) => {
    while (sourceIndex < activeSources.length && missingUrls.has(activeSources[sourceIndex].url)) {
      sourceIndex++;
    }
    const candidate = activeSources[sourceIndex];
    if (!candidate) {
      const onError = callbacks.onError;
      release(false);
      onError?.();
      return;
    }
    activeGeometry = candidate.geometry;
    if (!resize()) {
      const onError = callbacks.onError;
      release(false);
      onError?.();
      return;
    }
    clearTimeout(releaseTimer);
    video.dataset.state = 'loading';
    video.muted = true;
    video.playsInline = true;
    video.loop = Boolean(activeClip?.loop);
    video.src = candidate.url;
    releaseTimer = window.setTimeout(() => {
      if (run !== token) return;
      sourceIndex++;
      tryCurrentSource(run);
    }, LOAD_TIMEOUT_MS);
    void video.play().catch(() => {
      if (run !== token) return;
      // Ignore abort when advancing sources; media error or timeout handles fallback.
    });
  };

  const handleSourceFailure = () => {
    if (!activeClip) return;
    const failed = activeSources[sourceIndex];
    if (failed) missingUrls.add(failed.url);
    const run = token;
    sourceIndex++;
    tryCurrentSource(run);
  };

  const mediaError = () => {
    if (video.error) handleSourceFailure();
  };

  function fallbackFrameKey(): string {
    const quality = video.getVideoPlaybackQuality?.();
    if (quality && quality.totalVideoFrames > 0) {
      return `q:${quality.totalVideoFrames - quality.droppedVideoFrames}`;
    }
    return `t:${Math.floor(video.currentTime * 30 + 0.0001)}`;
  }

  function stageFrame(key: string): void {
    if (!frameContext || !video.videoWidth || !video.videoHeight || key === stagedKey) return;
    if (frame.width !== video.videoWidth || frame.height !== video.videoHeight) {
      frame.width = video.videoWidth;
      frame.height = video.videoHeight;
      frameW = video.videoWidth;
      frameH = video.videoHeight;
    }
    frameContext.clearRect(0, 0, frame.width, frame.height);
    frameContext.drawImage(video, 0, 0);
    const rgba = frameContext.getImageData(0, 0, frame.width, frame.height);
    const data = rgba.data;
    for (let offset = 0; offset < data.length; offset += 4) {
      if (data[offset + 3] <= 2) {
        data[offset] = data[offset + 1] = data[offset + 2] = data[offset + 3] = 0;
      }
    }
    frameContext.putImageData(rgba, 0, 0);
    frameAlpha = data;
    stagedKey = key;
    frameRevision++;
  }

  function paint(now: number): void {
    if (!context || !activeClip || !box || !frameRevision) return;
    const cssW = liveCanvas.clientWidth;
    if (!(cssW > 0)) return;
    const ending = video.dataset.state === 'ending';
    const duration = ending ? FADE_OUT_MS : FADE_IN_MS;
    const progress = Math.max(0, Math.min(1, (now - blendStarted) / duration));
    const blend = progress * progress * (3 - 2 * progress);
    if (!ending && frameRevision === paintedRevision && blend === paintedBlend) return;

    const scale = presentation.width / cssW;
    context.clearRect(0, 0, presentation.width, presentation.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';

    context.globalCompositeOperation = 'source-over';
    context.globalAlpha = ending ? blend : 1 - blend;
    if (context.globalAlpha > 0.001) {
      context.drawImage(ending ? liveCanvas : entry, 0, 0, presentation.width, presentation.height);
    }

    context.globalCompositeOperation = 'lighter';
    context.globalAlpha = ending ? 1 - blend : blend;
    if (context.globalAlpha > 0.001) {
      context.drawImage(frame, box.left * scale, box.top * scale, box.width * scale, box.height * scale);
    }
    context.globalCompositeOperation = 'source-over';
    context.globalAlpha = 1;
    paintedRevision = frameRevision;
    paintedBlend = blend;
    if (ending && progress >= 1) release(true);
  }

  function watchFrames(run: number): void {
    if (!video.requestVideoFrameCallback) return;
    callbackId = video.requestVideoFrameCallback((now, metadata) => {
      if (run !== token || video.dataset.state !== 'playing') return;
      callbackId = undefined;
      lastCallbackAt = now;
      try {
        stageFrame(`m:${metadata.mediaTime}`);
        paint(now);
      } catch {
        handleSourceFailure();
        return;
      }
      watchFrames(run);
    });
  }

  const playing = () => {
    if (!activeClip || video.dataset.state !== 'loading' || video.readyState < video.HAVE_CURRENT_DATA) return;
    clearTimeout(releaseTimer);
    if (!entryContext || !frameContext) {
      handleSourceFailure();
      return;
    }
    entry.width = Math.max(1, liveCanvas.width);
    entry.height = Math.max(1, liveCanvas.height);
    entryContext.clearRect(0, 0, entry.width, entry.height);
    if (liveCanvas.width > 0 && liveCanvas.height > 0) {
      entryContext.drawImage(liveCanvas, 0, 0);
    }
    blendStarted = performance.now();
    video.dataset.state = 'playing';
    presentation.style.opacity = '1';
    liveCanvas.style.opacity = '0';
    stageFrame(fallbackFrameKey());
    paint(blendStarted);
    lastCallbackAt = blendStarted;
    callbacks.onReady?.();
    watchFrames(token);
  };

  const beginExit = (immediate = false) => {
    if (!activeClip) return;
    if (!immediate && video.dataset.state === 'ending') return;
    if (immediate || video.dataset.state !== 'playing' || document.visibilityState !== 'visible') {
      release(false);
      return;
    }
    cancelFrameCallback();
    video.pause();
    video.dataset.state = 'ending';
    blendStarted = performance.now();
    clearTimeout(releaseTimer);
    releaseTimer = window.setTimeout(() => release(true), FADE_OUT_MS + 40);
  };

  const ended = () => {
    if (!activeClip || activeClip.loop || video.dataset.state !== 'playing' || !video.ended) return;
    beginExit(false);
  };

  video.addEventListener('ended', ended);
  video.addEventListener('error', mediaError);
  video.addEventListener('playing', playing);

  return {
    get action() { return activeClip?.id ?? null; },
    get active() { return activeClip !== null; },
    get visible() {
      const state = video.dataset.state;
      return activeClip !== null && (state === 'playing' || state === 'ending');
    },
    get looping() { return Boolean(activeClip?.loop); },

    play(clip: CompanionVideoClip, nextCallbacks: CompanionVideoPlayCallbacks = {}): boolean {
      if (disposed || !context || !entryContext || !frameContext) {
        nextCallbacks.onError?.();
        return false;
      }
      release(false);
      const sources: { url: string; geometry: CompanionVideoGeometry }[] = [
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
      if (sources.every(item => missingUrls.has(item.url))) {
        nextCallbacks.onError?.();
        return false;
      }
      activeClip = clip;
      activeSources = sources;
      sourceIndex = 0;
      callbacks = nextCallbacks;
      video.dataset.action = clip.id;
      tryCurrentSource(token);
      return true;
    },

    render(now: number): void {
      const state = video.dataset.state;
      if (state === 'playing' && (!video.requestVideoFrameCallback || now - lastCallbackAt > 150)) {
        stageFrame(fallbackFrameKey());
      }
      if (state === 'playing' || state === 'ending') {
        paint(now);
      }
    },

    hitAlpha(localX: number, localY: number): number {
      if (!activeClip || !box || !frameAlpha || !(frameW > 0 && frameH > 0)) return 0;
      if (!Number.isFinite(localX) || !Number.isFinite(localY)) return 0;
      if (localX < box.left || localY < box.top || localX >= box.left + box.width || localY >= box.top + box.height) {
        return 0;
      }
      const col = Math.min(frameW - 1, Math.max(0, Math.floor(((localX - box.left) / box.width) * frameW)));
      const row = Math.min(frameH - 1, Math.max(0, Math.floor(((localY - box.top) / box.height) * frameH)));
      return frameAlpha[(row * frameW + col) * 4 + 3] ?? 0;
    },

    resize,
    stop: (immediate = false) => beginExit(immediate),
    clear: () => release(false),

    dispose(): void {
      disposed = true;
      video.removeEventListener('ended', ended);
      video.removeEventListener('error', mediaError);
      video.removeEventListener('playing', playing);
      release(false);
      presentation.width = presentation.height = 1;
    },
  };
}
