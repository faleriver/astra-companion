import { canvas, context } from './white-dragon-arm-torso-assets';
import { loadFullBodyArt, type FullBodyLayer } from './white-dragon-full-body-assets';
import { fullBodyLegs, fullBodyLegWeights, fullBodyPoseCases, sampleFullBodyPose, transformFullBodyLegPoint,
  type FullBodyPoseId } from './white-dragon-full-body-poses';
import { createFullBodyUpper } from './white-dragon-full-body-upper';
import type { DragonJointPoint as Point } from './white-dragon-articulation';
import { createWhiteDragonPuppetRenderer, type DragonPuppetPart } from './white-dragon-puppet-renderer';
import { fitDragon } from './white-dragon-rig';

type View = { width: number; height: number; deviceScale?: number };
type BoundLayer = FullBodyLayer & {
  part: DragonPuppetPart;
  positions: Float32Array;
  coveredIndices: number[];
  calfWeights?: number[];
};

function axis(start: number, extent: number, step: number, guides: readonly number[]): number[] {
  const divisions = Math.ceil(extent / step);
  const points = Array.from({ length: divisions + 1 }, (_, i) => start + i * extent / divisions);
  for (const guide of guides) {
    if (guide > start && guide < start + extent && points.every(x => Math.abs(x - guide) >= 3)) points.push(guide);
  }
  return points.sort((a, b) => a - b);
}

function bind(layer: FullBodyLayer): BoundLayer {
  const [x, y, width, height] = layer.rect;
  const leg = layer.side && fullBodyLegs[layer.side];
  const jointMesh = leg && layer.kind !== 'shoe';
  const fabric = layer.skirtRole === 'slit';
  const xs = jointMesh ? axis(x, width, 13, [leg.knee[0], leg.ankle[0]])
    : fabric ? axis(x, width, 24, [320, 360, 400, 440, 480, 520]) : [x, x + width];
  const ys = jointMesh ? axis(y, height, 19, [leg.knee[1] - 35, leg.knee[1], leg.knee[1] + 35, leg.ankle[1]])
    : fabric ? axis(y, height, 28, [620, 740, 950, 1140, 1240]) : [y, y + height];
  const vertices = new Float32Array(xs.length * ys.length * 2), uv = new Float32Array(vertices.length);
  const indices = new Uint16Array((xs.length - 1) * (ys.length - 1) * 6);
  let index = 0;
  for (let row = 0; row < ys.length; row++) for (let col = 0; col < xs.length; col++) {
    const i = row * xs.length + col;
    vertices.set([xs[col], ys[row]], i * 2);
    uv.set([(xs[col] - x) / width, (ys[row] - y) / height], i * 2);
    if (col + 1 < xs.length && row + 1 < ys.length) {
      indices.set([i, i + 1, i + xs.length, i + 1, i + xs.length + 1, i + xs.length], index);
      index += 6;
    }
  }
  const coveredIndices: number[] = [];
  const calfWeights: number[] = [];
  if (leg || fabric) {
    const pixels = context(layer.source).getImageData(0, 0, width, height).data;
    const opacity = (u: number, v: number) => pixels[(Math.min(height - 1, Math.floor(v * height)) * width
      + Math.min(width - 1, Math.floor(u * width))) * 4 + 3];
    for (let i = 0; i < indices.length; i += 3) {
      const triangle = [indices[i], indices[i + 1], indices[i + 2]];
      const u = triangle.reduce((sum, n) => sum + uv[n * 2] / 3, 0);
      const v = triangle.reduce((sum, n) => sum + uv[n * 2 + 1] / 3, 0);
      if (opacity(u, v) > 24 || triangle.some(n => opacity(uv[n * 2] * .72 + u * .28, uv[n * 2 + 1] * .72 + v * .28) > 24)) {
        coveredIndices.push(...triangle);
      }
    }
    if (layer.side) for (let i = 0; i < vertices.length; i += 2) {
      const weights = fullBodyLegWeights([vertices[i], vertices[i + 1]], layer.side, layer.kind === 'shoe' ? 'shoe' : 'leg');
      calfWeights.push(weights.calf * .55 + weights.foot);
    }
  }
  return { ...layer, part: { id: layer.id, source: layer.source, sourceWidth: width, sourceHeight: height, vertices, uv, indices },
    positions: vertices.slice(), coveredIndices, calfWeights: calfWeights.length ? calfWeights : undefined };
}

