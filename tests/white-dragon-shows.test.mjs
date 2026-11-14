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

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const preparePlayback = name => ({ sample: seconds => ({ phase: `${name}:${seconds}` }) });
const flushMicrotasks = async () => { await Promise.resolve(); await Promise.resolve(); };

test('a decoded action does not become playable or start its clock before asynchronous preparation completes', async () => {
  const heart = whiteDragonShows.find(show => show.id === 'heart');
  const originalLoad = heart.load;
  const playback = preparePlayback('prepared-heart');
  const ready = deferred();
  let prepares = 0;
  heart.load = async () => playback;
  const player = new Player(current => {
    assert.equal(current, playback);
    prepares++;
    return ready.promise;
  });
  try {
    let resolved = false;
    const pending = player.play('heart').then(value => { resolved = true; return value; });
    await flushMicrotasks();
    assert.equal(prepares, 1);
    assert.equal(resolved, false);
    assert.equal(player.playing, false);
    assert.equal(player.sample(20), undefined);
    ready.resolve();
    assert.equal(await pending, true);
    assert.equal(player.playing, true);
    const first = player.sample(100);
    assert.equal(first.id, 'heart');
    assert.equal(first.seconds, 0, 'preparation time must not advance the authored motion');
    assert.equal(first.frame.phase, 'prepared-heart:0');
  } finally {
    ready.resolve();
    player.dispose();
    heart.load = originalLoad;
  }
});

test('Stop and Clear during preparation prevent that action from starting after readiness', async () => {
  const heart = whiteDragonShows.find(show => show.id === 'heart');
  const originalLoad = heart.load;
  try {
    for (const operation of ['stop', 'clear']) {
      const ready = deferred();
      let prepares = 0;
      heart.load = async () => preparePlayback(operation);
      const player = new Player(() => { prepares++; return ready.promise; });
      try {
        const pending = player.play('heart');
        await flushMicrotasks();
        assert.equal(prepares, 1);
        if (operation === 'stop') player.stop(2);
        else player.clear();
        assert.equal(player.playing, false);
        ready.resolve();
        // The boolean reports artwork availability. A normal Stop/Clear
        // must cancel selection without falsely marking the asset unavailable.
        assert.equal(await pending, true, `${operation} cancels selection, not artwork availability`);
        assert.equal(player.sample(10), undefined);
        assert.equal(player.playing, false);
      } finally {
        ready.resolve();
        player.dispose();
      }
    }
  } finally { heart.load = originalLoad; }
});

test('disposal during preparation closes the loaded asset and cannot start a late prepared selection', async () => {
  const heart = whiteDragonShows.find(show => show.id === 'heart');
  const originalLoad = heart.load;
  const ready = deferred();
  let prepares = 0, disposals = 0;
  heart.load = async () => ({ ...preparePlayback('disposed'), dispose() { disposals++; } });
  const player = new Player(() => { prepares++; return ready.promise; });
  try {
    const pending = player.play('heart');
    await flushMicrotasks();
    assert.equal(prepares, 1);
    player.dispose();
    ready.resolve();
    assert.equal(await pending, false);
    assert.equal(disposals, 1);
    assert.equal(player.sample(10), undefined);
    assert.equal(player.playing, false);
  } finally {
    ready.resolve();
    player.dispose();
    heart.load = originalLoad;
  }
});

test('a failed load is evicted and can retry before preparing and starting the action', async () => {
  const heart = whiteDragonShows.find(show => show.id === 'heart');
  const originalLoad = heart.load;
  let loads = 0, prepares = 0;
  const playback = preparePlayback('retry');
  heart.load = async () => {
    if (++loads === 1) throw new Error('synthetic initial load failure');
    return playback;
  };
  const player = new Player(current => { assert.equal(current, playback); prepares++; });
  try {
    assert.equal(await player.play('heart'), false);
    assert.equal(prepares, 0);
    assert.equal(player.sample(1), undefined);
    assert.equal(await player.play('heart'), true);
    assert.equal(loads, 2);
    assert.equal(prepares, 1);
    assert.equal(player.sample(20).frame.phase, 'retry:0');
  } finally {
    player.dispose();
    heart.load = originalLoad;
  }
});

