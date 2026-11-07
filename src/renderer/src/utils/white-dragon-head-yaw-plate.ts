import { whiteDragonYawPaint, whiteDragonYawRect, whiteDragonYawRows } from './white-dragon-head-yaw-artwork';

const { left, top, width, height } = whiteDragonYawRect;
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const mix = (a: number, b: number, unit: number) => a + (b - a) * unit;

function makeLookup(): Float32Array {
  const stride = width * 4;
  const keyRows = whiteDragonYawRows.map(([, stations]) => {
    const key = new Float32Array(stride);
    let to = 1;
    for (let x = 0; x < width; x++) {
      const px = x + left;
      while (px > stations[to][0]) to++;
      const a = stations[to - 1], b = stations[to];
      const unit = (px - a[0]) / (b[0] - a[0]);
      for (let component = 0; component < 4; component++) key[x * 4 + component] = mix(a[component + 1], b[component + 1], unit);
    }
    return key;
  });
  const lookup = new Float32Array(stride * height);
  let next = 1;
  for (let y = 0; y < height; y++) {
    const py = y + top;
    while (py > whiteDragonYawRows[next][0]) next++;
    const [fromY] = whiteDragonYawRows[next - 1], [toY] = whiteDragonYawRows[next];
    const blend = (py - fromY) / (toY - fromY);
    const from = keyRows[next - 1], to = keyRows[next], offset = y * stride;
    for (let i = 0; i < stride; i++) lookup[offset + i] = mix(from[i], to[i], blend);
  }
  return lookup;
}

let lookup: Float32Array | undefined;

function samplePlate(input: ImageData, output: ImageData, shifts: Float32Array, amount: number, direction: 0 | 2): void {
  const source = input.data, target = output.data;
  const exact = new Uint32Array(source.buffer), pixels = new Uint32Array(target.buffer);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x, i = p * 4, shift = i + direction;
    const dx = shifts[shift] * amount, dy = shifts[shift + 1] * amount;
    if (Math.abs(dx) < .001 && Math.abs(dy) < .001) {
      pixels[p] = exact[p];
      continue;
    }
    const px = Math.max(0, Math.min(width - 1, x + dx)), py = Math.max(0, Math.min(height - 1, y + dy));
    const ix = Math.floor(px), iy = Math.floor(py), u = px - ix, v = py - iy;
    const a = (iy * width + ix) * 4, b = (iy * width + Math.min(ix + 1, width - 1)) * 4;
    const c = (Math.min(iy + 1, height - 1) * width + ix) * 4, d = c + (b - a);
    const ta = source[a + 3], tb = source[b + 3], tc = source[c + 3], td = source[d + 3];
    if (ta === 255 && tb === 255 && tc === 255 && td === 255) {
      for (let channel = 0; channel < 3; channel++) {
        target[i + channel] = mix(mix(source[a + channel], source[b + channel], u), mix(source[c + channel], source[d + channel], u), v);
      }
      target[i + 3] = 255;
      continue;
    }
    const wa = ta * (1 - u) * (1 - v), wb = tb * u * (1 - v), wc = tc * (1 - u) * v, wd = td * u * v;
    const alpha = wa + wb + wc + wd;
    if (alpha <= .5) { pixels[p] = 0; continue; }
    for (let channel = 0; channel < 3; channel++) {
      target[i + channel] = (wa * source[a + channel] + wb * source[b + channel]
        + wc * source[c + channel] + wd * source[d + channel]) / alpha;
    }
    target[i + 3] = alpha;
  }
}

export function createWhiteDragonTurnArt(artwork: HTMLCanvasElement) {
  const ctx = artwork.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('DRAGON_TURN_ART_UNAVAILABLE');
  const rest = ctx.getImageData(left, top, width, height);
  const output = ctx.createImageData(width, height);
  const shifts = lookup ??= makeLookup();
  const paint = (direction: keyof typeof whiteDragonYawPaint) => whiteDragonYawPaint[direction].map(layer => {
    const [x0, y0, x1, y1] = layer.gradient;
    const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
    gradient.addColorStop(0, layer.from);
    gradient.addColorStop(1, layer.to);
    return { path: new Path2D(layer.path), gradient };
  });
  const leftPaint = paint('left'), rightPaint = paint('right');
  let active = false;

  return {
    rect: whiteDragonYawRect,
    restore(): boolean {
      if (!active) return false;
      ctx.putImageData(rest, left, top);
      active = false;
      return true;
    },
    apply(yaw: number): boolean {
      const amount = Number.isFinite(yaw) ? clamp(Math.abs(yaw)) : 0;
      if (amount <= .001) return false;
      const direction = yaw < 0 ? 0 : 2;
      samplePlate(ctx.getImageData(left, top, width, height), output, shifts, amount, direction);
      ctx.putImageData(output, left, top);
      const tint = clamp((amount - .28) / .72);
      if (tint > 0) {
        ctx.save();
        ctx.globalAlpha = tint * tint * (3 - 2 * tint);
        for (const layer of direction === 0 ? leftPaint : rightPaint) {
          ctx.fillStyle = layer.gradient;
          ctx.fill(layer.path);
        }
        ctx.restore();
      }
      active = true;
      return true;
    },
  };
}
