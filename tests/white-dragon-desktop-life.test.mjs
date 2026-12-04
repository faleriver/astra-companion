import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const modules = {};
function load(name) {
  const exports = {};
  const path = new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url);
  vm.runInNewContext(ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: id => { assert.ok(modules[id], id); return modules[id]; } });
  modules[`./${name}`] = exports;
  return exports;
}
const { sampleDragonWalkTravel } = load('white-dragon-gait');
const { WhiteDragonDesktopLife: Life } = load('white-dragon-desktop-life');
const start = (distance = 600, direction = 'right') => ({ runId: 1, moving: true, direction,
  durationMs: Math.round(distance / 75 * 1000 + 700), elapsedMs: 0, distancePx: distance, progress: 0 });
const update = (state, at) => {
  const t = sampleDragonWalkTravel(at, state.durationMs / 1000, state.distancePx);
  return { ...state, elapsedMs: at * 1000, progress: t.progress };
};

test('exploration looks, turns, requests one native walk, then waits rather than faking motion', () => {
  const life = new Life();
  assert.equal(life.run({ type: 'explore', id: 'explore:1', at: 0, direction: 'left' }), true);
  assert.equal(life.run({ type: 'explore', id: 'explore:1', at: 0 }), false);
  assert.equal(life.sample({ at: .3 }).phase, 'look');
  assert.equal(life.sample({ at: .7 }).phase, 'turn');
  const requested = life.sample({ at: 1.2 });
  assert.equal(requested.phase, 'await-walk');
  assert.equal(requested.request.type, 'roam');
  assert.equal(requested.request.direction, 'left');
  assert.equal(requested.travel, undefined);
  assert.equal(life.sample({ at: 1.25 }).request, undefined);
  assert.equal(life.sample({ at: 1.4 }).phase, 'await-walk');
});

test('real native distance pins each supporting foot through acceleration, travel and braking', context => {
  let maximumDrift = 0;
  for (const direction of ['left', 'right']) for (const distance of [28, 51, 126, 600]) {
    const life = new Life(), native = start(distance, direction), references = new Map();
    const duration = native.durationMs / 1000;
    let previousDistance = 0;
    for (let at = 0; at < duration; at += 1 / 120) {
      const { travel } = life.sample({ at, roam: native, roamReceivedAt: 0, renderHeight: 450 });
      assert.ok(travel.distance >= previousDistance);
      previousDistance = travel.distance;
      for (const [name, phase] of [['near', .31], ['far', .81]]) {
        const foot = travel[name];
        if (!foot.supporting) continue;
        assert.equal(foot.y, 0);
        const key = `${name}:${Math.floor(travel.distance / travel.strideLength + phase)}`;
        if (!references.has(key)) references.set(key, foot.worldX);
        maximumDrift = Math.max(maximumDrift, Math.abs(foot.worldX - references.get(key)));
      }
    }
    const end = life.sample({ at: duration, roam: { ...native, moving: false, elapsedMs: native.durationMs,
      progress: 1, reason: 'complete' }, roamReceivedAt: duration });
    assert.equal(end.phase, 'settle');
    for (const foot of [end.travel.near, end.travel.far]) {
      assert.ok(Math.abs(foot.x) < 1e-9 && Math.abs(foot.y) < 1e-9);
      assert.equal(foot.supporting, true);
    }
    assert.equal(life.sample({ at: duration + .9 }).phase, 'curious');
  }
  assert.ok(maximumDrift < 1e-9);
  context.diagnostic(`Maximum provided support target drift: ${maximumDrift} CSS px`);
});

test('interrupted native walking recovers feet one at a time and ends with zero offsets', () => {
  const life = new Life(), native = start();
  for (let at = 0; at < 1.3; at += 1 / 120) life.sample({ at, roam: native, roamReceivedAt: 0 });
  const stopped = { ...update(native, 1.3), moving: false, reason: 'interaction' };
  const anchors = { near: null, far: null };
  for (let i = 0; i <= 90; i++) {
    const at = 1.3 + i / 120, sample = life.sample({ at, roam: stopped, roamReceivedAt: 1.3 });
    assert.ok(sample.travel);
    assert.ok(sample.travel.near.supporting || sample.travel.far.supporting);
    for (const name of ['near', 'far']) {
      const foot = sample.travel[name];
      if (foot.supporting && anchors[name] !== null) assert.ok(Math.abs(foot.worldX - anchors[name]) < 1e-9);
      anchors[name] = foot.supporting ? foot.worldX : null;
      if (i >= 83) assert.ok(Math.abs(foot.x) < 1e-9 && Math.abs(foot.y) < 1e-9);
    }
  }
});

test('priority blocking, reduced motion and drag suppress offsets and stop a native run once', () => {
  for (const inhibition of ['blocked', 'reducedMotion', 'dragging']) {
    const life = new Life(), native = start();
    life.sample({ at: 0, roam: native, roamReceivedAt: 0 });
    const result = life.sample({ at: .6, roam: native, roamReceivedAt: 0, [inhibition]: true });
    assert.equal(Object.keys(result.pose).length, 0);
    assert.equal(result.travel, undefined);
    assert.equal(result.request.type, 'stop-roam');
    assert.equal(life.sample({ at: .7, roam: native, roamReceivedAt: 0, [inhibition]: true }).request, undefined);
    const stop = { ...update(native, .72), moving: false, reason: 'interaction' };
    const resumed = life.sample({ at: .74, roam: stop, roamReceivedAt: .72 });
    assert.equal(resumed.travel, undefined, 'a retired walk cannot reappear after a higher-priority action');
  }
});

