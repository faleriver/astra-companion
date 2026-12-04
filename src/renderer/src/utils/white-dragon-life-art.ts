/** Real, independently drawn key poses. These are candidate paintings, not
 * approved animation sequences. A displayed still always counts as one frame.
 * No original frontal face or mouth is pasted onto a differently drawn head. */
export const whiteDragonLifeArt = {
  'window-seat': {
    label: '座沿垂腿', file: 'window-seat.png', width: 1015, height: 1550,
    bounds: [78, 6, 971, 1531], support: [665, 790], supportKind: 'seat',
    anchors: { head: [500, 225], pelvis: [473, 681], feet: [190, 1353], support: [665, 790] },
    sha256: '20917caa043c6877845c1bc7da9f3ead186c7c143206cc562682eb588cf0ffc0',
    review: 'REWORK', reason: 'Horn has very little top clearance; identity and costume require review.',
  },
  lean: {
    label: '倚靠休息', file: 'lean.png', width: 1015, height: 1550,
    bounds: [47, 43, 950, 1514], support: [831, 478], supportKind: 'elbow',
    anchors: { head: [555, 241], pelvis: [480, 650], feet: [345, 1485], support: [831, 478] },
    sha256: '41de89990c555481604553ff789bd9a598368857effbd0f9a69d21f58fc55d19',
    review: 'CANDIDATE', reason: 'Full silhouette is visible; identity and costume require review.',
  },
  'side-turn': {
    label: '侧身轻转', file: 'side-turn.png', width: 1015, height: 1550,
    bounds: [79, 34, 956, 1509], support: [329, 1442], supportKind: 'feet',
    anchors: { head: [465, 231], pelvis: [432, 668], feet: [329, 1442], support: [329, 1442] },
    sha256: 'ad60dddf68d17a0fa5d7a08504d0d85eaeab183c84f58843b1c815947c8eb61e',
    review: 'CANDIDATE', reason: 'Full three-quarter silhouette is visible; identity and costume require review.',
  },
  'look-back': {
    label: '转身回眸', file: 'look-back-left.png', width: 1024, height: 1536,
    bounds: [24, 12, 974, 1522], support: [526, 1378], supportKind: 'feet',
    anchors: { head: [570, 221], pelvis: [601, 650], feet: [526, 1378], support: [526, 1378] },
    sha256: 'f75732b2ca9ddbe77372d4d08e64ba51648a5e556e1a45f1d37046fa6993fe99',
    review: 'CANDIDATE', reason: 'Both knees and shoe toes follow the torso toward the left edge of the image.',
  },
  sit: {
    label: '屏底折腿坐地', file: 'sit.png', width: 1536, height: 1024,
    bounds: [31, 8, 1502, 1002], support: [804, 989], supportKind: 'floor',
    anchors: { head: [780, 242], pelvis: [804, 769], feet: [181, 959], support: [804, 989] },
    sha256: '6f64f0c319764b6d526a0e5c4a65b4eeab199d35a1a5780bfca0565339f6cf23',
    review: 'CANDIDATE', reason: 'Real folded-leg floor pose; preserve wide aspect ratio and review identity/anatomy.',
  },
  'heart-pose': {
    label: '高清比心', file: 'heart-2k.png', width: 1697, height: 2542,
    bounds: [60, 86, 1636, 2474], support: [775, 2445], supportKind: 'feet',
    anchors: { head: [834, 468], pelvis: [812, 1184], feet: [775, 2445], support: [775, 2445] },
    sha256: 'f5f891a290f1b872486b18835674e3a99d325bcebd46a436d3d561678f8e6c25',
    review: 'CANDIDATE', reason: 'Curated 2K single-frame heart gesture cropped with breathing clearance.',
  },
  'elegant-bow': {
    label: '优雅深鞠躬', file: 'elegant-bow-2k.png', width: 1810, height: 2469,
    bounds: [64, 85, 1745, 2403], support: [835, 2385], supportKind: 'feet',
    anchors: { head: [802, 456], pelvis: [942, 1151], feet: [835, 2385], support: [835, 2385] },
    sha256: '7ab4761d511c9d47307c8455ec7b2f727c1eaed8d517a83c31ffca9baa2d6052',
    review: 'CANDIDATE', reason: 'Curated 2K single-frame graceful deep bow cropped with breathing clearance.',
  },
  'wing-dance': {
    label: '展翼舞姿', file: 'wing-dance-2k.png', width: 1867, height: 2532,
    bounds: [67, 86, 1800, 2464], support: [875, 2440], supportKind: 'feet',
    anchors: { head: [971, 466], pelvis: [929, 1180], feet: [875, 2440], support: [875, 2440] },
    sha256: 'b140103109f5cc71ca71df1296aecee52db0c8207d9f21efae1f594c6cdde84c',
    review: 'CANDIDATE', reason: 'Curated 2K single-frame wing-and-tail dance pose cropped with breathing clearance.',
  },
} as const;

