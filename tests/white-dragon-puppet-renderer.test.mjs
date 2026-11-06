import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const modules = {};
for (const name of ['white-dragon-rig', 'white-dragon-puppet-renderer']) {
  const exported = {};
  const code = ts.transpileModule(readFileSync(new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports: exported, require: id => modules[id], Float32Array, Uint16Array, Uint8Array });
  modules[`./${name}`] = exported;
}
const { createWhiteDragonPuppetRenderer: createRenderer, dragonPuppetRenderSize: renderSize } = modules['./white-dragon-puppet-renderer'];

/** A recording WebGL contract double: this suite performs no GPU work. */
function fixture({ textureError = false, compileFailure = false } = {}) {
  const calls = new Map(), deleted = new Set(), listeners = new Map(), uniforms = new Map();
  const frames = [], sources = [];
  let serial = 0, texture = null, vao = null;
  const record = (name, args) => {
    if (!calls.has(name)) calls.set(name, []);
    calls.get(name).push(args);
  };
  const gl = new Proxy({}, { get(_target, name) {
    if (typeof name !== 'string') return undefined;
    if (name === name.toUpperCase()) return name === 'NO_ERROR' ? 0 : name;
    return (...args) => {
      record(name, args);
      if (name.startsWith('create')) return { kind: name, id: ++serial };
      if (name.startsWith('delete')) {
        assert.ok(!deleted.has(args[0]), `${name} double release`);
        deleted.add(args[0]);
      }
      if (name === 'getShaderParameter') return !compileFailure;
      if (name === 'getProgramParameter') return true;
      if (name === 'getExtension') return null;
      if (name === 'getError') return textureError ? 1 : 0;
      if (name === 'getUniformLocation') return args[1];
      if (name.startsWith('uniform')) uniforms.set(args[0], args.slice(1));
      if (name === 'bindTexture') texture = args[1];
      if (name === 'bindVertexArray') vao = args[0];
      if (name === 'shaderSource') sources.push(args[1]);
      if (name === 'drawElements') frames.push({ texture, vao, uniforms: new Map(uniforms), args });
    };
  } });
  const canvas = {
    width: 1, height: 1,
    getContext(type, options) { record('getContext', [type, options]); return gl; },
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name, callback) { assert.equal(listeners.get(name), callback); listeners.delete(name); },
  };
  const count = name => calls.get(name)?.length ?? 0;
  return { canvas, gl, calls, count, deleted, listeners, frames, sources };
}

const quad = (id, extra = {}) => ({
  id, source: { width: 10, height: 10 }, sourceWidth: 10, sourceHeight: 10,
  vertices: new Float32Array([0, 0, 10, 0, 0, 10, 10, 10]),
  uv: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
  indices: new Uint16Array([0, 1, 2, 1, 3, 2]), ...extra,
});
const place = (part, extra = {}) => ({ part: part.id, positions: new Float32Array(part.vertices), ...extra });
const view = { width: 200, height: 200, deviceScale: 2, layout: { left: 10, top: 20, width: 100, height: 100 } };
const options = { canonicalWidth: 10, canonicalHeight: 10 };

test('28 ordered parts use one context, one texture each and persistent GPU buffers across animation', () => {
  const f = fixture();
  const parts = Array.from({ length: 28 }, (_, i) => quad(`part-${i}`));
  const placements = parts.map(part => place(part));
  const renderer = createRenderer(f.canvas, parts, options);
  assert.equal(f.count('getContext'), 1);
  assert.equal(f.count('createTexture'), 28);
  assert.equal(f.count('texImage2D'), 28);
  assert.equal(f.count('generateMipmap'), 28);
  assert.equal(f.count('createVertexArray'), 28);
  assert.equal(f.count('createBuffer'), 28 * 3);
  assert.equal(f.count('bufferData'), 28 * 3);
  for (let frame = 0; frame < 120; frame++) {
    for (const placement of placements) placement.positions[0] = frame / 100;
    renderer.draw(frame % 2 ? placements : [...placements].reverse(), view);
  }
  assert.equal(f.count('createTexture'), 28);
  assert.equal(f.count('texImage2D'), 28);
  assert.equal(f.count('createBuffer'), 28 * 3);
  assert.equal(f.count('bufferData'), 28 * 3);
  assert.equal(f.count('bufferSubData'), 28 * 120);
  assert.equal(f.count('drawElements'), 28 * 120);
  assert.equal(f.count('getContext'), 1);
  const textureOrder = f.frames.slice(0, 28).map(frame => frame.texture.id);
  assert.deepEqual(f.frames.slice(28, 56).map(frame => frame.texture.id), textureOrder.toReversed());
  assert.equal(f.canvas.width, 400);
  assert.equal(f.canvas.height, 400);
  renderer.dispose();
  assert.equal(f.count('deleteBuffer'), 84);
  assert.equal(f.count('deleteTexture'), 28);
  assert.equal(f.count('deleteVertexArray'), 28);
  assert.equal(f.count('deleteProgram'), 1);
  assert.equal(f.count('deleteShader'), 2);
});

