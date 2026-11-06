import { canvas, context } from './white-dragon-arm-torso-assets';
import { loadFullBodyArt, type FullBodyLayer } from './white-dragon-full-body-assets';
import { createFrontLegArt, frontLegSections } from './white-dragon-front-leg-art';
import { fullBodyLegs } from './white-dragon-full-body-poses';
import { frontLegCorrectionKeys, frontLegCorrectionStations, frontLegCorrectionWeight, frontLegFlexionDegrees,
  sampleFrontLegBend, transformFrontLegPoint } from './white-dragon-front-leg-shape';
import type { DragonJointPoint as Point } from './white-dragon-articulation';
import { createWhiteDragonPuppetRenderer, type DragonPuppetPart } from './white-dragon-puppet-renderer';
import { fitDragon } from './white-dragon-rig';

type View = { width: number; height: number; deviceScale?: number };
type Layer = { id: string; source: HTMLCanvasElement; rect: readonly [number, number, number, number] };
type Piece = { part: DragonPuppetPart; positions: Float32Array; paintedTriangles: number[] };
const length = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function loadGuide(): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const source = canvas(image.naturalWidth, image.naturalHeight);
      context(source).drawImage(image, 0, 0);
      resolve(source);
    };
    image.onerror = () => reject(new Error('FRONT_LEG_PAINT_GUIDE_UNAVAILABLE'));
    image.src = '/characters/white-dragon-v1a4/front-leg-hidden-guide.png';
  });
}

function grid(layer: Layer, kind?: 'skin' | 'fabric'): Piece {
  const [x, y, width, height] = layer.rect;
  const xs = kind === 'fabric' ? [x, 285, 307, 325, 343, 361, 379, 397, 415, 440, 465, 493, x + width] : [x, x + width];
  const ys = kind === 'fabric' ? [y, 642, 691, 729, 769, 813, 853, 892, 930, 976, 1023, 1090, y + height]
    : kind === 'skin' ? [...new Set([y, y + height, ...frontLegSections.map(row => row[0]),
      794, 825, 846, 853, 867, 894, 967, 1152, 1168, 1200])].sort((a, b) => a - b)
      : [y, y + height];
  const columns = kind === 'skin' ? 7 : xs.length;
  const vertices = new Float32Array(columns * ys.length * 2), uv = new Float32Array(vertices.length);
  const indices = new Uint16Array((columns - 1) * (ys.length - 1) * 6);
  const rgba = kind === 'skin' ? context(layer.source).getImageData(0, 0, width, height).data : null;
  let at = 0;
  for (let row = 0; row < ys.length; row++) {
    const sourceY = ys[row], iy = Math.round(sourceY - y);
    let left = 0, right = width;
    if (rgba) {
      const upper = Math.max(0, iy - 4), lower = Math.min(height - 1, iy + 4);
      left = width; right = 0;
      for (let ry = upper; ry <= lower; ry++) for (let px = 0; px < width; px++) {
        if (rgba[(ry * width + px) * 4 + 3] >= 8) { left = Math.min(left, px); right = Math.max(right, px + 1); }
      }
      if (left >= right) { left = 25; right = width - 25; }
      left = Math.max(0, left - 5); right = Math.min(width, right + 5);
    }
    for (let col = 0; col < columns; col++) {
      const i = row * columns + col;
      const sourceX = kind === 'skin' ? x + left + (right - left) * col / (columns - 1) : xs[col];
      vertices.set([sourceX, sourceY], i * 2);
      uv.set([(sourceX - x) / width, (sourceY - y) / height], i * 2);
      if (col + 1 < columns && row + 1 < ys.length) {
        indices.set([i, i + 1, i + columns, i + 1, i + columns + 1, i + columns], at);
        at += 6;
      }
    }
  }
  const paintedTriangles: number[] = [];
  if (rgba) for (let i = 0; i < indices.length; i += 3) {
    const ids = indices.subarray(i, i + 3);
    const u = ids.reduce((sum, id) => sum + uv[id * 2] / 3, 0);
    const v = ids.reduce((sum, id) => sum + uv[id * 2 + 1] / 3, 0);
    const alpha = (a: number, b: number) => rgba[(Math.min(height - 1, Math.floor(b * height)) * width
      + Math.min(width - 1, Math.floor(a * width))) * 4 + 3];
    if (alpha(u, v) >= 24 || ids.some(id => alpha(u * .24 + uv[id * 2] * .76, v * .24 + uv[id * 2 + 1] * .76) >= 24)) {
      paintedTriangles.push(...ids);
    }
  }
  return { part: { id: layer.id, source: layer.source, sourceWidth: width, sourceHeight: height, vertices, uv, indices },
    positions: vertices.slice(), paintedTriangles };
}

