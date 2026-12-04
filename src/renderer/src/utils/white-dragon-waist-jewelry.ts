import type { solveWaistTrim } from './white-dragon-waist-trim';

export const waistJewelryBounds = { left: 350, top: 506, width: 200, height: 125 } as const;
const { left, top, width, height } = waistJewelryBounds;
const chainTiles = [1, 2, 3, 4] as const;
const shortTassels = [
  { ring: 5, sprite: 8, pin: [432, 573], gain: .46, limit: .10 },
  { ring: 6, sprite: 9, pin: [475, 580], gain: .68, limit: .075 },
  { ring: 7, sprite: 10, pin: [526, 575], gain: .38, limit: .075 },
] as const;
type Trim = Pick<ReturnType<typeof solveWaistTrim>, 'chainOffsetAt'>;

export function whiteDragonWaistJewelryTransforms(trim: Trim, angle: number) {
  return shortTassels.map(({ ring, sprite, pin, gain, limit }) => ({
    ring, sprite, pin,
    drop: trim.chainOffsetAt(pin[0]),
    angle: Math.max(-limit, Math.min(limit, angle * gain)),
  }));
}

function createPlate() {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('DRAGON_JEWELRY_CANVAS_UNAVAILABLE');
  return { canvas, context };
}

/** Draw only the cleaned cloth and independently moving metal inside the padded crop. */
export function createWhiteDragonWaistJewelry(atlas: HTMLImageElement,
  finish?: (data: Uint8ClampedArray) => void) {
  if (atlas.naturalWidth !== width * 11 || atlas.naturalHeight !== height) return;
  let sourceAtlas: CanvasImageSource = atlas;
  if (finish) {
    const prepared = document.createElement('canvas');
    prepared.width = width * 11;
    prepared.height = height;
    const ctx = prepared.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(atlas, 0, 0);
    for (let tile = 0; tile < 11; tile++) {
      const pixels = ctx.getImageData(tile * width, 0, width, height);
      finish(pixels.data);
      ctx.putImageData(pixels, tile * width, 0);
    }
    sourceAtlas = prepared;
  }
  const { canvas, context } = createPlate();
  const chain = createPlate();
  const drawTile = (ctx: CanvasRenderingContext2D, tile: number) =>
    ctx.drawImage(sourceAtlas, tile * width, 0, width, height, 0, 0, width, height);
  for (let tile = 0; tile < 11; tile++) {
    context.clearRect(0, 0, width, height);
    drawTile(context, tile);
    const { data } = context.getImageData(0, 0, width, height);
    let hasInk = false;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!data[(y * width + x) * 4 + 3]) continue;
      if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) return;
      hasInk = true;
    }
    if (!hasInk) return;
  }
  for (const tile of chainTiles) drawTile(chain.context, tile);
  const source = chain.context.getImageData(0, 0, width, height).data;
  const warped = chain.context.createImageData(width, height);

  function paintChain(trim: Trim): void {
    const { data } = warped;
    data.fill(0);
    for (let x = 0; x < width; x++) {
      const shift = -trim.chainOffsetAt(left + x);
      const dy = Math.floor(shift), mix = shift - dy;
      const start = Math.max(0, -dy), end = Math.min(height, height - dy - 1);
      for (let y = start; y < end; y++) {
        const index = ((y + dy) * width + x) * 4;
        const below = index + width * 4;
        const upperAlpha = source[index + 3] * (1 - mix), lowerAlpha = source[below + 3] * mix;
        const alpha = upperAlpha + lowerAlpha;
        if (!alpha) continue;
        const dest = (y * width + x) * 4;
        for (let channel = 0; channel < 3; channel++) {
          data[dest + channel] = (source[index + channel] * upperAlpha + source[below + channel] * lowerAlpha) / alpha;
        }
        data[dest + 3] = alpha;
      }
    }
    chain.context.putImageData(warped, 0, 0);
  }

  return {
    draw(trim: Trim, angle: number): HTMLCanvasElement {
      context.clearRect(0, 0, width, height);
      drawTile(context, 0);
      paintChain(trim);
      context.drawImage(chain.canvas, 0, 0);
      for (const transform of whiteDragonWaistJewelryTransforms(trim, angle)) {
        const x = transform.pin[0] - left, y = transform.pin[1] - top;
        context.save();
        context.translate(x, y + transform.drop);
        context.rotate(transform.angle);
        context.translate(-x, -y);
        drawTile(context, transform.sprite);
        context.restore();
        context.save();
        context.translate(0, transform.drop);
        drawTile(context, transform.ring);
        context.restore();
      }
      return canvas;
    },
  };
}
