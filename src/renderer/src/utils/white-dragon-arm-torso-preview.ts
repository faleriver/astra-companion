import { armTorsoArt, type ArmArt, type Point } from './white-dragon-arm-torso-art';
import { canvas, context, loadArmTorsoArt, type ArmTorsoLayer } from './white-dragon-arm-torso-assets';
import { armTorsoPoseCases, deformArmTorsoSleevePoint, placeArmTorsoPoint, sampleArmTorsoPose,
  type ArmTorsoArmPose, type ArmTorsoPoseId, type ArmTorsoSide } from './white-dragon-arm-torso-poses';
import { createWhiteDragonPuppetRenderer, type DragonPuppetPart } from './white-dragon-puppet-renderer';
import { fitDragon } from './white-dragon-rig';

type View = { width: number; height: number; deviceScale?: number };
interface BoundPart extends ArmTorsoLayer { part: DragonPuppetPart; positions: Float32Array; }

function mesh(layer: ArmTorsoLayer): BoundPart {
  const [x, y, w, h] = layer.rect;
  const skinned = ['skin', 'forearm', 'underlap', 'sleeve'].includes(layer.kind);
  const step = layer.kind === 'sleeve' ? 12 : 8;
  function axis(start: number, extent: number, points: number[]): number[] {
    if (!skinned) return [start, start + extent];
    const count = Math.ceil(extent / step);
    const regular = Array.from({ length: count + 1 }, (_, i) => start + extent * i / count);
    for (const p of points) {
      if (p > start && p < start + extent && regular.every(q => Math.abs(q - p) >= 2)) regular.push(p);
    }
    return regular.sort((a, b) => a - b);
  }
  const landmarks = layer.side ? armTorsoArt[layer.side] : null;
  const guides = landmarks ? [landmarks.shoulder, landmarks.elbow, landmarks.wrist, ...Object.values(landmarks.sleeveAnchors)] : [];
  const xs = axis(x, w, guides.map(point => point[0])), ys = axis(y, h, guides.map(point => point[1]));
  const vertices = new Float32Array(xs.length * ys.length * 2), uv = new Float32Array(vertices.length);
  const indices = new Uint16Array((xs.length - 1) * (ys.length - 1) * 6);
  let face = 0;
  for (let row = 0; row < ys.length; row++) for (let col = 0; col < xs.length; col++) {
    const i = row * xs.length + col;
    vertices.set([xs[col], ys[row]], i * 2);
    uv.set([(xs[col] - x) / w, (ys[row] - y) / h], i * 2);
    if (row + 1 < ys.length && col + 1 < xs.length) {
      indices.set([i, i + 1, i + xs.length, i + 1, i + xs.length + 1, i + xs.length], face);
      face += 6;
    }
  }
  return { ...layer, part: { id: layer.id, source: layer.source, sourceWidth: w, sourceHeight: h, vertices, uv, indices },
    positions: vertices.slice() };
}