export type WhiteDragonLifeArtId = keyof typeof whiteDragonLifeArt;
export type WhiteDragonLifeArtBox = { left: number; top: number; width: number; height: number };
export type WhiteDragonLifeArtOptions = {
  /** Unsupported heads do not have verified speech drawings. Speaking cancels
   * this still so the caller can immediately return to the original renderer. */
  speaking?: boolean;
  mouth?: number;
  reducedMotion?: boolean;
  opacity?: number;
  /** Gentle anchor-pinned breathing micro-motion (disabled under reducedMotion or explicit box). */
  breathing?: boolean;
  /** Optional pose-to-pose dissolve duration in seconds when switching between two poses. */
  crossfadeSeconds?: number;
  /** Seconds since tap/click for a light elastic bounce while holding a pose. */
  tapAge?: number;
  /** CSS pixels. The scene owner supplies grounded/seat placement here. */
  box?: WhiteDragonLifeArtBox;
};

type Entry = {
  id: WhiteDragonLifeArtId; image: HTMLImageElement;
  alpha: Uint8Array; alphaWidth: number; alphaHeight: number; used: number;
};
type Pending = {
  id: WhiteDragonLifeArtId; promise: Promise<boolean>; cancel: () => void;
};
const isId = (id: unknown): id is WhiteDragonLifeArtId =>
  typeof id === 'string' && Object.prototype.hasOwnProperty.call(whiteDragonLifeArt, id);
const unit = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (value: number) => {
  const t = unit(value);
  return t * t * (3 - 2 * t);
};
const validBox = (box: WhiteDragonLifeArtBox) => Object.values(box).every(Number.isFinite)
  && box.width > 0 && box.height > 0;

/** Manually registered art landmarks, not pose-detector or live skeletal
 * coordinates. Convert the exact draw box to CSS scene contact coordinates. */
export function projectWhiteDragonLifeArt(id: WhiteDragonLifeArtId, box: WhiteDragonLifeArtBox) {
  if (!isId(id) || !validBox(box)) return null;
  const art = whiteDragonLifeArt[id];
  const point = ([x, y]: readonly [number, number]) => ({
    x: box.left + x / art.width * box.width, y: box.top + y / art.height * box.height,
  });
  return { head: point(art.anchors.head), pelvis: point(art.anchors.pelvis),
    feet: point(art.anchors.feet), support: point(art.anchors.support), supportKind: art.supportKind };
}

/** Single-canvas still renderer with two decoded-image slots. The renderer
 * owns no RAF, native window movement, timers after loading, or speech logic.
 * `draw` only writes the presentation canvas; liveCanvas remains untouched.
 * Subtle hair/body animation needs separately verified local deformation; this
 * initial candidate renderer deliberately preserves the painted pose. */
