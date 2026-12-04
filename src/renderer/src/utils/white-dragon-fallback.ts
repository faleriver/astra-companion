import { fitDragon, type DragonAlphaMask, type DragonLayout } from './white-dragon-rig';
import { createDragonAlphaMask, prepareDragonArtwork } from './white-dragon-renderer';
import { createOriginalDragonFace, type WhiteDragonOriginalFace } from './white-dragon-original-face';
import type { WhiteDragonOriginalPose } from './white-dragon-original-motion';
import { whiteDragonBeautyScale } from './white-dragon-render-quality';

export type OriginalDragonFrame = WhiteDragonOriginalPose & WhiteDragonOriginalFace;
const fields = ['offsetX', 'offsetY', 'rotation', 'eyeX', 'eyeY', 'leftBlink', 'rightBlink', 'blush', 'mouth'] as const;

/** Match the visible, neutral cutout; transparent paper is never a click target. */
export function hitStaticDragon(mask: DragonAlphaMask, layout: DragonLayout | null, x: number, y: number): boolean {
  if (!layout || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  const u = (x - layout.left) / layout.width;
  const v = (y - layout.top) / layout.height;
  if (u < 0 || v < 0 || u >= 1 || v >= 1) return false;
  return mask.alpha[Math.floor(v * mask.height) * mask.width + Math.floor(u * mask.width)] >= 32;
}

/** A single CPU raster, redrawn only when its viewport changes. No GL or RAF. */
export function createStaticDragon(canvas: HTMLCanvasElement, image: HTMLImageElement, fit = fitDragon, refineEdges = false, beauty = false) {
  const artwork = prepareDragonArtwork(image, { refineEdges, beauty });
  const mask = createDragonAlphaMask(artwork);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('DRAGON_STATIC_UNAVAILABLE');
  let layout: DragonLayout | null = null;
  let previous: { width: number; height: number; scale: number; desktop: boolean } | undefined;
  let frame: OriginalDragonFrame | undefined;
  let face: ReturnType<typeof createOriginalDragonFace> | undefined;
  let faceUnavailable = false;
  let disposed = false;
  const neutralFace = { eyeX: 0, eyeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: 0 };

  function placement() {
    if (!layout || !frame) return;
    const factor = Math.min(1, layout.height / 444.44);
    const x = frame.offsetX * factor, y = frame.offsetY * factor, turn = frame.rotation;
    if (!x && !y && !turn) return;
    return { x, y, turn, cx: layout.left + layout.width / 2, cy: layout.top + layout.height * .81 };
  }

  function paint(): void {
    context!.clearRect(0, 0, canvas.width, canvas.height);
    if (!layout || !previous) return;
    const facial = frame ?? neutralFace;
    if (!face && !faceUnavailable && (beauty || facial.eyeX || facial.eyeY || facial.leftBlink || facial.rightBlink || facial.blush || facial.mouth > .01)) {
      try { face = createOriginalDragonFace(artwork, { beauty }); } catch { faceUnavailable = true; }
    }
    face?.apply(facial);
    const { scale } = previous;
    const rigid = placement();
    if (rigid) {
      context!.save();
      context!.translate((rigid.cx + rigid.x) * scale, (rigid.cy + rigid.y) * scale);
      context!.rotate(rigid.turn);
      context!.translate(-rigid.cx * scale, -rigid.cy * scale);
    }
    context!.imageSmoothingEnabled = true;
    context!.imageSmoothingQuality = 'high';
    context!.drawImage(artwork, layout.left * scale, layout.top * scale, layout.width * scale, layout.height * scale);
    if (rigid) context!.restore();
  }
  return {
    resize(desktop: boolean, deviceScale = 1): boolean {
      if (disposed) return false;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const scale = beauty ? whiteDragonBeautyScale(width, height, deviceScale)
        : Math.min(3, Math.max(1, Number.isFinite(deviceScale) ? deviceScale : 1));
      if (previous?.width === width && previous.height === height && previous.scale === scale && previous.desktop === desktop) return Boolean(layout);
      previous = { width, height, scale, desktop };
      layout = fit(width, height, artwork.width, artwork.height, desktop);
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      paint();
      return Boolean(layout);
    },
    draw(next?: OriginalDragonFrame): void {
      if (disposed || next === frame || next && frame && fields.every(key => frame?.[key] === next[key])) return;
      frame = next;
      paint();
    },
    hitTest(clientX: number, clientY: number): boolean {
      if (disposed) return false;
      const bounds = canvas.getBoundingClientRect();
      const x = clientX - bounds.left, y = clientY - bounds.top;
      const rigid = placement();
      if (!rigid) return hitStaticDragon(mask, layout, x, y);
      const dx = x - rigid.x - rigid.cx, dy = y - rigid.y - rigid.cy;
      const cos = Math.cos(rigid.turn), sin = Math.sin(rigid.turn);
      return hitStaticDragon(mask, layout, rigid.cx + dx * cos + dy * sin, rigid.cy - dx * sin + dy * cos);
    },
    dispose(): void { disposed = true; layout = null; },
  };
}
