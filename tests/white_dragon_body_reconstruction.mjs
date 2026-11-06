/** Isolated reconstruction review. --prepare compiles the preview without opening Electron. */
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from '../apps/desktop/node_modules/typescript/lib/typescript.js';

const script = fileURLToPath(import.meta.url), root = resolve(dirname(script), '..');
const desktop = join(root, 'apps/desktop'), source = join(desktop, 'src/renderer/src');
const runtime = join(root, '.runtime'), lock = join(runtime, 'astra-visual-qa.lock');
const project = join(root, 'docs/white-dragon-body-reconstruction');
const [mode = '--prepare', variant, ...extra] = process.argv.slice(2);
if (extra.length || !['--prepare', '--render'].includes(mode) || variant && !['--retake', '--coordinated'].includes(variant)) {
  throw Error('Use --prepare or --render with optional --retake or --coordinated');
}
const retake = variant === '--retake';
const coordinated = variant === '--coordinated';
const output = join(project, 'review', coordinated ? 'coordinated' : retake ? 'retake' : '');

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceHashes = {};
async function readSource(file) {
  const bytes = await readFile(file);
  sourceHashes[relative(root, file)] = sha(bytes);
  return bytes;
}
const routes = new Map();
await readSource(script);
const main = (await readSource(join(desktop, 'src/main/index.ts'))).toString();
const pet = main.match(/\bconst petWindowSize\s*=\s*\{\s*width:\s*(\d+),\s*height:\s*(\d+)\s*\}/);
if (!pet) throw Error('Unknown pet dimensions');
const view = { width: Number(pet[1]), height: Number(pet[2]), deviceScale: 2 };
for (const route of ['/characters/white-dragon.png', '/characters/white-dragon-v1a4/lower-underpaint.png',
  '/characters/white-dragon-v1a4/front-leg-hidden-guide.png']) {
  routes.set(route, ['image/png', await readSource(join(desktop, 'src/renderer/public', route))]);
}
let keys = null;
if (retake) {
  const reference = join(project, 'reference');
  keys = JSON.parse((await readSource(join(reference, 'retake-keys.json'))).toString());
  if (Array.isArray(keys?.keys)) keys = keys.keys;
  if (!Array.isArray(keys) || keys.length !== 4
    || keys.map(key => key.id).join() !== 'K0,K1,B1,K2'
    || keys[0].amount !== 0 || keys.at(-1).amount !== 1
    || keys.some((key, i) => !Number.isFinite(key.amount) || key.amount < 0 || key.amount > 1
      || i > 0 && key.amount <= keys[i - 1].amount || !/^[a-z0-9-]+\.png$/.test(key.gray))) {
    throw Error('Invalid retake key pose manifest');
  }
  for (const key of keys) {
    routes.set('/retake-gray/' + key.id + '.png', ['image/png', await readSource(join(reference, key.gray))]);
    if (key.target) {
      const sourcePath = resolve(project, key.target);
      if (!sourcePath.startsWith(project + '/') || !sourcePath.endsWith('.png')) throw Error('Invalid retake target');
      routes.set('/retake-target/' + key.id + '.png', ['image/png', await readSource(sourcePath)]);
    }
  }
  const retakeArt = join(desktop, 'src/renderer/public/characters/white-dragon-retake');
  const names = await readdir(retakeArt).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  for (const name of names.sort()) {
    if (/^[a-z0-9-]+\.png$/.test(name)) {
      routes.set('/characters/white-dragon-retake/' + name, ['image/png', await readSource(join(retakeArt, name))]);
    }
  }
}
if (sha(routes.get('/characters/white-dragon.png')[1]) !== '3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28') {
  throw Error('Original image has changed');
}
async function module(file) {
  const route = '/modules/' + relative(source, file);
  if (routes.has(route)) return route;
  routes.set(route, null);
  const result = ts.transpileModule((await readSource(file)).toString(), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    reportDiagnostics: true,
  });
  if (result.diagnostics?.some(item => item.category === ts.DiagnosticCategory.Error)) throw Error('Cannot compile ' + file);
  let code = result.outputText;
  for (const match of code.matchAll(/\b(?:from|import)\s*(['"])([^'"]+)\1/g)) {
    const id = match[2];
    const dep = id.startsWith('@/') ? join(source, id.slice(2) + '.ts') : resolve(dirname(file), id + '.ts');
    if (!(id.startsWith('@/') || id.startsWith('.')) || !dep.startsWith(source + '/')) {
      throw Error('External import in preview: ' + id);
    }
    code = code.replace(match[0], match[0].replace(id, await module(dep)));
  }
  routes.set(route, ['text/javascript', code]);
  return route;
}
const entry = await module(join(source, 'utils/white-dragon-body-reconstruction.ts'));
const coordinatedEntry = coordinated ? await module(join(source, 'utils/white-dragon-coordinated-greeting.ts')) : null;
const playbackEntry = coordinated ? await module(join(source, 'utils/white-dragon-greeting-playback.ts')) : null;
if (coordinated) {
  for (let index = 0; index < 6; index++) {
    const id = `K${index}`;
    const file = join(project, 'reference/coordinated', `${id}-gray.png`);
    const bytes = await readSource(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!bytes && mode === '--render') throw Error('Missing same-pose Blender reference: ' + file);
    if (bytes) routes.set(`/coordinated-gray/${id}.png`, ['image/png', bytes]);
  }
}
if (mode === '--prepare') {
  console.log(JSON.stringify({ view, sourceHashes, gpuStarted: false, retake, keys, coordinated }, null, 2));
  process.exit(0);
}

async function scene(create, view, keys, coordinated) {
  const artwork = document.createElement('canvas');
  artwork.addEventListener('webglcontextlost', () => { window.qaFailure = 'WEBGL_CONTEXT_LOST'; });
  document.body.append(artwork);
  const contexts = new Set(), originalContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    const context = originalContext.call(this, type, ...args);
    if (context && ['webgl', 'webgl2', 'experimental-webgl'].includes(type)) contexts.add(context);
    return context;
  };
  const preview = await create(artwork, { coordinatedReview: Boolean(coordinated) });
  const gl = artwork.getContext('webgl2'), info = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
  if (!/SwiftShader/i.test(renderer || '') || contexts.size !== 1) throw Error('Expected one software WebGL2 context');
  const layout = preview.drawReference(view);
  const snapshot = document.createElement('canvas');
  const { width, height } = artwork;
  snapshot.width = width; snapshot.height = height;
  const context = snapshot.getContext('2d', { willReadFrequently: true });
  function copy() {
    context.clearRect(0, 0, width, height);
    context.drawImage(artwork, 0, 0);
    return context.getImageData(0, 0, width, height).data;
  }
  const reference = copy();
  const backing = view.deviceScale;
  const toCrop = ([x0, y0, x1, y1]) => {
    const x = n => Math.round(backing * (layout.left + layout.width * n / 903) / 2) * 2;
    const y = n => Math.round(backing * (layout.top + layout.height * n / 1379) / 2) * 2;
    return { x: x(x0), y: y(y0), width: x(x1) - x(x0), height: y(y1) - y(y0) };
  };
  const crops = { arm: toCrop([435, 230, 765, 680]), knee: toCrop([275, 645, 455, 1225]),
    shoe: toCrop([316, 1020, 536, 1375]) };
  const fps = 60, clipTime = coordinated?.whiteDragonGreetingPlaybackDuration ?? 2.4;
  const coordinatedKeys = coordinated?.whiteDragonCoordinatedGreetingKeys.map(key =>
    key.id === 'K5' ? { ...key, seconds: clipTime } : key);
  const duration = Math.round(clipTime * fps);
  const holdTime = .1;
  const clamp = (x, min = 0, max = 1) => Math.max(min, Math.min(max, x));
  const amount = (index, rate) => {
    // Solve each cadence at its own sample time. Mirroring the sample index
    // keeps the outward and return timestamps numerically identical.
    const end = Math.round(clipTime * rate), hold = Math.round(holdTime * rate);
    const t = clamp((Math.min(index, end - index) - hold) / (end / 2 - hold));
    return t * t * t * (10 + t * (-15 + t * 6));
  };
  function delta(frame, previous) {
    let original = 0, adjacent = 0, maximum = 0;
    for (let i = 0; i < frame.length; i += 4) {
      const a = frame[i + 3], b = previous[i + 3];
      if (a !== reference[i + 3] || frame[i] !== reference[i] || frame[i + 1] !== reference[i + 1]
        || frame[i + 2] !== reference[i + 2]) original++;
      const diff = Math.max(Math.abs(a - b), Math.abs(frame[i] * a - previous[i] * b) / 255,
        Math.abs(frame[i + 1] * a - previous[i + 1] * b) / 255, Math.abs(frame[i + 2] * a - previous[i + 2] * b) / 255);
      if (diff > 12) adjacent++;
      maximum = Math.max(maximum, diff);
    }
    return { original, adjacent, maximum };
  }
  const png = () => snapshot.toDataURL();
  const neutralFace = { leftBlink: 0, rightBlink: 0, mouth: 0 };
  function drawCoordinated(pose, channel, coordinatedShapes) {
    const metrics = preview.draw(pose.arm, pose.leg,
      { ...view, face: { ...neutralFace, ...pose.face } },
      { channel: channel === 'C' ? 'C' : 'D', coordinatedShapes, waist: pose.waist });
    const rgba = copy();
    if (channel === 'B') {
      // Render the outline from the exact same dressed geometry as channel D.
      context.globalCompositeOperation = 'source-in';
      context.fillStyle = '#ecebf2';
      context.fillRect(0, 0, width, height);
      context.globalCompositeOperation = 'source-over';
    }
    return { ...pose, metrics, rgba };
  }
  function draw(path, t, channel, corrective) {
    const arm = path === 'knee' ? 0 : t, leg = path === 'arm' ? 0 : t;
    return { arm, leg, metrics: preview.draw(arm, leg, view, keys ? { channel, corrective } : false) };
  }
  async function referenceImage(url, rect = [0, 0, 903, 1379]) {
    const image = new Image();
    image.src = url;
    await image.decode();
    const [x, y, w, h] = rect;
    if (image.naturalWidth !== w || image.naturalHeight !== h || x < 0 || y < 0 || x + w > 903 || y + h > 1379) {
      throw Error('Expected registered retake image ' + url);
    }
    context.clearRect(0, 0, width, height);
    context.drawImage(image, (layout.left + x / 903 * layout.width) * backing, (layout.top + y / 1379 * layout.height) * backing,
      w / 903 * layout.width * backing, h / 1379 * layout.height * backing);
    return png();
  }
  let previous = reference;
  let performance;
  window.qa = {
    metadata: { view, layout, renderer, contexts: contexts.size, fps, duration, crops, width, height,
      retake: Boolean(keys), coordinated: Boolean(coordinated), clipTime,
      keys: coordinatedKeys ?? keys },
    original() {
      preview.drawReference(view);
      copy();
      return png();
    },
    frame(path, index, rate = fps) {
      if (index === 0) previous = reference;
      if (coordinated) {
        if (index === 0) performance = coordinated.createWhiteDragonGreetingPlayback();
        const { rgba, ...pose } = drawCoordinated(performance.sample(index / rate), 'D');
        const pixels = delta(rgba, previous);
        previous = rgba;
        return { png: png(), ...pose, pixels };
      }
      const pose = draw(path, amount(index, rate), 'D', true);
      const rgba = copy(), pixels = delta(rgba, previous);
      previous = rgba;
      return { png: png(), ...pose, pixels };
    },
    async key(id, channel, corrective = true) {
      if (coordinated) {
        const key = coordinatedKeys.find(record => record.id === id);
        if (!key) throw Error('Unknown coordinated key ' + id);
        if (channel === 'A') return { png: await referenceImage('/coordinated-gray/' + id + '.png') };
        const sampled = coordinated.createWhiteDragonGreetingPlayback().sample(key.seconds);
        if (channel === 'D1') {
          const metrics = preview.draw(sampled.arm, sampled.leg,
            { ...view, deviceScale: 1, face: { ...neutralFace, ...sampled.face } }, { channel: 'D', waist: sampled.waist });
          const actual = document.createElement('canvas');
          actual.width = artwork.width; actual.height = artwork.height;
          actual.getContext('2d').drawImage(artwork, 0, 0);
          return { ...sampled, metrics, png: actual.toDataURL() };
        }
        const poseInput = channel === 'D-no-waist' ? { ...sampled, waist: undefined } : sampled;
        const { rgba: _pixels, ...pose } = drawCoordinated(poseInput, channel, corrective);
        return { png: png(), ...pose };
      }
      const key = keys.find(record => record.id === id);
      if (!key) throw Error('Unknown key pose ' + id);
      if (channel === 'A' || channel === 'T') {
        const folder = channel === 'A' ? 'retake-gray' : 'retake-target';
        return { png: await referenceImage('/' + folder + '/' + id + '.png', channel === 'T' ? key.targetRect : undefined) };
      }
      const pose = draw('knee', key.amount, channel, corrective);
      copy();
      return { png: png(), ...pose };
    },
    interruption(path, trigger) {
      const index = trigger === 'rise' ? 47 : 97;
      const t = amount(index, fps);
      const velocity = (amount(index + 1, fps) - amount(index - 1, fps)) * fps / 2;
      const transitionTime = .65, total = Math.round(transitionTime * fps);
      const transition = index => {
        const u = index / total, u2 = u * u, u3 = u2 * u;
        return clamp((2 * u3 - 3 * u2 + 1) * t + (u3 - 2 * u2 + u) * transitionTime * velocity);
      };
      draw(path, t, 'D', true);
      const baseline = copy(), frozen = png();
      // A stationary timeline sample after rerender tests the actual renderer.
      // This is a lab pause/cancel trajectory, independent of the native app.
      draw(path, t, 'D', true);
      copy();
      const paused = png();
      let last = baseline;
      const samples = [];
      let start, finish;
      for (let j = 0; j <= total; j++) {
        const next = transition(j), pose = draw(path, next, 'D', true), rgba = copy();
        samples.push({ amount: next, pixels: delta(rgba, last), metrics: pose.metrics });
        if (j === 0) start = png();
        if (j === total) finish = png();
        last = rgba;
      }
      return { index, amount: t, transitionTime, samples, frozen, paused, start, finish };
    },
    coordinatedInterruption() {
      const action = coordinated.createWhiteDragonGreetingPlayback();
      const time = 92 / 60;
      const before = action.sample(time);
      drawCoordinated(before, 'D'); const start = png();
      action.stop(time);
      const stopped = action.sample(time);
      drawCoordinated(stopped, 'D'); const atStop = png();
      let after;
      for (let i = 1; i <= 120; i++) {
        after = action.sample(time + i / 60);
        drawCoordinated(after, 'D');
      }
      return { time, exactStopFrame: start === atStop, start, finish: png(), before: before.waist, after: after.waist, settled: after.done };
    },
    art: () => preview.exportArt(),
    diagnostic(leg) {
      preview.draw(0, leg, view, true);
      copy();
      return png();
    },
    dispose: () => preview.dispose(),
  };
}

async function electron(origin, scratch, profile) {
  const { app, BrowserWindow } = require('electron');
  const fs = require('node:fs/promises'), path = require('node:path'), crypto = require('node:crypto');
  app.setPath('userData', profile);
  app.on('child-process-gone', (_event, details) => {
    if (details.type === 'GPU' && details.reason !== 'clean-exit') app.exit(1);
  });
  await app.whenReady();
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true,
    nodeIntegration: false, backgroundThrottling: false } });
  win.webContents.on('render-process-gone', () => app.exit(1));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.session.webRequest.onBeforeRequest((request, callback) => callback({ cancel: !request.url.startsWith(origin + '/') }));
  await win.loadURL(origin + '/');
  const evaluate = code => win.webContents.executeJavaScript(code);
  for (let i = 0; i < 300; i++) {
    const state = await evaluate('({ready:!!window.qa,failure:window.qaFailure})');
    if (state.failure) throw Error(state.failure);
    if (state.ready) break;
    if (i === 299) throw Error('Reconstruction preview readiness timed out');
    await new Promise(done => setTimeout(done, 50));
  }
  const write = (name, bytes) => fs.writeFile(path.join(scratch, name), bytes);
  const save = async (name, url) => {
    if (!url?.startsWith('data:image/png;base64,')) throw Error('Invalid preview PNG ' + name);
    const data = Buffer.from(url.slice(22), 'base64');
    await write(name, data);
    return crypto.createHash('sha256').update(data).digest('hex');
  };
  const metadata = await evaluate('qa.metadata'), samples = {}, alternateSamples = {};
  for (const rate of metadata.retake || metadata.coordinated ? [60, 30] : [60]) {
    for (const action of metadata.coordinated ? ['greeting'] : metadata.retake ? ['arm', 'knee'] : ['arm', 'knee', 'both']) {
      const results = rate === 60 ? samples : alternateSamples;
      const name = rate === 60 ? action : action + '-30hz';
      results[action] = [];
      for (let i = 0; i <= Math.round(metadata.clipTime * rate); i++) {
        const { png, ...frame } = await evaluate(`qa.frame(${JSON.stringify(action)},${i},${rate})`);
        frame.sha256 = await save(`${name}-${String(i).padStart(3, '0')}.png`, png);
        results[action].push(frame);
      }
      console.log('Captured ' + action + ' at ' + rate + ' Hz, ' + results[action].length + ' frames');
    }
  }
  const keySamples = {}, interruptions = {};
  if (metadata.coordinated) {
    await save('reference-rendered.png', await evaluate('qa.original()'));
    for (const key of metadata.keys) for (const channel of ['A', 'B', 'C', 'D', 'D1']) {
      const name = `${key.id}-${channel}`;
      const { png, ...state } = await evaluate(`qa.key(${JSON.stringify(key.id)},${JSON.stringify(channel)})`);
      keySamples[name] = { ...state, sha256: await save(name + '.png', png) };
    }
    const { png, ...state } = await evaluate('qa.key("K3","D",false)');
    keySamples['K3-D-off'] = { ...state, sha256: await save('K3-D-off.png', png) };
    const { png: waistOff, ...waistState } = await evaluate('qa.key("K1","D-no-waist")');
    keySamples['K1-D-no-waist'] = { ...waistState, sha256: await save('K1-D-no-waist.png', waistOff) };
    const { start, finish, ...stop } = await evaluate('qa.coordinatedInterruption()');
    await save('greeting-stop-start.png', start);
    await save('greeting-stop-finish.png', finish);
    interruptions.greeting = { ...stop, exactReturn: finish === await evaluate('qa.original()') };
  } else if (metadata.retake) {
    await save('reference-rendered.png', await evaluate('qa.original()'));
    for (const key of metadata.keys) {
      for (const channel of ['A', 'B', 'C', 'D', ...(key.target ? ['T'] : [])]) {
        const { png, ...state } = await evaluate(`qa.key(${JSON.stringify(key.id)},${JSON.stringify(channel)})`);
        const name = `${key.id}-${channel}`;
        keySamples[name] = { ...state, sha256: await save(name + '.png', png) };
      }
    }
    for (const channel of ['B', 'C', 'D']) {
      const { png, ...state } = await evaluate(`qa.key("K2",${JSON.stringify(channel)},false)`);
      const name = `K2-${channel}-off`;
      keySamples[name] = { ...state, sha256: await save(name + '.png', png) };
    }
    for (const action of ['arm', 'knee']) for (const trigger of ['rise', 'return']) {
      const { frozen, paused, start, finish, ...state } = await evaluate(
        `qa.interruption(${JSON.stringify(action)},${JSON.stringify(trigger)})`);
      const name = action + '-cancel-' + trigger;
      const frozenHash = await save(name + '-paused.png', paused);
      const startHash = await save(name + '-start.png', start);
      await save(name + '-return.png', finish);
      interruptions[name] = {
        ...state,
        pauseExact: frozen === paused,
        noJumpAtCancel: frozen === start && frozenHash === startHash,
        exactReturn: finish === await evaluate('qa.original()'),
      };
    }
  } else {
    for (const [name, amount] of [['neutral', 0], ['half', .5], ['peak', 1]]) {
      await save('leg-structure-' + name + '.png', await evaluate('qa.diagnostic(' + amount + ')'));
    }
  }
  const { layers, reference, ...art } = await evaluate('qa.art()');
  await fs.mkdir(path.join(scratch, 'art-source'));
  await save('original-reference.png', reference);
  const originals = [];
  for (const { id, rect, label, png } of layers) {
    if (!/^[a-z0-9-]+$/.test(id)) throw Error('Invalid layer id');
    await save('art-source/' + id + '.png', png);
    originals.push({ id, rect, label, file: id + '.png' });
  }
  // Persist the pose-specific art as independent layers as well.
  const supplemental = {};
  for (const region of ['upper', 'lower']) {
    supplemental[region] = [];
    for (const { id, label, rect, png } of (art[region]?.layers || [])) {
      if (!/^[a-z0-9-]+$/.test(id)) throw Error('Invalid supplemental layer id');
      const file = region + '-' + id + '.png';
      await save('art-source/' + file, png);
      supplemental[region].push({ id, label, rect, file });
    }
  }
  await write('art-source/manifest.json', JSON.stringify({ canvas: [903, 1379], coordinates: 'Puppet crop pixels',
    anchors: art.anchors, order: 'bottom first', originals, supplemental,
    ...(metadata.retake || metadata.coordinated ? { corrective: art.lower?.corrective ?? null } : {}) }, null, 2) + '\n');
  await write('capture.json', JSON.stringify({ metadata, samples,
    ...(metadata.retake || metadata.coordinated ? { alternateSamples, keySamples, interruptions } : {}) }, null, 2));
  await evaluate('qa.dispose()');
  win.destroy();
  app.quit();
}

