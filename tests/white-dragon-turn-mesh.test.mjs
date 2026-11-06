import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source = readFileSync(new URL('../src/renderer/src/utils/white-dragon-turn-mesh.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function load(document) { const exports = {}; vm.runInNewContext(compiled, { exports, ...(document ? { document } : {}) }); return exports; }
const mesh = (destination = [0, 0, 1, 0, 0, 1, 1, 1]) => ({ source: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), destination: new Float32Array(destination), triangles: new Uint16Array([0, 1, 2, 1, 3, 2]) });
function fixture() {
  const calls = [], uniforms = [], resizes = [];
  let lost = false, width = 300, height = 150, contexts = 0;
  const gl = Object.fromEntries(['shaderSource', 'compileShader', 'deleteShader', 'attachShader', 'linkProgram', 'deleteProgram',
    'bindBuffer', 'bufferData', 'enableVertexAttribArray', 'vertexAttribPointer', 'viewport', 'clearColor', 'clear', 'useProgram',
    'bindTexture', 'pixelStorei', 'texImage2D', 'texParameteri', 'uniform1i', 'disable', 'drawElements', 'deleteTexture', 'deleteBuffer'].map(name => [name, (...args) => calls.push([name, ...args])]));
  Object.assign(gl, { createShader: () => ({}), createProgram: () => ({}), createBuffer: () => ({}), createTexture: () => ({}),
    getShaderParameter: () => true, getProgramParameter: () => true, getAttribLocation: () => 0,
    getUniformLocation: (_p, name) => name, uniform2f: (name, ...args) => uniforms.push([name, ...args]),
    isContextLost: () => lost, getExtension: () => ({ loseContext: () => { calls.push(['loseContext']); } }),
  });
  const canvas = { get width() { return width; }, set width(value) { width = value; resizes.push(['w', value]); },
    get height() { return height; }, set height(value) { height = value; resizes.push(['h', value]); }, getContext: () => gl };
  const contextCalls = [];
  const context = Object.fromEntries(['save', 'restore', 'beginPath', 'moveTo', 'lineTo', 'closePath', 'clip', 'transform', 'drawImage'].map(name => [name, (...args) => contextCalls.push([name, ...args])]));
  return { exports: load({ createElement: () => { contexts++; return canvas; } }), context, calls, contextCalls, uniforms, resizes,
    lose: () => { lost = true; }, contexts: () => contexts, canvas };
}

test('fully bent limbs stay in the mesh viewport even beyond the previous fixed 64 pixel margin', () => {
  const { dragonMeshViewport } = load();
  const bounds = dragonMeshViewport(mesh([-1.7, -.3, -.2, -.25, -.8, 1.3, 1.1, 1.2]), 180, 500);
  assert.ok(bounds.left < -300 && bounds.top <= -150);
  assert.ok(bounds.left + bounds.width >= 198 && bounds.top + bounds.height >= 650);
  assert.throws(() => dragonMeshViewport(mesh([NaN, 0, 1, 0, 0, 1, 1, 1]), 180, 500), /DRAGON_MESH_VERTEX/);
  assert.throws(() => dragonMeshViewport(mesh([-30, 0, 30, 0, 0, 1, 1, 1]), 180, 500), /DRAGON_MESH_BOUNDS/);
});

test('different source cells reuse one growing GPU buffer while drawing their own anchored crop', () => {
  const h = fixture(); const draw = h.exports.drawDragonTurnMesh;
  const arm = { width: 180, height: 500 }, leg = { width: 104, height: 494 };
  draw(h.context, arm, mesh([-1.7, 0, 1, 0, -.8, 1, .5, 1]), 180, 500, 40, 30);
  const firstResizes = h.resizes.length;
  for (let i = 0; i < 8; i++) {
    draw(h.context, leg, mesh(), 104, 494, 52, 0);
    draw(h.context, arm, mesh([-1.7, 0, 1, 0, -.8, 1, .5, 1]), 180, 500, 40, 30);
  }
  assert.equal(h.contexts(), 1);
  assert.equal(h.resizes.length, firstResizes, 'alternating limb cells must not resize the GPU canvas every frame');
  assert.equal(h.calls.filter(([name]) => name === 'texImage2D').length, 2, 'texture uploaded once per source cell');
  const first = h.contextCalls.find(([name]) => name === 'drawImage');
  assert.equal(first.length, 10, 'drawImage uses the bounded source crop');
  assert.ok(first[6] < -340, 'negative arm extent remains left of its original joint');
  assert.ok(h.uniforms.some(([name, x]) => name === 'offset' && x > 300));
  h.exports.disposeDragonTurnMeshes(h.context);
  assert.equal(h.calls.filter(([name]) => name === 'deleteTexture').length, 2);
  assert.equal(h.calls.filter(([name]) => name === 'loseContext').length, 1);
});

test('losing only the optional mesh GPU context keeps the CPU pose visible and releases resources', () => {
  const h = fixture(); const image = { width: 100, height: 200 };
  h.exports.drawDragonTurnMesh(h.context, image, mesh(), 100, 200, 50, 0);
  h.lose();
  h.exports.drawDragonTurnMesh(h.context, image, mesh([0, 0, 1, .1, -.2, 1, .7, .9]), 100, 200, 50, 0);
  assert.ok(h.contextCalls.some(([name]) => name === 'transform'), 'fallback draws the deformed triangles');
  assert.equal(h.calls.filter(([name]) => name === 'deleteTexture').length, 1);
  assert.equal(h.contexts(), 1, 'a lost optional context is not recreated each frame');
});
