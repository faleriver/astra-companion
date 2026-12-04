import asar from '@electron/asar';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import {
  companionCharacterDirectories,
  optionalCharacterDirectories,
  originalCharacterAsset,
  requiredCompanionCharacterFiles,
  verifyOriginalCharacterAsset,
} from './production-renderer-assets.mjs';

const directory = 'release/1.2.1';
const archive = join(directory, 'linux-unpacked/resources/app.asar');
const list = asar.listPackage(archive);
const needed = ['out/main/index.js', 'out/preload/index.js', 'out/renderer/libs/live2dcubismcore.js', 'out/renderer/libs/astra-pcm-worklet.js', 'out/renderer/libs/vad.worklet.bundle.min.js', 'out/renderer/libs/silero_vad_v5.onnx', 'out/renderer/libs/ort-wasm-simd-threaded.mjs', 'out/renderer/libs/ort-wasm-simd-threaded.wasm', 'resources/licenses/Live2D-Core-LICENSE.md', 'resources/licenses/Live2D-Framework-LICENSE.md', 'resources/AC1-THIRD-PARTY-NOTICES.md', 'LICENSE'];
const characterDirectory = 'out/renderer/characters';
const dragonPath = `${characterDirectory}/${originalCharacterAsset}`;
needed.push(dragonPath);
for (const char of companionCharacterDirectories) {
  for (const file of requiredCompanionCharacterFiles) needed.push(`${characterDirectory}/${char}/${file}`);
}
for (const name of needed) assert.ok(list.includes(`/${name}`), `Missing packaged asset: ${name}`);
const allowedDirs = [...companionCharacterDirectories, ...optionalCharacterDirectories];
const allowedPrefixes = [`/${dragonPath}`, ...allowedDirs.map(char => `/${characterDirectory}/${char}/`)];
assert.ok(
  list.filter(name => name.startsWith(`/${characterDirectory}/`) && !allowedDirs.includes(name.slice(characterDirectory.length + 2)))
    .every(name => allowedPrefixes.some(prefix => name === prefix || name.startsWith(prefix))),
  'Experimental characters must stay out of the package',
);
verifyOriginalCharacterAsset(asar.extractFile(archive, dragonPath));
assert.equal(asar.extractFile(archive, 'out/renderer/libs/live2dcubismcore.js').length, 222574);
assert.match(asar.extractFile(archive, 'out/renderer/libs/astra-pcm-worklet.js').toString(), /registerProcessor\('astra-pcm'/);
const manifest = JSON.parse(asar.extractFile(archive, 'package.json').toString());
assert.equal(manifest.name, 'astra-companion'); assert.equal(manifest.license, 'SEE LICENSE IN LICENSE');
const bundle = list.find((name) => /^\/out\/renderer\/assets\/index-.*\.js$/.test(name));
assert.ok(bundle); const runtime = asar.extractFile(archive, bundle.slice(1)).toString();
for (const marker of ['CORE_CONFIRMED', 'UNEXPECTED_ABORT', 'startBuffer']) assert.ok(runtime.includes(marker), `Missing latest playback fix: ${marker}`);
const packages = ['Astra-Companion-1.2.1-x86_64.AppImage', 'Astra-Companion-1.2.1-amd64.deb'].map((file) => {
  const bytes = readFileSync(join(directory, file));
  return { file, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
});
writeFileSync(join(directory, 'SHA256SUMS'), `${packages.map((item) => `${item.sha256}  ${item.file}`).join('\n')}\n`);
writeFileSync('tests/evidence/package-validation.json', `${JSON.stringify({ passed: true, package_name: manifest.name, license: manifest.license, packaged_assets_verified: needed, latest_playback_fix_verified: true, live2d_core_bytes: 222574, packages }, null, 2)}\n`);
console.log(JSON.stringify({ assets_verified: needed.length, latest_playback_fix_verified: true, packages }, null, 2));
