import { canvas, context, polygon, bounds } from './white-dragon-arm-torso-assets';
import { armTorsoArt } from './white-dragon-arm-torso-art';
import { createWhiteDragonBodyLower, loadFrontLegPaintGuide, transformBodyPelvisPoint } from './white-dragon-body-lower';
import { createWhiteDragonBodyUpper } from './white-dragon-body-upper';
import { coordinatedPelvisPivot } from './white-dragon-coordinated-leg';
import { loadFullBodyArt } from './white-dragon-full-body-assets';
import { fullBodyLegs } from './white-dragon-full-body-poses';
import { createWhiteDragonPuppetRenderer, type DragonPuppetPart, type DragonPuppetPlacement,
  type DragonPuppetViewport } from './white-dragon-puppet-renderer';
import { fitDragon } from './white-dragon-rig';
import { solveWaistTrim, type WaistTrimState } from './white-dragon-waist-trim';

type Rect = readonly [number, number, number, number];
type View = Omit<DragonPuppetViewport, 'layout'> & { desktop?: boolean };
type DrawOptions = { channel?: 'B' | 'C' | 'D'; corrective?: boolean; coordinatedShapes?: boolean; waist?: WaistTrimState };
type ReconstructionOptions = { interactive?: boolean; coordinatedReview?: boolean; onContextLost?: () => void; signal?: AbortSignal };
type FullBodyArt = Awaited<ReturnType<typeof loadFullBodyArt>>;

// The original artwork remains the coordinate system for the clothes. These
// marks connect both arm and leg chains to the same chest and pelvis centers.
export const whiteDragonBodyAnchors = {
  chest: [429, 324],
  waist: [420, 452],
  pelvis: coordinatedPelvisPivot,
  arms: {
    left: [armTorsoArt.left.shoulder, armTorsoArt.left.elbow, armTorsoArt.left.wrist],
    right: [armTorsoArt.right.shoulder, armTorsoArt.right.elbow, armTorsoArt.right.wrist],
  },
  legs: {
    left: [fullBodyLegs.left.hip, fullBodyLegs.left.knee, fullBodyLegs.left.ankle],
    right: [fullBodyLegs.right.hip, fullBodyLegs.right.knee, fullBodyLegs.right.ankle],
  },
} as const;

/** The shoulder girdle, head and chest follow the same load transfer as the
 * hips. The lower drape takes up that shift before it reaches the free knee. */
function torsoFollowWeight(y: number): number {
  return Math.max(0, Math.min(1, (790 - y) / (790 - 660)));
}

function followBodyPoint(point: readonly [number, number], pose: Parameters<typeof transformBodyPelvisPoint>[1]) {
  const [x, y] = point, [dx, dy] = transformBodyPelvisPoint(point, pose);
  const weight = torsoFollowWeight(y);
  return [x + (dx - x) * weight, y + (dy - y) * weight] as const;
}

// Visible bodice and its waist-to-skirt transition. The hand at the neckline,
// hair strands and arm/sleeve edges take precedence over this broad mask.
const bodice = [
  [418, 230], [456, 245], [478, 267], [480, 300], [494, 327], [488, 359], [476, 387],
  [461, 411], [452, 438], [454, 461], [470, 486], [485, 506], [491, 536], [491, 566],
  [473, 585], [435, 586], [398, 574], [365, 559], [336, 552], [323, 542], [329, 511],
  [337, 479], [340, 451], [333, 421], [325, 388], [318, 357], [322, 327], [337, 299],
  [364, 285], [385, 267], [402, 245],
] as const;

function fullQuad(source: HTMLCanvasElement, id: string): DragonPuppetPart {
  const { width, height } = source;
  return { id, source, sourceWidth: width, sourceHeight: height,
    vertices: new Float32Array([0, 0, width, 0, 0, height, width, height]),
    uv: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
    indices: new Uint16Array([0, 1, 2, 1, 3, 2]) };
}

/** Export original visible pixels with one owner per pixel. The neutral drawing
 * is rebuilt from these pieces before WebGL filters their transparent edges. */
