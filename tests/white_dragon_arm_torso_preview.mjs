/** Isolated static QA. --prepare inspects sources. --render runs one SwiftShader context. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from '../apps/desktop/node_modules/typescript/lib/typescript.js';

const script = fileURLToPath(import.meta.url);
const root = resolve(dirname(script), '..');
const desktop = join(root, 'apps/desktop');
const sourceRoot = join(desktop, 'src/renderer/src');
const publicRoot = join(desktop, 'src/renderer/public');
const [mode = '--prepare', revision, ...extra] = process.argv.slice(2);
if (!['--prepare', '--render'].includes(mode) || extra.length || (revision !== undefined && !['--fringe-repair', '--full-body'].includes(revision))) {
  throw Error('Use --prepare or --render, optionally --fringe-repair or --full-body');
}
const fullBody = revision === '--full-body';
const runtime = join(root, '.runtime');
const output = revision === '--fringe-repair' ? join(runtime, 'agg-v1a2-fringe')
  : join(root, 'docs', fullBody ? 'white-dragon-full-body-v1a4' : 'white-dragon-arm-torso-v1a');
const lock = join(runtime, 'astra-visual-qa.lock');

const digest = value => createHash('sha256').update(value).digest('hex');
const hashes = {};
async function readSource(file) {
  const bytes = await readFile(file);
  hashes[relative(root, file)] = digest(bytes);
  return bytes;
}
await readSource(script);
const mainSource = (await readSource(join(desktop, 'src/main/index.ts'))).toString();
const petSize = mainSource.match(/\bconst petWindowSize\s*=\s*\{\s*width:\s*(\d+),\s*height:\s*(\d+)\s*\}/);
if (!petSize) throw Error('Unable to read the production pet window size');
const config = {
  width: Number(petSize[1]), height: Number(petSize[2]), deviceScale: 2, fullBody,
  poses: fullBody ? [
    ['F0', '原始自然站立'], ['F1', '双腿自然微弯'], ['F2', '左腿轻微前伸'], ['F3', '右腿轻微前伸'],
    ['F4', '左膝弯曲'], ['F5', '右膝弯曲'], ['F6', '双腿前后交错'], ['F7', '双腿同时弯曲'],
    ['F8', '空中收腿'], ['F9', '落地缓冲'], ['F10', '原始姿态恢复'],
  ] : [
    ['rest', '原画自然垂臂'], ['raise30', '单侧抬臂 30°'], ['raise45', '单侧抬臂 45°'],
    ['raise60', '单侧抬臂 60°'], ['bend', '自然弯肘'], ['fold', '双臂抱胸'],
    ['fold-hold', '抱臂保持'], ['return', '恢复原姿'],
  ],
};
const assetRoutes = [
  '/characters/white-dragon.png',
  fullBody ? '/characters/white-dragon-v1a4/lower-underpaint.png' : '/characters/white-dragon-v1a/underpaint.png',
];
const images = await Promise.all(assetRoutes.map(async route => [route, ['image/png', await readSource(join(publicRoot, route))]]));
const modules = new Map();
async function collectModule(file) {
  const route = '/modules/' + relative(sourceRoot, file);
  if (modules.has(route)) return route;
  modules.set(route, '');
  const result = ts.transpileModule((await readSource(file)).toString(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }, reportDiagnostics: true,
  });
  const errors = result.diagnostics.filter(item => item.category === ts.DiagnosticCategory.Error);
  if (errors.length) throw Error(ts.formatDiagnostics(errors, {
    getCurrentDirectory: () => root, getCanonicalFileName: name => name, getNewLine: () => '\n',
  }));
  let code = result.outputText;
  for (const match of code.matchAll(/\b(?:from\s*|import\s*)(['"])([^'"\n]+)\1/g)) {
    const id = match[2];
    const base = id.startsWith('@/') ? join(sourceRoot, id.slice(2)) : resolve(dirname(file), id);
    if (!(id.startsWith('.') || id.startsWith('@/')) || !base.startsWith(sourceRoot + '/')) {
      throw Error(`Unsupported preview import ${id} in ${file}`);
    }
    const candidates = base.endsWith('.ts') ? [base] : [base + '.ts', join(base, 'index.ts')];
    let dependency;
    for (const candidate of candidates) {
      if (await stat(candidate).then(info => info.isFile(), () => false)) {
        dependency = candidate;
        break;
      }
    }
    if (!dependency) throw Error(`Missing preview dependency ${base}`);
    code = code.replace(match[0], match[0].replace(id, await collectModule(dependency)));
  }
  modules.set(route, code);
  return route;
}
const entry = await collectModule(join(sourceRoot, `utils/white-dragon-${fullBody ? 'full-body' : 'arm-torso'}-preview.ts`));
if (mode === '--prepare') {
  console.log(JSON.stringify({ mode: 'prepare', modules: modules.size, ...config, hashes, gpuStarted: false }, null, 2));
  process.exit(0);
}

async function sceneMain(createPreview, config) {
  const { width, height, deviceScale, poses, fullBody } = config;
  const view = { width, height, deviceScale };
  const backingWidth = width * deviceScale, backingHeight = height * deviceScale;
  const artwork = document.createElement('canvas');
  document.documentElement.style.overflow = 'hidden';
  document.body.style.margin = '0';
  artwork.style.display = 'block';
  artwork.style.width = `${width}px`;
  artwork.style.height = `${height}px`;
  document.body.append(artwork);
  artwork.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    window.qaFailure = 'WEBGL_CONTEXT_LOST';
  });
  const contexts = new Set();
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...options) {
    const context = getContext.call(this, type, ...options);
    if (context && ['webgl2', 'webgl', 'experimental-webgl'].includes(type)) contexts.add(context);
    return context;
  };
  const preview = await createPreview(artwork);
  const gl = artwork.getContext('webgl2');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const glRenderer = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
  if (!/SwiftShader/i.test(glRenderer || '')) throw Error('SwiftShader renderer required, found ' + glRenderer);

  function surface(w, h, reads = false) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: reads }) };
  }
  const snapshot = surface(backingWidth, backingHeight, true);
  const png = surface => surface.canvas.toDataURL('image/png');
  function copyFrame() {
    if (artwork.width !== backingWidth || artwork.height !== backingHeight) throw Error('Unexpected backing size');
    if (contexts.size !== 1) throw Error('Expected one WebGL context');
    const error = gl.getError();
    if (error || gl.isContextLost()) throw Error('WebGL draw failed: ' + error);
    snapshot.ctx.clearRect(0, 0, backingWidth, backingHeight);
    snapshot.ctx.drawImage(artwork, 0, 0);
    return snapshot.ctx.getImageData(0, 0, backingWidth, backingHeight).data;
  }

  const referenceDraw = preview.drawReference(view);
  const { layout } = referenceDraw;
  const reference = copyFrame();
  const referenceImage = png(snapshot);
  const original = surface(backingWidth, backingHeight);
  original.ctx.drawImage(snapshot.canvas, 0, 0);
  let referenceVisiblePixels = 0;
  for (let i = 3; i < reference.length; i += 4) referenceVisiblePixels += Number(reference[i] >= 32);
  if (!referenceVisiblePixels) throw Error('Original reference rendered empty');

  const crop = { x: 0, y: Math.floor((layout.top + layout.height * (fullBody ? .39 : .05)) * deviceScale), width: backingWidth };
  crop.height = Math.ceil((layout.top + layout.height * (fullBody ? 1.02 : .83)) * deviceScale) - crop.y;
  const protectedRegions = {
    faceCore: [.355, .09, .535, .176],
    ...(fullBody ? { upperArtwork: [0, 0, 1, .39], legAndShoes: [.25, .44, .63, 1] } : { lowerArtwork: [0, .83, 1, 1] }),
  };
  const regionBounds = Object.fromEntries(Object.entries(protectedRegions).map(([name, [x0, y0, x1, y1]]) => [name, [
    Math.ceil((layout.left + layout.width * x0) * deviceScale), Math.ceil((layout.top + layout.height * y0) * deviceScale),
    Math.floor((layout.left + layout.width * x1) * deviceScale), Math.floor((layout.top + layout.height * y1) * deviceScale),
  ]]));
  const regions = Object.entries(regionBounds);

  function difference(current) {
    const heat = surface(backingWidth, backingHeight);
    const pixels = heat.ctx.createImageData(backingWidth, backingHeight);
    let changedPixels = 0, visibleDeltaPixels = 0, maxChannelDelta = 0, addedAlphaPixels = 0, removedAlphaPixels = 0;
    let left = backingWidth, top = backingHeight, right = -1, bottom = -1;
    const changedByRegion = Object.fromEntries(Object.keys(regionBounds).map(name => [name, 0]));
    for (let y = 0; y < backingHeight; y++) for (let x = 0; x < backingWidth; x++) {
      const i = (y * backingWidth + x) * 4;
      const refAlpha = reference[i + 3], poseAlpha = current[i + 3];
      const alpha = poseAlpha - refAlpha;
      let exact = Math.abs(alpha), visible = Math.abs(alpha);
      for (let ch = 0; ch < 3; ch++) {
        exact = Math.max(exact, Math.abs(current[i + ch] - reference[i + ch]));
        visible = Math.max(visible, Math.abs(current[i + ch] * poseAlpha - reference[i + ch] * refAlpha) / 255);
      }
      pixels.data[i + 3] = 255;
      if (!exact) continue;
      changedPixels++;
      maxChannelDelta = Math.max(maxChannelDelta, exact);
      for (const [name, [x0, y0, x1, y1]] of regions) {
        if (x >= x0 && x < x1 && y >= y0 && y < y1) changedByRegion[name]++;
      }
      if (visible >= 12) {
        visibleDeltaPixels++;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
      if (alpha > 16) addedAlphaPixels++;
      if (alpha < -16) removedAlphaPixels++;
      const light = Math.min(255, Math.round(visible * 3));
      if (alpha > 16) {
        pixels.data[i + 1] = light;
        pixels.data[i + 2] = light;
      } else if (alpha < -16) {
        pixels.data[i] = light;
        pixels.data[i + 2] = light;
      } else {
        pixels.data[i] = light;
        pixels.data[i + 1] = light * .77;
      }
    }
    heat.ctx.putImageData(pixels, 0, 0);
    return { image: png(heat), canvas: heat.canvas, metrics: { changedPixels, visibleDeltaPixels, maxChannelDelta, addedAlphaPixels,
      removedAlphaPixels, changedByRegion,
      visibleDeltaBoundsCss: right < 0 ? null : [left, top, right + 1, bottom + 1].map(value => value / deviceScale),
    } };
  }

  function clearIslands(current) {
    const size = backingWidth * backingHeight;
    const visited = new Uint8Array(size);
    const queue = new Uint32Array(size);
    const islands = [];
    for (let start = 0; start < size; start++) {
      if (visited[start] || current[start * 4 + 3] > 16) continue;
      let length = 1, border = false, newClearPixels = 0;
      let left = backingWidth, top = backingHeight, right = -1, bottom = -1;
      queue[0] = start;
      visited[start] = 1;
      for (let i = 0; i < length; i++) {
        const index = queue[i];
        const x = index % backingWidth, y = Math.floor(index / backingWidth);
        if (!x || x === backingWidth - 1 || !y || y === backingHeight - 1) border = true;
        if (reference[index * 4 + 3] >= 224) {
          newClearPixels++;
          left = Math.min(left, x);
          top = Math.min(top, y);
          right = Math.max(right, x);
          bottom = Math.max(bottom, y);
        }
        for (let ny = Math.max(0, y - 1); ny <= Math.min(backingHeight - 1, y + 1); ny++) {
          for (let nx = Math.max(0, x - 1); nx <= Math.min(backingWidth - 1, x + 1); nx++) {
            const next = ny * backingWidth + nx;
            if (visited[next] || current[next * 4 + 3] > 16) continue;
            visited[next] = 1;
            queue[length++] = next;
          }
        }
      }
      if (!border && newClearPixels) islands.push({ clearPixels: length, newClearPixels,
        newClearBoundsCss: [left, top, right + 1, bottom + 1].map(value => value / deviceScale) });
    }
    return { count: islands.length, largest: islands.sort((a, b) => b.newClearPixels - a.newClearPixels).slice(0, 12) };
  }

  function enlarged() {
    const result = surface(crop.width * 2, crop.height * 2);
    result.ctx.imageSmoothingEnabled = false;
    result.ctx.drawImage(snapshot.canvas, crop.x, crop.y, crop.width, crop.height, 0, 0, result.canvas.width, result.canvas.height);
    return result;
  }
  function legDifference(image) {
    const { canvas, ctx } = surface(crop.width, crop.height);
    ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
    return png({ canvas });
  }
  function point(ctx, [x, y], color, radius = 2) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#141827';
    ctx.lineWidth = .65;
    ctx.stroke();
  }
  function polyline(ctx, points, color, lineWidth) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const next of points.slice(1)) ctx.lineTo(...next);
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  function debugImage(debug, mode) {
    const result = enlarged();
    const { ctx, canvas } = result;
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#192234';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#14192970';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(-crop.x * 2, -crop.y * 2);
    ctx.scale(deviceScale * 2, deviceScale * 2);
    for (const mesh of mode === 'bones' ? [] : debug.meshes) {
      const { positions, indices, weights } = mesh;
      if (mode === 'weights' && !weights) continue;
      if (mode === 'weights') {
        for (let i = 0; i < indices.length; i += 3) {
          const joints = indices.slice(i, i + 3);
          const weight = joints.reduce((sum, n) => sum + weights[n] / 3, 0);
          ctx.beginPath();
          ctx.moveTo(positions[joints[0] * 2], positions[joints[0] * 2 + 1]);
          for (const n of joints.slice(1)) ctx.lineTo(positions[n * 2], positions[n * 2 + 1]);
          ctx.closePath();
          ctx.fillStyle = `hsla(${245 - 208 * weight},78%,65%,.48)`;
          ctx.fill();
        }
        continue;
      }
      ctx.beginPath();
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2;
        ctx.moveTo(positions[a], positions[a + 1]);
        ctx.lineTo(positions[b], positions[b + 1]);
        ctx.lineTo(positions[c], positions[c + 1]);
        ctx.closePath();
      }
      ctx.lineWidth = .38;
      ctx.strokeStyle = /sleeve/.test(mesh.id) ? '#a494ee9b' : '#78e0a78c';
      ctx.stroke();
    }
    for (const bone of mode === 'mesh' || mode === 'weights' ? [] : debug.bones) {
      const chain = bone.chain ?? [bone.shoulder, bone.elbow, bone.wrist, bone.tip];
      const color = bone.side === 'left' ? '#70d9ff' : '#ffa484';
      polyline(ctx, chain, '#141827', 2.55);
      polyline(ctx, chain, color, 1.3);
      for (const joint of chain) point(ctx, joint, color);
      for (const anchor of Object.values(bone.sleeveAnchors ?? {})) point(ctx, anchor, '#dfb2ff', 1.7);
      if (bone.target) point(ctx, bone.target, '#f9e278', 3.4);
      if (bone.heel) point(ctx, bone.heel, '#dfb2ff');
      if (bone.ball) point(ctx, bone.ball, '#99efca');
    }
    for (const contact of mode === 'mesh' ? [] : debug.contacts ?? []) {
      polyline(ctx, [contact.from, contact.to], '#ffe789', 1.3);
      point(ctx, contact.to, '#ffe789');
    }
    ctx.restore();
    ctx.fillStyle = '#141827';
    ctx.fillRect(0, canvas.height - 34, canvas.width, 34);
    ctx.font = '22px sans-serif';
    ctx.fillStyle = '#e4ebfa';
    const labels = {
      bones: fullBody ? 'L/R bones  ·  lilac heel  ·  green ball  ·  yellow IK target/contact' : 'L/R bones  ·  lilac sleeve anchors  ·  yellow contact',
      mesh: fullBody ? 'Leg and slit mesh · triangles sampled at painted coverage' : 'Green arm mesh  ·  lilac sleeve mesh',
      debug: fullBody ? 'L/R bones · ankle targets · shoe contacts · mesh' : 'L/R bones  ·  green mesh  ·  lilac sleeve mesh/anchors  ·  yellow contact',
      weights: 'Purple thigh  ·  teal calf  ·  gold shoe',
    };
    ctx.fillText(labels[mode], 15, canvas.height - 8);
    return png(result);
  }

  function board(tileWidth, tileHeight, columns, rows, title, caption) {
    const margin = 15, top = 79, labelHeight = 25;
    const sheet = surface((tileWidth + margin) * columns + margin, top + (tileHeight + labelHeight + margin) * rows);
    sheet.ctx.fillStyle = '#151d2c';
    sheet.ctx.fillRect(0, 0, sheet.canvas.width, sheet.canvas.height);
    sheet.ctx.fillStyle = '#f0edf8';
    sheet.ctx.font = '22px "Noto Sans CJK SC", sans-serif';
    sheet.ctx.fillText(title, 16, 34);
    sheet.ctx.fillStyle = '#bbc4dc';
    sheet.ctx.font = '13px "Noto Sans CJK SC", sans-serif';
    sheet.ctx.fillText(caption, 17, 58);
    function tile(index, label, draw) {
      const x = margin + (index % columns) * (tileWidth + margin);
      const y = top + Math.floor(index / columns) * (tileHeight + labelHeight + margin);
      sheet.ctx.fillStyle = '#242d40';
      sheet.ctx.fillRect(x, y + labelHeight, tileWidth, tileHeight);
      draw(sheet.ctx, x, y + labelHeight);
      sheet.ctx.fillStyle = '#e4e8f5';
      sheet.ctx.font = '14px "Noto Sans CJK SC", sans-serif';
      sheet.ctx.fillText(label, x + 6, y + 17);
    }
    return { ...sheet, tile };
  }
  const rows = Math.ceil(poses.length / 4);
  const sheet = board(width, height, 4, rows, `Astra  /  ${fullBody ? 'AGG-V1A.4 全身静态' : 'AGG-V1A.2 静态姿态'}`,
    '桌宠原尺寸   ·   ' + width + ' × ' + height + ' CSS px   ·   SwiftShader');
  const detail = {
    x: Math.floor((layout.left + layout.width * (fullBody ? .22 : .24)) * deviceScale),
    y: Math.floor((layout.top + layout.height * (fullBody ? .42 : .17)) * deviceScale),
    width: Math.ceil(layout.width * (fullBody ? .55 : .70) * deviceScale),
    height: Math.ceil(layout.height * (fullBody ? .58 : .33) * deviceScale),
  };
  const detailSheet = board(detail.width, detail.height, 4, rows, fullBody ? 'Astra  /  裙开衩、膝、踝与鞋' : 'Astra  /  肩、腋下与肘部',
    '桌宠尺寸的 200%   ·   各姿态使用相同区域');
  function neutralOverlay() {
    const result = board(width, height, 3, 1, 'Astra  /  原画静止对照',
      '同一个 WebGL2 渲染器、相同裁切和布局   ·   三栏以桌宠尺寸显示');
    const overlay = surface(backingWidth, backingHeight);
    overlay.ctx.globalAlpha = .5;
    overlay.ctx.drawImage(original.canvas, 0, 0);
    overlay.ctx.globalCompositeOperation = 'lighter';
    overlay.ctx.drawImage(snapshot.canvas, 0, 0);
    for (const [i, [label, source]] of [
      ['原画', original], [fullBody ? 'F0 重组结果' : 'P0 重组结果', snapshot], ['原画 50% + 重组 50%', overlay],
    ].entries()) result.tile(i, label, (ctx, x, y) => ctx.drawImage(source.canvas, x, y, width, height));
    return png(result);
  }
  function alphaImage(rgba) {
    const result = surface(backingWidth, backingHeight);
    const alpha = result.ctx.createImageData(backingWidth, backingHeight);
    for (let i = 0; i < rgba.length; i += 4) {
      alpha.data[i] = alpha.data[i + 1] = alpha.data[i + 2] = rgba[i + 3];
      alpha.data[i + 3] = 255;
    }
    result.ctx.putImageData(alpha, 0, 0);
    return png(result);
  }
  function orderImage(layers, title) {
    const tileTop = 89, listX = width + 36, rowHeight = 25;
    const result = surface(listX + 576, tileTop + Math.max(height, layers.length * rowHeight) + 16);
    const { ctx, canvas } = result;
    ctx.fillStyle = '#151d2c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#f0edf8';
    ctx.font = '22px "Noto Sans CJK SC", sans-serif';
    ctx.fillText(title + '   /   图层顺序', 16, 33);
    ctx.fillStyle = '#bbc4dc';
    ctx.font = '14px "Noto Sans CJK SC", sans-serif';
    ctx.fillText('按实际渲染提交顺序编号   ·   先绘制的图层在后，后绘制的图层在前', 17, 59);
    ctx.fillStyle = '#242d40';
    ctx.fillRect(15, tileTop, width, height);
    ctx.drawImage(snapshot.canvas, 15, tileTop, width, height);
    const palette = ['#a7baf5', '#a8dbbe', '#ead39a', '#d3abec', '#efa996', '#82cddd'];
    const kinds = [...new Set(layers.map(layer => layer.kind))];
    for (const [i, layer] of layers.entries()) {
      const y = tileTop + i * rowHeight;
      ctx.fillStyle = i % 2 ? '#1e293d' : '#242f45';
      ctx.fillRect(listX, y, 554, rowHeight - 1);
      ctx.fillStyle = palette[kinds.indexOf(layer.kind) % palette.length];
      ctx.fillRect(listX, y, 4, rowHeight - 1);
      ctx.font = '14px monospace';
      ctx.fillText(String(i + 1).padStart(2, '0') + '  ' + layer.kind, listX + 13, y + 17, 155);
      ctx.fillStyle = '#e4e8f5';
      ctx.fillText(layer.id, listX + 187, y + 17, 351);
    }
    return png(result);
  }
  let frameIndex = 0;
  let neutralImage;
  let restBones;
  let restMeshes;
  function meshAreas(mesh) {
    const { positions, indices } = mesh;
    const areas = [];
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2;
      const area = (positions[b] - positions[a]) * (positions[c + 1] - positions[a + 1]) -
        (positions[b + 1] - positions[a + 1]) * (positions[c] - positions[a]);
      if (!Number.isFinite(area)) throw Error('Invalid mesh geometry for ' + mesh.id);
      areas.push(area);
    }
    return areas;
  }
  function meshMetrics(mesh) {
    const areas = meshAreas(mesh);
    const rest = restMeshes.get(mesh.id);
    if (!rest || rest.length !== areas.length) return { id: mesh.id, triangles: areas.length };
    let flipped = 0, collapsed = 0, minAreaRatio = Infinity;
    for (let i = 0; i < areas.length; i++) {
      if (Math.abs(rest[i]) < 1e-5) continue;
      const ratio = areas[i] / rest[i];
      if (ratio < -.00001) flipped++;
      if (Math.abs(ratio) < .05) collapsed++;
      minAreaRatio = Math.min(minAreaRatio, ratio);
    }
    return { id: mesh.id, triangles: areas.length, flipped, collapsed,
      minAreaRatio: Number.isFinite(minAreaRatio) ? minAreaRatio : null };
  }
  function capture(id) {
    const [expected, label] = poses[frameIndex];
    if (id !== expected) throw Error('Static poses must be captured in their declared order');
    const result = preview.draw(id, view);
    if (JSON.stringify(result.layout) !== JSON.stringify(layout)) throw Error(id + ': layout differs from original');
    const rgba = copyFrame();
    const { image: differenceImage, canvas: differenceCanvas, metrics } = difference(rgba);
    const debug = result.debug;
    if (debug.bones.length !== 2 || !debug.meshes.length) throw Error(id + ': missing limb debug geometry');
    if (!debug.layers?.length) throw Error(id + ': missing draw-order debug');
    if (!restBones) {
      restBones = structuredClone(debug.bones);
      restMeshes = new Map(debug.meshes.map(mesh => [mesh.id, meshAreas(mesh)]));
    }
    const measuredBones = fullBody ? debug.bones : debug.bones.map(bone => {
      const rest = restBones.find(item => item.side === bone.side);
      if (!rest) throw Error(id + ': missing reference bone ' + bone.side);
      const heading = ({ shoulder, elbow }) => Math.atan2(elbow[1] - shoulder[1], elbow[0] - shoulder[0]);
      const turn = heading(bone) - heading(rest);
      const upperArmDeltaDegrees = Math.atan2(Math.sin(turn), Math.cos(turn)) * 180 / Math.PI;
      const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      return { ...bone, upperArmDeltaDegrees, elbowMoveCss: distance(bone.elbow, rest.elbow),
        wristMoveCss: distance(bone.wrist, rest.wrist), tipMoveCss: distance(bone.tip, rest.tip) };
    });
    const title = (fullBody ? id : 'P' + frameIndex) + '  /  ' + label;
    sheet.tile(frameIndex, title, (ctx, x, y) => ctx.drawImage(snapshot.canvas, x, y, width, height));
    detailSheet.tile(frameIndex, title, (ctx, x, y) => ctx.drawImage(snapshot.canvas, detail.x, detail.y,
      detail.width, detail.height, x, y, detail.width, detail.height));
    if (frameIndex === 0) neutralImage = neutralOverlay();
    frameIndex++;
    return { images: { actual: png(snapshot), '200pct': png(enlarged()), bones: debugImage(debug, 'bones'),
      mesh: debugImage(debug, 'mesh'), debug: debugImage(debug, 'debug'), alpha: alphaImage(rgba),
      order: orderImage(debug.layers, title), difference: differenceImage,
      ...(fullBody ? { weights: debugImage(debug, 'weights'), 'leg-difference': legDifference(differenceCanvas) } : {}) },
      metrics: { ...metrics, clearIslands: clearIslands(rgba), compositor: result.metrics, bones: measuredBones,
        meshes: debug.meshes.map(meshMetrics), layers: debug.layers, contacts: debug.contacts ?? [] } };
  }

  function upperStudy() {
    const boardWidth = 418, boardHeight = 340;
    const result = board(boardWidth, boardHeight, 2, 1, 'Astra / A.3 连续上半身局部试验', '原画肩、上臂和胸侧连接保持原样 · 右腕局部变形');
    const region = { x: Math.floor((layout.left + layout.width * .4) * deviceScale),
      y: Math.floor((layout.top + layout.height * .15) * deviceScale),
      width: Math.floor(layout.width * .60 * deviceScale), height: Math.floor(layout.height * .40 * deviceScale) };
    function tile(i, label, source) {
      result.tile(i, label, (ctx, x, y) => ctx.drawImage(source.canvas, region.x, region.y,
        region.width, region.height, x, y, boardWidth, boardHeight));
    }
    tile(0, '原画', original);
    const { degrees, minAreaRatio } = preview.drawUpper(view);
    const { metrics } = difference(copyFrame());
    tile(1, 'A.3 / 右腕 ' + degrees + '°', snapshot);
    return { image: png(result), metrics: { ...metrics, degrees, minAreaRatio } };
  }
  window.qa = {
    capture, referenceImage, sheet: () => png(sheet), detailSheet: () => png(detailSheet),
    neutralOverlay: () => neutralImage, dispose: () => preview.dispose(),
    exportArt: () => preview.exportArt?.() ?? null,
    ...(fullBody ? { upperStudy } : {}),
    metadata: { ...view, layout, glRenderer, webGLContexts: contexts.size, backingWidth, backingHeight, referenceVisiblePixels,
      comparison: { method: 'Raw original and static pose drawn on the same WebGL2 renderer, then compared as RGBA.',
        visibleDeltaThreshold: 12, alphaThreshold: 16, regionsBackingPx: regionBounds,
        clearIslands: 'Pose regions with alpha ≤16 disconnected from the frame boundary, containing pixels with reference alpha ≥224.',
        heatmap: { cyan: 'alpha added', magenta: 'alpha removed', amber: 'remaining color/alpha difference' } },
      crop: { ...crop, zoomFromBacking: 2 }, detailBackingPx: detail,
    },
  };
}

function labDocument(config, hasExplosion) {
  const fullBody = config.fullBody;
  const name = fullBody ? 'Full Body Rig Lab' : 'Upper Body Rig Lab';
  const poseLabel = (id, index) => fullBody ? id : 'P' + index;
  const firstPose = config.poses[0][0];
  const labels = [
    ['actual', '桌宠原尺寸'], ['200pct', '200% 放大'], ['bones', '骨骼'], ['mesh', '网格'],
    ['debug', '骨骼和网格'], ['alpha', 'Alpha 遮罩'], ['order', '图层顺序'], ['difference', '原画差异'],
    ...(fullBody ? [['weights', '下肢权重'], ['leg-difference', '腿、鞋和裙边差异']] : []),
  ];
  const options = items => items.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Astra · ${name}</title>
<style>
  :root { color-scheme: dark; background: #151d2c; color: #edf1f9; font: 16px/1.5 system-ui, sans-serif; }
  * { box-sizing: border-box; }
  body { margin: auto; padding: 24px; max-width: 1260px; }
  h1 { margin: 0; font-size: clamp(22px, 4vw, 31px); }
  p { color: #bdc8dd; margin: 8px 0 16px; }
  .controls, nav { display: flex; gap: 14px; flex-wrap: wrap; margin-bottom: 16px; align-items: center; }
  label { display: flex; align-items: center; gap: 8px; }
  select, .stage { border: 1px solid #50627f; border-radius: 5px; background: #242d40; color: inherit; }
  select { font: inherit; padding: 6px 10px; }
  a { color: #b7d2ff; }
  .stage { overflow: auto; padding: 10px; min-height: 150px; }
  .stage.light { background: #aab1be; }
  .stage img { display: block; width: ${config.width}px; }
  .stage img[data-view="200pct"], .stage img[data-view="bones"],
  .stage img[data-view="mesh"], .stage img[data-view="debug"], .stage img[data-view="weights"] { width: ${config.width * 2}px; }
  .stage img[data-view="order"] { width: auto; }
  .legend { font-size: 14px; margin-top: 12px; }
</style>
</head>
<body>
<header><h1>Astra · ${name}</h1>
<p>${fullBody ? 'AGG-V1A.4 · 白龙全身结构 · F0–F10 静态评审' : 'AGG-V1A.2 · 白龙上半身结构 · P0–P7 静态评审'}</p></header>
<nav aria-label="评审文件">
  <a href="neutral-overlay.png">原画静止叠加</a>
  ${hasExplosion ? '<a href="layer-explosion.png">分层爆炸图</a>' : ''}
  ${fullBody ? '<a href="upper-a3-comparison.png">A.3 上半身局部试验</a>' : ''}
  <a href="joint-detail-sheet.png">关节 200% 对照</a>
  <a href="contact-sheet.png">${fullBody ? 'F0–F10' : 'P0–P7'} 静态接触表</a>
  <a href="static-summary.json">像素和网格数据</a>
</nav>
<div class="controls">
  <label for="pose">姿态 <select id="pose">${options(config.poses.map(([id, label], index) => [id, poseLabel(id, index) + ' · ' + label]))}</select></label>
  <label for="view">视图 <select id="view">${options(labels)}</select></label>
  <label for="light"><input id="light" type="checkbox"> 浅色背景</label>
  <a id="download" href="${firstPose}-actual.png" download>下载当前 PNG</a>
</div>
<div class="stage" id="stage"><img id="image" src="${firstPose}-actual.png" alt="原画静止 · 桌宠原尺寸" data-view="actual"></div>
<p class="legend" id="legend">桌宠视口 ${config.width} × ${config.height} CSS px · PNG 使用 2× 像素密度。</p>
<script>
  const pose = document.getElementById('pose');
  const view = document.getElementById('view');
  const image = document.getElementById('image');
  const download = document.getElementById('download');
  const legend = document.getElementById('legend');
  const notes = {
    actual: '桌宠视口 ${config.width} × ${config.height} CSS px · PNG 使用 2× 像素密度。',
    '200pct': '${fullBody ? '同一帧的开衩、双膝、踝部和鞋履放大图。' : '同一帧的上半身及袖子放大图。'}',
    bones: '${fullBody ? '髋、膝、踝和鞋尖连线。紫色鞋跟、绿色前掌、黄色 IK 和接触目标。' : '两侧手臂骨骼、袖子锚点和抱臂接触点。'}',
    mesh: '${fullBody ? '显示与原始 Alpha 采样相交的下肢及开衩网格。' : '绿色为手臂网格，淡紫色为袖子网格。'}',
    debug: '${fullBody ? '下肢骨骼、鞋履参考点和网格。' : '网格、骨骼、袖子锚点和接触点。'}',
    weights: '紫色大腿、蓝绿色小腿、金色鞋履。',
    'leg-difference': '原画差异图的腿、鞋和裙边范围。',
    alpha: '白色为完全不透明，黑色为完全透明。',
    order: '实际提交绘制顺序。列表从后层排到前层。',
    difference: '青色为 Alpha 增加，品红为 Alpha 减少，琥珀色为其他像素差异。',
  };
  function show() {
    const url = pose.value + '-' + view.value + '.png';
    image.src = url;
    image.dataset.view = view.value;
    image.alt = pose.selectedOptions[0].text + ' · ' + view.selectedOptions[0].text;
    download.href = url;
    legend.textContent = notes[view.value];
  }
  pose.addEventListener('change', show);
  view.addEventListener('change', show);
  document.getElementById('light').addEventListener('change', event => {
    document.getElementById('stage').classList.toggle('light', event.target.checked);
  });
</script>
</body>
</html>\n`;
}

async function electronMain(config, origin, profile, scratch) {
  const { app, BrowserWindow } = require('electron');
  const fs = require('node:fs/promises');
  const { dirname, join } = require('node:path');
  const { createHash } = require('node:crypto');
  app.setPath('userData', profile);
  let closing = false;
  function fail(error) {
    if (closing) return;
    closing = true;
    console.error(error?.stack || error);
    app.exit(1);
  }
  app.on('child-process-gone', (_event, details) => {
    if (details.type === 'GPU' && details.reason !== 'clean-exit') fail(Error(JSON.stringify(details)));
  });
  await app.whenReady();
  const window = new BrowserWindow({ show: false, width: config.width, height: config.height, useContentSize: true,
    webPreferences: { backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const page = window.webContents;
  page.on('render-process-gone', (_event, details) => fail(Error(JSON.stringify(details))));
  page.setWindowOpenHandler(() => ({ action: 'deny' }));
  page.session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith(origin + '/') }));
  await window.loadURL(origin + '/');
  let ready = false;
  for (let poll = 0; poll < 200; poll++) {
    const status = await page.executeJavaScript('({ ready: Boolean(window.qa), failure: window.qaFailure })');
    if (status.failure) throw Error(status.failure);
    if (status.ready) { ready = true; break; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (!ready) throw Error('Static preview readiness timed out');
  async function evaluate(expression) {
    const result = await page.executeJavaScript(`(async () => {
      try { const value = await (${expression}); return { value, failure: window.qaFailure }; }
      catch (error) { return { failure: String(error?.stack || error) }; }
    })()`);
    if (result.failure) throw Error(result.failure);
    return result.value;
  }
  const metadata = await evaluate('qa.metadata');
  metadata.artifacts = {};
  metadata.poses = {};
  async function saveFile(name, bytes) {
    const path = join(scratch, name);
    await fs.mkdir(dirname(path), { recursive: true });
    metadata.artifacts[name] = createHash('sha256').update(bytes).digest('hex');
    await fs.writeFile(path, bytes);
  }
  async function savePng(name, url) {
    if (!url.startsWith('data:image/png;base64,')) throw Error('Invalid PNG for ' + name);
    await saveFile(name, Buffer.from(url.split(',')[1], 'base64'));
  }
  await savePng('original-reference.png', await evaluate('qa.referenceImage'));
  for (const [id, label] of config.poses) {
    const pose = await evaluate('qa.capture(' + JSON.stringify(id) + ')');
    for (const [kind, image] of Object.entries(pose.images)) await savePng(`${id}-${kind}.png`, image);
    metadata.poses[id] = { label, ...pose.metrics };
    console.log('Captured ' + id);
  }
  await savePng('contact-sheet.png', await evaluate('qa.sheet()'));
  await savePng('joint-detail-sheet.png', await evaluate('qa.detailSheet()'));
  await savePng('neutral-overlay.png', await evaluate('qa.neutralOverlay()'));
  if (config.fullBody) {
    const upper = await evaluate('qa.upperStudy()');
    await savePng('upper-a3-comparison.png', upper.image);
    metadata.upperStudy = upper.metrics;
  }
  const art = await evaluate('qa.exportArt()');
  if (art) {
    const layers = [];
    const ids = new Set();
    for (const { png, ...layer } of art.layers) {
      if (!/^[a-z0-9][a-z0-9._-]*$/i.test(layer.id) || ids.has(layer.id)) throw Error('Invalid art layer ID ' + layer.id);
      ids.add(layer.id);
      const path = 'parts/' + layer.id + '.png';
      await savePng('art-source/' + path, png);
      layers.push({ ...layer, path });
    }
    await saveFile('art-source/manifest.json', JSON.stringify({ width: art.width, height: art.height, layers,
      manifest: art.manifest }, null, 2) + '\n');
    if (art.meshes) await saveFile('art-source/meshes.json', JSON.stringify(art.meshes, null, 2) + '\n');
    if (art.exploded) await savePng('layer-explosion.png', art.exploded);
  }
  await evaluate('qa.dispose()');
  await fs.writeFile(join(scratch, 'capture.json'), JSON.stringify(metadata));
  closing = true;
  window.destroy();
  app.quit();
}

await mkdir(runtime, { recursive: true });
try { await mkdir(lock); }
catch (error) {
  if (error.code === 'EEXIST') throw Error(`Another visual QA owns ${lock}`);
  throw error;
}
let scratch, profile, server, child, closed, childFinished, finished, deadline, forcedStop, aborted;
let stdout = '', stderr = '';
function signalChild(signal) {
  if (!child?.pid || childFinished) return;
  try { process.kill(-child.pid, signal); }
  catch (error) { if (error.code !== 'ESRCH') throw error; }
}
function abort(reason) {
  aborted = reason;
  signalChild('SIGTERM');
  forcedStop ??= setTimeout(() => signalChild('SIGKILL'), 3000);
}
const onInterrupt = () => abort('SIGINT');
const onTerminate = () => abort('SIGTERM');
process.once('SIGINT', onInterrupt);
process.once('SIGTERM', onTerminate);
try {
  await writeFile(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, task: 'white-dragon-arm-torso-preview' }));
  scratch = await mkdtemp(join(runtime, 'arm-torso-preview-'));
  profile = await mkdtemp(join(tmpdir(), 'astra-arm-torso-preview-'));
  const routes = new Map([
    ['/', ['text/html', '<!doctype html><meta charset="utf-8"><title>White Dragon static QA</title><script src="/init"></script><script type="module" src="/scene"></script>']],
    ['/init', ['text/javascript', `window.qaFailure = null;
      window.addEventListener('error', e => { window.qaFailure = String(e.error || e.message || 'Preview load failed'); });
      window.addEventListener('unhandledrejection', e => { window.qaFailure = String(e.reason); });`]],
    ['/scene', ['text/javascript', `import { ${fullBody ? 'createFullBodyPreview' : 'createArmTorsoPreview'} as createPreview } from ${JSON.stringify(entry)};
      await (${sceneMain.toString()})(createPreview, ${JSON.stringify(config)});`]],
    ...images,
    ...[...modules].map(([route, code]) => [route, ['text/javascript', code]]),
  ]);
  server = createServer((request, response) => {
    const asset = request.method === 'GET' && routes.get(request.url);
    if (!asset) return response.writeHead(404).end();
    response.writeHead(200, {
      'content-type': asset[0], 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; script-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    }).end(asset[1]);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const runner = join(profile, 'main.cjs');
  const args = [config, `http://127.0.0.1:${server.address().port}`, profile, scratch];
  await writeFile(runner, `(${electronMain.toString()})(${args.map(JSON.stringify).join(',')}).catch(error => { console.error(error); process.exit(1); });`);
  if (aborted) throw Error('Preview interrupted by ' + aborted);
  child = spawn('/usr/bin/nice', ['-n', '12', '/usr/bin/aa-exec', '-p', 'unconfined', '--',
    join(desktop, 'node_modules/electron/dist/electron'), '--no-sandbox', '--user-data-dir=' + profile,
    '--ozone-platform=x11', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--disable-vulkan', '--disable-gpu-compositing', '--disable-background-networking', '--disable-component-update', '--disable-sync', runner],
  { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  child.stdout.on('data', data => { stdout += data; process.stdout.write(data); });
  child.stderr.on('data', data => { stderr += data; });
  closed = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => { childFinished = true; resolve({ code, signal }); });
  });
  deadline = setTimeout(() => abort('render timeout'), 90000);
  const exit = await closed;
  clearTimeout(deadline);
  await writeFile(join(scratch, 'process.log'), stdout + '\n--- stderr ---\n' + stderr);
  if (aborted) throw Error('Preview interrupted by ' + aborted);
  if (exit.code !== 0 || /EGL_CONTEXT_LOST|GPU process exited unexpectedly|WEBGL_CONTEXT_LOST/i.test(stderr + stdout)) {
    throw Error('Isolated renderer failed: ' + JSON.stringify(exit) + '\n' + stderr.slice(-3500));
  }
  const summary = JSON.parse(await readFile(join(scratch, 'capture.json'), 'utf8'));
  const distinctActivePoses = new Set(config.poses.slice(1, -1).map(([id]) => summary.artifacts[`${id}-actual.png`])).size;
  summary.technicalChecks = {
    restExact: summary.poses[fullBody ? 'F0' : 'rest'].changedPixels === 0,
    returnExact: summary.poses[fullBody ? 'F10' : 'return'].changedPixels === 0,
    activePosesDistinct: distinctActivePoses === config.poses.length - 2 &&
      config.poses.slice(1, -1).every(([id]) => summary.poses[id].visibleDeltaPixels > 0),
    ...(fullBody ? { ankleTargetsReached: Object.values(summary.poses).every(pose => pose.bones.every(bone => bone.raw.reached)),
      airborneSupportsReleased: summary.poses.F8.bones.every(bone => !bone.supporting),
      crossedNearLegChanges: summary.poses.F6.compositor.nearSide !== summary.poses.F0.compositor.nearSide,
    } : { singleArmLiftAngles: [30, 45, 60].every(degrees => {
      const magnitudes = summary.poses[`raise${degrees}`].bones.map(bone => Math.abs(bone.upperArmDeltaDegrees)).sort((a, b) => a - b);
      return magnitudes[0] < .5 && Math.abs(magnitudes[1] - degrees) < .5;
    }) }),
  };
  summary.visualReview = 'Requires inspection at actual size and 200% zoom; technical checks only measure the captured pixels.';
  summary.sourceHashes = hashes;
  const lab = labDocument(config, Boolean(summary.artifacts['layer-explosion.png']));
  summary.artifacts['rig-lab.html'] = digest(lab);
  await writeFile(join(scratch, 'rig-lab.html'), lab);
  await writeFile(join(scratch, 'static-summary.json'), JSON.stringify(summary, null, 2) + '\n');
  await mkdir(output, { recursive: true });
  for (const file of [...Object.keys(summary.artifacts), 'static-summary.json']) {
    const destination = join(output, file);
    await mkdir(dirname(destination), { recursive: true });
    await rename(join(scratch, file), destination);
  }
  finished = true;
  console.log(JSON.stringify({ output, poses: config.poses.length, technicalChecks: summary.technicalChecks, renderer: summary.glRenderer }));
  if (!Object.values(summary.technicalChecks).every(Boolean)) process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  signalChild('SIGTERM');
  if (closed) {
    forcedStop ??= setTimeout(() => signalChild('SIGKILL'), 3000);
    await closed.catch(() => {});
  }
  clearTimeout(forcedStop);
  process.removeListener('SIGINT', onInterrupt);
  process.removeListener('SIGTERM', onTerminate);
  server?.closeAllConnections();
  if (server) await new Promise(resolve => server.close(resolve));
  if (profile) await rm(profile, { recursive: true, force: true });
  if (scratch && finished) await rm(scratch, { recursive: true, force: true });
  await rm(lock, { recursive: true, force: true });
  if (scratch && !finished) console.error('Incomplete capture retained in ' + scratch);
}