const abort = new AbortController(), stop = () => abort.abort();
function run(command, args, timeout) {
  return new Promise((done, reject) => {
    const child = spawn(command, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', forced;
    const kill = signal => {
      try { if (child.pid && child.exitCode === null) process.kill(-child.pid, signal); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
    };
    const cancel = () => {
      kill('SIGTERM');
      forced = setTimeout(() => kill('SIGKILL'), 2000);
    };
    const timer = setTimeout(cancel, timeout);
    abort.signal.addEventListener('abort', cancel, { once: true });
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', code => {
      clearTimeout(timer); clearTimeout(forced);
      abort.signal.removeEventListener('abort', cancel);
      if (code || code === null || abort.signal.aborted) reject(Error(command + ' failed\n' + stderr.slice(-4000)));
      else done({ stdout, stderr });
    });
  });
}

await mkdir(runtime, { recursive: true });
await mkdir(lock);
let scratch, profile, server;
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  await writeFile(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, task: 'white-dragon-body-reconstruction' }));
  scratch = await mkdtemp(join(runtime, 'body-reconstruction-'));
  profile = await mkdtemp(join(runtime, 'body-reconstruction-profile-'));
  routes.set('/', ['text/html', '<!doctype html><meta charset="utf-8"><title>Astra reconstruction</title><script src="/init"></script><script type="module" src="/scene"></script>']);
  routes.set('/init', ['text/javascript', `window.addEventListener('error', e=>{window.qaFailure=String(e.error||e.message)});
    window.addEventListener('unhandledrejection', e=>{window.qaFailure=String(e.reason)});`]);
  routes.set('/scene', ['text/javascript', `import {createWhiteDragonBodyReconstruction} from ${JSON.stringify(entry)};
    ${coordinated ? `import * as authored from ${JSON.stringify(coordinatedEntry)};
      import * as playback from ${JSON.stringify(playbackEntry)};
      const coordinated = {...authored,...playback};` : 'const coordinated = null;'}
    await (${scene.toString()})(createWhiteDragonBodyReconstruction,${JSON.stringify(view)},${JSON.stringify(keys)},coordinated);`]);
  server = createServer((request, response) => {
    const item = request.method === 'GET' && routes.get(request.url);
    if (!item) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': item[0], 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; script-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'" }).end(item[1]);
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  const runner = join(profile, 'main.cjs'), origin = 'http://127.0.0.1:' + server.address().port;
  await writeFile(runner, `(${electron.toString()})(${[origin, scratch, profile].map(JSON.stringify).join(',')})
    .catch(error=>{console.error(error);process.exit(1)});`);
  await readSource(join(root, 'tests/package_white_dragon_body_review.py'));
  await writeFile(join(scratch, 'source-hashes.json'), JSON.stringify(sourceHashes, null, 2) + '\n');
  const result = await run('/usr/bin/nice', ['-n', '12', '/usr/bin/aa-exec', '-p', 'unconfined', '--',
    join(desktop, 'node_modules/electron/dist/electron'), '--no-sandbox', '--user-data-dir=' + profile,
    '--ozone-platform=x11', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--disable-vulkan', '--disable-gpu-compositing', '--disable-background-networking', '--disable-component-update', '--disable-sync', runner], 240000);
  if (/EGL_CONTEXT_LOST|GPU process exited unexpectedly|WEBGL_CONTEXT_LOST/i.test(result.stdout + result.stderr)) {
    throw Error('Graphics loss in isolated preview');
  }
  console.log(result.stdout.trim());
  const { stdout } = await run('python3', ['-B', join(root, 'tests/package_white_dragon_body_review.py'), scratch, output], 180000);
  console.log(stdout.trim());
} finally {
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  server?.closeAllConnections();
  if (server) await new Promise(done => server.close(done));
  if (profile) await rm(profile, { recursive: true, force: true });
  await rm(lock, { recursive: true, force: true });
  if (scratch) console.log('Raw samples: ' + scratch);
}