function ease(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function mix(a: Point, b: Point, weight: number): Point {
  return [a[0] + (b[0] - a[0]) * weight, a[1] + (b[1] - a[1]) * weight];
}

function deform(point: Point, kind: ArmTorsoLayer['kind'], art: ArmArt, arm: ArmTorsoArmPose): Point {
  const upper = () => placeArmTorsoPoint(point, art.shoulder, arm.root, arm.upperRotation);
  const lower = () => placeArmTorsoPoint(point, art.elbow, arm.joint, arm.lowerRotation);
  if (kind === 'hand') return placeArmTorsoPoint(point, art.wrist, arm.end, arm.handRotation);
  if (kind === 'cuff' || kind === 'forearm') return lower();
  if (kind === 'ornament') return upper();
  if (kind === 'sleeve') {
    const hangingStart = Math.max(art.elbow[1], art.wrist[1]) + 77;
    const hanging = ease((point[1] - hangingStart) / 360);
    // The long hanging section retains its painted drape instead of
    // following the cuff's entire travel across the torso.
    return mix(deformArmTorsoSleevePoint(point, arm.sleeveAnchors), point, .72 * hanging);
  }
  if (kind === 'skin') {
    // Pin the inside of the painted shoulder cap, blending into the upper arm.
    return mix(point, upper(), ease((point[1] - art.shoulder[1] + 30) / 68));
  }
  if (kind === 'underlap') {
    const [x, y] = point;
    const [dx, dy] = [art.elbow[0] - art.shoulder[0], art.elbow[1] - art.shoulder[1]];
    const length = Math.hypot(dx, dy);
    const along = ((x - art.shoulder[0]) * dx + (y - art.shoulder[1]) * dy) / length;
    // The hidden elbow blends the two rigid segments across a short overlap.
    return mix(upper(), lower(), ease((along - length + 18) / 37));
  }
  return point;
}

function area(points: Float32Array, a: number, b: number, c: number): number {
  return (points[b] - points[a]) * (points[c + 1] - points[a + 1])
    - (points[b + 1] - points[a + 1]) * (points[c] - points[a]);
}

/** Guard the local fabric grid against folding through itself around the cuff.
 * A short projection pass only adjusts triangles that approach zero area. */
function constrainFabric(layer: BoundPart, anchors: readonly Point[]): void {
  const { positions: p, part: { vertices, indices } } = layer;
  const mobile = new Float32Array(p.length / 2);
  for (let i = 0; i < p.length; i += 2) {
    const distance = Math.min(...anchors.map(a => Math.hypot(vertices[i] - a[0], vertices[i + 1] - a[1])));
    mobile[i / 2] = ease(distance / 9);
  }
  for (let pass = 0; pass < 32; pass++) {
    let fixed = 0;
    for (let j = 0; j < indices.length; j += 3) {
      const a = indices[j] * 2, b = indices[j + 1] * 2, c = indices[j + 2] * 2;
      const gap = area(vertices, a, b, c) * .12 - area(p, a, b, c);
      if (gap <= 0) continue;
      const gx = [p[b + 1] - p[c + 1], p[c + 1] - p[a + 1], p[a + 1] - p[b + 1]];
      const gy = [p[c] - p[b], p[a] - p[c], p[b] - p[a]];
      const indices2 = [a, b, c];
      const denom = indices2.reduce((sum, i, k) => sum + mobile[i / 2] * (gx[k] ** 2 + gy[k] ** 2), 0);
      if (denom < 1e-8) continue;
      const factor = gap / denom;
      indices2.forEach((i, k) => { p[i] += factor * mobile[i / 2] * gx[k]; p[i + 1] += factor * mobile[i / 2] * gy[k]; });
      fixed++;
    }
    if (!fixed) break;
  }
}

function contactSheet(layers: readonly ArmTorsoLayer[]): string {
  const w = 330, h = 276, cols = 4;
  const result = canvas(w * cols, h * Math.ceil(layers.length / cols) + 62), ctx = context(result);
  ctx.fillStyle = '#141a27'; ctx.fillRect(0, 0, result.width, result.height);
  ctx.fillStyle = '#e9e3fa'; ctx.font = '26px sans-serif'; ctx.fillText('白龙 · 上半身原画分层', 20, 38);
  layers.forEach((layer, i) => {
    const x = i % cols * w, y = Math.floor(i / cols) * h + 62;
    ctx.fillStyle = '#242e40'; ctx.fillRect(x + 4, y + 4, w - 8, h - 8);
    const scale = Math.min((w - 36) / layer.source.width, (h - 47) / layer.source.height);
    const sw = layer.source.width * scale, sh = layer.source.height * scale;
    ctx.drawImage(layer.source, x + (w - sw) / 2, y + 7 + (h - 42 - sh) / 2, sw, sh);
    ctx.font = '16px sans-serif'; ctx.fillStyle = '#e9e3fa'; ctx.fillText(layer.label, x + 14, y + h - 16);
  });
  return result.toDataURL('image/png');
}

const bindNames = {
  sleeve: ['Clavicle', 'UpperArm', 'Forearm', 'Sleeve0', 'Sleeve1', 'Sleeve2'],
  skin: ['Clavicle', 'UpperArm'], forearm: ['Forearm'], hand: ['Hand'],
  cuff: ['Forearm'], ornament: ['UpperArm'], underlap: ['UpperArm', 'Forearm'], plate: [], reference: [],
};

export async function createArmTorsoPreview(target: HTMLCanvasElement) {
  const art = await loadArmTorsoArt();
  const source = [art.referenceLayer, art.neutralLayer, art.plates.both.clean, art.plates.right.clean,
    art.plates.wrist.clean, ...art.hiddenLayers, ...art.cutouts];
  const parts = new Map(source.map(layer => [layer.id, mesh(layer)]));
  const renderer = createWhiteDragonPuppetRenderer(target, [...parts.values()].map(layer => layer.part),
    { canonicalWidth: art.width, canonicalHeight: art.height, stableEyeSampling: true });
  const part = (id: string): BoundPart => parts.get(id)!;
  const getLayout = (view: View) => {
    const result = fitDragon(view.width, view.height, art.width, art.height, true);
    if (!result || renderer.lost) throw new Error('ARM_TORSO_RENDER_UNAVAILABLE');
    return result;
  };
  function drawReference(view: View) {
    const layout = getLayout(view);
    renderer.draw([{ part: 'reference', positions: part('reference').positions }], { ...view, layout });
    return { layout };
  }
  function draw(id: ArmTorsoPoseId, view: View) {
    const layout = getLayout(view);
    const pose = sampleArmTorsoPose(id, armTorsoArt);
    const neutral = id === 'rest' || id === 'return';
    const crossing = Boolean(pose.nearSide);
    const wristOnly = id === 'wrist';
    const touched: ArmTorsoSide[] = crossing ? ['right', 'left'] : ['right'];
    const drawIds = [neutral ? 'reconstructed-neutral' : crossing ? 'base-both' : wristOnly ? 'base-wrist' : 'base-right'];
    if (!neutral) {
      for (const side of touched) {
        const order = wristOnly ? ['hand'] : ['underlap', 'skin', 'forearm', 'sleeve', 'ornament', 'cuff'];
        for (const role of order) if (parts.has(side + '-' + role)) drawIds.push(side + '-' + role);
      }
      if (!wristOnly) for (const side of touched) drawIds.push(side + '-hand');
    }
    const movingParts = [...art.cutouts, ...art.hiddenLayers].map(layer => part(layer.id));
    let minTriangleRatio = 1;
    for (const layer of movingParts) {
      const side = layer.side!, active = drawIds.includes(layer.id);
      const rig = armTorsoArt[side], arm = pose[side];
      layer.positions.set(layer.part.vertices);
      if (!active) continue;
      for (let i = 0; i < layer.positions.length; i += 2) {
        const position = deform([layer.part.vertices[i], layer.part.vertices[i + 1]], layer.kind, rig, arm);
        layer.positions[i] = position[0]; layer.positions[i + 1] = position[1];
      }
      if (layer.kind === 'sleeve' || layer.kind === 'underlap') {
        constrainFabric(layer, layer.kind === 'sleeve' ? Object.values(rig.sleeveAnchors) : [rig.shoulder, rig.elbow, rig.wrist]);
      }
      const { vertices, indices } = layer.part;
      for (let i = 0; i < indices.length; i += 3) {
        const [a, b, c] = [indices[i] * 2, indices[i + 1] * 2, indices[i + 2] * 2];
        minTriangleRatio = Math.min(minTriangleRatio, area(layer.positions, a, b, c) / area(vertices, a, b, c));
      }
    }
    renderer.draw(drawIds.map(name => ({ part: name, positions: part(name).positions })), { ...view, layout });
    const css = ([x, y]: Point): Point => [layout.left + x * layout.width / art.width, layout.top + y * layout.height / art.height];
    const bones = (['left', 'right'] as const).map(side => {
      const arm = pose[side], rig = armTorsoArt[side];
      return { side, shoulder: css(arm.root), elbow: css(arm.joint), wrist: css(arm.end),
        tip: css(placeArmTorsoPoint(rig.tip, rig.wrist, arm.end, arm.handRotation)),
        sleeveAnchors: Object.fromEntries(Object.entries(arm.sleeveAnchors).map(([key, a]) => [key, css(a.destination)])) };
    });
    const meshes = movingParts.filter(layer => neutral || drawIds.includes(layer.id)).map(layer => ({
      id: layer.id, positions: Array.from(layer.positions, (v, i) => i % 2
        ? layout.top + v * layout.height / art.height : layout.left + v * layout.width / art.width),
      indices: Array.from(layer.part.indices),
    }));
    const contacts = Object.entries(pose.contacts).map(([side, c]) => ({ side, from: css(c.palm), to: css(c.point) }));
    return { layout, debug: { bones, meshes, contacts, layers: drawIds.map(name => ({ id: name, kind: part(name).kind })) },
      metrics: { minTriangleRatio, hiddenBackingPixels: neutral ? 0 : crossing ? art.plates.both.restored
        : wristOnly ? art.plates.wrist.restored : art.plates.right.restored, nearSide: pose.nearSide } };
  }
  function exportArt() {
    const layers = [art.cleanPlateLayer, art.torsoLayer, ...art.hiddenLayers, ...art.cutouts, art.referenceLayer];
    const mapped = layers.map((layer, order) => {
      const { id, label, kind, rect: [x, y, width, height], source, generated, side, path } = layer;
      const visible = !generated && kind !== 'reference';
      return { id, label, x, y, width, height, visible, kind, order, path, generated: Boolean(generated), side,
        png: source.toDataURL('image/png') };
    });
    const manifest = { source: 'characters/white-dragon.png', sourceSize: [906, 1400], crop: [0, 21, 903, 1379],
      coordinateSystem: 'source pixels, image left/right, y down',
      layers: mapped.map(({ id, kind, side, order, generated, path, x, y, width, height }) => ({ id, kind,
        path: 'parts/' + id + '.png', sourceRect: [x, y, width, height], outline: path, z: order,
        originalVisiblePixels: !generated && kind !== 'reference',
        bones: side ? bindNames[kind].map(bone => side + bone) : [], deform: ['sleeve', 'skin', 'underlap'].includes(kind),
        anchors: side ? armTorsoArt[side].sleeveAnchors : null,
        occlusion: kind === 'underlap' ? 'behind original arm and sleeve' : kind === 'hand' ? 'above sleeves at cross-arm contacts' : 'ordered by pose',
        poses: armTorsoPoseCases.map(c => c.id),
      })),
      poseOrder: { foldedNear: 'left', foldedFar: 'right', contact: 'hands after both sleeves' },
    };
    const meshes = [...parts.values()].filter(layer => Boolean(layer.side)).map(layer => ({ id: layer.id,
      positions: Array.from(layer.part.vertices), uv: Array.from(layer.part.uv), indices: Array.from(layer.part.indices) }));
    return { width: art.width, height: art.height, layers: mapped, manifest, meshes,
      exploded: contactSheet([art.plates.both.clean, art.cleanPlateLayer, ...art.hiddenLayers, ...art.cutouts]) };
  }
  return { reference: art.reference, drawReference, draw, exportArt, dispose: () => renderer.dispose() };
}
