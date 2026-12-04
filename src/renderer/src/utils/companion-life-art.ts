import type { Companion2DLifeArtEntry, Companion2DProfile } from './companion-2d-profiles';
import { fitWhiteDragonDesktopRest } from './white-dragon-delivery-actions';
import type { WhiteDragonLifeSample } from './white-dragon-desktop-life';
import type { WhiteDragonLifeArtBox, WhiteDragonLifeArtId, WhiteDragonLifeArtOptions } from './white-dragon-life-art';

type Entry = {
  id: WhiteDragonLifeArtId;
  art: Companion2DLifeArtEntry;
  image: HTMLImageElement;
  alpha: Uint8Array;
  alphaWidth: number;
  alphaHeight: number;
  used: number;
};

type Pending = {
  id: WhiteDragonLifeArtId;
  promise: Promise<boolean>;
  cancel: () => void;
};

const unit = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (value: number) => {
  const t = unit(value);
  return t * t * (3 - 2 * t);
};
const validBox = (box: WhiteDragonLifeArtBox) => Object.values(box).every(Number.isFinite)
  && box.width > 0 && box.height > 0;

/** Contact shadow grounded directly under a 2D companion's measured sole point. */
export function drawCompanion2DContactShadow(
  canvas: HTMLCanvasElement,
  character: HTMLCanvasElement,
  profile: Companion2DProfile,
  state: WhiteDragonLifeSample['shadow'],
  desktop: boolean,
  visible = true,
): void {
  if (canvas.width !== character.width || canvas.height !== character.height) {
    canvas.width = character.width;
    canvas.height = character.height;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!visible || !desktop || !character.clientWidth) return;
  const { width, height, sole } = profile.front;
  const layout = fitWhiteDragonDesktopRest(character.clientWidth, character.clientHeight, width, height, desktop);
  if (!layout) return;
  const dpr = canvas.width / character.clientWidth;
  const x = (layout.left + (layout.width * sole[0]) / width + state.offsetX) * dpr;
  const y = (layout.top + (layout.height * sole[1]) / height + 4 + state.offsetY) * dpr;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(Math.max(20, layout.width * 0.16) * state.widthScale * dpr, 4.2 * dpr);
  const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  shade.addColorStop(0, `rgba(34,26,50,${Math.min(0.24, Math.max(0, state.opacity))})`);
  shade.addColorStop(0.5, `rgba(34,26,50,${Math.min(0.11, Math.max(0, state.opacity * 0.4))})`);
  shade.addColorStop(1, 'rgba(34,26,50,0)');
  ctx.fillStyle = shade;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

/**
 * Character-parameterized life-art still renderer with LRU 2-slot decode cache,
 * sole-pinned breathing, tap elastic bounce, smooth pose crossfade, and alpha hit-testing.
 */
export function createCompanionLifeArt(
  canvas: HTMLCanvasElement,
  liveCanvas: HTMLCanvasElement,
  desktop: boolean | (() => boolean),
  profile: Companion2DProfile,
) {
  const context = canvas.getContext('2d', { alpha: true });
  const cache = new Map<WhiteDragonLifeArtId, Entry>();
  let current: WhiteDragonLifeArtId | null = null;
  let pending: Pending | null = null;
  let previousPose: { id: WhiteDragonLifeArtId; startedAt: number | null } | null = null;
  let placement: WhiteDragonLifeArtBox | null = null;
  let visibleOpacity = 0;
  let disposed = false;
  let serial = 0;

  const getArt = (id: string): Companion2DLifeArtEntry | null => (
    Object.prototype.hasOwnProperty.call(profile.lifeArt, id)
      ? profile.lifeArt[id as WhiteDragonLifeArtId] ?? null
      : null
  );

  const release = (entry: Entry) => {
    entry.image.onload = entry.image.onerror = null;
    entry.image.removeAttribute('src');
    entry.alpha = new Uint8Array(0);
    cache.delete(entry.id);
    if (previousPose?.id === entry.id) previousPose = null;
  };

  const clearPixels = () => {
    context?.save();
    context?.setTransform(1, 0, 0, 1, 0, 0);
    context?.clearRect(0, 0, canvas.width, canvas.height);
    context?.restore();
    placement = null;
    visibleOpacity = 0;
  };

  const clear = () => {
    pending?.cancel();
    pending = null;
    current = null;
    previousPose = null;
    clearPixels();
    delete canvas.dataset.lifeArt;
  };

  const dimensions = () => ({
    width: liveCanvas.clientWidth || canvas.clientWidth || liveCanvas.width,
    height: liveCanvas.clientHeight || canvas.clientHeight || liveCanvas.height,
  });

  const defaultBox = (entry: Entry): WhiteDragonLifeArtBox | null => {
    const { width, height } = dimensions();
    if (!(width > 0 && height > 0)) return null;
    const isDesktop = typeof desktop === 'function' ? desktop() : desktop;
    const fitted = fitWhiteDragonDesktopRest(width, height, entry.art.width, entry.art.height, isDesktop);
    return fitted ? { ...fitted } : null;
  };

  const resize = () => {
    if (disposed) return false;
    if (canvas.width !== liveCanvas.width || canvas.height !== liveCanvas.height) {
      canvas.width = liveCanvas.width;
      canvas.height = liveCanvas.height;
      placement = null;
    }
    return true;
  };

  function show(id: WhiteDragonLifeArtId): Promise<boolean> {
    const art = getArt(id);
    if (disposed || !context || !art) return Promise.resolve(false);
    if (pending?.id === id) return pending.promise;
    pending?.cancel();
    pending = null;

    const found = cache.get(id);
    if (found) {
      previousPose = current && current !== id && cache.has(current) ? { id: current, startedAt: null } : null;
      current = id;
      placement = null;
      visibleOpacity = 0;
      found.used = ++serial;
      canvas.dataset.lifeArt = id;
      return Promise.resolve(true);
    }

    if (cache.size >= 2) {
      const oldest = [...cache.values()].filter(entry => entry.id !== current)
        .sort((a, b) => a.used - b.used)[0] ?? [...cache.values()][0];
      if (oldest) release(oldest);
    }

    const image = new Image();
    let finish: (success: boolean) => void = () => {};
    const promise = new Promise<boolean>(resolve => { finish = resolve; });
    let settled = false;
    const timer = setTimeout(() => end(false), 15000);
    const end = (success: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      image.onload = image.onerror = null;
      if (pending?.promise === promise) pending = null;
      if (!success) image.removeAttribute('src');
      finish(success);
    };
    pending = { id, promise, cancel: () => end(false) };

    image.onload = () => {
      if (disposed || settled) return;
      if (!(image.naturalWidth > 0 && image.naturalHeight > 0)) {
        end(false);
        return;
      }
      const sample = document.createElement('canvas');
      sample.width = Math.min(256, image.naturalWidth);
      sample.height = Math.max(1, Math.round((sample.width * image.naturalHeight) / image.naturalWidth));
      try {
        const sampleContext = sample.getContext('2d', { alpha: true, willReadFrequently: true });
        if (!sampleContext) throw new Error('alpha-context');
        sampleContext.drawImage(image, 0, 0, sample.width, sample.height);
        const rgba = sampleContext.getImageData(0, 0, sample.width, sample.height).data;
        const alpha = new Uint8Array(sample.width * sample.height);
        for (let n = 0; n < alpha.length; n++) alpha[n] = rgba[n * 4 + 3] <= 2 ? 0 : rgba[n * 4 + 3];
        const actualArt: Companion2DLifeArtEntry = {
          ...art,
          width: image.naturalWidth,
          height: image.naturalHeight,
        };
        cache.set(id, { id, art: actualArt, image, alpha, alphaWidth: sample.width, alphaHeight: sample.height, used: ++serial });
        previousPose = current && current !== id && cache.has(current) ? { id: current, startedAt: null } : null;
        current = id;
        placement = null;
        visibleOpacity = 0;
        canvas.dataset.lifeArt = id;
        end(true);
      } catch {
        end(false);
      } finally {
        sample.width = sample.height = 1;
      }
    };
    image.onerror = () => end(false);
    image.decoding = 'async';
    image.src = new URL(`./${art.file}`, document.baseURI).href;
    return promise;
  }

  function paintEntry(
    entry: Entry,
    box: WhiteDragonLifeArtBox,
    dprX: number,
    dprY: number,
    at: number,
    alpha: number,
    animate: boolean,
    tapAge?: number,
  ): void {
    if (!context || alpha <= 0.0001) return;
    context.save();
    if (animate) {
      const px = box.left + (entry.art.support[0] / entry.art.width) * box.width;
      const py = box.top + (entry.art.support[1] / entry.art.height) * box.height;
      const phase = at * 1.48;
      const inhale = Math.sin(phase) + 0.14 * Math.sin(2 * phase - 0.5);
      const sway = Math.sin(at * 0.68 + 0.7) * 0.65 + Math.sin(at * 1.17) * 0.35;
      const pulse = tapAge !== undefined && Number.isFinite(tapAge) && tapAge >= 0 && tapAge < 0.75
        ? Math.sin((tapAge / 0.75) * Math.PI) * Math.exp(-tapAge * 2.4)
        : 0;
      const scaleY = 1 + inhale * 0.0055 + pulse * 0.014;
      const scaleX = 1 - inhale * 0.0020 - pulse * 0.005;
      const angle = sway * 0.0046 + pulse * 0.012;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const m00 = cos * scaleX;
      const m01 = -sin * scaleY;
      const m10 = sin * scaleX;
      const m11 = cos * scaleY;
      const tx = px - (m00 * px + m01 * py);
      const ty = py - (m10 * px + m11 * py);
      context.setTransform(dprX * m00, dprY * m10, dprX * m01, dprY * m11, dprX * tx, dprY * ty);
    } else {
      context.setTransform(dprX, 0, 0, dprY, 0, 0);
    }
    context.globalCompositeOperation = 'source-over';
    context.globalAlpha = unit(alpha);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(entry.image, box.left, box.top, box.width, box.height);
    context.restore();
  }

  function draw(at: number, options: WhiteDragonLifeArtOptions = {}): boolean {
    if (options.speaking || (options.mouth ?? 0) > 0.0001) { clear(); return false; }
    if (disposed || !context || !current || !Number.isFinite(at)) return false;
    const entry = cache.get(current);
    const box = entry ? (options.box ?? defaultBox(entry)) : null;
    if (!entry || !box || !validBox(box)) return false;
    const { width, height } = dimensions();
    if (!(width > 0 && height > 0)) return false;
    resize();
    clearPixels();
    const dprX = canvas.width / width;
    const dprY = canvas.height / height;
    const baseOpacity = Number.isFinite(options.opacity) ? unit(options.opacity!) : 1;
    const animate = !options.reducedMotion && !options.box && options.breathing !== false;
    const crossfade = !options.reducedMotion && !options.box && Number.isFinite(options.crossfadeSeconds)
      && (options.crossfadeSeconds ?? 0) > 0 ? options.crossfadeSeconds! : 0;

    let drawnPrevious = false;
    if (previousPose && crossfade > 0) {
      const priorEntry = cache.get(previousPose.id);
      const priorBox = priorEntry ? defaultBox(priorEntry) : null;
      if (priorEntry && priorBox) {
        if (previousPose.startedAt === null) previousPose.startedAt = at;
        const progress = unit((at - previousPose.startedAt) / crossfade);
        if (progress < 1) {
          const inAlpha = smooth(Math.min(1, progress / 0.85));
          const outAlpha = 1 - smooth(Math.max(0, (progress - 0.15) / 0.85));
          paintEntry(priorEntry, priorBox, dprX, dprY, at, outAlpha * baseOpacity, animate);
          paintEntry(entry, box, dprX, dprY, at, inAlpha * baseOpacity, animate, options.tapAge);
          drawnPrevious = true;
        } else {
          previousPose = null;
        }
      } else {
        previousPose = null;
      }
    } else if (previousPose) {
      previousPose = null;
    }

    if (!drawnPrevious) {
      paintEntry(entry, box, dprX, dprY, at, baseOpacity, animate, options.tapAge);
    }
    visibleOpacity = baseOpacity;
    placement = { ...box };
    entry.used = ++serial;
    return true;
  }

  function hitAlpha(x: number, y: number): number {
    if (disposed || !current || !placement || !Number.isFinite(x) || !Number.isFinite(y)) return 0;
    const entry = cache.get(current);
    const box = placement;
    if (!entry || x < box.left || y < box.top || x >= box.left + box.width || y >= box.top + box.height) return 0;
    const col = Math.floor(((x - box.left) / box.width) * entry.alphaWidth);
    const row = Math.floor(((y - box.top) / box.height) * entry.alphaHeight);
    return Math.round((entry.alpha[row * entry.alphaWidth + col] ?? 0) * visibleOpacity);
  }

  return {
    show,
    clear,
    draw,
    hitAlpha,
    resize,
    has(scene: string): scene is WhiteDragonLifeArtId {
      return getArt(scene) !== null;
    },
    get active() { return current; },
    get ready() { return current !== null && cache.has(current); },
    dispose() {
      clear();
      disposed = true;
      for (const entry of [...cache.values()]) release(entry);
    },
  };
}
