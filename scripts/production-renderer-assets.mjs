import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { astraCubismDirectory, astraCubismManifest, readAstraCubismPackage } from './astra-cubism-package.mjs';

export const originalCharacterAsset = 'white-dragon.png';
export const companionCharacterDirectories = ['grok', 'gemini'];
export const optionalCharacterDirectories = ['white-dragon'];
export const requiredCompanionCharacterFiles = [
  'front.png',
  'avatar.png',
  'side-turn.png',
  'look-back.png',
  'expressions/smile.png',
  'expressions/neutral.png',
  'expressions/surprise.png',
  'expressions/shy.png',
  'expressions/pout.png',
  'expressions/happy_closed.png',
  'expressions/serious.png',
  'expressions/sad.png',
  'expressions/blink_left.png',
  'expressions/blink_right.png',
];
const allowedCharacterEntries = new Set([
  originalCharacterAsset,
  ...companionCharacterDirectories,
  ...optionalCharacterDirectories,
]);
const virtualId = 'virtual:astra-cubism-package';

export function verifyOriginalCharacterAsset(png) {
  assert.equal(
    createHash('sha256').update(png).digest('hex'),
    '3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28',
    'The release must use the unchanged White Dragon original',
  );
}

/** @returns {import('vite').Plugin} */
export function productionRendererAssets() {
  let publicDir;
  let verified;
  const packageRoot = () => join(publicDir, 'characters', astraCubismDirectory);
  const packageManifest = () => verified ??= readAstraCubismPackage(packageRoot());
  return {
    name: 'astra:production-renderer-assets',
    // Keep publicDir available for Vite resolution and development previews.
    config: (_, env) => env.command === 'build' ? { build: { copyPublicDir: false } } : undefined,
    configResolved(config) { publicDir = config.publicDir; },
    resolveId(id) { if (id === virtualId) return '\0' + virtualId; },
    async load(id) {
      if (id !== '\0' + virtualId) return;
      if (!publicDir) return 'export default null;';
      return `export default ${JSON.stringify(await packageManifest())};`;
    },
    async writeBundle({ dir }) {
      if (!publicDir || !dir) throw new Error('Missing renderer asset source or output directory');
      const manifest = await packageManifest();
      const characters = join(publicDir, 'characters');
      cpSync(publicDir, dir, {
        recursive: true,
        filter: source => dirname(source) !== characters || allowedCharacterEntries.has(basename(source)),
      });
      if (manifest) {
        const destination = join(dir, 'characters', astraCubismDirectory);
        for (const name of [astraCubismManifest, ...Object.keys(manifest.files)]) {
          const file = join(destination, name);
          mkdirSync(dirname(file), { recursive: true });
          cpSync(join(packageRoot(), name), file);
        }
      }
    },
  };
}
