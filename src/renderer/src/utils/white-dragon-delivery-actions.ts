import { dragonArtworkCrop, fitDragon } from './white-dragon-rig';

// Visible extents of the signed PNG sequences in the common 2048 × 3072 canvas.
export const whiteDragonDeliveryActions = {
  heart: { label: '双手比心', bounds: [159, 311, 1884, 2727] },
  wings: { label: '展翼与收翼', bounds: [99, 341, 1909, 2730] },
  point: { label: '指给你看', bounds: [177, 284, 1871, 2725] },
  curious: { label: '好奇张望', bounds: [149, 312, 1899, 2719] },
  bow: { label: '优雅鞠躬', bounds: [58, 248, 2026, 2728] },
  dance: { label: '翼尾舞', bounds: [14, 306, 1953, 2723] },
} as const;

export type WhiteDragonDeliveryAction = keyof typeof whiteDragonDeliveryActions;

export function isWhiteDragonDeliveryAction(value: unknown): value is WhiteDragonDeliveryAction {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(whiteDragonDeliveryActions, value);
}

const fadeIn = 110;
const fadeOut = 160;
const shoe = { x: 949, y: 2690 };
const sourceMapping = { x: 231, y: 293, scale: 1.75 };
const motionBounds = [14, 248, 2026, 2743] as const;
export const whiteDragonSole = {
  x: (shoe.x - sourceMapping.x) / sourceMapping.scale - dragonArtworkCrop.left,
  y: (shoe.y - sourceMapping.y) / sourceMapping.scale - dragonArtworkCrop.top,
};

function sharedPlacement(width: number, height: number, desktop: boolean, grounded = false,
  action?: WhiteDragonDeliveryAction) {
  const { width: artWidth, height: artHeight } = dragonArtworkCrop;
  const rest = grounded ? fitWhiteDragonDesktopRest(width, height, artWidth, artHeight, desktop)
    : fitDragon(width, height, artWidth, artHeight, desktop);
  if (!rest) return null;
  const pixelScale = rest.width / artWidth;
  const naturalScale = pixelScale / sourceMapping.scale;
  const anchorX = rest.left + whiteDragonSole.x * pixelScale;
  const anchorY = rest.top + whiteDragonSole.y * pixelScale;
  const [left, top, right, bottom] = grounded && action ? whiteDragonDeliveryActions[action].bounds : motionBounds;
  const scale = Math.min(naturalScale, (anchorX - 2) / (shoe.x - left), (width - anchorX - 2) / (right - shoe.x),
    (anchorY - 2) / (shoe.y - top), (height - anchorY - 2) / (bottom - shoe.y));
  if (!(scale > 0)) return null;
  return { anchorX, anchorY, scale };
}

/** A common crop and ground anchor fit every approved clip and the live drawing. */
export function fitWhiteDragonDeliveryRest(
  width: number, height: number, imageWidth: number, imageHeight: number, desktop: boolean, grounded = false,
) {
  if (grounded) return fitWhiteDragonDesktopRest(width, height, imageWidth, imageHeight, desktop);
  if (imageWidth !== dragonArtworkCrop.width || imageHeight !== dragonArtworkCrop.height) {
    return fitDragon(width, height, imageWidth, imageHeight, desktop);
  }
  const place = sharedPlacement(width, height, desktop, grounded);
  if (!place) return null;
  const scale = place.scale * sourceMapping.scale;
  return {
    left: place.anchorX - (shoe.x - sourceMapping.x - dragonArtworkCrop.left * sourceMapping.scale) * place.scale,
    top: place.anchorY - (shoe.y - sourceMapping.y - dragonArtworkCrop.top * sourceMapping.scale) * place.scale,
    width: imageWidth * scale,
    height: imageHeight * scale,
  };
}

export function fitWhiteDragonDesktopRest(width: number, height: number, imageWidth: number, imageHeight: number, desktop: boolean) {
  return fitDragon(width, height, imageWidth, imageHeight, desktop);
}