test('canonical geometry and CSS coordinates share exactly the rendered transform', () => {
  const f = fixture(), part = quad('body');
  const renderer = createRenderer(f.canvas, [part], options);
  const placement = place(part, { positions: new Float32Array([1, 2, 9, 3, 2, 8, 8, 9]) });
  renderer.draw([placement], view);
  assert.equal(renderer.hitTest(60, 70), true);
  assert.equal(renderer.hitTest(11, 21), false, 'Bounding box is not enough: test deformed triangles');
  assert.equal(renderer.hitTest(150, 150), false);
  assert.deepEqual(f.frames[0].uniforms.get('frame'), [-.9, .8, .1, -.1]);
  placement.positions.fill(999);
  part.uv.fill(0);
  assert.equal(renderer.hitTest(60, 70), true, 'Caller mutation after draw cannot change the displayed hit snapshot');
  renderer.draw([], view);
  assert.equal(renderer.hitTest(60, 70), false, 'Removing all layers clears hits');
});

test('atlas image uploads once across all its parts and survives viewport resizing', () => {
  const f = fixture(), atlas = { width: 1024, height: 2048 };
  const parts = Array.from({ length: 28 }, (_, i) => quad(`atlas-${i}`, { source: atlas, sourceWidth: 1024, sourceHeight: 2048 }));
  const renderer = createRenderer(f.canvas, parts, options);
  const placements = parts.map(part => place(part));
  renderer.draw(placements, view);
  renderer.draw(placements, { ...view, width: 3840, height: 2160, deviceScale: 3 });
  assert.equal(f.count('createTexture'), 1);
  assert.equal(f.count('texImage2D'), 1);
  assert.equal(f.count('generateMipmap'), 1);
  assert.equal(new Set(f.frames.map(frame => frame.texture)).size, 1);
  assert.equal(f.count('createBuffer'), 84);
  assert.ok(f.canvas.width * f.canvas.height <= 2_500_000);
  renderer.dispose();
  assert.equal(f.count('deleteTexture'), 1);
});

test('alpha holes follow the painted UVs through mirrored and stretched triangles', () => {
  const mask = { width: 4, height: 4, data: new Uint8Array([0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255]) };
  const part = quad('cutout', { alphaMask: mask }), f = fixture();
  const renderer = createRenderer(f.canvas, [part], options);
  renderer.draw([place(part)], view);
  assert.equal(renderer.hitTest(22.5, 70), false);
  assert.equal(renderer.hitTest(97.5, 70), true);
  mask.data.fill(0);
  assert.equal(renderer.hitTest(97.5, 70), true, 'The mask is captured alongside the uploaded texture');
  renderer.draw([place(part, { positions: new Float32Array([10, 0, 0, 0, 10, 10, 0, 10]) })], view);
  assert.equal(renderer.hitTest(22.5, 70), true);
  assert.equal(renderer.hitTest(97.5, 70), false);
  renderer.draw([place(part, { positions: new Float32Array(8) })], view);
  assert.equal(renderer.hitTest(10, 20), false, 'Collapsed triangles have no hit area');
});

test('transparent layers pass through to visible parts and layer opacity matches compositing', () => {
  const parts = [quad('back'), quad('front', { alphaMask: { width: 1, height: 1, data: new Uint8Array([0]) } })];
  const f = fixture(), renderer = createRenderer(f.canvas, parts, options);
  renderer.draw(parts.map(part => place(part)), view);
  assert.equal(renderer.hitTest(50, 50), true);
  renderer.draw([place(parts[1])], view);
  assert.equal(renderer.hitTest(50, 50), false);
  const translucent = [quad('a', { opacity: .5 }), quad('b', { opacity: .5 })];
  const other = createRenderer(fixture().canvas, translucent, options);
  other.draw([place(translucent[0], { opacity: .14 })], view);
  assert.equal(other.hitTest(50, 50), false);
  other.draw(translucent.map(part => place(part, { opacity: .14 })), view);
  assert.equal(other.hitTest(50, 50), true, 'Two 7% layers composite above the 13% interaction threshold');
});

