import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export const originalCharacterAsset = 'white-dragon.png';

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
  return {
    name: 'astra:production-renderer-assets',
    apply: 'build',
    // Keep publicDir available for Vite resolution and development previews.
    config: () => ({ build: { copyPublicDir: false } }),
    configResolved(config) { publicDir = config.publicDir; },
    writeBundle({ dir }) {
      if (!publicDir || !dir) throw new Error('Missing renderer asset source or output directory');
      const characters = join(publicDir, 'characters');
      cpSync(publicDir, dir, {
        recursive: true,
        filter: source => dirname(source) !== characters || basename(source) === originalCharacterAsset,
      });
    },
  };
}
