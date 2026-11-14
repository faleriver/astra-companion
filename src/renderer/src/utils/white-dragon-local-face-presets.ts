import type { WhiteDragonFaceExpression, WhiteDragonFaceRegion } from './white-dragon-original-face';

/** Experimental original-view material preparation. Not a show.art overlay,
 * not connected to the production character controller or to chat. */
const ids = ['neutral', 'soft_smile', 'listening', 'shy'] as const;
const regions: readonly WhiteDragonFaceRegion[] = ['eyeL', 'eyeR', 'mouth', 'effects'];
const presetUrl = new URL('../assets/white-dragon-face-local/original-view-presets.png', import.meta.url).href;
const authoredUrl = new URL('../assets/white-dragon-face-local/authored-eye-mouth.png', import.meta.url).href;
const ownersUrl = new URL('../assets/white-dragon-face-local/owners.png', import.meta.url).href;
let prepared: Promise<readonly WhiteDragonFaceExpression[]> | undefined;

async function readImage(url: string, width: number, height: number): Promise<HTMLImageElement> {
  const image = new Image(); image.src = url; await image.decode();
  if (image.naturalWidth !== width || image.naturalHeight !== height) throw new Error('DRAGON_LOCAL_FACE_ASSET_SIZE');
  return image;
}

export async function loadWhiteDragonLocalFace(id: typeof ids[number]): Promise<WhiteDragonFaceExpression> {
  const index = ids.indexOf(id);
  if (index < 0) throw new Error('DRAGON_LOCAL_FACE_UNKNOWN');
  prepared ??= (async () => {
    const [plate, labels, authored] = await Promise.all([readImage(presetUrl, 723, 165), readImage(ownersUrl, 123, 97), readImage(authoredUrl, 1205, 495)]);
    const surface = document.createElement('canvas'); surface.width = 123; surface.height = 97;
    const context = surface.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('DRAGON_LOCAL_FACE_CONTEXT');
    context.drawImage(labels, 0, 0);
    const owners = context.getImageData(0, 0, 123, 97).data;
    for (let p = 0; p < owners.length; p += 4) {
      if (owners[p] > 4 || owners[p + 1] || owners[p + 2] || owners[p + 3] !== 255) {
        throw new Error('DRAGON_LOCAL_FACE_OWNERS');
      }
    }
    function separate() {
      const patch = context!.getImageData(0, 0, 123, 97).data;
      const result = Object.fromEntries(regions.map(name => [name, new Uint8ClampedArray(patch.length)])) as Record<WhiteDragonFaceRegion, Uint8ClampedArray>;
      for (let p = 0; p < patch.length; p += 4) {
        const owner = owners[p];
        if (owner) result[regions[owner - 1]].set(patch.subarray(p, p + 4), p);
      }
      return result;
    }
    function authoredFrame(index: number, region: WhiteDragonFaceRegion) {
      context!.clearRect(0, 0, 123, 97);
      context!.drawImage(authored, index % 5 * 241, Math.floor(index / 5) * 165, 241, 165,
        -1.5, 5.5, 120.5, 82.5);
      return separate()[region];
    }
    const drawings = {
      eyeL: [1, 2, 3, 4].map(index => authoredFrame(index, 'eyeL')),
      eyeR: [6, 7, 8, 9].map(index => authoredFrame(index, 'eyeR')),
      mouth: [12, 13, 14].map(index => authoredFrame(index, 'mouth')),
    };
    const result = ids.map((preset, index) => {
      context.clearRect(0, 0, 123, 97);
      // Retain the local registration that passed the native edge comparison.
      // Neutral never paints new rest pixels over the original.
      if (index) context.drawImage(plate, (index - 1) * 241, 0, 241, 165, -1.5, 5.5, 120.5, 82.5);
      return { id: preset, width: 123, height: 97, regions: separate(), drawings };
    });
    surface.width = surface.height = 1;
    return result;
  })().catch((error: unknown) => { prepared = undefined; throw error; });
  return (await prepared)[index];
}
