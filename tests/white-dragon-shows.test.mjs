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
    exports,
    require: path => path.endsWith('.json')
      ? { default: JSON.parse(readFileSync(new URL(path, file), 'utf8')) }
      : load(path),
    URL,
  }, { filename: file.pathname });
  return exports;
}
const { WhiteDragonShowPlayer: Player, whiteDragonShows } = load('white-dragon-shows');
const duration = id => whiteDragonShows.find(show => show.id === id).duration;

const { settleWhiteDragonDance } = load('white-dragon-celebration-motion');

test('latest queued performance starts immediately after the current authored return', async () => {
  const player = new Player();
  await player.play('dance');
  assert.equal(player.playing, true);
  assert.equal(player.sample(1).id, 'dance');
  const at = 2.36;
  const before = player.sample(at);
  await player.play('stage-turn');
  await player.play('takeoff-landing');

  const releasing = player.sample(at);
  assert.equal(releasing.id, 'dance');
  assert.equal(releasing.seconds, 0);
  assert.equal(releasing.blend, before.blend);
  assert.deepEqual(releasing.frame.pose, before.frame.pose);
  assert.equal(releasing.frame.bodySupport, 1);
  const duration = settleWhiteDragonDance(before.seconds).duration;
  assert.equal(player.sample(at + duration * .8).id, 'dance');

  const next = player.sample(at + duration + .001);
  assert.equal(next.id, 'takeoff-landing');
  assert.equal(next.seconds, 0);
  assert.equal(next.blend, 0);
  assert.equal(next.frame.bodySupport, 1);
});

test('a stop before lift keeps the feet on the ground and drops a queued action', async () => {
  const player = new Player();
  await player.play('takeoff-landing');
  player.sample(10);
  const at = 10.4;
  assert.equal(player.sample(at).frame.lift, 0);
  await player.play('dance');
  player.stop(at);
  for (let i = 0; i < 140; i++) {
    const next = player.sample(at + i / 120);
    if (!next) break;
    assert.equal(next.id, 'takeoff-landing');
    assert.equal(next.frame.lift ?? 0, 0);
    assert.equal(next.frame.x ?? 0, 0);
  }
  assert.equal(player.sample(at + 2), undefined);
  assert.equal(player.playing, false);
});

test('an airborne stop preserves the first visible frame before descending', async () => {
  const player = new Player();
  await player.play('takeoff-landing');
  player.sample(10);
  const at = 11.55;
  const before = player.sample(at);
  assert.ok(before.frame.lift > 0);
  player.stop(at);
  const after = player.sample(at);
  assert.equal(after.frame.lift, before.frame.lift);
  assert.equal(after.frame.x, before.frame.x);
  assert.deepEqual({ ...after.frame.flight }, { ...before.frame.flight });
  assert.equal(after.blend, before.blend);
  const states = [];
  for (let i = 0; i < 180; i++) {
    const next = player.sample(at + i / 120);
    if (next) states.push(next);
  }
  assert.ok(states.some(({ frame }) => frame.lift === 0));
  const touchdown = states.find(({ frame }) => frame.phase === 'touchdown' || frame.phase === 'cushion');
  assert.equal(touchdown?.blend, 1, 'keep the authored landing pose at full weight');
  const exit = states.at(-1);
  assert.ok(exit.blend < .05, 'the release returns its final weight to the ambient pose');
  assert.equal(player.sample(at + 3), undefined);
});

test('early and late interruption retains the already displayed blend and duplicate Stop does not restart it', async () => {
  for (const offset of [.11, duration('dance') - .09]) {
    const player = new Player();
    await player.play('dance');
    player.sample(3);
    const at = 3 + offset;
    const before = player.sample(at);
    assert.ok(before.blend > 0 && before.blend < 1);
    player.stop(at);
    assert.equal(player.sample(at).blend, before.blend);
    const elapsed = .03;
    const fading = player.sample(at + elapsed);
    assert.ok(fading.blend >= 0 && fading.blend <= 1);
    player.stop(at + elapsed);
    assert.equal(player.sample(at + elapsed).seconds, fading.seconds);
    assert.equal(player.sample(at + 2), undefined);
  }
});

test('a pending action does not start after motion is cleared', async () => {
  const player = new Player();
  const loading = player.play('stage-turn');
  player.clear();
  await loading;
  assert.equal(player.sample(5), undefined);
});

test('disposing a window closes a shared late loader once and a new mount gets its own playback', async () => {
  const heart = whiteDragonShows.find(show => show.id === 'heart');
  const loadHeart = heart.load;
  let resolveLate;
  const late = new Promise(resolve => { resolveLate = resolve; });
  let loads = 0, lateDisposals = 0, freshDisposals = 0;
  heart.load = () => ++loads === 1 ? late : Promise.resolve({
    sample: () => ({ phase: 'ready' }),
    dispose() { freshDisposals++; },
  });
  try {
    const old = new Player();
    const first = old.play('heart');
    const second = old.play('heart');
    old.dispose();
    old.dispose();
    resolveLate({ sample: () => ({ phase: 'ready' }), dispose() { lateDisposals++; } });
    assert.deepEqual(await Promise.all([first, second]), [false, false]);
    assert.equal(lateDisposals, 1);
    assert.equal(old.sample(1), undefined);
    assert.equal(await old.play('heart'), false);

    const fresh = new Player();
    assert.equal(await fresh.play('heart'), true);
    assert.equal(fresh.sample(2)?.id, 'heart');
    fresh.stop(2.4);
    assert.equal(fresh.sample(8), undefined);
    assert.equal(await fresh.play('heart'), true);
    assert.equal(loads, 2);
    assert.equal(freshDisposals, 0, 'ordinary Stop keeps the prepared asset');
    fresh.dispose();
    await Promise.resolve();
    assert.equal(freshDisposals, 1);
  } finally {
    heart.load = loadHeart;
  }
});

test('a loader that rejects after disposal never restarts playback or produces an unhandled rejection', async () => {
  const heart = whiteDragonShows.find(show => show.id === 'heart');
  const loadHeart = heart.load;
  let rejectLate;
  const late = new Promise((_, reject) => { rejectLate = reject; });
  heart.load = () => late;
  try {
    const player = new Player();
    const pending = player.play('heart');
    player.dispose();
    rejectLate(new Error('late decode failure'));
    assert.equal(await pending, false);
    assert.equal(player.sample(1), undefined);
  } finally {
    heart.load = loadHeart;
  }
});
