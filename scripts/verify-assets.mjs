import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { originalCharacterAsset, verifyOriginalCharacterAsset } from './production-renderer-assets.mjs';
import { astraCubismDirectory, readAstraCubismPackage } from './astra-cubism-package.mjs';

const directory = resolve(process.argv[2]);
const dragonPath = `characters/${originalCharacterAsset}`;
const files = ['libs/live2dcubismcore.js', 'libs/vad.worklet.bundle.min.js', 'libs/astra-pcm-worklet.js', 'libs/silero_vad_v5.onnx', 'libs/ort-wasm-simd-threaded.mjs', 'libs/ort-wasm-simd-threaded.wasm', dragonPath];
for (const name of files) assert.ok(statSync(join(directory, name)).size > 100, `Missing or invalid runtime asset: ${name}`);
assert.match(readFileSync(join(directory, files[0]), 'utf8'), /Live2DCubismCore/);
assert.match(readFileSync(join(directory, 'libs/astra-pcm-worklet.js'), 'utf8'), /registerProcessor\('astra-pcm'/);
assert.deepEqual([...readFileSync(join(directory, files[5])).subarray(0, 4)], [0, 97, 115, 109]);
const cubism = await readAstraCubismPackage(join(directory, 'characters', astraCubismDirectory), join(directory, files[0]));
assert.deepEqual(readdirSync(join(directory, 'characters')).sort(),
  [originalCharacterAsset, ...(cubism ? [astraCubismDirectory] : [])].sort(), 'Experimental characters must stay out of the release');
verifyOriginalCharacterAsset(readFileSync(join(directory, dragonPath)));
const html = readFileSync(join(directory, 'index.html'), 'utf8');
for (const match of html.matchAll(/(?:src|href)="(\.\/assets\/[^"?#]+)"/g)) assert.ok(statSync(join(directory, match[1])).isFile(), `Missing bundled entry: ${match[1]}`);
console.log(`Runtime asset verification passed: ${directory} (${files.length} required assets)`);