test('only the original head enables live face effects; clothes cannot acquire facial features', () => {
  const f = fixture(), parts = [quad('gown'), quad('original-head', { face: true }), quad('hair')];
  const renderer = createRenderer(f.canvas, parts, options);
  renderer.draw(parts.map(part => place(part)), { ...view, face: { eyeX: .25, eyeY: -.5, leftBlink: .9, rightBlink: .2, mouth: .7, blush: .6 } });
  assert.deepEqual(f.frames.map(frame => frame.uniforms.get('faceEnabled')[0]), [0, 1, 0]);
  assert.deepEqual(f.frames[1].uniforms.get('gaze'), [.25, -.5]);
  assert.deepEqual(f.frames[1].uniforms.get('blink'), [.9, .2]);
  assert.deepEqual(f.frames[1].uniforms.get('opening'), [.7]);
  assert.ok(f.sources[1].includes('if (faceEnabled > 0.5) {'));
  assert.ok(f.sources[1].indexOf('if (faceEnabled > 0.5) {') < f.sources[1].indexOf('color = eyeShape(color, leftEye'));
  assert.deepEqual(f.calls.get('uniform4f').find(call => call[0] === 'leftEye').slice(1), [...modules['./white-dragon-rig'].dragonLandmarks.leftEye]);
});

test('HiDPI backing size is capped at 2x, 2.5 million pixels and 4096 per axis', () => {
  for (const width of [1, 360, 903, 1920, 3840, 9999]) for (const height of [1, 520, 1379, 2160, 9999]) {
    for (const dpr of [1, 1.25, 2, 3, 8, NaN]) {
      const size = renderSize(width, height, dpr);
      assert.ok(size.width >= 1 && size.height >= 1);
      assert.ok(size.width <= 4096 && size.height <= 4096);
      assert.ok(size.width * size.height <= 2_500_000);
      assert.ok(size.width <= width * 2 && size.height <= height * 2);
    }
  }
  assert.throws(() => renderSize(0, 100), /VIEWPORT/);
  assert.throws(() => renderSize(Infinity, 100), /VIEWPORT/);
});

test('context loss notifies once, invalidates hits and never starts replacement contexts', () => {
  const f = fixture(), part = quad('body');
  let notified = 0, prevented = 0;
  const renderer = createRenderer(f.canvas, [part], { ...options, onContextLost: () => notified++ });
  renderer.draw([place(part)], view);
  const lose = f.listeners.get('webglcontextlost');
  lose({ preventDefault: () => prevented++ });
  lose({ preventDefault: () => prevented++ });
  assert.equal(renderer.lost, true);
  assert.equal(notified, 1);
  assert.equal(prevented, 2);
  assert.equal(renderer.hitTest(50, 50), false);
  renderer.draw([place(part)], view);
  assert.equal(f.count('drawElements'), 1);
  assert.equal(f.count('getContext'), 1);
  renderer.dispose();
  const releases = f.deleted.size;
  renderer.dispose();
  renderer.draw([place(part)], view);
  assert.equal(f.deleted.size, releases);
  assert.equal(f.listeners.size, 0);
});

test('invalid input and partial GPU initialization clean up without disturbing a valid rendered frame', () => {
  const f = fixture();
  assert.throws(() => createRenderer(f.canvas, [quad('same'), quad('same')], options), /DUPLICATE_PART/);
  assert.equal(f.count('getContext'), 0);
  assert.throws(() => createRenderer(f.canvas, [quad('bad', { indices: new Uint16Array([0, 1, 99]) })], options), /PART/);
  assert.throws(() => createRenderer(f.canvas, [quad('bad', { alphaMask: { width: 2, height: 2, data: new Uint8Array(1) } })], options), /ALPHA/);
  assert.equal(f.count('getContext'), 0);
  for (const config of [{ compileFailure: true }, { textureError: true }]) {
    const failed = fixture(config);
    assert.throws(() => createRenderer(failed.canvas, [quad('body')], options), /SHADER_COMPILE|TEXTURE_INVALID/);
    assert.equal(failed.listeners.size, 0);
    for (const kind of ['Program', 'Shader', 'Buffer', 'VertexArray', 'Texture']) assert.equal(failed.count(`create${kind}`), failed.count(`delete${kind}`), kind);
  }
  const part = quad('body'), renderer = createRenderer(f.canvas, [part], options);
  renderer.draw([place(part)], view);
  const invalid = place(part); invalid.positions[0] = NaN;
  assert.throws(() => renderer.draw([invalid], view), /PLACEMENT/);
  assert.throws(() => renderer.draw([place(part), place(part)], view), /PLACEMENT/);
  assert.throws(() => renderer.draw([{ part: 'unknown', positions: part.vertices }], view), /PLACEMENT/);
  assert.equal(f.count('drawElements'), 1);
  assert.equal(renderer.hitTest(50, 50), true);
});
