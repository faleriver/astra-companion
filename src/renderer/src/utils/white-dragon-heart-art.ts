import { sampleWhiteDragonCelebration, type WhiteDragonHeartArt } from './white-dragon-celebration-motion';
import type { WhiteDragonShowArt, WhiteDragonShowFrame } from './white-dragon-show-types';

const bounds = { left: 145, top: 230, width: 630, height: 630 } as const;
const columns = 6, rows = 6;
const artworkUrl = new URL('../assets/white-dragon-heart-atlas.webp', import.meta.url).href;

// Each cell is a complete registered crop. The original face, skirt hem,
// and both shoe footprints always come from the live original-art renderer.
const marks = [
  { from: .18, to: 1.58, first: 0, last: 19 },
  { from: 2.10, to: 3.48, first: 19, last: 35 },
] as const;

export function whiteDragonHeartCell(seconds: number): number | undefined {
  if (!Number.isFinite(seconds) || seconds <= marks[0].from || seconds >= marks[1].to) return undefined;
  const interval = marks.find(mark => seconds <= mark.to);
  if (!interval || seconds < interval.from) return marks[0].last;
  const t = (seconds - interval.from) / (interval.to - interval.from);
  return Math.round(interval.first + (interval.last - interval.first) * t);
}

export async function createWhiteDragonHeartArt(url = artworkUrl): Promise<WhiteDragonHeartArt> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const { left, top, width, height } = bounds;
  if (image.naturalWidth !== width * columns || image.naturalHeight !== height * rows) {
    throw new Error('DRAGON_HEART_ATLAS_SIZE');
  }
  const frames = Array.from({ length: columns * rows }, (_, index): WhiteDragonShowArt => ({
    bounds,
    paint(context) {
      context.clearRect(left, top, width, height);
      context.drawImage(image, index % columns * width, Math.floor(index / columns) * height,
        width, height, left, top, width, height);
    },
  }));
  return seconds => {
    const cell = whiteDragonHeartCell(seconds);
    return cell === undefined || cell === 0 || cell === frames.length - 1 ? undefined : frames[cell];
  };
}

export async function loadWhiteDragonHeartPerformance() {
  const art = await createWhiteDragonHeartArt();
  const sample = (seconds: number) => sampleWhiteDragonCelebration('heart', seconds, art);
  return {
    sample,
    settle(seconds: number) {
      // Let go of the contact immediately if it is being held. While the
      // hands are still approaching, return from the last displayed cell.
      const incoming = seconds < marks[0].to;
      const from = incoming ? seconds : Math.max(marks[1].from, seconds);
      const finish = incoming ? marks[0].from : marks[1].to;
      const duration = Math.abs(finish - from) * .82;
      return {
        duration,
        sample(elapsed: number): WhiteDragonShowFrame {
          if (elapsed <= 0) return sample(seconds);
          if (elapsed >= duration) return { phase: 'rest' };
          const t = elapsed / duration;
          const bodyRelease = 1 - t * t * (3 - 2 * t);
          const pose = Object.fromEntries(Object.entries(sample(seconds).pose).map(([key, value]) => [key, value * bodyRelease]));
          return { phase: 'release', pose, art: art(from + (finish - from) * t) };
        },
      };
    },
  };
}
