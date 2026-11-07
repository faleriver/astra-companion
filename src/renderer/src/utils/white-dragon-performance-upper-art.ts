import { armTorsoArt, type Point } from './white-dragon-arm-torso-art';
import { canvas, context, polygon, type Rect } from './white-dragon-arm-torso-assets';
import { dragonArtworkCrop, type DragonLayout } from './white-dragon-rig';

const { width, height } = dragonArtworkCrop;
const arm = armTorsoArt.right;
export const whiteDragonUpperArtRegion: Rect = [440, 230, 463, 623];
export const whiteDragonUpperBackingBounds = { left: 530, top: 380, right: 890, bottom: 1160 } as const;
const [left, top, regionWidth, upperHeight] = whiteDragonUpperArtRegion;

// Trace the visible picture-right wing in cropped source coordinates. The
// generous exterior margin protects the ink, including the two inner scallops.
// At the left edge, the original sleeve, forearm, wrist trim and hand win.
export const whiteDragonRightWingMatte: readonly Point[] = [
  [602, 411], [611, 405], [638, 418], [682, 442], [743, 475], [790, 511],
  [836, 574], [858, 649], [856, 710], [844, 747], [825, 753], [820, 738],
  [826, 701], [821, 667], [807, 638], [789, 614], [772, 600], [747, 588],
  [729, 584], [720, 590], [713, 611], [706, 612], [700, 591], [688, 576],
  [677, 568], [665, 566], [655, 571], [646, 565], [642, 552], [629, 543],
  [618, 530], [603, 513], [590, 493], [604, 476], [607, 452], [615, 432], [602, 424],
];

// A white pocket in the source is enclosed by the inner lobe, cuff and hand.
// Keep its source pixels with the aperture instead of pulling them over the wing.
const innerAperturePaper: readonly Point[] = [
  [652, 566], [667, 559], [684, 564], [703, 580], [715, 606],
  [712, 618], [693, 607], [675, 597], [654, 583],
];

// The first exposed scales emerge below the fingers and wrap under the
// ruffle. Follow the visible tail through its lower re-entry behind the
// dress. A cut through the middle of the scales would show at fractional DPI.
const rightTailBacking: readonly Point[] = [
  [648, 644], [668, 646], [699, 650], [724, 668], [743, 693],
  [778, 721], [805, 752], [819, 805], [849, 880], [857, 956],
  [844, 1019], [818, 1077], [782, 1120], [711, 1137], [692, 1135],
  [670, 1127], [653, 1104], [637, 1080], [639, 1057], [649, 1037],
  [674, 1020], [694, 992], [700, 956], [691, 920], [682, 892],
  [677, 875], [688, 850], [696, 824], [686, 797], [661, 754],
  [644, 724], [639, 697], [641, 672],
];

