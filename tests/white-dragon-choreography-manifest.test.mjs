import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const exports = {};
const source = readFileSync(new URL('../src/renderer/src/utils/white-dragon-choreography-manifest.ts', import.meta.url), 'utf8');
vm.runInNewContext(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports });
const { whiteDragonChoreographyManifest: manifest, whiteDragonChoreographyAnchors: anchors } = exports;

test('every registered sprite rectangle is contained in its real, authored PNG atlas', () => {
  const dimensions = Object.fromEntries(Object.entries(manifest.atlases).map(([key, path]) => {
    const bytes = readFileSync(new URL('../src/renderer/public/' + path, import.meta.url));
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    return [key, [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]];
  }));
  for (const [name, frame] of Object.entries(manifest.frames)) {
    const [x, y, width, height] = frame.rect;
    const atlas = dimensions[frame.atlas];
    assert.ok(atlas && frame.rect.every(Number.isFinite), name);
    assert.ok(x >= 0 && y >= 0 && width > 0 && height > 0, name);
    assert.ok(x + width <= atlas[0] && y + height <= atlas[1], name);
    if (frame.feet) assert.ok(frame.feet.every(Number.isFinite), name);
    if (frame.bodyHeight) assert.ok(frame.bodyHeight > 0, name);
  }
});

test('walking shoulders and hips coincide with their painted body anchors despite different source scales', () => {
  for (const [frame, anchor] of [
    ['walk-near-arm', anchors.walk.nearShoulder], ['walk-far-arm', anchors.walk.farShoulder],
    ['walk-straight-leg', anchors.walk.nearHip], ['walk-bent-leg', anchors.walk.farHip],
  ]) {
    const layer = manifest.walk.layers.find(item => item.frame === frame);
    for (let axis = 0; axis < 2; axis++) {
      const actual = (layer.at[axis] + layer.pivot[axis] * layer.size[axis]) * anchors.walk.height + anchors.walk.feet[axis];
      assert.ok(Math.abs(actual - anchor[axis]) < 1e-8, frame);
    }
    const rect = manifest.frames[frame].rect;
    assert.ok(Math.abs(layer.size[0] / layer.size[1] - rect[2] / rect[3]) < 1e-10, `${frame} stretched`);
  }
});

test('the walk uses independent opposite-phase legs behind a diagonal gown opening that conceals both hip attachments', () => {
  const layers = manifest.walk.layers;
  const near = layers.find(item => item.frame === 'walk-straight-leg');
  const far = layers.find(item => item.frame === 'walk-bent-leg');
  assert.ok(Math.abs(Math.abs(near.phase - far.phase) - Math.PI) < 1e-10);
  assert.ok(near.swing > 0 && far.swing > 0);
  assert.equal(manifest.walk.frames.length, 0);
  assert.ok(!layers.some(item => item.frame.startsWith('walk-reference')));
  assert.deepEqual(near.clip, far.clip);
  const opening = near.clip.map(([x, y]) => [x * anchors.walk.height + anchors.walk.feet[0],
    y * anchors.walk.height + anchors.walk.feet[1]]);
  function inside(point) {
    let result = false;
    for (let index = 0, before = opening.length - 1; index < opening.length; before = index++) {
      const a = opening[index]; const b = opening[before];
      if ((a[1] > point[1]) !== (b[1] > point[1])
        && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) result = !result;
    }
    return result;
  }
  assert.equal(inside(anchors.walk.nearHip), false);
  assert.equal(inside(anchors.walk.farHip), false);
  assert.equal(inside([230, 410]), true);
  assert.equal(inside([210, 500]), true);
  assert.ok(opening.slice(0, 5).every((point, index, points) => !index
    || (point[0] > points[index - 1][0] && point[1] < points[index - 1][1])));
});

test('split wings and tail share their parent root and cycle, so their crop seams cannot open during movement', () => {
  for (const [mainName, tipName] of [
    ['walk-left-wing', 'walk-left-wing-tip'], ['walk-right-wing', 'walk-right-wing-tip'], ['walk-tail', 'walk-tail-curl'],
  ]) {
    const main = manifest.walk.layers.find(item => item.frame === mainName);
    const tip = manifest.walk.layers.find(item => item.frame === tipName);
    assert.equal(main.phase, tip.phase);
    assert.equal(main.swing, tip.swing);
    for (let axis = 0; axis < 2; axis++) {
      const mainPivot = main.at[axis] + main.pivot[axis] * main.size[axis];
      const tipPivot = tip.at[axis] + tip.pivot[axis] * tip.size[axis];
      assert.ok(Math.abs(mainPivot - tipPivot) < 1e-10);
    }
  }
});


test('hand artwork swaps are discrete, preventing a four-arm crossfade frame', () => {
  const layers = manifest.armsfold.layers;
  for (const name of ['fold-right-arm', 'fold-left-arm', 'fold-crossed-arms']) {
    const keys = layers.find(layer => layer.frame === name).keyframes;
    for (let index = 1; index < keys.length; index++) {
      if ((keys[index].alpha ?? 1) !== (keys[index - 1].alpha ?? 1)) assert.equal(keys[index].step, true, name);
    }
  }
});
