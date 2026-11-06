import { fitDragon, type DragonAlphaMask, type DragonLayout } from './white-dragon-rig';
import { createDragonAlphaMask, prepareDragonArtwork } from './white-dragon-renderer';

/** Match the visible, neutral cutout; transparent paper is never a click target. */
export function hitStaticDragon(mask: DragonAlphaMask, layout: DragonLayout | null, x: number, y: number): boolean {
  if (!layout || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  const u = (x - layout.left) / layout.width;
  const v = (y - layout.top) / layout.height;
  if (u < 0 || v < 0 || u >= 1 || v >= 1) return false;
  return mask.alpha[Math.floor(v * mask.height) * mask.width + Math.floor(u * mask.width)] >= 32;
}

/** A single CPU raster, redrawn only when its viewport changes. No GL or RAF. */
export function createStaticDragon(canvas: HTMLCanvasElement, image: HTMLImageElement) {
  const artwork = prepareDragonArtwork(image);
  const mask = createDragonAlphaMask(artwork);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('DRAGON_STATIC_UNAVAILABLE');
  let layout: DragonLayout | null = null;
  let disposed = false;
  return {
    resize(desktop: boolean): void {
      if (disposed) return;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      layout = fitDragon(width, height, artwork.width, artwork.height, desktop);
      // A bounded static image deliberately avoids the animated supersampling
      // buffer when recovering from a graphics failure.
      canvas.width = Math.max(1, Math.ceil(width));
      canvas.height = Math.max(1, Math.ceil(height));
      context.clearRect(0, 0, canvas.width, canvas.height);
      if (layout) {
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(artwork, layout.left, layout.top, layout.width, layout.height);
      }
    },
    hitTest(clientX: number, clientY: number): boolean {
      if (disposed) return false;
      const bounds = canvas.getBoundingClientRect();
      return hitStaticDragon(mask, layout, clientX - bounds.left, clientY - bounds.top);
    },
    dispose(): void { disposed = true; layout = null; },
  };
}