test('failed preparation retains the decoded asset for retry and disposes it exactly once', async () => {
  const heart = whiteDragonShows.find(show => show.id === 'heart');
  const originalLoad = heart.load;
  let loads = 0, prepares = 0, disposals = 0;
  const playback = { ...preparePlayback('prepare-retry'), dispose() { disposals++; } };
  heart.load = async () => { loads++; return playback; };
  const player = new Player(async current => {
    assert.equal(current, playback);
    if (++prepares === 1) throw new Error('synthetic preparation failure');
  });
  try {
    assert.equal(await player.play('heart'), false);
    assert.equal(player.sample(10), undefined);
    assert.equal(player.playing, false);
    assert.equal(disposals, 0, 'keep the decoded resource owned while a retry remains possible');
    assert.equal(await player.play('heart'), true);
    assert.equal(loads, 1, 'a transient preparation failure must not leak and reload the same artwork');
    assert.equal(prepares, 2);
    assert.equal(player.sample(20).frame.phase, 'prepare-retry:0');
    player.dispose();
    player.dispose();
    await flushMicrotasks();
    assert.equal(disposals, 1);
  } finally {
    player.dispose();
    heart.load = originalLoad;
  }
});

test('a newer ready selection overtakes an action still preparing and late readiness cannot replace it', async () => {
  const heart = whiteDragonShows.find(show => show.id === 'heart');
  const palm = whiteDragonShows.find(show => show.id === 'palm-explain');
  const originalHeart = heart.load, originalPalm = palm.load;
  const slow = preparePlayback('slow'), fast = preparePlayback('fast');
  const ready = deferred(), prepared = [];
  heart.load = async () => slow;
  palm.load = async () => fast;
  const player = new Player(playback => {
    prepared.push(playback);
    return playback === slow ? ready.promise : undefined;
  });
  try {
    const old = player.play('heart');
    await flushMicrotasks();
    assert.deepEqual(prepared, [slow]);
    assert.equal(player.playing, false);
    assert.equal(await player.play('palm-explain'), true);
    assert.equal(player.sample(10).id, 'palm-explain');
    ready.resolve();
    assert.equal(await old, true, 'superseding a ready asset must not report a load failure');
    assert.deepEqual(prepared, [slow, fast]);
    assert.equal(player.sample(10.1).id, 'palm-explain');
    assert.equal(player.sample(20), undefined, 'a late old action must not be queued behind the new one');
  } finally {
    ready.resolve();
    player.dispose();
    heart.load = originalHeart;
    palm.load = originalPalm;
  }
});

test('a stale load is discarded before expensive preparation once a newer selection has won', async () => {
  const heart = whiteDragonShows.find(show => show.id === 'heart');
  const palm = whiteDragonShows.find(show => show.id === 'palm-explain');
  const originalHeart = heart.load, originalPalm = palm.load;
  const loading = deferred(), prepared = [];
  const slow = preparePlayback('old-load'), fast = preparePlayback('new-load');
  heart.load = () => loading.promise;
  palm.load = async () => fast;
  const player = new Player(playback => { prepared.push(playback); });
  try {
    const old = player.play('heart');
    assert.equal(await player.play('palm-explain'), true);
    assert.deepEqual(prepared, [fast]);
    loading.resolve(slow);
    assert.equal(await old, true, 'stale selection is canceled while the loaded artwork remains available');
    assert.deepEqual(prepared, [fast], 'do not perform GPU preparation for a stale selection');
    assert.equal(player.sample(30).id, 'palm-explain');
  } finally {
    loading.resolve(slow);
    player.dispose();
    heart.load = originalHeart;
    palm.load = originalPalm;
  }
});
