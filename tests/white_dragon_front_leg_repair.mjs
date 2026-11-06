/** F0 → F4 → F0 review. --prepare never starts Electron. --render is isolated SwiftShader. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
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
const runtime = join(root, '.runtime');
const lock = join(runtime, 'astra-visual-qa.lock');
const output = join(root, 'docs/white-dragon-full-body-v1a4/front-leg-repair');
const [mode = '--prepare', ...extra] = process.argv.slice(2);
if (extra.length || !['--prepare', '--render'].includes(mode)) throw Error('Use --prepare or --render');

const digest = value => createHash('sha256').update(value).digest('hex');
const hashes = {};
async function readSource(path) {
  const bytes = await readFile(path);
  hashes[relative(root, path)] = digest(bytes);
  return bytes;
}
await readSource(script);
const mainSource = (await readSource(join(desktop, 'src/main/index.ts'))).toString();
const size = mainSource.match(/\bconst petWindowSize\s*=\s*\{\s*width:\s*(\d+),\s*height:\s*(\d+)\s*\}/);
if (!size) throw Error('Unable to read the desktop pet viewport');
const config = { width: Number(size[1]), height: Number(size[2]), deviceScale: 2,
  fps: 60, intervals: 180, hold: 6, keys: [0, 48, 90], intermediates: [7, 27, 67, 116, 173] };
if (config.width % 2 || config.height % 2) throw Error('Pet capture requires even viewport dimensions');
const original = '/characters/white-dragon.png';
const version = '/characters/white-dragon-v1a4';
const assets = [original, '/characters/white-dragon-v1a/underpaint.png',
  ...(await readdir(join(publicRoot, version))).filter(name => /^[a-z0-9_-]+\.png$/i.test(name)).sort().map(name => version + '/' + name)];
const routes = new Map(await Promise.all(assets.map(async route => [route, ['image/png', await readSource(join(publicRoot, route))]])));
if (hashes[relative(root, join(publicRoot, original))] !== '3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28') {
  throw Error('White Dragon original differs from the audited source');
}

async function collectModule(path) {
  const route = '/modules/' + relative(sourceRoot, path);
  if (routes.has(route)) return route;
  routes.set(route, null);
  const result = ts.transpileModule((await readSource(path)).toString(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }, reportDiagnostics: true,
  });
  const errors = result.diagnostics.filter(item => item.category === ts.DiagnosticCategory.Error);
  if (errors.length) throw Error(ts.formatDiagnostics(errors, {
    getCurrentDirectory: () => root, getCanonicalFileName: name => name, getNewLine: () => '\n',
  }));
  let code = result.outputText;
  for (const match of code.matchAll(/\b(?:from\s*|import\s*)(['"])([^'"\n]+)\1/g)) {
    const id = match[2];
    const base = id.startsWith('@/') ? join(sourceRoot, id.slice(2)) : resolve(dirname(path), id);
    if (!(id.startsWith('.') || id.startsWith('@/')) || !base.startsWith(sourceRoot + '/')) {
      throw Error(`External preview import ${id} in ${path}`);
    }
    let dependency;
    for (const candidate of [base, base + '.ts', join(base, 'index.ts')]) {
      if (await stat(candidate).then(info => info.isFile(), () => false)) { dependency = candidate; break; }
    }
    if (!dependency) throw Error(`Missing preview dependency ${base}`);
    code = code.replace(match[0], match[0].replace(id, await collectModule(dependency)));
  }
  routes.set(route, ['text/javascript', code]);
  return route;
}
const entry = await collectModule(join(sourceRoot, 'utils/white-dragon-front-leg-preview.ts'));
if (mode === '--prepare') {
  console.log(JSON.stringify({ ...config, sourceHashes: hashes, gpuStarted: false }, null, 2));
  process.exit(0);
}

async function sceneMain(createPreview, config) {
  const { width, height, deviceScale, fps, intervals, hold, keys, intermediates } = config;
  const view = { width, height, deviceScale };
  const fullWidth = width * deviceScale, fullHeight = height * deviceScale;
  function surface(w, h, read = false) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: read }) };
  }
  const background = '#252d3e';
  const artwork = document.createElement('canvas');
  artwork.addEventListener('webglcontextlost', () => { window.qaFailure = 'WEBGL_CONTEXT_LOST'; });
  document.body.append(artwork);
  const contexts = new Set(), getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    const result = getContext.call(this, type, ...args);
    if (result && ['webgl', 'webgl2', 'experimental-webgl'].includes(type)) contexts.add(result);
    return result;
  };
  const preview = await createPreview(artwork);
  const gl = artwork.getContext('webgl2');
  const extension = gl?.getExtension('WEBGL_debug_renderer_info');
  const renderer = extension && gl.getParameter(extension.UNMASKED_RENDERER_WEBGL);
  if (!/SwiftShader/i.test(renderer || '')) throw Error('Software-only capture refused renderer: ' + renderer);
  const snapshot = surface(fullWidth, fullHeight, true);
  function capture() {
    if (artwork.width !== fullWidth || artwork.height !== fullHeight || contexts.size !== 1 || gl.isContextLost() || gl.getError()) {
      throw Error('Invalid WebGL2 capture state');
    }
    snapshot.ctx.clearRect(0, 0, fullWidth, fullHeight);
    snapshot.ctx.drawImage(artwork, 0, 0);
    return snapshot.ctx.getImageData(0, 0, fullWidth, fullHeight).data;
  }
  const { layout } = await preview.drawReference(view);
  const reference = capture();
  if (!reference.some((a, i) => i % 4 === 3 && a > 128)) throw Error('Empty original reference');
  const left = Math.floor((layout.left + layout.width * .28) * deviceScale);
  const top = Math.floor((layout.top + layout.height * .38) * deviceScale);
  const even = value => 2 * Math.ceil(value / 2);
  const crop = { left, top, width: even(layout.width * .36 * deviceScale),
    height: even(layout.height * .63 * deviceScale) };
  if (left < 0 || top < 0 || left + crop.width > fullWidth || top + crop.height > fullHeight) throw Error('Joint crop outside frame');
  const opaque = surface(fullWidth, fullHeight);
  let prior = null, next = 0;
  const png = canvas => canvas.toDataURL('image/png');
  const clamp = value => Math.min(1, Math.max(0, value));
  function amountAt(frame) {
    const x = clamp((Math.min(frame, intervals - frame) - hold) / (intervals / 2 - hold));
    return x * x * (3 - 2 * x);
  }
  function compare(rgba) {
    let changedFromReference = 0, strongFromPrior = 0, strongInCrop = 0, maxChangeInCrop = 0;
    let cropMinX = fullWidth, cropMinY = fullHeight, cropMaxX = -1, cropMaxY = -1;
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i] !== reference[i] || rgba[i + 1] !== reference[i + 1] ||
          rgba[i + 2] !== reference[i + 2] || rgba[i + 3] !== reference[i + 3]) changedFromReference++;
      if (!prior) continue;
      const alpha = rgba[i + 3], priorAlpha = prior[i + 3];
      if (!alpha && !priorAlpha) continue;
      const magnitude = Math.max(Math.abs(alpha - priorAlpha),
        Math.abs(rgba[i] * alpha - prior[i] * priorAlpha) / 255,
        Math.abs(rgba[i + 1] * alpha - prior[i + 1] * priorAlpha) / 255,
        Math.abs(rgba[i + 2] * alpha - prior[i + 2] * priorAlpha) / 255);
      if (magnitude > 12) strongFromPrior++;
      const index = i / 4, x = index % fullWidth, y = Math.floor(index / fullWidth);
      if (x < left || y < top || x >= left + crop.width || y >= top + crop.height) continue;
      maxChangeInCrop = Math.max(maxChangeInCrop, magnitude);
      if (magnitude > 12) {
        strongInCrop++;
        cropMinX = Math.min(cropMinX, x); cropMinY = Math.min(cropMinY, y);
        cropMaxX = Math.max(cropMaxX, x); cropMaxY = Math.max(cropMaxY, y);
      }
    }
    prior = rgba;
    return { changedFromReference, strongFromPrior, strongInCrop, maxChangeInCrop,
      strongCropBounds: cropMaxX < 0 ? null : [cropMinX, cropMinY, cropMaxX + 1, cropMaxY + 1] };
  }
  const samples = new Map();
  async function frame(index) {
    if (index !== next++) throw Error('Unexpected temporal sample order');
    const amount = amountAt(index);
    const state = await preview.draw(amount, view);
    if (JSON.stringify(state.layout) !== JSON.stringify(layout)) throw Error('Dressed pose layout drift');
    const rgba = capture();
    const pixels = compare(rgba);
    opaque.ctx.fillStyle = background;
    opaque.ctx.fillRect(0, 0, fullWidth, fullHeight);
    opaque.ctx.drawImage(snapshot.canvas, 0, 0);
    if (keys.includes(index) || intermediates.includes(index)) {
      const saved = surface(fullWidth, fullHeight);
      saved.ctx.drawImage(opaque.canvas, 0, 0);
      samples.set(index, saved.canvas);
    }
    return { image: png(opaque.canvas), index, time: index / fps, amount, pixels, geometry: state.metrics };
  }
  function sheet(columns, columnWidth, rowHeight, title, subtitle) {
    const margin = 14, heading = 79;
    const board = surface(margin + columns * (columnWidth + margin), heading + rowHeight + margin);
    const { ctx, canvas } = board;
    ctx.fillStyle = '#171e2d'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#f2ecfa'; ctx.font = '21px sans-serif'; ctx.fillText(title, margin, 30);
    ctx.fillStyle = '#b9c5db'; ctx.font = '13px sans-serif'; ctx.fillText(subtitle, margin, 53);
    return { ...board, tile(i, label) {
      const x = margin + i * (columnWidth + margin);
      ctx.fillStyle = '#dee6f7'; ctx.font = '14px sans-serif'; ctx.fillText(label, x, heading - 7);
      ctx.fillStyle = background; ctx.fillRect(x, heading, columnWidth, rowHeight);
      return [x, heading];
    } };
  }
  async function evidence() {
    if (next !== intervals + 1) throw Error('Incomplete path capture');
    const labels = ['原画站姿', '中等弯膝', '最大弯膝'];
    const board = sheet(keys.length, width, height + crop.height + 30, 'Astra · 前腿定点返修 · 三个关键帧',
      '上方为礼服画面原尺寸，下方为同一腿姿的局部结构诊断 · 后者不改变正式造型');
    const diagnostic = [];
    for (let i = 0; i < keys.length; i++) {
      const index = keys[i], amount = amountAt(index);
      const [x, y] = board.tile(i, labels[i] + ' · ' + (amount * 100).toFixed(0) + '%');
      board.ctx.drawImage(samples.get(index), x, y, width, height);
      const state = await preview.draw(amount, view, { diagnostic: true });
      if (JSON.stringify(state.layout) !== JSON.stringify(layout)) throw Error('Diagnostic pose layout drift');
      const rgba = capture();
      let occupiedPixels = 0;
      for (let j = 3; j < rgba.length; j += 4) occupiedPixels += Number(rgba[j] > 32);
      if (!occupiedPixels) throw Error('Empty front leg diagnostic');
      diagnostic.push({ index, amount, occupiedPixels, geometry: state.metrics });
      const labelY = y + height + 21;
      board.ctx.fillStyle = '#dce5fa'; board.ctx.font = '13px sans-serif';
      board.ctx.fillText('前腿结构 · 200%', x + 10, labelY);
      board.ctx.drawImage(snapshot.canvas, left, top, crop.width, crop.height,
        x + (width - crop.width) / 2, y + height + 30, crop.width, crop.height);
    }
    const path = sheet(intermediates.length, crop.width, crop.height, 'Astra · 弯膝路径中的实际求解帧',
      '桌宠尺寸 200% · 来回过程各有采样 · 非静态图切换或插帧');
    intermediates.forEach((index, i) => {
      const amount = amountAt(index);
      const [x, y] = path.tile(i, (index < intervals / 2 ? '弯膝 ' : '复位 ') + (index / fps).toFixed(2) + ' s · ' +
        (amount * 100).toFixed(amount > 0 && amount < .01 ? 2 : 0) + '%');
      path.ctx.drawImage(samples.get(index), left, top, crop.width, crop.height, x, y, crop.width, crop.height);
    });
    const structure = await preview.exportStructure?.();
    return { keyPoses: png(board.canvas), intermediatePoses: png(path.canvas), diagnostic,
      structure: typeof structure === 'string' ? { image: structure } : structure };
  }
  window.qa = { frame, evidence, dispose: () => preview.dispose(), metadata: {
    renderer, webGLContexts: contexts.size, view, layout, crop, fullWidth, fullHeight, sampleCount: intervals + 1, fps,
    source: 'Hidden isolated Electron WebGL2 window, SwiftShader software rendering. No native pet or desktop screen capture.',
    temporalComparison: 'Exact RGBA vs original. Adjacent frame differences >12 use premultiplied RGB/alpha; crop bounds are backing pixels.',
  } };
}

async function electronMain(origin, profile, scratch, config) {
  const { app, BrowserWindow } = require('electron');
  const fs = require('node:fs/promises'), path = require('node:path'), crypto = require('node:crypto');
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
  for (let i = 0; i < 300; i++) {
    const state = await page.executeJavaScript('({ready:Boolean(window.qa),failure:window.qaFailure})');
    if (state.failure) throw Error(state.failure);
    if (state.ready) { ready = true; break; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (!ready) throw Error('Front leg preview readiness timed out');
  async function evaluate(expression) {
    const result = await page.executeJavaScript(`(async () => {
      try { const value = await (${expression}); return { value, failure: window.qaFailure }; }
      catch (error) { return { failure: String(error?.stack || error) }; }
    })()`);
    if (result.failure) throw Error(result.failure);
    return result.value;
  }
  async function savePng(name, url) {
    if (!url?.startsWith('data:image/png;base64,')) throw Error('Invalid PNG for ' + name);
    const bytes = Buffer.from(url.split(',')[1], 'base64');
    await fs.writeFile(path.join(scratch, name), bytes);
    return crypto.createHash('sha256').update(bytes).digest('hex');
  }
  const metadata = await evaluate('qa.metadata');
  const frames = [];
  for (let index = 0; index < metadata.sampleCount; index++) {
    const { image, ...state } = await evaluate('qa.frame(' + index + ')');
    state.frameSha256 = await savePng(`frame-${String(index).padStart(3, '0')}.png`, image);
    frames.push(state);
    if (index % 60 === 0) console.log('Captured ' + index + '/' + (metadata.sampleCount - 1));
  }
  const { keyPoses, intermediatePoses, diagnostic, structure } = await evaluate('qa.evidence()');
  const images = ['key-poses.png', 'intermediate-poses.png'];
  await savePng(images[0], keyPoses);
  await savePng(images[1], intermediatePoses);
  if (structure?.image) {
    images.push('front-leg-structure.png');
    await savePng(images.at(-1), structure.image);
  }
  if (structure?.editable?.length) {
    await fs.mkdir(path.join(scratch, 'art-source'), { recursive: true });
    const ids = new Set(), layers = [];
    for (const { id, label, rect, png } of structure.editable) {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || ids.has(id) || rect?.length !== 4 || !rect.every(Number.isInteger)) {
        throw Error('Invalid editable art layer ' + id);
      }
      const file = `art-source/${id}.png`;
      await savePng(file, png);
      ids.add(id);
      images.push(file);
      layers.push({ id, label, rect, file: `${id}.png` });
    }
    const file = 'art-source/manifest.json';
    await fs.writeFile(path.join(scratch, file), JSON.stringify({ coordinates: 'Puppet source pixels',
      canvas: [903, 1379], order: 'bottom first', layers }, null, 2) + '\n');
    images.push(file);
  }
  await fs.writeFile(path.join(scratch, 'capture.json'), JSON.stringify({ ...metadata, frames, images, diagnostic,
    structureMetrics: structure?.metrics }, null, 2));
  await evaluate('qa.dispose()');
  closing = true;
  window.destroy();
  app.quit();
}

const abort = new AbortController();
const onStop = () => abort.abort();
function run(command, args, timeout, log = false) {
  if (abort.signal.aborted) throw Error('Capture interrupted');
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false, forced;
    function kill(signal) {
      if (!child.pid || child.exitCode !== null) return;
      try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    function stop() {
      kill('SIGTERM');
      forced ??= setTimeout(() => kill('SIGKILL'), 3000);
    }
    const deadline = setTimeout(() => { timedOut = true; stop(); }, timeout);
    abort.signal.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', chunk => { stdout += chunk; if (log) process.stdout.write(chunk); });
    child.stderr.on('data', chunk => { stderr += chunk; if (log) process.stderr.write(chunk); });
    child.once('error', reject);
    child.once('close', code => {
      clearTimeout(deadline); clearTimeout(forced);
      abort.signal.removeEventListener('abort', stop);
      if (timedOut || abort.signal.aborted || code !== 0) {
        reject(Error(`${command} ${timedOut ? 'timed out' : abort.signal.aborted ? 'interrupted' : 'exit ' + code}\n${stderr.slice(-4000)}`));
      } else resolve({ stdout, stderr });
    });
  });
}

await mkdir(runtime, { recursive: true });
try { await mkdir(lock); }
catch (error) {
  if (error.code === 'EEXIST') throw Error(`Another visual QA owns ${lock}`);
  throw error;
}
let scratch, profile, server, complete = false;
process.once('SIGINT', onStop);
process.once('SIGTERM', onStop);
try {
  await writeFile(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, task: 'white-dragon-front-leg-repair' }));
  scratch = await mkdtemp(join(runtime, 'front-leg-repair-'));
  profile = await mkdtemp(join(tmpdir(), 'astra-front-leg-repair-'));
  routes.set('/', ['text/html', '<!doctype html><meta charset="utf-8"><title>Front leg motion QA</title><script src="/init"></script><script type="module" src="/scene"></script>']);
  routes.set('/init', ['text/javascript', `window.qaFailure=null;
    window.addEventListener('error', e=>{window.qaFailure=String(e.error||e.message||'Preview failure')});
    window.addEventListener('unhandledrejection', e=>{window.qaFailure=String(e.reason)});`]);
  routes.set('/scene', ['text/javascript', `import {createFrontLegPreview} from ${JSON.stringify(entry)};
    await (${sceneMain.toString()})(createFrontLegPreview,${JSON.stringify(config)});`]);
  server = createServer((request, response) => {
    const asset = request.method === 'GET' && routes.get(request.url);
    if (!asset) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': asset[0], 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; script-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'" }).end(asset[1]);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const runner = join(profile, 'main.cjs');
  await writeFile(runner, `(${electronMain.toString()})(${[origin, profile, scratch, config].map(JSON.stringify).join(',')})
    .catch(error=>{console.error(error);process.exit(1)});`);
  const rendered = await run('/usr/bin/nice', ['-n', '12', '/usr/bin/aa-exec', '-p', 'unconfined', '--',
    join(desktop, 'node_modules/electron/dist/electron'), '--no-sandbox', '--user-data-dir=' + profile,
    '--ozone-platform=x11', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--disable-vulkan', '--disable-gpu-compositing', '--disable-background-networking', '--disable-component-update', '--disable-sync', runner], 180000, true);
  if (/EGL_CONTEXT_LOST|GPU process exited unexpectedly|WEBGL_CONTEXT_LOST/i.test(rendered.stdout + rendered.stderr)) {
    throw Error('Graphics loss in isolated renderer');
  }
  const summary = JSON.parse(await readFile(join(scratch, 'capture.json'), 'utf8'));
  if (summary.frames.length !== config.intervals + 1 || summary.webGLContexts !== 1) throw Error('Incomplete evidence');
  const { frames, crop } = summary;
  const input = ['-framerate', String(config.fps), '-i', join(scratch, 'frame-%03d.png')];
  const videos = [['front-leg-pet-60fps.mp4', `scale=${config.width}:${config.height}:flags=lanczos`, config.width, config.height],
    ['front-leg-joint-200pct-60fps.mp4', `crop=${crop.width}:${crop.height}:${crop.left}:${crop.top}:exact=1`, crop.width, crop.height]];
  const videoMetadata = {};
  for (const [file, filter, width, height] of videos) {
    const destination = join(scratch, file);
    await run('/usr/bin/nice', ['-n', '12', 'ffmpeg', '-v', 'error', '-y', ...input, '-vf', filter,
      '-an', '-c:v', 'libx264', '-threads', '2', '-preset', 'fast', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', destination], 90000);
    const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=width,height,avg_frame_rate,nb_frames', '-of', 'json', destination], 20000);
    const stream = JSON.parse(stdout).streams[0];
    if (!stream || stream.width !== width || stream.height !== height || stream.avg_frame_rate !== `${config.fps}/1` || Number(stream.nb_frames) !== frames.length) {
      throw Error('Unexpected video geometry or cadence for ' + file);
    }
    videoMetadata[file] = stream;
  }
  const technicalChecks = {
    exactOriginalEndpoints: frames[0].pixels.changedFromReference === 0 && frames.at(-1).pixels.changedFromReference === 0,
    exactOriginalRestHolds: frames.filter(frame => frame.amount === 0).every(frame => frame.pixels.changedFromReference === 0),
    mirroredInputProducesSameFrames: frames.every((frame, i) => frame.frameSha256 === frames[frames.length - i - 1].frameSha256),
    activePoseChanges: frames[config.intervals / 2].pixels.changedFromReference > 0,
    threeDiagnosticPoses: summary.diagnostic.length === config.keys.length,
  };
  const geometryExtrema = {};
  for (const field of ['minAreaRatio', 'maxStretch', 'minStretch', 'flippedTriangles', 'maxSeamGapPx', 'kneeWidthPx',
    'shoeRigidErrorPx', 'signedKneeDegrees', 'correctionWeight', 'skirtShiftPx', 'restOverlapWeight']) {
    const values = frames.map(frame => frame.geometry?.[field]).filter(Number.isFinite);
    geometryExtrema[field] = values.length ? { min: Math.min(...values), max: Math.max(...values), samples: values.length } : null;
  }
  if (geometryExtrema.flippedTriangles?.samples === frames.length) {
    technicalChecks.sampledVisibleMeshDoesNotFlip = geometryExtrema.flippedTriangles.max === 0;
  }
  const temporalExtrema = {};
  for (const field of ['strongFromPrior', 'strongInCrop', 'maxChangeInCrop']) {
    const peak = frames.reduce((best, frame) => frame.pixels[field] > best.pixels[field] ? frame : best);
    temporalExtrema[field] = { value: peak.pixels[field], frame: peak.index, time: peak.time, amount: peak.amount };
  }
  const temporalBoundaries = {
    firstNonzero: frames.find(frame => frame.amount > 0),
    firstReturningToZero: frames.find(frame => frame.index > config.intervals / 2 && frame.amount === 0),
  };
  const artifacts = [...summary.images, ...videos.map(([name]) => name)];
  summary.artifacts = Object.fromEntries(await Promise.all(artifacts.map(async name => [name, digest(await readFile(join(scratch, name)))])));
  Object.assign(summary, { technicalChecks, geometryExtrema, temporalExtrema, temporalBoundaries, videoMetadata, sourceHashes: hashes,
    visualGate: 'Inspect actual dressed and diagnostic frames. Mesh, exact RGBA and temporal differences do not determine visual approval.' });
  await writeFile(join(scratch, 'capture.json'), JSON.stringify(summary, null, 2) + '\n');
  await mkdir(output, { recursive: true });
  for (const name of [...artifacts, 'capture.json']) {
    const destination = join(output, name);
    await mkdir(dirname(destination), { recursive: true });
    await rename(join(scratch, name), destination);
  }
  complete = true;
  console.log(JSON.stringify({ output, renderer: summary.renderer, frames: frames.length, technicalChecks, geometryExtrema }));
  if (!Object.values(technicalChecks).every(Boolean)) process.exitCode = 1;
} finally {
  process.removeListener('SIGINT', onStop);
  process.removeListener('SIGTERM', onStop);
  server?.closeAllConnections();
  if (server) await new Promise(resolve => server.close(resolve));
  if (profile) await rm(profile, { recursive: true, force: true });
  if (scratch && complete) await rm(scratch, { recursive: true, force: true });
  await rm(lock, { recursive: true, force: true });
  if (scratch && !complete) console.error('Incomplete capture retained in ' + scratch);
}