function pose(piece: Piece, transform: (point: Point) => Point): void {
  const { part: { vertices }, positions } = piece;
  for (let i = 0; i < vertices.length; i += 2) positions.set(transform([vertices[i], vertices[i + 1]]), i);
}

function metricsForSkin(skin: Piece) {
  const { part: { vertices: rest }, positions: moved, paintedTriangles } = skin;
  let minAreaRatio = Infinity, minStretch = Infinity, maxStretch = 0, flippedTriangles = 0;
  const edge = (v: Float32Array, a: number, b: number) => [v[b * 2] - v[a * 2], v[b * 2 + 1] - v[a * 2 + 1]];
  for (let i = 0; i < paintedTriangles.length; i += 3) {
    const [a, b, c] = paintedTriangles.slice(i, i + 3);
    const [x, y] = edge(rest, a, b), [z, w] = edge(rest, a, c);
    const [p, q] = edge(moved, a, b), [r, s] = edge(moved, a, c);
    const det = x * w - y * z;
    const ratio = (p * s - q * r) / det;
    const aa = (p * w - r * y) / det, ab = (r * x - p * z) / det;
    const ba = (q * w - s * y) / det, bb = (s * x - q * z) / det;
    const trace = aa ** 2 + ab ** 2 + ba ** 2 + bb ** 2;
    const spread = Math.sqrt(Math.max(0, trace * trace - 4 * ratio * ratio));
    minStretch = Math.min(minStretch, Math.sqrt(Math.max(0, (trace - spread) / 2)));
    maxStretch = Math.max(maxStretch, Math.sqrt((trace + spread) / 2));
    minAreaRatio = Math.min(minAreaRatio, ratio);
    if (ratio <= 0) flippedTriangles++;
  }
  return { minAreaRatio, minStretch, maxStretch, flippedTriangles, sampledTriangles: paintedTriangles.length / 3 };
}

function splitForeground(art: Awaited<ReturnType<typeof loadFullBodyArt>>, completed: ReturnType<typeof createFrontLegArt>) {
  const { width, height, reference, cutouts, ownership, activeBaseLayer } = art;
  const fixed = canvas(width, height), ctx = context(fixed);
  const source = context(reference).getImageData(0, 0, width, height);
  const base = context(activeBaseLayer.source).getImageData(0, 0, width, height).data;
  for (let index = 0; index < ownership.length; index++) {
    const item = cutouts[ownership[index] - 1], p = index * 4;
    if (item?.side === 'left' || item?.skirtRole === 'back') source.data.fill(0, p, p + 4);
    else if (!item) source.data.set(base.subarray(p, p + 4), p);
  }
  ctx.putImageData(source, 0, 0);
  ctx.drawImage(completed.skirtInk, completed.skin.rect[0], completed.skin.rect[1]);
  return { id: 'original-front-skirt-and-body', source: fixed, rect: [0, 0, width, height] as const };
}

function restOverlap(reference: HTMLCanvasElement): Layer {
  const rect = [232, 620, 334, 746] as const;
  const [x, y, width, height] = rect, source = canvas(width, height), ctx = context(source);
  ctx.drawImage(reference, x, y, width, height, 0, 0, width, height);
  // Fade the fixed patch into the untouched gown at its outer boundary.
  ctx.globalCompositeOperation = 'destination-in';
  for (const [right, bottom, extent] of [[width, 0, width], [0, height, height]]) {
    const fade = ctx.createLinearGradient(0, 0, right, bottom);
    fade.addColorStop(0, 'transparent'); fade.addColorStop(14 / extent, '#fff');
    fade.addColorStop(1 - 14 / extent, '#fff'); fade.addColorStop(1, 'transparent');
    ctx.fillStyle = fade; ctx.fillRect(0, 0, width, height);
  }
  return { id: 'local-rest-overlap', source, rect };
}

