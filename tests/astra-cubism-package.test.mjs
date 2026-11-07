import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { astraOriginalSha256, readAstraCubismPackage } from '../scripts/astra-cubism-package.mjs';

const schema = {
  schemaVersion: 1, originalSha256: astraOriginalSha256, coreVersion: '5.0.0', model: 'Astra.model3.json',
  releaseReady: true, files: {}, motions: {}, parameters: {
    headYaw: 'ParamAngleX', headPitch: 'ParamAngleY', headRoll: 'ParamAngleZ',
    gazeX: 'ParamEyeBallX', gazeY: 'ParamEyeBallY', leftEyeOpen: 'ParamEyeLOpen',
    rightEyeOpen: 'ParamEyeROpen', mouthOpen: 'ParamMouthOpenY',
  },
};

async function temp(t) {
  const path = await mkdtemp(join(tmpdir(), 'astra-cubism-gate-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('an absent export leaves the verified production renderer unselected', async t => {
  const dir = await temp(t);
  assert.equal(await readAstraCubismPackage(join(dir, 'absent')), null);
  await assert.rejects(readAstraCubismPackage(dir), /missing or linked file/);
});

test('rejects a changed original, duplicate role IDs and unreviewed releases', async t => {
  const dir = await temp(t), manifest = join(dir, 'asset-manifest.json');
  for (const [data, reason] of [
    [{ ...schema, originalSha256: '0'.repeat(64) }, /original identity/],
    [{ ...schema, releaseReady: false }, /visual release review/],
    [{ ...schema, parameters: { ...schema.parameters, gazeY: schema.parameters.gazeX } }, /duplicated/],
  ]) {
    await writeFile(manifest, JSON.stringify(data));
    await assert.rejects(readAstraCubismPackage(dir), reason);
  }
});

test('rejects traversal from a model reference and a symlink in the package', async t => {
  const dir = await temp(t), manifest = join(dir, 'asset-manifest.json');
  const model = JSON.stringify({ Version: 3, FileReferences: {
    Moc: '../outside.moc3', Textures: ['figure.png'], Motions: {}, Expressions: [{ Name: 'Neutral' }],
  } });
  const hash = createHash('sha256').update(model).digest('hex');
  await writeFile(join(dir, 'Astra.model3.json'), model);
  await writeFile(manifest, JSON.stringify({ ...schema, files: { 'Astra.model3.json': hash, '../outside.moc3': hash } }));
  await assert.rejects(readAstraCubismPackage(dir), /unsafe file reference/);
  const nested = join(dir, 'linked');
  await mkdir(nested);
  await symlink(manifest, join(nested, 'asset-manifest.json'));
  await assert.rejects(readAstraCubismPackage(nested), /missing or linked file/);
});