/** A single local decoder, with the original renderer underneath the action. */
export function createWhiteDragonDeliveryPlayer(
  video: HTMLVideoElement, canvas: HTMLCanvasElement, presentation: HTMLCanvasElement, desktop: () => boolean,
  grounded: () => boolean = () => false,
) {
  let action: WhiteDragonDeliveryAction | null = null;
  let releaseTimer = 0;
  let token = 0;
  let failed: (() => void) | undefined;
  let blendStarted = 0;
  let callbackId: number | undefined;
  let lastCallbackAt = -Infinity;
  let stagedKey = '';
  let frameRevision = 0, paintedRevision = -1, paintedBlend = -1;
  let box: { left: number; top: number; width: number; height: number } | null = null;
  const context = presentation.getContext('2d', { alpha: true });
  const entry = document.createElement('canvas');
  const entryContext = entry.getContext('2d', { alpha: true });
  // Decode only the current frame to software RGBA before blending. Lossy WebM
  // alpha can leave saturated, one-byte coverage in otherwise empty pixels.
  const frame = document.createElement('canvas');
  const frameContext = frame.getContext('2d', { alpha: true, willReadFrequently: true });
  const cancelFrameCallback = () => {
    if (callbackId !== undefined) video.cancelVideoFrameCallback?.(callbackId);
    callbackId = undefined;
  };
  const release = () => {
    token += 1;
    cancelFrameCallback();
    clearTimeout(releaseTimer);
    failed = undefined;
    action = null;
    delete video.dataset.action;
    delete video.dataset.state;
    presentation.style.opacity = '0';
    canvas.style.opacity = '1';
    context?.clearRect(0, 0, presentation.width, presentation.height);
    entry.width = entry.height = 1;
    frame.width = frame.height = 1;
    lastCallbackAt = -Infinity;
    stagedKey = '';
    frameRevision = 0;
    paintedRevision = -1;
    paintedBlend = -1;
    video.pause();
    if (video.hasAttribute('src')) {
      video.removeAttribute('src');
      video.load();
    }
  };
  const resize = () => {
    if (!action) return false;
    const place = sharedPlacement(canvas.clientWidth, canvas.clientHeight, desktop(), grounded(), action);
    if (!place) return false;
    box = {
      left: place.anchorX - shoe.x * place.scale,
      top: place.anchorY - shoe.y * place.scale,
      width: 2048 * place.scale,
      height: 3072 * place.scale,
    };
    if (presentation.width !== canvas.width || presentation.height !== canvas.height) {
      presentation.width = canvas.width;
      presentation.height = canvas.height;
    }
    paintedRevision = -1;
    return true;
  };
  const error = () => {
    if (!action) return;
    const onError = failed;
    release();
    onError?.();
  };
  const mediaError = () => { if (video.error) error(); };
  const playing = () => {
    if (!action || video.dataset.state !== 'loading' || video.readyState < video.HAVE_CURRENT_DATA) return;
    clearTimeout(releaseTimer);
    if (!entryContext || !frameContext) { error(); return; }
    entry.width = canvas.width;
    entry.height = canvas.height;
    entryContext.drawImage(canvas, 0, 0);
    blendStarted = performance.now();
    video.dataset.state = 'playing';
    presentation.style.opacity = '1';
    canvas.style.opacity = '0';
    // Show the first available image while waiting for compositor callbacks.
    stageFrame(fallbackFrameKey());
    paint(blendStarted);
    lastCallbackAt = blendStarted;
    watchFrames(token);
  };
  const end = () => {
    if (!action || video.dataset.state !== 'playing' || !video.ended) return;
    cancelFrameCallback();
    video.dataset.state = 'ending';
    blendStarted = performance.now();
    clearTimeout(releaseTimer);
    releaseTimer = window.setTimeout(release, fadeOut + 35);
  };
  function fallbackFrameKey(): string {
    const quality = video.getVideoPlaybackQuality?.();
    if (quality && quality.totalVideoFrames > 0) return `quality:${quality.totalVideoFrames - quality.droppedVideoFrames}`;
    return `time:${Math.floor(video.currentTime * 24 + .0001)}`;
  }
  function stageFrame(key: string): void {
    if (!frameContext || !video.videoWidth || !video.videoHeight || key === stagedKey) return;
    if (frame.width !== video.videoWidth || frame.height !== video.videoHeight) {
      frame.width = video.videoWidth;
      frame.height = video.videoHeight;
    }
    frameContext.clearRect(0, 0, frame.width, frame.height);
    frameContext.drawImage(video, 0, 0);
    const rgba = frameContext.getImageData(0, 0, frame.width, frame.height);
    for (let offset = 0; offset < rgba.data.length; offset += 4) {
      if (rgba.data[offset + 3] <= 2) {
        rgba.data[offset] = rgba.data[offset + 1] = rgba.data[offset + 2] = rgba.data[offset + 3] = 0;
      }
    }
    frameContext.putImageData(rgba, 0, 0);
    stagedKey = key;
    frameRevision++;
  }
  function watchFrames(run: number): void {
    if (!video.requestVideoFrameCallback) return;
    callbackId = video.requestVideoFrameCallback((now, metadata) => {
      if (run !== token || video.dataset.state !== 'playing') return;
      callbackId = undefined;
      lastCallbackAt = now;
      // The compositor supplies the timestamp of the exposed frame. Polling
      // currentTime at the body's rate can repeat one picture and skip the next.
      try {
        stageFrame(`media:${metadata.mediaTime}`);
        paint(now);
      } catch {
        error();
        return;
      }
      watchFrames(run);
    });
  }
  function render(now: number): void {
    const state = video.dataset.state;
    if (state === 'playing' && (!video.requestVideoFrameCallback || now - lastCallbackAt > 150)) {
      // Some compositors throttle the invisible video source. Keep a clock
      // fallback available without double-reading frames on the normal path.
      stageFrame(fallbackFrameKey());
    }
    if (state === 'playing' || state === 'ending') paint(now);
  }
  function paint(now: number): void {
    if (!context || !action || !box || !frameRevision) return;
    const ending = video.dataset.state === 'ending';
    const duration = ending ? fadeOut : fadeIn;
    const progress = Math.max(0, Math.min(1, (now - blendStarted) / duration));
    const blend = progress * progress * (3 - 2 * progress);
    if (!ending && frameRevision === paintedRevision && blend === paintedBlend) return;
    const scale = presentation.width / canvas.clientWidth;
    context.clearRect(0, 0, presentation.width, presentation.height);
    context.globalCompositeOperation = 'source-over';
    context.globalAlpha = ending ? blend : 1 - blend;
    if (context.globalAlpha > 0) context.drawImage(ending ? canvas : entry, 0, 0, presentation.width, presentation.height);
    // Add premultiplied contributions in one surface. Transparent edges keep
    // their coverage as the live drawing and the video exchange ownership.
    context.globalCompositeOperation = 'lighter';
    context.globalAlpha = ending ? 1 - blend : blend;
    context.drawImage(frame, box.left * scale, box.top * scale, box.width * scale, box.height * scale);
    context.globalCompositeOperation = 'source-over';
    context.globalAlpha = 1;
    paintedRevision = frameRevision;
    paintedBlend = blend;
    if (ending && progress === 1) release();
  }
  video.addEventListener('ended', end);
  video.addEventListener('error', mediaError);
  video.addEventListener('playing', playing);

  return {
    get action() { return action; },
    get visible() { return video.dataset.state === 'playing'; },
    play(next: WhiteDragonDeliveryAction, onError?: () => void) {
      if (!context || !entryContext || !frameContext) return false;
      release();
      action = next;
      if (!resize()) { release(); return false; }
      failed = onError;
      const run = token;
      video.dataset.action = next;
      video.dataset.state = 'loading';
      video.muted = true;
      video.src = new URL(`./astra-delivery-motion/${next}.webm`, document.baseURI).href;
      releaseTimer = window.setTimeout(() => { if (run === token) error(); }, 2500);
      void video.play().catch(() => { if (run === token) error(); });
      return true;
    },
    resize,
    render,
    stop: release,
    dispose() {
      video.removeEventListener('ended', end);
      video.removeEventListener('error', mediaError);
      video.removeEventListener('playing', playing);
      release();
      presentation.width = presentation.height = 1;
    },
  };
}