function rigidAttachment(anchor: Point, transform: (point: Point) => Point) {
  const origin = transform(anchor), next = transform([anchor[0] + 4, anchor[1]]);
  const angle = Math.atan2(next[1] - origin[1], next[0] - origin[0]);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return ([x, y]: Point): Point => [origin[0] + (x - anchor[0]) * cos - (y - anchor[1]) * sin,
    origin[1] + (x - anchor[0]) * sin + (y - anchor[1]) * cos];
}

function structureSheet(art: ReturnType<typeof createFrontLegArt>, details: readonly FullBodyLayer[]) {
  const output = canvas(870, 914), ctx = context(output);
  const color = '#f0eafa';
  ctx.fillStyle = '#171f2e'; ctx.fillRect(0, 0, output.width, output.height);
  ctx.fillStyle = color; ctx.font = '24px sans-serif'; ctx.fillText('Astra · 前腿连续补绘和归属', 22, 36);
  ctx.fillStyle = '#bfc9e2'; ctx.font = '15px sans-serif';
  ctx.fillText('仅用于结构诊断 · 原画比例和饰品 · 画面左前腿', 23, 63);
  const scale = .94, y0 = 104;
  const draw = (layer: Layer, x: number) => {
    const [lx, ly, w, h] = layer.rect;
    ctx.drawImage(layer.source, x + (lx - 298) * scale, y0 + (ly - 534) * scale, w * scale, h * scale);
  };
  const completed = art.skin;
  const panels = [
    { name: '原画可见像素', source: art.original },
    { name: '连续补绘 · 不显示裙片', source: completed.source },
    { name: '归属 · 蓝原画 / 金补绘', source: completed.source },
  ];
  panels.forEach(({ name, source }, index) => {
    const x = 23 + index * 280;
    ctx.fillStyle = '#232d41'; ctx.fillRect(x, 94, 261, 796);
    const gx = x + 52;
    draw({ ...completed, source }, gx);
    for (const layer of details) draw(layer, gx);
    if (index === 2) {
      for (const [mask, fill] of [[art.original, '#587af4'], [art.hidden, '#f8ba60']] as const) {
        const tint = canvas(mask.width, mask.height), target = context(tint);
        target.drawImage(mask, 0, 0); target.globalCompositeOperation = 'source-in';
        target.fillStyle = fill; target.fillRect(0, 0, tint.width, tint.height);
        ctx.globalAlpha = .55; draw({ ...completed, source: tint }, gx); ctx.globalAlpha = 1;
      }
      ctx.font = '13px sans-serif';
      for (const [label, py] of [['膝部接续', 853], ['踝口接续', 1168], ['原画鞋口', 1215]] as const) {
        const lineY = y0 + (py - 534) * scale;
        ctx.strokeStyle = '#e7dbf5a0'; ctx.beginPath(); ctx.moveTo(gx + 32, lineY); ctx.lineTo(x + 184, lineY); ctx.stroke();
        ctx.fillStyle = color; ctx.fillText(label, x + 187, lineY + 4);
      }
    }
    ctx.font = '17px sans-serif'; ctx.fillStyle = color; ctx.fillText(name, x + 14, 883);
  });
  return output.toDataURL('image/png');
}

