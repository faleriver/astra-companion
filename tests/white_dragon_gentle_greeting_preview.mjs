/** --prepare inspects sources, --render captures evidence, --lab opens the development viewer. */
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import ts from '../apps/desktop/node_modules/typescript/lib/typescript.js';
import { labCss, labHtml, labMain } from './white_dragon_gentle_greeting_lab.mjs';

const script = fileURLToPath(import.meta.url);
const root = resolve(dirname(script), '..');
const desktop = join(root, 'apps/desktop');
const sourceRoot = join(desktop, 'src/renderer/src');
const output = join(root, 'docs/white-dragon-gentle-greeting-20261106');
const runtime = join(root, '.runtime');
const lock = join(runtime, 'astra-visual-qa.lock');
const runFile = promisify(execFile);
const [mode = '--prepare', ...extraArgs] = process.argv.slice(2);
const verifying = mode === '--verify-existing';
if (!['--prepare', '--render', '--lab', '--verify-existing'].includes(mode) || extraArgs.length !== Number(verifying)) {
  throw Error('Use --prepare, --render, --lab or --verify-existing <capture directory>');
}

const digest = value => createHash('sha256').update(value).digest('hex');
const hashes = {};
async function readSource(file) {
  const value = await readFile(file);
  hashes[relative(root, file)] = digest(value);
  return value;
}
await readSource(script);
await readSource(join(dirname(script), 'white_dragon_gentle_greeting_lab.mjs'));
const mainSource = (await readSource(join(desktop, 'src/main/index.ts'))).toString();
const petSize = mainSource.match(/\bconst petWindowSize\s*=\s*\{\s*width:\s*(\d+),\s*height:\s*(\d+)\s*\}/);
if (!petSize) throw Error('Unable to read the production pet window size');
const artworkRoute = '/characters/white-dragon.png';
const artwork = await readSource(join(desktop, 'src/renderer/public', artworkRoute));
const config = {
  width: Number(petSize[1]), height: Number(petSize[2]), deviceScale: 2, duration: 3, rates: [60, 30],
  keyframes: [[0, '原姿'], [.24, '看见你'], [.63, '抬手'], [1.31, '轻轻挥手'], [2.08, '收手'], [3, '回到原姿']],
  interruptions: [.15, .45, .75, 1.15, 1.45, 1.85, 2.35], settleSeconds: .9,
  stressTicks: [18, 54, 75, 99, 138, 180],
  eventClips: [
    { kind: 'baseline', name: 'baseline-classic-greeting.mp4', fps: 30, frameCount: 108, at: .6 },
    { kind: 'cancel', name: 'greeting-interruption.mp4', fps: 30, frameCount: 72, at: 1.15 },
    { kind: 'retrigger', name: 'greeting-retrigger.mp4', fps: 30, frameCount: 138, at: 1.45 },
  ],
};
const modules = new Map();
async function collectModule(file) {
  const route = '/modules/' + relative(sourceRoot, file);
  if (modules.has(route)) return route;
  modules.set(route, '');
  const source = (await readSource(file)).toString();
  const result = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    reportDiagnostics: true,
  });
  const errors = result.diagnostics.filter(item => item.category === ts.DiagnosticCategory.Error);
  if (errors.length) throw Error(ts.formatDiagnosticsWithColorAndContext(errors, {
    getCurrentDirectory: () => root, getCanonicalFileName: file => file, getNewLine: () => '\n',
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
    const replacement = await collectModule(dependency);
    code = code.replace(match[0], match[0].replace(id, replacement));
  }
  modules.set(route, code);
  return route;
}
const entry = await collectModule(join(sourceRoot, 'utils/white-dragon-gentle-greeting-preview.ts'));
let priorCapture;
if (verifying) {
  const path = resolve(extraArgs[0]);
  if (dirname(path) !== runtime || !/^gentle-greeting-preview-[a-z0-9]+$/i.test(relative(runtime, path)) || !(await lstat(path)).isDirectory()) {
    throw Error('Verification requires an existing capture directory directly under .runtime');
  }
  const recorded = JSON.parse(await readFile(join(path, 'source-at-capture.json'), 'utf8'));
  const tools = [relative(root, script), 'tests/white_dragon_gentle_greeting_lab.mjs'];
  if (JSON.stringify(recorded.config) !== JSON.stringify(config) ||
      Object.entries(hashes).some(([file, value]) => !tools.includes(file) && value !== recorded.hashes[file])) {
    throw Error('Artwork, layout or runtime sources differ from the preserved capture');
  }
  priorCapture = { path, hashes: recorded.hashes };
}
if (mode === '--prepare') {
  console.log(JSON.stringify({ mode: 'prepare', modules: modules.size, config, hashes, gpuStarted: false }, null, 2));
  process.exit(0);
}

async function sceneMain(createPreview, config) {
  const { width, height, deviceScale, duration, keyframes, interruptions, settleSeconds } = config;
  const character = document.createElement('canvas');
  character.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    window.qaFailure = 'WEBGL_CONTEXT_LOST';
  });
  const preview = await createPreview(character);
  const gl = character.getContext('webgl2') || character.getContext('webgl');
  const debug = gl?.getExtension('WEBGL_debug_renderer_info');
  const glRenderer = debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
  if (!/SwiftShader/i.test(glRenderer || '')) throw Error('SwiftShader renderer required, found ' + glRenderer);

  function canvas(w, h) {
    const target = document.createElement('canvas');
    target.width = w;
    target.height = h;
    return target;
  }
  const scene = canvas(width * deviceScale, height * deviceScale);
  const context = scene.getContext('2d', { willReadFrequently: true });
  const background = context.createLinearGradient(0, 0, scene.width, scene.height);
  background.addColorStop(0, '#242d3e');
  background.addColorStop(1, '#181c2a');
  let anchor = -4;
  let reference;
  let eventApplied = false;
  const stressReferences = new Map();

  function draw(seconds, baseline) {
    if (window.qaFailure || gl.isContextLost()) throw Error(window.qaFailure || 'WEBGL_CONTEXT_LOST');
    const started = performance.now();
    const options = { width, height, deviceScale };
    const state = baseline ? preview.drawBaseline(seconds, options, baseline) : preview.draw(seconds, options);
    const submitMs = performance.now() - started;
    if (character.width !== scene.width || character.height !== scene.height) {
      throw Error('Unexpected character backing-store size ' + character.width + '×' + character.height);
    }
    if (!baseline) {
      const { minAreaRatio, maxDisplacement } = state.metrics;
      if (!Number.isFinite(minAreaRatio) || minAreaRatio <= 0 || !Number.isFinite(maxDisplacement)) {
        throw Error('Invalid mesh deformation at ' + seconds + ' seconds');
      }
    }
    context.fillStyle = background;
    context.fillRect(0, 0, scene.width, scene.height);
    context.drawImage(character, 0, 0);
    return { ...state, submitMs };
  }

  function pixels() {
    return new Uint32Array(context.getImageData(0, 0, scene.width, scene.height).data.buffer);
  }

  function changedPixels(before, after) {
    let changed = 0;
    for (let index = 0; index < before.length; index++) changed += Number(before[index] !== after[index]);
    return changed;
  }

  function image() {
    return scene.toDataURL('image/png');
  }

  function begin() {
    anchor += 4;
    eventApplied = false;
    preview.start(anchor);
    return anchor;
  }

  function sheetTitle(c, title, detail) {
    c.fillStyle = '#f4effb';
    c.font = '600 25px "Noto Sans CJK SC", sans-serif';
    c.fillText(title, 20, 34);
    c.fillStyle = '#acb6cc';
    c.font = '13px "Noto Sans CJK SC", sans-serif';
    c.fillText(detail, 21, 58);
  }

  function tileLabel(c, title, x, y) {
    c.fillStyle = '#ddd8e8';
    c.font = '500 15px "Noto Sans CJK SC", sans-serif';
    c.fillText(title, x, y);
  }

  function mainSheet() {
    const margin = 16, row = height + 43;
    const sheet = canvas(width * 3 + margin * 4, 80 + row * 2);
    const c = sheet.getContext('2d');
    c.fillStyle = '#141924';
    c.fillRect(0, 0, sheet.width, sheet.height);
    sheetTitle(c, '白龙 · 轻轻招呼', '原 PNG 纹理  /  ' + width + ' × ' + height + ' 宠物尺寸  /  3.00 秒');
    const start = begin();
    const softwareDrawCompletionMs = [];
    for (const [index, [seconds, label]] of keyframes.entries()) {
      const x = margin + (index % 3) * (width + margin);
      const y = 80 + Math.floor(index / 3) * row;
      tileLabel(c, seconds.toFixed(2) + ' s   ' + label, x, y + 17);
      const measuredAt = performance.now();
      const state = draw(start + seconds);
      gl.finish();
      softwareDrawCompletionMs.push({ t: seconds, submitMs: state.submitMs, completeMs: performance.now() - measuredAt });
      c.drawImage(scene, x, y + 26, width, height);
    }
    return { image: sheet.toDataURL('image/png'), softwareDrawCompletionMs };
  }

  function baselineReview() {
    const samples = [
      { t: 0, gesture: false, label: '0.00 s · 静止' },
      { t: .9, gesture: false, label: '0.90 s · 待机' },
      { t: 1.1, gesture: true, label: '1.10 s · 原挥手' },
      { t: 3, gesture: true, label: '3.00 s · 动作结束' },
      { t: 1.4, gesture: true, cancelAt: 1.15, label: '1.40 s · 中断后' },
    ];
    const margin = 16, top = 90;
    const sheet = canvas(width * samples.length + margin * (samples.length + 1), top + height + margin);
    const c = sheet.getContext('2d');
    c.fillStyle = '#141924';
    c.fillRect(0, 0, sheet.width, sheet.height);
    sheetTitle(c, '修改前 · 原有动作基线', '隔离调用原有 Classic 动作算法 · 固定输入采样');
    for (const [column, sample] of samples.entries()) {
      const x = margin + column * (width + margin);
      tileLabel(c, sample.label, x, top - 10);
      draw(sample.t, { gesture: sample.gesture, cancelAt: sample.cancelAt });
      c.drawImage(scene, x, top, width, height);
    }
    return sheet.toDataURL('image/png');
  }

  async function neutralReview() {
    const raw = new Image();
    raw.src = '/characters/white-dragon.png';
    await raw.decode();
    const source = preview.reference;
    const { layout } = draw(begin());
    const original = canvas(scene.width, scene.height);
    const originalContext = original.getContext('2d', { willReadFrequently: true });
    originalContext.fillStyle = background;
    originalContext.fillRect(0, 0, original.width, original.height);
    originalContext.drawImage(source, layout.left * deviceScale, layout.top * deviceScale,
      layout.width * deviceScale, layout.height * deviceScale);

    const sourcePixels = originalContext.getImageData(0, 0, original.width, original.height).data;
    const renderedPixels = context.getImageData(0, 0, scene.width, scene.height).data;
    const difference = canvas(scene.width, scene.height);
    const differenceContext = difference.getContext('2d');
    const heat = differenceContext.createImageData(scene.width, scene.height);
    let changedPixels = 0, maxChannelDelta = 0, sumChannelDelta = 0;
    for (let offset = 0; offset < renderedPixels.length; offset += 4) {
      let maxDelta = 0;
      for (let channel = 0; channel < 3; channel++) {
        const delta = Math.abs(sourcePixels[offset + channel] - renderedPixels[offset + channel]);
        sumChannelDelta += delta;
        maxDelta = Math.max(maxDelta, delta);
      }
      changedPixels += Number(maxDelta > 0);
      maxChannelDelta = Math.max(maxChannelDelta, maxDelta);
      heat.data[offset] = maxDelta * 6;
      heat.data[offset + 2] = maxDelta * 3;
      heat.data[offset + 3] = 255;
    }
    differenceContext.putImageData(heat, 0, 0);

    const margin = 16, top = 90, lower = top + height + 48, columns = 5;
    const sheet = canvas(width * columns + margin * (columns + 1), lower + 360);
    const c = sheet.getContext('2d');
    c.fillStyle = '#141924';
    c.fillRect(0, 0, sheet.width, sheet.height);
    sheetTitle(c, '白龙原画 · 静止一致性', '桌宠等大对照  /  叠加与差异使用相同裁切、背景与显示尺寸');
    const x = column => margin + column * (width + margin);
    const labels = ['原始 PNG · 含截图边框', '原画贴图', '问候预览静止帧', '50% 叠加', '像素差异 ×6'];
    for (const [column, label] of labels.entries()) tileLabel(c, label, x(column), top - 10);
    const rawWidth = raw.naturalWidth / raw.naturalHeight * height;
    c.drawImage(raw, x(0) + (width - rawWidth) / 2, top, rawWidth, height);
    c.drawImage(original, x(1), top, width, height);
    c.drawImage(scene, x(2), top, width, height);
    c.drawImage(original, x(3), top, width, height);
    c.globalAlpha = .5;
    c.drawImage(scene, x(3), top, width, height);
    c.globalAlpha = 1;
    c.drawImage(difference, x(4), top, width, height);

    function crops(label, column, [left, top, right, bottom]) {
      const sx = (layout.left + layout.width * left) * deviceScale;
      const sy = (layout.top + layout.height * top) * deviceScale;
      const sw = layout.width * (right - left) * deviceScale;
      const sh = layout.height * (bottom - top) * deviceScale;
      const h = Math.min(325, width * sh / sw), w = h * sw / sh;
      tileLabel(c, label + ' · 原画', x(column), lower);
      tileLabel(c, label + ' · 预览', x(column + 1), lower);
      c.drawImage(original, sx, sy, sw, sh, x(column), lower + 12, w, h);
      c.drawImage(scene, sx, sy, sw, sh, x(column + 1), lower + 12, w, h);
    }
    crops('脸部', 0, [.24, .005, .66, .215]);
    crops('肩线与礼服', 2, [.18, .16, .84, .96]);
    return { image: sheet.toDataURL('image/png'), metrics: { changedPixels, maxChannelDelta,
      meanAbsoluteChannelDelta: sumChannelDelta / (sourcePixels.length / 4 * 3), totalPixels: scene.width * scene.height,
      rawDimensions: [raw.naturalWidth, raw.naturalHeight], layout } };
  }

  function interruptionReview() {
    const margin = 16, tileWidth = 192, tileHeight = 166, row = tileHeight + 31;
    const sheet = canvas(tileWidth * interruptions.length + margin * (interruptions.length + 1), 82 + row * 4 + 14);
    const c = sheet.getContext('2d');
    c.fillStyle = '#141924';
    c.fillRect(0, 0, sheet.width, sheet.height);
    sheetTitle(c, '中断回收与再次触发', '60 Hz 采样 · 上身近景取自同一全身画面');
    function tile(column, line, label) {
      const x = margin + column * (tileWidth + margin), y = 82 + line * row;
      tileLabel(c, label, x, y + 15);
      c.drawImage(scene, 14 * deviceScale, 2 * deviceScale, 332 * deviceScale, 287 * deviceScale,
        x, y + 24, tileWidth, tileHeight);
    }
    const cancellations = [];
    for (const [column, at] of interruptions.entries()) {
      const start = begin(), cancelTime = start + at;
      draw(cancelTime);
      const before = pixels();
      const activePixels = changedPixels(reference, before);
      tile(column, 0, at.toFixed(2) + ' s · 中断');
      preview.cancel(cancelTime);
      draw(cancelTime);
      const jumpPixels = changedPixels(before, pixels());
      let neutralBy = null;
      const settleTicks = Math.round(settleSeconds * 60);
      const reviewTicks = settleTicks + 6;
      const checkpoints = [6, 15, 24, 33, 42, 48, settleTicks - 1, settleTicks, reviewTicks];
      for (const tick of checkpoints) {
        draw(cancelTime + tick / 60);
        if (changedPixels(reference, pixels()) !== 0) neutralBy = null;
        else if (neutralBy === null) neutralBy = tick / 60;
        if (tick === 15) tile(column, 1, '+0.25 s · 回收中');
        if (tick === settleTicks) tile(column, 2, '+' + settleSeconds.toFixed(2) + ' s · 原姿');
      }
      if (!activePixels || jumpPixels || neutralBy === null || neutralBy > settleSeconds) {
        throw Error('Cancellation verification failed at ' + at + ' seconds: ' + JSON.stringify({ activePixels, jumpPixels, neutralBy }));
      }
      cancellations.push({ at, activePixels, jumpPixels, neutralBy, checkedOffsets: checkpoints.map(tick => tick / 60) });
    }

    function retrigger(afterCancel, showTiles) {
      const start = begin(), triggerTime = start + 1.45;
      if (afterCancel) preview.cancel(start + 1.15);
      draw(triggerTime);
      const before = pixels();
      preview.start(triggerTime);
      draw(triggerTime);
      const jumpPixels = changedPixels(before, pixels());
      if (showTiles) tile(0, 3, '1.45 s · 再次触发');
      draw(triggerTime + 1.31);
      const changedAtPeak = changedPixels(reference, pixels());
      if (showTiles) tile(1, 3, '+1.31 s · 再次挥手');
      draw(triggerTime + duration);
      const endpointDelta = changedPixels(reference, pixels());
      if (showTiles) tile(2, 3, '+3.00 s · 原姿');
      if (jumpPixels || !changedAtPeak || endpointDelta) {
        throw Error('Retrigger verification failed: ' + JSON.stringify({ afterCancel, jumpPixels, changedAtPeak, endpointDelta }));
      }
      // The next fixture must start after this retriggered action finishes.
      anchor += 4;
      return { afterCancel, at: 1.45, jumpPixels, changedAtPeak, endpointDelta };
    }
    const retriggers = [retrigger(false, false), retrigger(true, true)];
    return { cancellations, retriggers, sheet: sheet.toDataURL('image/png') };
  }

  function playbackStress() {
    const start = begin();
    const samples = [];
    for (const tick of config.stressTicks) {
      draw(start + tick / 60);
      const previous = stressReferences.get(tick);
      const difference = changedPixels(previous, pixels());
      if (difference > 30) throw Error('Sparse playback diverged at ' + tick / 60 + ' seconds');
      samples.push({ t: tick / 60, changedPixels: difference });
      if (tick === 75) {
        const frozen = pixels();
        draw(start + tick / 60);
        if (changedPixels(frozen, pixels())) throw Error('Frozen clock advanced the animation');
      }
    }
    return { scenario: 'Sparse draw calls emulate lost frames and a hidden-window resume. Repeated time emulates a paused timeline.', samples };
  }

  function endpointPreflight() {
    const start = begin();
    draw(start);
    const first = pixels();
    draw(start + 1.31);
    draw(start + duration);
    const changed = changedPixels(first, pixels());
    if (changed) throw Error('Neutral preflight differs in ' + changed + ' pixels');
    return { changedPixels: changed };
  }

  function eventFrame(clip, index) {
    const t = index / clip.fps;
    if (clip.kind === 'baseline') {
      draw(t < clip.at ? t : t - clip.at, { gesture: t >= clip.at });
      return image();
    }
    if (!eventApplied && t >= clip.at) {
      if (clip.kind === 'cancel') preview.cancel(anchor + clip.at);
      else preview.start(anchor + clip.at);
      eventApplied = true;
    }
    draw(anchor + t);
    const title = clip.kind === 'cancel' ? '中断' : '再次触发';
    context.fillStyle = '#acb6cc';
    context.font = 14 * deviceScale + 'px "Noto Sans CJK SC", sans-serif';
    context.fillText(t.toFixed(2) + ' s   /   ' + title + ' ' + clip.at.toFixed(2) + ' s', 18 * deviceScale, (height - 20) * deviceScale);
    if (index + 1 === clip.frameCount && clip.kind === 'retrigger') anchor += 4;
    return image();
  }

  window.qa = {
    glRenderer,
    begin,
    frame(fps, index) {
      const t = index / fps;
      const state = draw(anchor + t);
      if (fps === 60 && index === 0) reference = pixels();
      if (fps === 60 && config.stressTicks.includes(index)) stressReferences.set(index, pixels());
      return { t, ...state, image: image() };
    },
    mainSheet,
    baselineReview,
    neutralReview,
    interruptionReview,
    playbackStress,
    endpointPreflight,
    eventFrame,
    resourceStatus() {
      const jsHeapUsedBytes = performance.memory?.usedJSHeapSize ?? null;
      return { jsHeapUsedBytes, glError: gl.getError(), contextLost: gl.isContextLost(), ...preview.resourceStats?.() };
    },
    dispose: () => preview.dispose(),
  };
}

