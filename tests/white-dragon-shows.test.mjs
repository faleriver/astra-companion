import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const directory = new URL('../src/renderer/src/utils/', import.meta.url);
const cache = new Map();
function load(name) {
  if (cache.has(name)) return cache.get(name);
  const file = new URL(`${name}.ts`, directory);
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  cache.set(name, exports);
  vm.runInNewContext(outputText.replaceAll('import.meta.url', JSON.stringify(file.href)), {
    exports, require: load, URL,
  }, { filename: file.pathname });
  return exports;
}
const { WhiteDragonShowPlayer: Player, whiteDragonShows } = load('white-dragon-shows');
const duration = id => whiteDragonShows.find(show => show.id === id).duration;

test('a queued performance begins only after the current one finishes its return', async () => {
  const player = new Player();
  await player.play('takeoff-landing');
  assert.equal(player.sample(1).id, 'takeoff-landing');
  await player.play('stage-turn');
  await player.play('dance');
  assert.equal(player.sample(2.9).id, 'takeoff-landing');
  const next = player.sample(1 + duration('takeoff-landing') + .001);
  assert.equal(next.id, 'dance');
  assert.equal(next.seconds, 0);
});

test('stopping in midair keeps the current position and plays touchdown before releasing the pose', async () => {
  const player = new Player();
  await player.play('takeoff-landing');
  player.sample(10);
  const before = player.sample(11.8);
  assert.ok(before.frame.lift > 0);
  await player.play('dance');
  player.stop(11.8);
  const after = player.sample(11.8);
  assert.equal(after.frame.lift, before.frame.lift);
  assert.equal(after.frame.x, before.frame.x);
  const phases = [];
  for (let i = 0; i < 150; i++) {
    const frame = player.sample(11.8 + i / 60);
    if (frame) phases.push(frame.frame.phase);
  }
  assert.ok(phases.includes('touchdown') && phases.includes('cushion') && phases.includes('settle'));
  assert.equal(player.sample(16), undefined);
});

test('a pending action does not start after motion is cleared', async () => {
  const player = new Player();
  const loading = player.play('stage-turn');
  player.clear();
  await loading;
  assert.equal(player.sample(5), undefined);
});
