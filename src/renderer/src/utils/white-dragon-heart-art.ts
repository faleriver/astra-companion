import intermediates from '../assets/white-dragon-heart-intermediates.json';
import { sampleWhiteDragonCelebration, type WhiteDragonHeartArt } from './white-dragon-celebration-motion';
import type { WhiteDragonShowArt, WhiteDragonShowFrame } from './white-dragon-show-types';

const bounds = { left: 145, top: 230, width: 630, height: 630 } as const;
const columns = 6, rows = 7;
const artworkUrl = new URL('../assets/white-dragon-heart-retake.webp', import.meta.url).href;
const intermediateUrl = new URL('../assets/white-dragon-heart-intermediates.webp', import.meta.url).href;

// Each cell is a complete registered crop. The original face, skirt hem,
// and both shoe footprints always come from the live original-art renderer.
const marks = [
  { from: .18, to: 1.58, first: 0, last: 19 },
  { from: 2.10, to: 3.48, first: 19, last: 35 },
] as const;

// The entrance and release share these registered source drawings. Pass
// through the nearest upcoming common drawing before advancing into its
// release, so an interruption never reverses the entrance artwork.
const sharedDrawings = [[0, 35], [3, 32], [6, 29], [10, 26], [14, 23], [19, 19]] as const;
const bridgeAfter = [11, 16, 20, 24] as const;

function timeAtCell(mark: typeof marks[number], index: number): number {
  return mark.from + (mark.to - mark.from) * (index - mark.first) / (mark.last - mark.first);
}

export function whiteDragonHeartRecovery(seconds: number): { approach: number; releaseAt: number } {
  const [entry, release] = marks;
  if (!Number.isFinite(seconds) || seconds <= entry.from) return { approach: 0, releaseAt: release.to };
  if (seconds >= entry.to) return { approach: 0, releaseAt: Math.max(release.from, seconds) };
  const common = sharedDrawings.find(([cell]) => timeAtCell(entry, cell) >= seconds) ?? sharedDrawings.at(-1)!;
  return { approach: timeAtCell(entry, common[0]) - seconds, releaseAt: timeAtCell(release, common[1]) };
}

function drawingPosition(seconds: number): number | undefined {
  if (!Number.isFinite(seconds) || seconds <= marks[0].from || seconds >= marks[1].to) return undefined;
  const interval = marks.find(mark => seconds <= mark.to);
  if (!interval || seconds < interval.from) return marks[0].last;
  const t = (seconds - interval.from) / (interval.to - interval.from);
  return interval.first + (interval.last - interval.first) * t;
}

export function whiteDragonHeartCell(seconds: number): number | undefined {
  const position = drawingPosition(seconds);
  return position === undefined ? undefined : Math.round(position);
}

function atlasIndex(position: number): number {
  const current = Math.floor(position), progress = position - current;
  const bridge = bridgeAfter.findIndex(index => index === current);
  if (bridge >= 0 && progress >= .26 && progress < .74) return 36 + bridge;
  return Math.round(position);
}

export function whiteDragonHeartAtlasIndex(seconds: number): number | undefined {
  const position = drawingPosition(seconds);
  return position === undefined ? undefined : atlasIndex(position);
}

type PreparedHeartArt = WhiteDragonHeartArt & { dispose(): void };
type Rectangle = [left: number, top: number, width: number, height: number];

function inside(rect: number[], minX: number, minY: number, width: number, height: number): rect is Rectangle {
  const [left, top, w, h] = rect;
  return rect.length === 4 && rect.every(Number.isInteger) && w > 0 && h > 0 && left >= minX && top >= minY
    && left + w <= minX + width && top + h <= minY + height;
}

async function readAtlas(url: string, width: number, height: number): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  if (image.naturalWidth !== width || image.naturalHeight !== height) throw new Error('DRAGON_HEART_ATLAS_SIZE');
  return image;
}

