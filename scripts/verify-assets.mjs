import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
const directory = resolve(process.argv[2]);
const files = ['libs/live2dcubismcore.js', 'libs/vad.worklet.bundle.min.js', 'libs/astra-pcm-worklet.js', 'libs/silero_vad_v5.onnx', 'libs/ort-wasm-simd-threaded.mjs', 'libs/ort-wasm-simd-threaded.wasm', 'characters/white-dragon.png'];
for (const name of files) assert.ok(statSync(join(directory, name)).size > 100, `Missing or invalid runtime asset: ${name}`);
assert.match(readFileSync(join(directory, files[0]), 'utf8'), /Live2DCubismCore/);
assert.match(readFileSync(join(directory, 'libs/astra-pcm-worklet.js'), 'utf8'), /registerProcessor\('astra-pcm'/);
assert.deepEqual([...readFileSync(join(directory, files[5])).subarray(0, 4)], [0, 97, 115, 109]);
const dragon = readFileSync(join(directory, 'characters/white-dragon.png'));
assert.deepEqual([...dragon.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
assert.equal(dragon[25], 6, 'White Dragon texture must carry an RGBA channel');
for (const name of ['turn-front', 'turn-back', 'fold-layers', 'walk-layers']) {
  const path = `characters/white-dragon-v2/${name}.png`;
  files.push(path);
  const atlas = readFileSync(join(directory, path));
  assert.deepEqual([...atlas.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(atlas[25], 6, `${name} must retain transparency`);
  assert.equal(atlas.readUInt32BE(16), 1024, `${name} atlas width changed`);
  assert.equal(atlas.readUInt32BE(20), 1536, `${name} atlas height changed`);
}
const html = readFileSync(join(directory, 'index.html'), 'utf8');
const articulatedArms = readFileSync(join(directory, 'characters/white-dragon-v3/articulated-arms.png'));
files.push('characters/white-dragon-v3/articulated-arms.png');
assert.deepEqual([...articulatedArms.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
assert.equal(articulatedArms[25], 6, 'Articulated arms must retain transparency');
assert.equal(articulatedArms.readUInt32BE(16), 1254);
assert.equal(articulatedArms.readUInt32BE(20), 1254);
for (const [name, width, height] of [
  ['costume-parts', 1086, 1448], ['hair-parts', 1009, 1559], ['shoulder-bodice', 1142, 1377],
]) {
  const path = `characters/white-dragon-v4/${name}.png`;
  files.push(path);
  const atlas = readFileSync(join(directory, path));
  assert.deepEqual([...atlas.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(atlas[24], 8, `${name} must retain 8-bit channels`);
  assert.equal(atlas[25], 6, `${name} must retain RGBA transparency`);
  assert.equal(atlas.readUInt32BE(16), width, `${name} source crop width changed`);
  assert.equal(atlas.readUInt32BE(20), height, `${name} source crop height changed`);
}
for (const match of html.matchAll(/(?:src|href)="(\.\/assets\/[^"?#]+)"/g)) assert.ok(statSync(join(directory, match[1])).isFile(), `Missing bundled entry: ${match[1]}`);
console.log(`Runtime asset verification passed: ${directory} (${files.length} required assets)`);