async function electronMain(config, origin, profile, scratch, mode) {
  const { app, BrowserWindow } = require('electron');
  const fs = require('node:fs/promises');
  const { createHash } = require('node:crypto');
  const { join } = require('node:path');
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
  try {
    const window = new BrowserWindow({ show: false, width: 900, height: 720,
      webPreferences: { backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const page = window.webContents;
    page.on('render-process-gone', (_event, details) => fail(Error(JSON.stringify(details))));
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    page.session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith(origin + '/') }));
    async function open(path) {
      await window.loadURL(origin + path);
      for (let poll = 0; poll < 200; poll++) {
        const status = await page.executeJavaScript('({ ready: Boolean(window.qa), failure: window.qaFailure })');
        if (status.failure) throw Error(status.failure);
        if (status.ready) return;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      throw Error('Preview readiness timed out');
    }
    const evaluate = async expression => {
      const result = await page.executeJavaScript(`(async () => {
        try { const value = await (${expression}); return { value, failure: window.qaFailure }; }
        catch (error) { return { failure: String(error?.stack || error) }; }
      })()`);
      if (result.failure) throw Error(result.failure);
      return result.value;
    };
    if (mode === '--lab') {
      await open('/lab');
      console.log('Motion Lab ready on ' + await evaluate('qa.glRenderer'));
      window.show();
      window.once('close', () => { closing = true; });
      await new Promise(resolve => window.once('closed', resolve));
      app.quit();
      return;
    }
    await open('/');
    const verifying = mode === '--verify-existing';
    const fromDataURL = data => Buffer.from(data.split(',')[1], 'base64');
    const sha256 = value => createHash('sha256').update(value).digest('hex');
    const metadata = { ...config, glRenderer: await evaluate('qa.glRenderer'), renditions: [] };
    async function resourceSnapshot(phase) {
      const browser = await evaluate('qa.resourceStatus()');
      if (browser.glError || browser.contextLost) throw Error('GL state failed at ' + phase);
      const processes = app.getAppMetrics().map(({ type, memory, cpu }) => ({ type, memory, cpu }));
      return { phase, browser, processes };
    }
    metadata.resources = [await resourceSnapshot('ready')];
    function framePath(directory, index) {
      return join(directory, 'frame-' + String(index).padStart(4, '0') + '.png');
    }
    async function captureEvent(clip) {
      const frameDirectory = join(scratch, clip.kind);
      await fs.mkdir(frameDirectory);
      if (clip.kind !== 'baseline') await evaluate('qa.begin()');
      for (let index = 0; index < clip.frameCount; index++) {
        const data = await evaluate('qa.eventFrame(' + JSON.stringify(clip) + ',' + index + ')');
        await fs.writeFile(framePath(frameDirectory, index), fromDataURL(data));
      }
    }
    if (!verifying) {
      console.log('Capturing fixed-input Classic baseline');
      await fs.writeFile(join(scratch, 'baseline-classic-stills.png'), fromDataURL(await evaluate('qa.baselineReview()')));
    }
    metadata.endpointPreflight = await evaluate('qa.endpointPreflight()');
    if (!verifying) await captureEvent(config.eventClips.find(clip => clip.kind === 'baseline'));
    const neutral = await evaluate('qa.neutralReview()');
    metadata.neutral = neutral.metrics;
    await fs.writeFile(join(scratch, 'neutral-comparison.png'), fromDataURL(neutral.image));
    for (const fps of config.rates) {
      console.log((verifying ? 'Validating preserved ' : 'Sampling independent ') + fps + ' fps sequence');
      const frameCount = config.duration * fps;
      const frameDirectory = join(scratch, String(fps));
      const stateFile = join(scratch, 'capture-' + fps + '.json');
      let frames = [];
      if (verifying) {
        frames = JSON.parse(await fs.readFile(stateFile, 'utf8'));
        if (frames.length !== frameCount + 1) throw Error('Incomplete preserved ' + fps + ' fps capture');
        for (const [index, frame] of frames.entries()) {
          if (frame.t !== index / fps || sha256(await fs.readFile(framePath(frameDirectory, index))) !== frame.pngSha256) {
            throw Error('Preserved frame changed at ' + fps + ' fps frame ' + index);
          }
        }
        if (fps === 60) {
          await evaluate('qa.begin()');
          for (const tick of [0, ...config.stressTicks]) {
            const { image } = await evaluate('qa.frame(60,' + tick + ')');
            if (sha256(fromDataURL(image)) !== frames[tick].pngSha256) {
              throw Error('Software checkpoint disagrees with preserved 60 fps frame ' + tick);
            }
          }
        }
      } else {
        await fs.mkdir(frameDirectory);
        await evaluate('qa.begin()');
        for (let index = 0; index <= frameCount; index++) {
          const { image, ...state } = await evaluate('qa.frame(' + [fps, index].join(',') + ')');
          const png = fromDataURL(image);
          await fs.writeFile(framePath(frameDirectory, index), png);
          frames.push({ ...state, pngSha256: sha256(png) });
        }
        await fs.writeFile(stateFile, JSON.stringify(frames));
      }
      const neutralHash = frames[0].pngSha256;
      if (neutralHash !== frames.at(-1).pngSha256 || neutralHash !== frames.at(-2).pngSha256) {
        throw Error(fps + ' fps endpoint differs from the initial PNG frame');
      }
      metadata.renditions.push({ fps, frameCount, neutralHash, frames });
    }
    metadata.resources.push(await resourceSnapshot(verifying ? 'after source-frame verification checkpoints' : 'after full greeting clips'));
    console.log('Checking interruption and retrigger continuity');
    const interruption = await evaluate('qa.interruptionReview()');
    const sheet = await evaluate('qa.mainSheet()');
    metadata.cancellations = interruption.cancellations;
    metadata.retriggers = interruption.retriggers;
    metadata.playbackStress = await evaluate('qa.playbackStress()');
    metadata.softwareDrawCompletionMs = sheet.softwareDrawCompletionMs;
    await fs.writeFile(join(scratch, 'keyframes.png'), fromDataURL(sheet.image));
    await fs.writeFile(join(scratch, 'interruptions.png'), fromDataURL(interruption.sheet));
    if (!verifying) {
      for (const clip of config.eventClips.filter(clip => clip.kind !== 'baseline')) await captureEvent(clip);
    }
    metadata.resources.push(await resourceSnapshot('after interruption and retrigger'));
    await evaluate('qa.dispose()');
    metadata.resources.push(await resourceSnapshot('after dispose'));
    await fs.writeFile(join(scratch, 'capture.json'), JSON.stringify(metadata));
    await open('/lab');
    const lab = await evaluate(`(async () => {
      qa.reset();
      qa.seek(1.00);
      const seekTime = qa.time;
      qa.step(1);
      const steppedTime = qa.time;
      qa.step(-1);
      const previousTime = qa.time;
      qa.play();
      const playbackTrace = [previousTime];
      for (let poll = 0; poll < 40 && qa.time <= 1; poll++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        playbackTrace.push(qa.time);
      }
      qa.pause();
      const pausedTime = qa.time;
      await new Promise(resolve => setTimeout(resolve, 60));
      const stableTime = qa.time;
      const screenshot = qa.screenshot();
      qa.seek(1.15);
      const withoutOverlays = qa.screenshot();
      for (const id of ['overlay-bones', 'overlay-ik', 'overlay-elbow', 'overlay-gaze', 'overlay-cuff']) {
        document.getElementById(id).click();
      }
      const withOverlays = qa.screenshot();
      document.getElementById('secondary').click();
      const withoutSecondary = qa.screenshot();
      qa.reset();
      const resetTime = qa.time;
      return { seekTime, steppedTime, previousTime, playbackTrace, pausedTime, stableTime, resetTime,
        screenshot: screenshot.startsWith('data:image/png;'), overlays: withOverlays !== withoutOverlays,
        secondaryToggle: withoutSecondary !== withOverlays, glRenderer: qa.glRenderer };
    })()`);
    if (lab.seekTime !== 1 || Math.abs(lab.steppedTime - (1 + 1 / 60)) > 1e-6 || Math.abs(lab.previousTime - 1) > 1e-6 ||
        !(lab.pausedTime > 1) || lab.playbackTrace.some((seconds, index) => index > 0 && seconds < lab.playbackTrace[index - 1]) ||
        lab.pausedTime !== lab.stableTime || lab.resetTime !== 0 || !lab.screenshot ||
        !lab.overlays || !lab.secondaryToggle || !/SwiftShader/i.test(lab.glRenderer)) {
      throw Error('Motion Lab controls failed: ' + JSON.stringify(lab));
    }
    metadata.motionLab = lab;
    await evaluate('qa.dispose()');
    await fs.writeFile(join(scratch, 'capture.json'), JSON.stringify(metadata));
    closing = true;
    window.destroy();
    app.quit();
  } catch (error) {
    fail(error);
  }
}

async function exportCapture(scratch, getAbort) {
  const metadata = JSON.parse(await readFile(join(scratch, 'capture.json'), 'utf8'));
  const [sixty, thirty] = metadata.renditions;
  const pixelDifferences = [];
  let maxMetricDelta = 0;
  async function decodedFrame(fps, index) {
    const path = join(scratch, String(fps), 'frame-' + String(index).padStart(4, '0') + '.png');
    const { stdout } = await runFile('ffmpeg', ['-v', 'error', '-threads', '1', '-i', path,
      '-threads', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { encoding: 'buffer', maxBuffer: 4 * 1024 * 1024 });
    return stdout;
  }
  for (const [index, frame] of thirty.frames.entries()) {
    const other = sixty.frames[index * 2];
    for (const name of Object.keys(frame.metrics)) {
      maxMetricDelta = Math.max(maxMetricDelta, Math.abs(frame.metrics[name] - other.metrics[name]));
    }
    if (frame.pngSha256 === other.pngSha256) continue;
    if (index === thirty.frameCount) throw Error('The exact 3.00-second endpoint differs across cadences');
    const a = await decodedFrame(30, index), b = await decodedFrame(60, index * 2);
    let changed = 0, maxChannelDelta = 0;
    for (let offset = 0; offset < a.length; offset += 4) {
      const delta = Math.max(Math.abs(a[offset] - b[offset]), Math.abs(a[offset + 1] - b[offset + 1]),
        Math.abs(a[offset + 2] - b[offset + 2]), Math.abs(a[offset + 3] - b[offset + 3]));
      maxChannelDelta = Math.max(delta, maxChannelDelta);
      changed += Number(delta > 0);
    }
    if (maxChannelDelta > 2 || changed > 30) throw Error('Visible cadence difference at ' + frame.t + ' seconds');
    pixelDifferences.push({ t: frame.t, changedPixels: changed, maxChannelDelta });
  }
  if (maxMetricDelta > 1e-6) throw Error('Deformation metrics depend on cadence: ' + maxMetricDelta);
  metadata.cadence = {
    sharedSamples: thirty.frames.length, exactPngMatches: thirty.frames.length - pixelDifferences.length,
    pixelDifferences, maxMetricDelta,
  };
  const artifacts = ['baseline-classic-stills.png', 'neutral-comparison.png', 'keyframes.png', 'interruptions.png'];
  for (const rendition of [...metadata.renditions, ...metadata.eventClips]) {
    if (getAbort()) throw Error('Preview interrupted by ' + getAbort());
    const { fps, frameCount } = rendition;
    const name = rendition.name ?? 'white-dragon-gentle-greeting-' + fps + 'fps.mp4';
    const file = join(scratch, name);
    await runFile('/usr/bin/nice', ['-n', '12', 'ffmpeg', '-v', 'error', '-y', '-threads', '2', '-filter_threads', '1',
      '-framerate', String(fps), '-i', join(scratch, rendition.kind ?? String(fps), 'frame-%04d.png'), '-frames:v', String(frameCount),
      '-c:v', 'libx264', '-threads', '2', '-preset', 'fast', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file]);
    const probe = await runFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=width,height,avg_frame_rate,duration,nb_frames', '-of', 'json', file]);
    const stream = JSON.parse(probe.stdout).streams[0];
    if (stream.width !== config.width * config.deviceScale || stream.height !== config.height * config.deviceScale ||
      stream.avg_frame_rate !== fps + '/1' || Number(stream.duration) !== frameCount / fps || Number(stream.nb_frames) !== frameCount) {
      throw Error('Unexpected encoded stream: ' + JSON.stringify(stream));
    }
    rendition.encoded = { file: name, ...stream };
    artifacts.push(name);
  }
  if (getAbort()) throw Error('Preview interrupted by ' + getAbort());
  const summarize = values => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    return { samples: sorted.length, p50: sorted[Math.floor((sorted.length - 1) * .50)],
      p95: sorted[Math.floor((sorted.length - 1) * .95)], max: sorted.at(-1) };
  };
  metadata.softwareTiming = {
    units: 'milliseconds',
    note: 'SwiftShader software measurements in the isolated fixture. WebGL submission can precede draw completion.',
    byRate: metadata.renditions.map(({ fps, frames }) => ({ fps,
      pose: summarize(frames.map(frame => frame.timings?.poseMs)),
      webglSubmit: summarize(frames.map(frame => frame.timings?.renderSubmitMs)),
      previewDraw: summarize(frames.map(frame => frame.submitMs)),
    })),
    softwareDrawCompletion: summarize(metadata.softwareDrawCompletionMs.map(frame => frame.completeMs)),
  };
  metadata.sourceHashes = hashes;
  metadata.rendererInstances = 1;
  if (priorCapture) {
    metadata.captureProvenance = {
      preservedMainAndEventFrames: true,
      captureSourceHashes: priorCapture.hashes,
      captureLogSha256: digest(await readFile(join(scratch, 'process.log'))),
      verificationLogSha256: digest(await readFile(join(scratch, 'verification-process.log'))),
      resourcesScope: 'Process snapshots were taken during checkpoint verification. Per-rate timings are from the preserved full captures.',
    };
  }
  metadata.completedAt = new Date().toISOString();
  await writeFile(join(scratch, 'preview-metadata.json'), JSON.stringify(metadata, null, 2) + '\n');
  artifacts.push('preview-metadata.json');
  await mkdir(output, { recursive: true });
  for (const file of artifacts) await rename(join(scratch, file), join(output, file));
  return { output, artifacts, glRenderer: metadata.glRenderer, cadence: metadata.cadence };
}

await mkdir(runtime, { recursive: true });
try {
  await mkdir(lock);
} catch (error) {
  if (error.code === 'EEXIST') throw Error(`Another visual QA owns ${lock}`);
  throw error;
}
let scratch, profile, server, child, closed, childFinished = false, finished = false, deadline, forcedStop;
let stdout = '', stderr = '', aborted;
function signalChild(signal) {
  if (!child?.pid || childFinished) return;
  try { process.kill(-child.pid, signal); }
  catch (error) { if (error.code !== 'ESRCH') throw error; }
}
function abort(signal) {
  aborted = signal;
  signalChild('SIGTERM');
  forcedStop ??= setTimeout(() => signalChild('SIGKILL'), 3000);
}
const onInterrupt = () => abort('SIGINT');
const onTerminate = () => abort('SIGTERM');
process.once('SIGINT', onInterrupt);
process.once('SIGTERM', onTerminate);
try {
  await writeFile(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, task: 'white-dragon-gentle-greeting-preview', startedAt: new Date().toISOString() }));
  scratch = priorCapture?.path ?? await mkdtemp(join(runtime, 'gentle-greeting-preview-'));
  if (!priorCapture) await writeFile(join(scratch, 'source-at-capture.json'), JSON.stringify({ config, hashes }));
  profile = await mkdtemp(join(tmpdir(), 'astra-gentle-greeting-'));
  const routes = new Map([
    ['/', ['text/html', '<!doctype html><meta charset="utf-8"><title>White Dragon preview</title><script src="/init"></script><script type="module" src="/scene"></script>']],
    ['/init', ['text/javascript', `window.qaFailure = null;
      function showFailure(error) {
        window.qaFailure = String(error);
        const status = document.getElementById('status');
        if (status) { status.textContent = '预览出错 · ' + window.qaFailure; status.setAttribute('data-error', ''); }
      }
      window.addEventListener('error', e => showFailure(e.error || e.message || 'Preview load failed'), true);
      window.addEventListener('unhandledrejection', e => showFailure(e.reason));`]],
    ['/scene', ['text/javascript', `import { createGentleGreetingPreview } from ${JSON.stringify(entry)};
      await (${sceneMain.toString()})(createGentleGreetingPreview, ${JSON.stringify(config)});`]],
    ['/lab', ['text/html', labHtml]],
    ['/lab.css', ['text/css', labCss]],
    ['/lab-scene', ['text/javascript', `import { createGentleGreetingPreview } from ${JSON.stringify(entry)};
      await (${labMain.toString()})(createGentleGreetingPreview, ${JSON.stringify(config)});`]],
    [artworkRoute, ['image/png', artwork]],
    ...[...modules].map(([route, code]) => [route, ['text/javascript', code]]),
  ]);
  server = createServer((request, response) => {
    const asset = request.method === 'GET' && routes.get(request.url);
    if (!asset) return response.writeHead(404).end();
    response.writeHead(200, {
      'content-type': asset[0], 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    }).end(asset[1]);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const runner = join(profile, 'main.cjs');
  await writeFile(runner, `(${electronMain.toString()})(${[config, origin, profile, scratch, mode].map(JSON.stringify).join(',')}).catch(error => { console.error(error); process.exit(1); });`);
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
  if (mode !== '--lab') deadline = setTimeout(() => abort('render timeout'), verifying ? 90000 : 420000);
  const exit = await closed;
  clearTimeout(deadline);
  await writeFile(join(scratch, verifying ? 'verification-process.log' : 'process.log'), stdout + '\n--- stderr ---\n' + stderr);
  if (aborted) throw Error('Preview interrupted by ' + aborted);
  if (exit.code !== 0 || /EGL_CONTEXT_LOST|GPU process exited unexpectedly|WEBGL_CONTEXT_LOST/i.test(stderr + stdout)) {
    throw Error('Isolated renderer failed: ' + JSON.stringify(exit) + '\n' + stderr.slice(-3500));
  }

  if (mode !== '--lab') console.log(JSON.stringify(await exportCapture(scratch, () => aborted)));
  finished = true;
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
  if (scratch && finished && !priorCapture) await rm(scratch, { recursive: true, force: true });
  await rm(lock, { recursive: true, force: true });
  if (scratch && !finished) console.error('Incomplete capture retained in ' + scratch);
}