function layerSheet(layers: readonly FullBodyLayer[]): string {
  const w = 285, h = 250;
  const output = canvas(w * 4, h * Math.ceil(layers.length / 4) + 58), ctx = context(output);
  ctx.fillStyle = '#151c2a'; ctx.fillRect(0, 0, output.width, output.height);
  ctx.fillStyle = '#f1eafb'; ctx.font = '23px sans-serif'; ctx.fillText('Astra · 全身原画分层', 18, 36);
  layers.forEach((layer, i) => {
    const x = i % 4 * w, y = 58 + Math.floor(i / 4) * h;
    ctx.fillStyle = '#252e42'; ctx.fillRect(x + 5, y + 5, w - 10, h - 10);
    const scale = Math.min((w - 34) / layer.source.width, (h - 48) / layer.source.height);
    const width = layer.source.width * scale, height = layer.source.height * scale;
    ctx.drawImage(layer.source, x + (w - width) / 2, y + (h - 26 - height) / 2, width, height);
    ctx.font = '15px sans-serif'; ctx.fillStyle = '#e6e1f4'; ctx.fillText(layer.label, x + 13, y + h - 17);
  });
  return output.toDataURL('image/png');
}

export async function createFullBodyPreview(target: HTMLCanvasElement) {
  const art = await loadFullBodyArt();
  const upper = createFullBodyUpper(art.reference);
  const localUpper = upper.renderLocalWrist();
  const upperLayer: FullBodyLayer = { id: 'upper-wrist-study', label: 'A.3 连续前臂局部试样',
    source: localUpper.source, rect: [0, 0, art.width, art.height], kind: 'reference' };
  const originalParts = [art.baseLayer, ...art.cutouts, ...art.hiddenLayers];
  const source = [art.referenceLayer, art.neutralLayer, upperLayer, art.activeBaseLayer, ...originalParts];
  const bound = source.map(bind), parts = new Map(bound.map(layer => [layer.id, layer]));
  const renderer = createWhiteDragonPuppetRenderer(target, bound.map(layer => layer.part),
    { canonicalWidth: art.width, canonicalHeight: art.height, stableEyeSampling: true });
  const layoutFor = (view: View) => {
    const layout = fitDragon(view.width, view.height, art.width, art.height, true);
    if (!layout || renderer.lost) throw new Error('FULL_BODY_RENDER_UNAVAILABLE');
    return layout;
  };
  const drawLayer = (layer: FullBodyLayer, view: View) => {
    const layout = layoutFor(view);
    renderer.draw([{ part: layer.id, positions: parts.get(layer.id)!.positions }], { ...view, layout });
    return { layout };
  };
  const moving = bound.filter(layer => layer.side || layer.skirtRole === 'slit');
  function draw(id: FullBodyPoseId, view: View) {
    const pose = sampleFullBodyPose(id), layout = layoutFor(view);
    const neutral = id === 'F0' || id === 'F10';
    const farSide = pose.nearSide === 'left' ? 'right' : 'left';
    const behindLegs = originalParts.filter(layer => layer.skirtRole === 'back' || layer.skirtRole === 'lining');
    const aheadOfLegs = art.cutouts.filter(layer => layer.skirtRole === 'slit' || layer.skirtRole === 'outer');
    const legLayers = [farSide, pose.nearSide].flatMap(side =>
      ['underlap', 'skin', 'shoe', 'ornament'].flatMap(kind => originalParts.filter(layer => layer.side === side && layer.kind === kind)));
    // Keep the original hip and fixed front gown above all hidden leg support.
    // Slit pixels remain pinned until the shared boundary has a fabric overlap.
    const order = neutral ? [art.neutralLayer] : [...behindLegs, ...legLayers, art.activeBaseLayer, ...aheadOfLegs];
    for (const layer of moving) {
      const { part, positions, side } = layer;
      positions.set(part.vertices);
      if (neutral || !side) continue;
      for (let i = 0; i < positions.length; i += 2) {
        const point = [part.vertices[i], part.vertices[i + 1]] as const;
        const next = transformFullBodyLegPoint(point, side, pose.legs[side], layer.kind === 'shoe' ? 'shoe' : 'leg');
        positions.set(next, i);
      }
    }
    renderer.draw(order.map(layer => ({ part: layer.id, positions: parts.get(layer.id)!.positions })), { ...view, layout });
    const css = ([x, y]: Point): Point => [layout.left + x * layout.width / art.width, layout.top + y * layout.height / art.height];
    const bones = (['left', 'right'] as const).map(side => {
      const leg = pose.legs[side];
      return { side, chain: [leg.root, leg.joint, leg.ankle, leg.toe].map(css),
        heel: css(leg.heel), ball: css(leg.ball), target: css(leg.ankleTarget), supporting: leg.supporting,
        supportY: leg.supportY, contact: leg.contact, raw: leg };
    });
    const meshes = moving.map(layer => ({
      id: layer.id, positions: Array.from(layer.positions, (v, i) => i % 2
        ? layout.top + v * layout.height / art.height : layout.left + v * layout.width / art.width),
      indices: layer.coveredIndices, weights: layer.calfWeights,
    }));
    const contacts = Object.entries(pose.legs).flatMap(([side, leg]) => leg.contactPoint ? [{ side,
      from: css(leg.contactPoint), to: css(leg.contactTarget!) }] : []);
    return { layout, debug: { bones, meshes, contacts, layers: order.map(({ id, kind }) => ({ id, kind })) },
      metrics: { mode: pose.mode, nearSide: pose.nearSide, pelvis: pose.pelvis, groundY: pose.groundY } };
  }

  function exportArt() {
    const layers = [...originalParts, art.referenceLayer].map((layer, z) => {
      const [x, y, width, height] = layer.rect;
      return { id: layer.id, label: layer.label, x, y, width, height, kind: layer.kind, side: layer.side,
        visible: !layer.generated && layer.kind !== 'reference', generated: !!layer.generated,
        z, outline: layer.path, skirtRole: layer.skirtRole, png: layer.source.toDataURL('image/png') };
    });
    const meshes = moving.map(({ id, part, calfWeights, coveredIndices }) => ({ id, positions: Array.from(part.vertices),
      uv: Array.from(part.uv), indices: Array.from(part.indices), sampledVisibleIndices: coveredIndices, calfWeights }));
    return { width: art.width, height: art.height, layers, meshes, exploded: layerSheet(originalParts),
      manifest: { crop: [0, 21, 903, 1379], sourceSize: [906, 1400], coordinates: 'image-left/right, Puppet px', underpaint: art.underpaintSource,
        visiblePixelsAreOriginal: true, source: 'characters/white-dragon.png', fullBodyLegs, poses: fullBodyPoseCases,
        layers: layers.map(({ id, kind, side, x, y, width, height, z, outline, skirtRole, generated }) => ({ id, kind, side,
          z, outline, skirtRole, generated, sourceRect: [x, y, width, height], path: 'parts/' + id + '.png',
          bones: side ? [side + 'Thigh', side + 'Calf', side + 'Foot'] : [],
        })) } };
  }
  return { drawReference: (view: View) => drawLayer(art.referenceLayer, view), draw, exportArt,
    drawUpper: (view: View) => { drawLayer(upperLayer, view); return localUpper.debug; },
    dispose: () => renderer.dispose() };
}