export function splitWingPlate(reference: HTMLCanvasElement, performance = false) {
  if (reference.width !== width || reference.height !== height) throw new Error('BODY_UPPER_REFERENCE_SIZE');
  const regionHeight = performance ? whiteDragonUpperBackingBounds.bottom - top : upperHeight;
  const input = context(reference).getImageData(left, top, regionWidth, regionHeight);
  const mask = canvas(regionWidth, regionHeight), ctx = context(mask);
  polygon(ctx, whiteDragonRightWingMatte, left, top);
  ctx.fill();
  const wingMask = ctx.getImageData(0, 0, regionWidth, regionHeight).data;
  ctx.clearRect(0, 0, regionWidth, regionHeight);
  polygon(ctx, innerAperturePaper, left, top);
  ctx.fill();
  const paperMask = ctx.getImageData(0, 0, regionWidth, regionHeight).data;
  ctx.clearRect(0, 0, regionWidth, regionHeight);
  let rootMask: Uint8ClampedArray | undefined;
  if (performance) {
    polygon(ctx, rightTailBacking, left, top);
    ctx.fill();
    rootMask = ctx.getImageData(0, 0, regionWidth, regionHeight).data;
    ctx.clearRect(0, 0, regionWidth, regionHeight);
  }
  for (const path of [arm.sleeve, arm.skin, arm.forearm, arm.ornament, arm.cuff, arm.hand]) {
    polygon(ctx, path, left, top);
    ctx.fill();
  }
  const foreground = ctx.getImageData(0, 0, regionWidth, regionHeight).data;
  const wing = canvas(width, height), moving = canvas(width, height);
  const wingContext = context(wing), movingContext = context(moving);
  const plate = wingContext.createImageData(regionWidth, regionHeight);
  const backingOwner = new Uint8Array(regionWidth * regionHeight);
  for (let i = 0; i < backingOwner.length; i++) {
    const at = i * 4;
    if (foreground[at + 3] >= 128 || !input.data[at + 3]) continue;
    const paper = paperMask[at + 3] >= 128 && Math.min(input.data[at], input.data[at + 1], input.data[at + 2]) >= 245;
    if (wingMask[at + 3] < 128 && !paper && (rootMask?.[at + 3] ?? 0) < 128) continue;
    backingOwner[i] = 1;
    plate.data.set(input.data.subarray(at, at + 4), at);
  }
  // Continue only the short membrane contact beneath the sleeve/forearm.
  // Keep the outlined lower edge and the open air below both scallops intact.
  for (let y = 479 - top; y <= 558 - top; y++) for (let x = 590 - left; x <= 652 - left; x++) {
    const i = y * regionWidth + x, at = i * 4;
    if (backingOwner[i] || wingMask[at + 3] < 128 || foreground[at + 3] < 128) continue;
    for (let offset = 1; offset <= 4; offset++) {
      const donor = i + offset;
      if (!backingOwner[donor] || input.data[donor * 4 + 3] !== 255) continue;
      plate.data.set(input.data.subarray(donor * 4, donor * 4 + 4), at);
      break;
    }
  }
  // One opaque texel of overlap at the backing seam avoids filtered pinholes
  // without duplicating antialiased pixels on the silhouette.
  for (let y = 1; y < regionHeight - 1; y++) for (let x = 1; x < regionWidth - 1; x++) {
    const i = y * regionWidth + x, at = i * 4;
    if (backingOwner[i] || foreground[at + 3] >= 128 || input.data[at + 3] !== 255) continue;
    if (backingOwner[i - 1] || backingOwner[i + 1] || backingOwner[i - regionWidth] || backingOwner[i + regionWidth]) {
      plate.data.set(input.data.subarray(at, at + 4), at);
    }
  }
  if (performance) {
    // When two opaque owners are downsampled independently, their shared
    // edge can become two half-covered pixels. Continue the backing material
    // a short distance under opaque foreground to cover that filter support.
    // A donor always belongs to the backing, so a moving hand never leaves a
    // copy of its skin or cuff behind.
    for (let y = 3; y < regionHeight - 3; y++) for (let x = 3; x < regionWidth - 3; x++) {
      const i = y * regionWidth + x, at = i * 4;
      if (backingOwner[i] || input.data[at + 3] !== 255 || plate.data[at + 3] === 255) continue;
      let donor = -1, nearest = 10;
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        const distance = dx * dx + dy * dy;
        if (distance >= nearest) continue;
        const candidate = i + dy * regionWidth + dx;
        if (!backingOwner[candidate] || input.data[candidate * 4 + 3] !== 255) continue;
        donor = candidate;
        nearest = distance;
      }
      if (donor >= 0) plate.data.set(input.data.subarray(donor * 4, donor * 4 + 4), at);
    }
  }
  for (let i = 0; i < backingOwner.length; i++) if (backingOwner[i]) input.data.fill(0, i * 4, i * 4 + 4);
  wingContext.putImageData(plate, left, top);
  // The moving region meets other artwork along a filtered shared border.
  movingContext.drawImage(reference, 0, 0);
  movingContext.putImageData(input, left, top);
  return { wing, moving };
}

export function createWhiteDragonPerformanceUpperArt(artwork: HTMLCanvasElement) {
  const { wing: backing, moving: body } = splitWingPlate(artwork, true);
  return { backing, body };
}

/** Both rasters use the same backing-store coordinate system. Blend the
 * wing and tail root under the foreground skin, sleeve and dress. */
export function blendWhiteDragonUpperBacking(body: ImageData, backing: ImageData, layout: DragonLayout,
  dirtyBottom = body.height): void {
  const source = backing.data, destination = body.data;
  const { left, top, right, bottom } = whiteDragonUpperBackingBounds;
  const x0 = Math.max(0, Math.floor(layout.left + layout.width * left / width));
  const x1 = Math.min(body.width, Math.ceil(layout.left + layout.width * right / width));
  const y0 = Math.max(0, Math.floor(layout.top + layout.height * top / height));
  const y1 = Math.min(body.height, dirtyBottom, Math.ceil(layout.top + layout.height * bottom / height));
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const at = (y * body.width + x) * 4;
    const alpha = destination[at + 3], backingAlpha = source[at + 3];
    if (alpha === 255 || !backingAlpha) continue;
    const under = backingAlpha * (1 - alpha / 255), combined = alpha + under;
    for (let channel = 0; channel < 3; channel++) {
      destination[at + channel] = (destination[at + channel] * alpha + source[at + channel] * under) / combined;
    }
    destination[at + 3] = combined;
  }
}