function makeEditableNeutral(art: FullBodyArt) {
  const { width, height, reference } = art;
  const source = context(reference).getImageData(0, 0, width, height).data;
  const rest: Rect = [0, 0, width, height];
  const paths = (['left', 'right'] as const).flatMap(side => {
    const sideName = side === 'left' ? '画面左' : '画面右';
    return (['sleeve', 'skin', 'forearm', 'hand', 'cuff', 'ornament'] as const).flatMap((kind, index) => {
      const path = armTorsoArt[side][kind];
      return path.length ? [{ id: `upper-${side}-${kind}`, path, rect: bounds(path),
        label: sideName + ['袖片', '肩和上臂', '前臂', '手', '腕饰', '臂饰'][index] }] : [];
    });
  });
  const palette = [
    { id: 'original-static', label: '面容、发、翼、尾与其余原画', rect: rest },
    { id: 'chest-waist', label: '原画胸衣与腰盆过渡', rect: bounds(bodice), path: bodice },
    ...art.cutouts.map(part => ({ ...part, id: 'gown-' + part.id })),
    ...paths,
  ];
  const ownership = new Uint8Array(width * height);
  for (const [owner, item] of palette.entries()) {
    if (!('path' in item) || !item.path) continue;
    const [x, y, w, h] = item.rect, mask = context(canvas(w, h));
    polygon(mask, item.path, x, y);
    mask.fill();
    const pixels = mask.getImageData(0, 0, w, h).data;
    for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
      if (pixels[(row * w + col) * 4 + 3] >= 128) ownership[(row + y) * width + x + col] = owner;
    }
  }
  const neutral = canvas(width, height), neutralCtx = context(neutral);
  const assembled = neutralCtx.createImageData(width, height);
  const layers = palette.map(({ id, label, rect }, owner) => {
    const [x, y, w, h] = rect;
    const layer = canvas(w, h), ctx = context(layer), pixels = ctx.createImageData(w, h);
    for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
      const i = (row + y) * width + x + col;
      if (ownership[i] !== owner || !source[i * 4 + 3]) continue;
      const rgba = source.subarray(i * 4, i * 4 + 4);
      pixels.data.set(rgba, (row * w + col) * 4);
      assembled.data.set(rgba, i * 4);
    }
    ctx.putImageData(pixels, 0, 0);
    return { id, label, rect, source: layer };
  });
  neutralCtx.putImageData(assembled, 0, 0);
  return { neutral, layers };
}

