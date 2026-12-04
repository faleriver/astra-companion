/** Small desktop figures need subpixel coverage even on a 1x display.
 * Keep the existing 2x ceiling and preserve 1:1 HiDPI sharpness on extra-large
 * pets (up to 4M pixels, matching dragonRenderSize). */
export function whiteDragonBeautyScale(width: number, height: number, dpr: number): number {
  const area = Math.max(1, width) * Math.max(1, height);
  return Math.min(2, Math.max(1.5, Number.isFinite(dpr) ? dpr : 1), Math.sqrt(4_194_304 / area));
}