export async function createWhiteDragonHeartArt(url = artworkUrl): Promise<PreparedHeartArt> {
  const { left, top, width, height } = bounds;
  const tile = document.createElement('canvas');
  const crop = tile.getContext('2d', { willReadFrequently: true });
  if (!crop) throw new Error('DRAGON_HEART_TILE_CANVAS_UNAVAILABLE');
  const frames: Array<WhiteDragonShowArt | undefined> = new Array(36 + bridgeAfter.length);
  const additions = new Map<number, WhiteDragonShowArt[]>();
  const bitmaps: ImageBitmap[] = [];
  const dispose = () => {
    for (const bitmap of bitmaps) bitmap.close();
    bitmaps.length = 0;
    frames.fill(undefined);
    additions.clear();
  };
  const takeTile = async (image: HTMLImageElement, x: number, y: number, w: number, h: number) => {
    if (tile.width !== w || tile.height !== h) {
      tile.width = w;
      tile.height = h;
    }
    crop.globalCompositeOperation = 'copy';
    crop.drawImage(image, x, y, w, h, 0, 0, w, h);
    // Give each drawing independent backing before the show clock starts.
    const bitmap = await createImageBitmap(tile, { premultiplyAlpha: 'premultiply' });
    bitmaps.push(bitmap);
    const rgba = crop.getImageData(0, 0, w, h).data;
    const alpha = new Uint8Array(w * h);
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
    return { bitmap, alpha };
  };
  try {
    const image = await readAtlas(url, width * columns, height * rows);
    for (let index = 1; index < frames.length; index++) {
      if (index === 35) continue; // Neutral endpoints draw Figure 2 directly.
      const { bitmap, alpha } = await takeTile(image, index % columns * width, Math.floor(index / columns) * height, width, height);
      frames[index] = {
        bounds,
        tiles: [{ bounds, bitmap, alpha }],
        paint(context) {
          context.clearRect(left, top, width, height);
          context.drawImage(bitmap, left, top, width, height);
        },
      };
    }
  } catch (error) {
    dispose();
    throw error;
  }
  // The supplemental cuts are registered against the bundled base sheet.
  // If those cuts cannot load, the existing show remains available.
  if (url === artworkUrl) {
    const firstAddition = bitmaps.length;
    try {
      const [atlasWidth, atlasHeight] = intermediates.atlasSize;
      const image = await readAtlas(intermediateUrl, atlasWidth, atlasHeight);
      for (const { after, subframes } of intermediates.pairs) {
        if (!Number.isInteger(after) || after < 0 || after >= 35 || additions.has(after)
          || bridgeAfter.some(index => index === after) || subframes.length !== 3) {
          throw new Error('DRAGON_HEART_INTERMEDIATE_PAIR');
        }
        const drawings: WhiteDragonShowArt[] = [];
        for (const { fraction, baseCell, rect, atlasRect } of subframes) {
          if (fraction !== (drawings.length + 1) / 4 || (baseCell !== after && baseCell !== after + 1)
            || !inside(rect, left, top, width, height) || !inside(atlasRect, 0, 0, atlasWidth, atlasHeight)
            || rect[2] !== atlasRect[2] || rect[3] !== atlasRect[3]) {
            throw new Error('DRAGON_HEART_INTERMEDIATE_TILE');
          }
          const base = frames[baseCell];
          const { bitmap, alpha } = await takeTile(image, ...atlasRect);
          const [x, y, w, h] = rect;
          const local = { left: x, top: y, width: w, height: h };
          drawings.push({
            bounds: base ? bounds : local,
            tiles: [...(base?.tiles ?? []), { bounds: local, bitmap, alpha }],
            paint(context) {
              base?.paint(context);
              context.clearRect(x, y, w, h);
              context.drawImage(bitmap, x, y, w, h);
            },
          });
        }
        additions.set(after, drawings);
      }
    } catch {
      for (const bitmap of bitmaps.splice(firstAddition)) bitmap.close();
      additions.clear();
    }
  }
  const art: WhiteDragonHeartArt = seconds => {
    const position = drawingPosition(seconds);
    if (position === undefined) return undefined;
    const cell = atlasIndex(position);
    const after = Math.floor(position);
    const quarter = Math.round((position - after) * 4);
    return additions.get(after)?.[quarter - 1] ?? frames[cell];
  };
  return Object.assign(art, { dispose });
}

export async function loadWhiteDragonHeartPerformance() {
  const art = await createWhiteDragonHeartArt();
  const sample = (seconds: number) => sampleWhiteDragonCelebration('heart', seconds, art);
  return {
    sample,
    dispose: art.dispose,
    settle(seconds: number) {
      const from = sample(seconds);
      const { approach, releaseAt } = whiteDragonHeartRecovery(seconds);
      const artDuration = approach + Math.max(0, marks[1].to - releaseAt);
      const duration = Math.max(.25, artDuration * .82);
      return {
        duration,
        sample(elapsed: number): WhiteDragonShowFrame {
          if (elapsed <= 0) return from;
          if (elapsed >= duration) return { phase: 'rest' };
          const t = elapsed / duration;
          const bodyRelease = 1 - t * t * (3 - 2 * t);
          const pose = Object.fromEntries(Object.entries(from.pose).map(([key, value]) => [key, value * bodyRelease]));
          const offset = t * artDuration;
          const drawingTime = offset < approach ? seconds + offset : releaseAt + offset - approach;
          return { phase: 'release', pose, art: art(drawingTime) };
        },
      };
    },
  };
}