export async function createWhiteDragonBodyReconstruction(target: HTMLCanvasElement, options: ReconstructionOptions = {}) {
  const [art, guide] = await Promise.all([loadFullBodyArt(), loadFrontLegPaintGuide()]);
  options.signal?.throwIfAborted();
  const neutralArt = makeEditableNeutral(art);
  const upper = createWhiteDragonBodyUpper(art.reference, options.coordinatedReview);
  const lower = createWhiteDragonBodyLower(art, guide, upper.region, options.coordinatedReview);
  const reference = fullQuad(art.reference, 'body-reference');
  const neutral = fullQuad(neutralArt.neutral, 'body-neutral');
  const neutralPlacement = [{ part: neutral.id, positions: neutral.vertices }];
  const parts = [reference, neutral, ...lower.parts, ...upper.parts];
  const faceParts = new Set(['body-neutral', 'body-lower-neutral', 'body-lower-apron']);
  for (const part of parts) {
    if (options.interactive || options.coordinatedReview) part.face = faceParts.has(part.id);
    if (!options.interactive) continue;
    if (!(part.source instanceof HTMLCanvasElement)) continue;
    const { width, height } = part.source;
    const pixels = context(part.source).getImageData(0, 0, width, height).data;
    const data = new Uint8Array(width * height);
    for (let i = 0; i < data.length; i++) data[i] = pixels[i * 4 + 3];
    part.alphaMask = { width, height, data };
  }
  const renderer = createWhiteDragonPuppetRenderer(target, parts,
    { canonicalWidth: art.width, canonicalHeight: art.height, stableEyeSampling: true, onContextLost: options.onContextLost });
  const torsoParts = new Set([...upper.parts.map(part => part.id),
    'body-lower-neutral', 'body-lower-apron', 'body-lower-rear-skirt', 'body-lower-rest-closure']);
  const waistParts = new Map(parts.filter(part => ['body-lower-neutral', 'body-lower-apron',
    'body-upper-continuous', 'body-upper-coordinated-moving'].includes(part.id)).map(part => [part.id, part.vertices]));
  const shiftedParts = new Map<string, Float32Array>();
  function followTorso(placement: DragonPuppetPlacement, pose: Parameters<typeof followBodyPoint>[1],
    waist?: ReturnType<typeof solveWaistTrim>): DragonPuppetPlacement {
    const bind = waist ? waistParts.get(placement.part) : undefined;
    if (!(pose.pelvis[0] || pose.pelvis[1] || pose.pelvisRotation || bind) || !torsoParts.has(placement.part)) return placement;
    const source = placement.positions;
    let positions = shiftedParts.get(placement.part);
    if (!positions) {
      positions = new Float32Array(source.length);
      shiftedParts.set(placement.part, positions);
    }
    for (let i = 0; i < source.length; i += 2) {
      let x = source[i], y = source[i + 1];
      if (waist && bind && bind[i] > 352 && bind[i] < 536 && bind[i + 1] > 504 && bind[i + 1] < 636) {
        const [u, v] = waist.deform([bind[i], bind[i + 1]]);
        x += u - bind[i]; y += v - bind[i + 1];
      }
      positions.set(followBodyPoint([x, y], pose), i);
    }
    return { ...placement, positions };
  }
  function layoutFor(view: View) {
    const layout = fitDragon(view.width, view.height, art.width, art.height, view.desktop ?? true);
    if (!layout || renderer.lost) throw new Error('BODY_RECONSTRUCTION_RENDER_UNAVAILABLE');
    return layout;
  }
  return {
    get lost() { return renderer.lost; },
    hitTest: (x: number, y: number) => renderer.hitTest(x, y),
    drawNeutral(view: View) {
      renderer.draw(neutralPlacement, { ...view, layout: layoutFor(view) });
    },
    drawReference(view: View) {
      const layout = layoutFor(view);
      renderer.draw([{ part: reference.id, positions: reference.vertices }], { ...view, layout });
      return layout;
    },
    draw(armAmount: number, legAmount: number, view: View, drawOptions: DrawOptions | boolean = {}) {
      const layout = layoutFor(view);
      const settings: DrawOptions = typeof drawOptions === 'boolean' ? { channel: drawOptions ? 'C' : 'D' } : drawOptions;
      const diagnostic = settings.channel === 'C' || settings.channel === 'B';
      const arm = upper.pose(armAmount, settings.coordinatedShapes), leg = lower.draw(legAmount, settings.corrective !== false);
      const trim = settings.waist;
      const waist = options.coordinatedReview && trim && (trim.sway || trim.angles.some(Boolean)) ? solveWaistTrim(trim) : undefined;
      const exposed = options.coordinatedReview && settings.channel === 'C'
        ? [...leg.diagnostic, ...arm.exposed.map(placement => followTorso(placement, leg.metrics))] : leg.diagnostic;
      const placements = settings.channel === 'B' ? leg.silhouette : diagnostic ? exposed : armAmount === 0 && legAmount === 0 && !waist
        ? neutralPlacement
        : [...leg.behind, ...leg.foreground, ...arm.placements].map(placement => followTorso(placement, leg.metrics, waist));
      renderer.draw(placements, { ...view, layout });
      const move = (point: readonly [number, number]) => diagnostic && !options.coordinatedReview ? point : followBodyPoint(point, leg.metrics);
      return { layout, arm: { ...arm.metrics, shoulder: move(arm.metrics.shoulder), elbow: move(arm.metrics.elbow),
        wrist: move(arm.metrics.wrist), tip: move(arm.metrics.tip), clavicle: move(arm.metrics.clavicle),
        cuff: move(arm.metrics.cuff), sleeveRoot: move(arm.metrics.sleeveRoot) },
        leg: leg.metrics, torso: { chest: move(whiteDragonBodyAnchors.chest), waist: move(whiteDragonBodyAnchors.waist),
          pelvis: move(whiteDragonBodyAnchors.pelvis) },
        ...(waist ? { waist: { lengths: waist.lengths, restLengths: waist.restLengths, mounts: waist.mounts } } : {}) };
    },
    exportArt() {
      return {
        anchors: whiteDragonBodyAnchors,
        layers: neutralArt.layers.map(({ id, label, rect, source }) => ({ id, label, rect, png: source.toDataURL('image/png') })),
        reference: art.reference.toDataURL('image/png'),
        upper: { layers: upper.exportArt().map(({ id, label, rect, source }) => ({ id, label, rect, png: source.toDataURL('image/png') })) },
        lower: lower.exportArt(),
      };
    },
    dispose: () => renderer.dispose(),
  };
}
