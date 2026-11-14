import type { WhiteDragonShowArt } from './white-dragon-show-types';
import type { WhiteDragonWarpShowTile } from './white-dragon-gpu-warp';

type Rect = { left: number; top: number; width: number; height: number };
type Placement = { scaleX: number; scaleY: number; left: number; top: number };

/** A fitted-size GPU canvas: no pixel readback in the drawing loop. */
export function createWhiteDragonLiveShowTile(background: ImageData, rect: Rect) {
  const base = document.createElement('canvas'), canvas = document.createElement('canvas');
  base.width = canvas.width = rect.width;
  base.height = canvas.height = rect.height;
  // The fixed underlay is fitted only during preparation. CPU rasterization
  // avoids GPU clearRect + drawImage applying coverage twice at fractional
  // replacement edges; the live drawing context remains GPU-backed.
  const source = base.getContext('2d', { willReadFrequently: true }), context = canvas.getContext('2d');
  if (!source || !context) throw new Error('DRAGON_LIVE_SHOW_CANVAS_UNAVAILABLE');
  source.putImageData(background, 0, 0);
  source.imageSmoothingEnabled = true;
  source.imageSmoothingQuality = 'high';
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  let revision = 0, disposed = false;
  let basePainter: ((context: CanvasRenderingContext2D) => void) | undefined;
  let basePlacement: Placement | undefined;
  let baseValid = true;
  let hitCanvas: HTMLCanvasElement | undefined, hitContext: CanvasRenderingContext2D | null | undefined;
  return {
    rect,
    paint(art: WhiteDragonShowArt, placement: Placement): WhiteDragonWarpShowTile {
      if (disposed) throw new Error('DRAGON_LIVE_SHOW_DISPOSED');
      const nextBase = art.liveLayer?.base;
      if (!baseValid || nextBase !== basePainter || (nextBase && (!basePlacement
        || Object.keys(placement).some(key => placement[key as keyof Placement] !== basePlacement![key as keyof Placement])))) {
        baseValid = false;
        source.putImageData(background, 0, 0);
        if (nextBase) {
          source.save();
          try {
            source.setTransform(placement.scaleX, 0, 0, placement.scaleY,
              placement.left - rect.left, placement.top - rect.top);
            nextBase(source);
          } finally { source.restore(); }
        }
        basePainter = nextBase;
        basePlacement = { ...placement };
        baseValid = true;
      }
      context.save();
      try {
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.globalCompositeOperation = 'copy';
        context.drawImage(base, 0, 0);
        context.globalCompositeOperation = 'source-over';
        context.setTransform(placement.scaleX, 0, 0, placement.scaleY,
          placement.left - rect.left, placement.top - rect.top);
        (art.liveLayer?.paint ?? art.paint)(context);
      } finally { context.restore(); }
      const frameRevision = ++revision;
      let alpha: Uint8Array | undefined;
      return {
        bounds: art.bounds, placement: rect, bitmap: canvas, revision: frameRevision,
        textureSize: { width: rect.width, height: rect.height },
        // Desktop hit-testing is on mouse-down. Read the actual composed
        // coverage only when needed, and never return another frame's mask.
        alpha: () => {
          if (alpha) return alpha;
          if (disposed || revision !== frameRevision) return new Uint8Array(rect.width * rect.height);
          // Keep readback off the live drawing context: repeated clicks
          // must not cause Chromium to demote that canvas to CPU drawing.
          if (!hitCanvas) {
            hitCanvas = document.createElement('canvas');
            hitCanvas.width = rect.width;
            hitCanvas.height = rect.height;
            hitContext = hitCanvas.getContext('2d', { willReadFrequently: true });
          }
          if (!hitContext) return new Uint8Array(rect.width * rect.height);
          alpha = new Uint8Array(rect.width * rect.height);
          try {
            hitContext.globalCompositeOperation = 'copy';
            hitContext.drawImage(canvas, 0, 0);
            const pixels = hitContext.getImageData(0, 0, rect.width, rect.height).data;
            for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3];
          } catch { /* A lost readback context must not throw from a mouse event. */ }
          return alpha;
        },
      };
    },
    dispose(): void {
      disposed = true;
      revision++;
      base.width = base.height = canvas.width = canvas.height = 0;
      if (hitCanvas) hitCanvas.width = hitCanvas.height = 0;
      hitCanvas = undefined;
      hitContext = undefined;
    },
  };
}