export async function createFrontLegPreview(target: HTMLCanvasElement) {
  const [art, guide] = await Promise.all([loadFullBodyArt(), loadGuide()]);
  const completed = createFrontLegArt(art, guide);
  const get = (id: string) => {
    const layer = [...art.cutouts, ...art.hiddenLayers].find(part => part.id === id);
    if (!layer) throw new Error('FRONT_LEG_MISSING_LAYER: ' + id);
    return layer;
  };
  const thighLayer = get('left-thigh-ornament'), ankletLayer = get('left-anklet'), shoeLayer = get('left-shoe');
  const reference = grid(art.referenceLayer), neutral = grid(art.neutralLayer);
  const back = grid(get('skirt-back')), lining = grid(get('skirt-hidden-lining')), front = grid(splitForeground(art, completed), 'fabric');
  const skin = grid(completed.skin, 'skin'), thigh = grid(thighLayer), anklet = grid(ankletLayer), shoe = grid(shoeLayer);
  const rest = grid(restOverlap(art.neutralLayer.source));
  const parts = [reference, neutral, back, lining, skin, thigh, anklet, shoe, front, rest];
  const renderer = createWhiteDragonPuppetRenderer(target, parts.map(piece => piece.part),
    { canonicalWidth: art.width, canonicalHeight: art.height, stableEyeSampling: true });
  const drawPieces = (pieces: Piece[], view: View, restWeight = 0) => {
    const layout = fitDragon(view.width, view.height, art.width, art.height, true);
    if (!layout || renderer.lost) throw new Error('FRONT_LEG_RENDER_UNAVAILABLE');
    const placements = pieces.map(piece => ({ part: piece.part.id, positions: piece.positions, opacity: 1 }));
    if (restWeight > 0) placements.push({ part: rest.part.id, positions: rest.positions, opacity: restWeight });
    renderer.draw(placements, { ...view, layout });
    return { layout };
  };
  const rig = fullBodyLegs.left;
  function draw(amount: number, view: View, { diagnostic = false } = {}) {
    const leg = sampleFrontLegBend(amount).legs.left;
    const deform = (point: Point) => transformFrontLegPoint(point, leg);
    const rigidShoe = (point: Point) => transformFrontLegPoint(point, leg, 'shoe');
    pose(skin, deform);
    pose(thigh, rigidAttachment([345, 745], deform));
    pose(anklet, rigidAttachment([393, 1125], deform));
    pose(shoe, rigidShoe);
    const shift = Math.max(-4, Math.min(4, (leg.joint[0] - rig.knee[0]) * .043));
    pose(front, ([x, y]) => {
      const u = Math.max(0, 1 - Math.abs(x - 365) / 100), v = Math.max(0, 1 - Math.abs(y - 852) / 192);
      const weight = u * u * (3 - 2 * u) * v * v * (3 - 2 * v);
      return [x + shift * weight, y - Math.abs(shift) * .35 * weight];
    });
    const legPieces = [skin, thigh, anklet, shoe];
    const pieces = diagnostic ? legPieces : amount === 0 ? [neutral] : [back, lining, ...legPieces, front];
    // The original opening and the newly exposed skin overlap for only the
    // first 5.5 source pixels of knee travel. Release the reference locally
    // so beginning/ending the move does not swap the entire slit at once.
    const movement = Math.min(1, length(leg.joint, rig.knee) / 5.5);
    const restWeight = diagnostic || amount === 0 ? 0 : 1 - movement * movement * (3 - 2 * movement);
    const { layout } = drawPieces(pieces, view, restWeight);
    const shoeTip = [411, 1347] as const;
    const knee = (left: number, right: number) => length(deform([left, rig.knee[1]]), deform([right, rig.knee[1]]));
    return { layout, metrics: { ...metricsForSkin(skin), kneeWidthPx: knee(344, 403),
      maxSeamGapPx: Math.max(...[380, 395, 410].map(x => length(deform([x, 1202]), rigidShoe([x, 1202])))),
      shoeRigidErrorPx: Math.abs(length(rigidShoe(rig.ankle), rigidShoe(shoeTip)) - length(rig.ankle, shoeTip)),
      signedKneeDegrees: frontLegFlexionDegrees(leg), correctionWeight: frontLegCorrectionWeight(leg),
      skirtShiftPx: Math.abs(shift), restOverlapWeight: restWeight,
      kneeTarget: leg.joint, ankleTarget: leg.ankleTarget, reached: leg.reached } };
  }
  function exportStructure() {
    const details = [thighLayer, ankletLayer, shoeLayer];
    const editable = [
      { ...completed.skin, id: 'hidden-continuation', label: '隐藏结构 · 同侧肤色与线条', source: completed.hidden },
      { ...completed.skin, id: 'original-skin', label: '原画可见皮肤', source: completed.original },
      { ...completed.skin, id: 'hem-shadow-correction', label: '原开衩投影修正 · 局部柔化', source: completed.shadowCorrection },
      ...details,
    ].map(({ id, label, source, rect }) => ({ id, label, rect, png: source.toDataURL('image/png') }));
    return { image: structureSheet(completed, details), metrics: { ...completed.stats, outline: completed.contour,
      sections: frontLegSections, correctionKeys: frontLegCorrectionKeys, correctionStations: frontLegCorrectionStations,
      correctionSpace: 'Post-skin projected source pixels, station from rest knee along hip to ankle; offset in posed lateral normal' }, editable };
  }
  return { drawReference: (view: View) => drawPieces([reference], view), draw, exportStructure, dispose: () => renderer.dispose() };
}
