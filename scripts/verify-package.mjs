import asar from '@electron/asar';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const directory = 'release/1.2.1';
const archive = join(directory, 'linux-unpacked/resources/app.asar');
const list = asar.listPackage(archive);
const needed = ['out/main/index.js', 'out/preload/index.js', 'out/renderer/libs/live2dcubismcore.js', 'out/renderer/libs/astra-pcm-worklet.js', 'out/renderer/libs/vad.worklet.bundle.min.js', 'out/renderer/libs/silero_vad_v5.onnx', 'out/renderer/libs/ort-wasm-simd-threaded.mjs', 'out/renderer/libs/ort-wasm-simd-threaded.wasm', 'resources/licenses/Live2D-Core-LICENSE.md', 'resources/licenses/Live2D-Framework-LICENSE.md', 'resources/AC1-THIRD-PARTY-NOTICES.md', 'LICENSE'];
const characterAssets = [
  ['white-dragon.png', 906, 1400],
  ...['turn-front', 'turn-back', 'fold-layers', 'walk-layers'].map(name => [`white-dragon-v2/${name}.png`, 1024, 1536]),
  ['white-dragon-v3/articulated-arms.png', 1254, 1254],
  ['white-dragon-v4/costume-parts.png', 1086, 1448],
  ['white-dragon-v4/hair-parts.png', 1009, 1559],
  ['white-dragon-v4/shoulder-bodice.png', 1142, 1377],
];
needed.push(...characterAssets.map(([name]) => `out/renderer/characters/${name}`));
for (const name of needed) assert.ok(list.includes(`/${name}`), `Missing packaged asset: ${name}`);
for (const [name, width, height] of characterAssets) {
  const png = asar.extractFile(archive, `out/renderer/characters/${name}`);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], name);
  assert.equal(png[25], 6, `${name} must retain RGBA transparency`);
  assert.equal(png.readUInt32BE(16), width, `${name} width changed`);
  assert.equal(png.readUInt32BE(20), height, `${name} height changed`);
}
assert.equal(asar.extractFile(archive, 'out/renderer/libs/live2dcubismcore.js').length, 222574);
assert.match(asar.extractFile(archive, 'out/renderer/libs/astra-pcm-worklet.js').toString(), /registerProcessor\('astra-pcm'/);
const manifest = JSON.parse(asar.extractFile(archive, 'package.json').toString());
assert.equal(manifest.name, 'astra-companion'); assert.equal(manifest.license, 'SEE LICENSE IN LICENSE');
const bundle = list.find((name) => /^\/out\/renderer\/assets\/index-.*\.js$/.test(name));
assert.ok(bundle); const runtime = asar.extractFile(archive, bundle.slice(1)).toString();
for (const marker of ['CORE_CONFIRMED', 'UNEXPECTED_ABORT', 'startBuffer']) assert.ok(runtime.includes(marker), `Missing latest playback fix: ${marker}`);
for (const marker of ['DRAGON_PUPPET_WEBGL_UNAVAILABLE', 'astra.white-dragon-variant.v1']) assert.ok(runtime.includes(marker), `Missing layered puppet runtime: ${marker}`);
const packages = ['Astra-Companion-1.2.1-x86_64.AppImage', 'Astra-Companion-1.2.1-amd64.deb'].map((file) => {
  const bytes = readFileSync(join(directory, file));
  return { file, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
});
writeFileSync(join(directory, 'SHA256SUMS'), `${packages.map((item) => `${item.sha256}  ${item.file}`).join('\n')}\n`);
writeFileSync('tests/evidence/package-validation.json', `${JSON.stringify({ passed: true, package_name: manifest.name, license: manifest.license, packaged_assets_verified: needed, latest_playback_fix_verified: true, live2d_core_bytes: 222574, packages }, null, 2)}\n`);
console.log(JSON.stringify({ assets_verified: needed.length, latest_playback_fix_verified: true, packages }, null, 2));