test('drag release flexes joints gently and settles without any whole-image translation channel', () => {
  const life = new Life();
  life.sample({ at: 0, dragging: true });
  let kneePeak = 0;
  for (let frame = 1; frame <= 100; frame++) {
    const s = life.sample({ at: frame / 60 });
    kneePeak = Math.max(kneePeak, s.pose.nearKnee ?? 0);
    assert.equal(s.pose.x, undefined); assert.equal(s.pose.y, undefined);
    assert.ok(Math.abs(s.pose.nearKnee ?? 0) < .047);
  }
  assert.ok(kneePeak > .015);
  assert.ok(Object.values(life.sample({ at: 1.7 }).pose).every(n => Math.abs(n) < .001));
});

test('pointer dwell is delayed, bounded and expires while click ids and task completion do not replay', () => {
  const life = new Life();
  life.sample({ at: 0, pointer: { x: 1, y: .5 } });
  assert.equal(Object.keys(life.sample({ at: .2, pointer: { x: 1, y: .5 } }).pose).length, 0);
  let maximum = 0;
  for (let frame = 13; frame <= 180; frame++) {
    const s = life.sample({ at: frame / 60, pointer: { x: 1, y: .5 } });
    maximum = Math.max(maximum, s.pose.gazeX ?? 0);
  }
  assert.ok(maximum > .10 && maximum <= .16);
  assert.equal(life.run({ type: 'task-finished', id: 'done:1', at: 3 }), true);
  assert.equal(life.sample({ at: 3 }).request.type, 'task-finished');
  assert.equal(life.run({ type: 'task-finished', id: 'done:1', at: 3.1 }), false);
  assert.equal(life.sample({ at: 3.1 }).request, undefined);
});

test('work first stops old roaming, then requests a quiet retreat; rest requires real advertised poses', () => {
  const life = new Life({ random: () => 0 }), native = start();
  life.sample({ at: 0, roam: native, roamReceivedAt: 0 });
  assert.equal(life.sample({ at: .5, roam: native, roamReceivedAt: 0, work: true }).request.type, 'stop-roam');
  const stopped = { ...update(native, .6), moving: false, reason: 'stopped' };
  life.sample({ at: .6, roam: stopped, roamReceivedAt: .6, work: true });
  const requests = [];
  for (let i = 1; i <= 74; i++) {
    const s = life.sample({ at: .6 + i / 60, work: true });
    if (s.request) requests.push(s.request.type);
  }
  assert.deepEqual(requests, ['retreat']);
  const rest = new Life();
  assert.equal(rest.run({ type: 'sit', id: 'sit:actual-art', at: 0 }), true);
  const s = rest.sample({ at: 0 });
  assert.equal(s.request.type, 'sit');
  assert.equal(Object.keys(s.pose).length, 0);
});

test('stale native run ids and backwards clocks cannot restart a scene or corrupt output', () => {
  const life = new Life(), native = { ...start(), runId: 3 };
  life.sample({ at: 0, roam: native, roamReceivedAt: 0 });
  const current = life.sample({ at: .7, roam: native, roamReceivedAt: 0 });
  assert.equal(life.sample({ at: .6 }), current);
  assert.equal(life.sample({ at: .8, roam: { ...native, runId: 1 } }).travel.runId, 3);
  assert.equal(life.run({ type: 'explore', id: 'stale-event', at: .1 }), false);
  life.sample({ at: 1, roam: update(native, 1), roamReceivedAt: 1 });
  const forwarded = life.sample({ at: 1.1, roam: native, roamReceivedAt: 1.1 });
  assert.ok(forwarded.travel.distance >= sampleDragonWalkTravel(1, native.durationMs / 1000, native.distancePx).distance);
});

test('look, turn, walking and recovery carry continuous bounded additive poses', () => {
  const life = new Life(), native = start(126);
  life.run({ type: 'explore', id: 'one', at: 0, direction: 'right' });
  let previous, previousSpeed = 0, worstJump = 0, worstAcceleration = 0;
  for (let frame = 0; frame < 400; frame++) {
    const at = frame / 60, age = Math.max(0, at - 1.3);
    const roam = at < 1.3 ? undefined : age < native.durationMs / 1000 ? native
      : { ...native, moving: false, progress: 1, elapsedMs: native.durationMs, reason: 'complete' };
    const sample = life.sample({ at, roam, roamReceivedAt: roam?.moving ? 1.3 : 1.3 + native.durationMs / 1000 });
    const yaw = sample.pose.headYaw ?? 0;
    if (previous !== undefined) {
      const speed = (yaw - previous) * 60;
      worstJump = Math.max(worstJump, Math.abs(yaw - previous));
      worstAcceleration = Math.max(worstAcceleration, Math.abs(speed - previousSpeed));
      previousSpeed = speed;
    }
    previous = yaw;
    assert.ok(Object.values(sample.pose).every(value => Number.isFinite(value) && Math.abs(value) <= .28));
  }
  assert.ok(worstJump < .018, `Head jump: ${worstJump}`);
  assert.ok(worstAcceleration < .4, `Head velocity jump: ${worstAcceleration}`);
});