export function createWhiteDragonLifeArt(
  canvas: HTMLCanvasElement, liveCanvas: HTMLCanvasElement, desktop: boolean | (() => boolean),
) {
  const context = canvas.getContext('2d', { alpha: true });
  const cache = new Map<WhiteDragonLifeArtId, Entry>();
  let current: WhiteDragonLifeArtId | null = null, pending: Pending | null = null;
  let previousPose: { id: WhiteDragonLifeArtId; startedAt: number | null } | null = null;
  let placement: WhiteDragonLifeArtBox | null = null, visibleOpacity = 0, disposed = false, serial = 0;
  let failure: string | null = null;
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
  const defaultBox = (id: WhiteDragonLifeArtId): WhiteDragonLifeArtBox | null => {
    const { width, height } = dimensions();
    if (!(width > 0 && height > 0)) return null;
    const art = whiteDragonLifeArt[id], isDesktop = typeof desktop === 'function' ? desktop() : desktop;
    const margin = isDesktop ? 7 : 12;
    const scale = Math.min((width - margin * 2) / art.width, (height - margin * 2) / art.height);
    if (!(scale > 0)) return null;
    return { left: (width - art.width * scale) / 2, top: height - margin - art.height * scale,
      width: art.width * scale, height: art.height * scale };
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
    if (disposed || !context || !isId(id)) return Promise.resolve(false);
    if (pending?.id === id) return pending.promise;
    pending?.cancel();
    pending = null;
    failure = null;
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
    // Reserve the second slot before starting a decode. Repeated requests do
    // not accumulate invisible HTMLImageElement/bitmap instances.
    if (cache.size >= 2) {
      const oldest = [...cache.values()].filter(entry => entry.id !== current)
        .sort((a, b) => a.used - b.used)[0] ?? [...cache.values()][0];
      release(oldest);
    }
    const image = new Image();
    let finish: (success: boolean) => void = () => {};
    const promise = new Promise<boolean>(resolve => { finish = resolve; });
    let settled = false;
    const timer = setTimeout(() => end(false, 'timeout'), 15000);
    const end = (success: boolean, reason: string | null = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      image.onload = image.onerror = null;
      if (pending?.promise === promise) pending = null;
      if (!success) { image.removeAttribute('src'); failure = reason; }
      finish(success);
    };
    pending = { id, promise, cancel: () => end(false, 'cancelled') };
    image.onload = () => {
      if (disposed || settled) return;
      const expected = whiteDragonLifeArt[id];
      if (image.naturalWidth !== expected.width || image.naturalHeight !== expected.height) {
        end(false, 'dimensions'); return;
      }
      const sample = document.createElement('canvas');
      sample.width = Math.min(256, image.naturalWidth);
      sample.height = Math.round(sample.width * image.naturalHeight / image.naturalWidth);
      try {
        const sampleContext = sample.getContext('2d', { alpha: true, willReadFrequently: true });
        if (!sampleContext) throw new Error('alpha-context');
        sampleContext.drawImage(image, 0, 0, sample.width, sample.height);
        const rgba = sampleContext.getImageData(0, 0, sample.width, sample.height).data;
        const alpha = new Uint8Array(sample.width * sample.height);
        for (let n = 0; n < alpha.length; n++) alpha[n] = rgba[n * 4 + 3] <= 2 ? 0 : rgba[n * 4 + 3];
        if (!alpha.some(value => value > 16) || !alpha.some(value => value < 16)) {
          throw new Error('alpha-unverified');
        }
        cache.set(id, { id, image, alpha, alphaWidth: sample.width, alphaHeight: sample.height, used: ++serial });
        previousPose = current && current !== id && cache.has(current) ? { id: current, startedAt: null } : null;
        current = id;
        placement = null;
        visibleOpacity = 0;
        canvas.dataset.lifeArt = id;
        end(true);
      } catch {
        end(false, 'alpha-unverified');
      } finally {
        sample.width = sample.height = 1;
      }
    };
    image.onerror = () => end(false, 'decode');
    image.decoding = 'async';
    image.src = new URL(`./astra-desktop-life/${whiteDragonLifeArt[id].file}`, document.baseURI).href;
    return promise;
  }

  function paintEntry(
    entry: Entry, box: WhiteDragonLifeArtBox, dprX: number, dprY: number,
    at: number, alpha: number, animate: boolean, tapAge?: number,
  ): void {
    if (!context || alpha <= .0001) return;
    context.save();
    if (animate) {
      const art = whiteDragonLifeArt[entry.id];
      const px = box.left + (art.support[0] / art.width) * box.width;
      const py = box.top + (art.support[1] / art.height) * box.height;
      const phase = at * 1.48;
      const inhale = Math.sin(phase) + .14 * Math.sin(2 * phase - .5);
      const sway = Math.sin(at * .68 + .7) * .65 + Math.sin(at * 1.17) * .35;
      const pulse = tapAge !== undefined && Number.isFinite(tapAge) && tapAge >= 0 && tapAge < .75
        ? Math.sin((tapAge / .75) * Math.PI) * Math.exp(-tapAge * 2.4) : 0;
      const scaleY = 1 + inhale * .0055 + pulse * .014;
      const scaleX = 1 - inhale * .0020 - pulse * .005;
      const angle = sway * .0046 + pulse * .012;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const m00 = cos * scaleX, m01 = -sin * scaleY;
      const m10 = sin * scaleX, m11 = cos * scaleY;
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
    if (options.speaking || (options.mouth ?? 0) > .0001) { clear(); return false; }
    if (disposed || !context || !current || !Number.isFinite(at)) return false;
    const entry = cache.get(current), box = options.box ?? defaultBox(current);
    if (!entry || !box || !validBox(box)) return false;
    const { width, height } = dimensions();
    if (!(width > 0 && height > 0)) return false;
    resize();
    clearPixels();
    const dprX = canvas.width / width, dprY = canvas.height / height;
    const baseOpacity = Number.isFinite(options.opacity) ? unit(options.opacity!) : 1;
    const animate = !options.reducedMotion && !options.box && options.breathing !== false;
    const crossfade = !options.reducedMotion && !options.box && Number.isFinite(options.crossfadeSeconds)
      && (options.crossfadeSeconds ?? 0) > 0 ? options.crossfadeSeconds! : 0;
    let drawnPrevious = false;
    if (previousPose && crossfade > 0) {
      const priorEntry = cache.get(previousPose.id);
      const priorBox = priorEntry ? defaultBox(priorEntry.id) : null;
      if (priorEntry && priorBox) {
        if (previousPose.startedAt === null) previousPose.startedAt = at;
        const progress = unit((at - previousPose.startedAt) / crossfade);
        if (progress < 1) {
          const inAlpha = smooth(Math.min(1, progress / .85));
          const outAlpha = 1 - smooth(Math.max(0, (progress - .15) / .85));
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

  /** Local CSS coordinates, not client/screen coordinates. Alpha sampling uses
   * the same contain/scene box as drawing and excludes near-transparent noise. */
  function hitAlpha(x: number, y: number): number {
    if (disposed || !current || !placement || !Number.isFinite(x) || !Number.isFinite(y)) return 0;
    const entry = cache.get(current), box = placement;
    if (!entry || x < box.left || y < box.top || x >= box.left + box.width || y >= box.top + box.height) return 0;
    const col = Math.floor((x - box.left) / box.width * entry.alphaWidth);
    const row = Math.floor((y - box.top) / box.height * entry.alphaHeight);
    return Math.round(entry.alpha[row * entry.alphaWidth + col] * visibleOpacity);
  }

  return {
    show, clear, draw, hitAlpha, resize,
    get active() { return current; },
    get ready() { return current !== null && cache.has(current); },
    status() {
      return { current, loading: pending?.id ?? null, ready: current !== null && cache.has(current),
        loaded: [...cache.keys()], disposed, failure, box: placement && { ...placement },
        candidateOnly: true, independentFrames: current ? 1 : 0,
        retainedImages: cache.size + (pending ? 1 : 0),
        alphaBytes: [...cache.values()].reduce((sum, entry) => sum + entry.alpha.byteLength, 0) };
    },
    dispose() {
      clear();
      disposed = true;
      for (const entry of [...cache.values()]) release(entry);
    },
  };
}
