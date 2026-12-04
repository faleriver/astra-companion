/** A one-time tonal finish for the registered original artwork, not a filter
 * in the animation loop. Every change follows existing ink and shade; alpha,
 * geometry, skin and the local face compositor's source rectangle stay intact.
 */
const artWidth = 903;
const artHeight = 1379;
const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const smooth = (low: number, high: number, value: number) => {
  const t = clamp((value - low) / (high - low));
  return t * t * (3 - 2 * t);
};
type Field = readonly [x: number, y: number, radiusX: number, radiusY: number];
// Broad, feathered material registrations. These do not introduce brush marks,
// noise, extra embroidery or a new lighting direction into the drawing.
const hair: readonly Field[] = [[418, 127, 126, 100], [319, 250, 90, 183], [541, 279, 112, 187]];
const cloth: readonly Field[] = [[404, 379, 90, 149], [431, 822, 116, 360],
  [227, 802, 143, 383], [576, 595, 99, 281], [647, 1250, 244, 125]];
const trim: readonly Field[] = [[419, 284, 59, 65], [384, 363, 57, 93], [443, 555, 115, 91],
  [291, 382, 35, 60], [630, 573, 31, 51], [108, 946, 68, 94],
  [222, 1166, 91, 163], [520, 1145, 104, 130], [719, 1309, 155, 59]];

function coverage(x: number, y: number, fields: readonly Field[]): number {
  let amount = 0;
  for (const [cx, cy, rx, ry] of fields) {
    if (Math.abs(x - cx) >= rx || Math.abs(y - cy) >= ry) continue;
    const distance = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
    if (distance < 1) amount = Math.max(amount, 1 - smooth(.26, 1, distance));
  }
  return amount;
}

function finish(data: Uint8ClampedArray, width: number, height: number,
  left: number, top: number, scaleX: number, scaleY: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0
    || data.length !== width * height * 4 || !Number.isFinite(left) || !Number.isFinite(top)) {
    throw new Error('DRAGON_FINISH_DIMENSIONS');
  }
  // Immutable lightness only: about 1.2 MB for the full drawing, released on
  // return. Neighbor sampling never depends on pixel traversal order.
  const lightness = new Uint8Array(width * height);
  for (let i = 0; i < lightness.length; i++) {
    const offset = i * 4;
    lightness[i] = .2126 * data[offset] + .7152 * data[offset + 1] + .0722 * data[offset + 2];
  }
  for (let py = 0; py < height; py++) {
    const y = top + py * scaleY;
    for (let px = 0; px < width; px++) {
      const index = py * width + px, offset = index * 4;
      if (data[offset + 3] !== 255) continue;
      const x = left + px * scaleX;
      // Includes the face writer's 359,139–482,236 rectangle and its padding.
      if (x >= 345 && x <= 504 && y >= 132 && y <= 252) continue;
      const r = data[offset], g = data[offset + 1], b = data[offset + 2];
      // Warm skin and chromatic accents are not silver hair/white cloth/metal.
      if (r - b > 3 || r - g > 10 || Math.max(r, g, b) - Math.min(r, g, b) > 62) continue;
      const value = lightness[index];
      const inkProtection = smooth(92, 153, value);
      if (!inkProtection) continue;
      const hairAmount = coverage(x, y, hair);
      const clothAmount = coverage(x, y, cloth) * (1 - hairAmount);
      const trimAmount = coverage(x, y, trim) * (1 - hairAmount);
      if (!hairAmount && !clothAmount && !trimAmount) continue;
      // Reveal the existing lavender in silver shadows by changing lightness
      // equally in RGB; channel differences, and therefore the palette, remain.
      const hairTone = clamp((value - 233) * .16, -7, 2.4) * hairAmount;
      const clothTone = clamp((value - 229) * .115, -5.8, 2.4) * clothAmount;
      const trimTone = clamp((value - 211) * .20, -5.2, 3.6) * trimAmount;
      let detail = 0;
      const radius = 3;
      if (px >= radius && px + radius < width && py >= radius && py + radius < height) {
        const west = index - radius, east = index + radius, north = index - radius * width, south = index + radius * width;
        if (data[west * 4 + 3] === 255 && data[east * 4 + 3] === 255
          && data[north * 4 + 3] === 255 && data[south * 4 + 3] === 255) {
          const surround = (lightness[west] + lightness[east] + lightness[north] + lightness[south]) * .25;
          // Bounded mid-scale relief of existing folds and metal/embroidery.
          // No sharpening of the silhouette or the darkest drawn outlines.
          detail = clamp((value - surround) * .13, -1.15, 1.15)
            * Math.max(hairAmount * .45, clothAmount * .55, trimAmount);
        }
      }
      // One integer increment for all three channels, limited before writing:
      // even near-white highlights retain exact source channel differences.
      const delta = clamp(Math.round(clamp((hairTone + clothTone + trimTone + detail) * inkProtection, -7, 4)),
        -Math.min(r, g, b), 255 - Math.max(r, g, b));
      if (!delta) continue;
      data[offset] = r + delta;
      data[offset + 1] = g + delta;
      data[offset + 2] = b + delta;
    }
  }
}

/** Apply once, after background/matte recovery and before deriving body layers. */
export function finishWhiteDragonArtwork(data: Uint8ClampedArray, width: number, height: number): void {
  finish(data, width, height, 0, 0, artWidth / width, artHeight / height);
}

/** Apply the same finish once to registered source-sized atlas tiles. `left`
 * and `top` are their placement in the 903×1379 artwork, not atlas offsets.
 * Keep tiles separate so neighboring atlas cells never enter detail sampling.
 */
export function finishWhiteDragonArtworkPatch(data: Uint8ClampedArray, width: number, height: number,
  left: number, top: number): void {
  finish(data, width, height, left, top, 1, 1);
}
