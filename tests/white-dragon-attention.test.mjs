import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/renderer/src/utils/white-dragon-attention.ts', import.meta.url), 'utf8');
function load(storage) {
  const exports = {};
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, { exports, localStorage: storage });
  return exports;
}

const profile = { desktopIdleEligible: true, mode: 'natural', focus: 'rest', reducedMotion: false, activity: 'idle' };
const context = { enabled: true, visible: true, busy: false, pendingApproval: false };

test('only a visible, idle natural-mode pet can start an unsolicited cue', () => {
  const { canWhiteDragonNudge: allowed } = load();
  assert.equal(allowed(profile, context), true);
  for (const override of [
    { desktopIdleEligible: false }, { mode: 'quiet' }, { mode: 'off' }, { focus: 'work' },
    { reducedMotion: true }, { activity: 'speaking' }, { activity: 'thinking' }, { activity: 'listening' },
  ]) assert.equal(allowed({ ...profile, ...override }, context), false);
  for (const override of [
    { enabled: false }, { visible: false }, { busy: true }, { pendingApproval: true },
  ]) assert.equal(allowed(profile, { ...context, ...override }), false);
});

test('quiet interval and cooldown keep cues spaced out and avoid immediate repetitions', () => {
  const { WhiteDragonAttentionClock } = load();
  const clock = new WhiteDragonAttentionClock(() => 0);
  const emitted = [];
  for (let now = 0; now <= 180000; now += 1000) {
    const cue = clock.tick(now, true);
    if (cue) emitted.push([now, cue.gesture]);
  }
  assert.deepEqual(emitted, [[18000, 'peek'], [50000, 'flutter'], [82000, 'peek'],
    [114000, 'flutter'], [146000, 'peek'], [178000, 'flutter']]);
});

test('work interruption and a suspended timer wait for a fresh quiet interval', () => {
  const { WhiteDragonAttentionClock } = load();
  const clock = new WhiteDragonAttentionClock(() => 0);
  for (let now = 0; now <= 17000; now += 1000) assert.equal(clock.tick(now, true), null);
  assert.equal(clock.tick(18000, false), null);
  assert.equal(clock.tick(19000, true), null);
  assert.equal(clock.tick(120000, true), null);
  for (let now = 121000; now < 138000; now += 1000) assert.equal(clock.tick(now, true), null);
  assert.equal(clock.tick(138000, true).gesture, 'peek');
});

test('natural idle starts within 18–30 seconds, then waits 32–56 seconds with no adjacent repeated scene', () => {
  const { WhiteDragonAttentionClock } = load();
  for (const random of [0, .37, .75, 1]) {
    const clock = new WhiteDragonAttentionClock(() => random);
    const emitted = [];
    for (let now = 0; now <= 300000; now += 1000) {
      const cue = clock.tick(now, true);
      if (cue) emitted.push({ now, name: cue.gesture ?? cue.choreography });
    }
    assert.ok(emitted.length >= 5);
    assert.ok(emitted[0].now >= 18000 && emitted[0].now <= 30000);
    for (let i = 1; i < emitted.length; i++) {
      assert.ok(emitted[i].now - emitted[i - 1].now >= 32000);
      assert.ok(emitted[i].now - emitted[i - 1].now <= 56000);
      assert.notEqual(emitted[i].name, emitted[i - 1].name);
    }
  }
});

test('the local preference stops scheduling independently of an explicit preview', () => {
  const writes = [];
  const { whiteDragonAttention: attention } = load({ getItem: () => 'off', setItem: (...args) => writes.push(args) });
  assert.equal(attention.getSnapshot(), false);
  let notices = 0;
  let previews = 0;
  const stopNotice = attention.subscribe(() => notices++);
  const stopPreview = attention.subscribePreview(() => previews++);
  attention.preview();
  attention.setEnabled(true);
  attention.setEnabled(true);
  stopNotice();
  stopPreview();
  attention.preview();
  assert.equal(previews, 1);
  assert.equal(notices, 1);
  assert.deepEqual(writes, [['astra.white-dragon-attention.v1', 'on']]);
});

test('idle scenes include looking around and thinking, with celebrations less frequent than quiet movement', () => {
  const counts = new Map();
  const emotions = new Set();
  const { WhiteDragonAttentionClock } = load();
  const rig = {};
  const rigSource = readFileSync(new URL('../src/renderer/src/utils/white-dragon-rig.ts', import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(rigSource, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, { exports: rig });
  for (let seed = 0; seed < 100; seed++) {
    const clock = new WhiteDragonAttentionClock(() => seed / 100);
    for (let now = 0; now <= 30000; now += 1000) {
      const cue = clock.tick(now, true);
      if (cue) {
        assert.equal(rig.isDragonEffectCue(cue), true);
        assert.equal('weight' in cue, false);
        const name = cue.gesture ?? cue.choreography;
        counts.set(name, (counts.get(name) ?? 0) + 1);
        emotions.add(cue.emotion);
      }
    }
  }
  for (const name of ['lookaround', 'ponder', 'stretch', 'delight', 'wave', 'turn', 'walk', 'armsfold']) assert.ok(counts.get(name), name);
  assert.ok(counts.get('lookaround') > counts.get('delight') * 3);
  assert.ok(counts.get('stretch') > counts.get('delight') * 3);
  assert.equal(emotions.has('concerned'), false, 'idling must not invent distress');
});

function reactionHarness() {
  const exports = {};
  const reactionSource = readFileSync(new URL('../src/renderer/src/utils/white-dragon-reactions.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(reactionSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, { exports, require: () => ({ generationSession: {
    subscribe() {}, getSnapshot: () => ({ active: null }),
  } }) });
  let turn = null;
  let now = 0;
  const router = new exports.WhiteDragonReactionRouter(() => turn, () => now);
  const cues = [];
  router.subscribe(cue => cues.push(cue));
  return { ...exports, router, cues,
    input(id, text) {
      turn = { id, acceptsInput: true, acceptsReply: false };
      router.receiveUser(id, text);
    },
    answer(emotion, id = turn.id, expression = 3) {
      turn.acceptsReply = true;
      router.receiveReply(id, expression, 'mao_pro', emotion);
    },
    finish() { turn.completed = true; router.sync(); },
    stop() { turn = null; router.sync(); },
    advance(ms) { now += ms; },
  };
}

test('natural moods include indirect compliments, bashfulness, relief and emoji without exact trigger words', () => {
  const { classifyDragonInput: classify, dragonReplyEmotion } = reactionHarness();
  for (const [text, expected] of [
    ['你这么夸我，我都有点不好意思了', 'shy'], ['你怎么这么厉害呀？', 'proud'],
    ['你可真可靠', 'proud'], ['不愧是你', 'proud'], ['我终于做到了，快夸我', 'proud'],
    ['我好想你啦~', 'shy'], ['我好想你啦~~', 'shy'], ['我好想你啦～', 'shy'],
    ['朋友过来找我，我开心得合不拢嘴', 'happy'], ['我今天很开心，不知道为什么', 'happy'],
    ['有你在就好', 'warm'], ['我心里堵得慌', 'concerned'],
    ['见到你就心跳加快了', 'shy'], ['我都笑出声了', 'happy'],
    ['😊', 'happy'], ['😳', 'shy'], ['😎', 'proud'], ['❤️', 'warm'], ['🥺', 'concerned'],
  ]) assert.equal(classify(text), expected, text);
  for (const emotion of ['warm', 'shy', 'happy', 'proud', 'curious', 'concerned', 'focused']) {
    assert.equal(dragonReplyEmotion(emotion, 'unknown-model'), emotion);
  }
  assert.equal(dragonReplyEmotion('smirk', 'mao_pro'), 'proud');
});

test('negation, quotes, private data, technical work and requests for quiet cannot trigger celebration', () => {
  const { classifyDragonInput: classify } = reactionHarness();
  for (const text of [
    '我很开心，但其实一点也不开心', '我不觉得你很厉害', '你不厉害',
    '今天糟透了，哈哈', '我讨厌这一切，哈哈', '我很难受，哈哈',
    '不要庆祝，先安静点', '请不要逗我了', '好消息，脚本终于运行成功了',
    '翻译“你怎么这么厉害”', '朋友说你很厉害', '你很可靠，我的密码是 123456',
    '你真厉害 '.repeat(100), '<think>proud</think>', '~~~我好想你啦~~~', '~~我好想你啦~~',
  ]) assert.equal(classify(text), null, text);
  const h = reactionHarness();
  h.input('quiet', '不要庆祝，先安静点'); h.answer('happy');
  h.input('technical', '解释一下 Java 线程'); h.answer('proud');
  assert.deepEqual(h.cues, []);
  h.input('sad', '我今天有点难过'); h.answer('happy'); h.advance(1500); h.answer('proud');
  assert.deepEqual(h.cues, ['concerned']);
  h.input('indirect-sad', '我最近的日子糟透了'); h.answer('happy'); h.answer('concerned');
  assert.deepEqual(h.cues, ['concerned', null, 'concerned']);
  h.input('nervous-laugh', '今天糟透了，哈哈'); h.answer('happy'); h.answer('concerned');
  assert.deepEqual(h.cues, ['concerned', null, 'concerned', null, 'concerned']);
});

test('only a completed recent atmosphere carries over to two short follow-ups, without storing conversation text', () => {
  const h = reactionHarness();
  const original = '你这么夸我，我都有点不好意思了';
  h.input('first', original); h.finish();
  h.input('second', '我也是'); h.finish();
  h.input('third', '然后呢'); h.finish();
  assert.deepEqual(h.cues, ['shy', null, 'shy', null, 'shy']);
  assert.equal(JSON.stringify(h.router).includes(original), false);
  h.input('fourth', '然后呢');
  assert.deepEqual(h.cues, ['shy', null, 'shy', null, 'shy', null]);
});

test('stopping, navigation, elapsed time, a topic change and unfinished work clear mood continuity', () => {
  for (const reset of [
    h => h.stop(), h => h.router.reset(), h => h.advance(120001),
    h => { h.input('topic', '今天想去公园散步'); h.finish(); },
  ]) {
    const h = reactionHarness();
    h.input('first', '我好想你'); h.finish(); reset(h);
    h.input('second', '我也是');
    assert.equal(h.cues.filter(cue => cue === 'shy').length, 1);
  }
  const h = reactionHarness();
  h.input('unfinished', '我好想你'); h.input('next', '我也是');
  assert.deepEqual(h.cues, ['shy', null]);
});

test('named model emotions retain proud and shy independently of Mao IDs and remain request-bound and paced', () => {
  const h = reactionHarness();
  h.input('first', '你好');
  h.answer('proud', 'old');
  h.answer('proud');
  h.answer('shy');
  h.advance(1200); h.answer('shy');
  h.advance(1200); h.answer('concerned');
  h.advance(1200); h.answer('happy');
  assert.deepEqual(h.cues, ['warm', 'proud', 'shy', 'concerned']);
  h.router.finishReply('first'); h.advance(1500); h.answer('curious');
  assert.deepEqual(h.cues, ['warm', 'proud', 'shy', 'concerned']);
});

test('chat gestures rotate through expressive scenes while fast updates, work and quiet mode use only expressions', () => {
  const exports = {};
  let notify;
  let now = 0;
  let pendingCount = 0;
  let currentProfile = { ...profile };
  const played = [];
  const dependencies = {
    react: { useEffect: fn => fn() },
    '@cubismsdksamples/companionmotion': { companionMotionRuntime: { getProfile: () => currentProfile } },
    '@/utils/companion-status': { companionStatus: { getSnapshot: () => ({ pendingCount }), subscribe() {} } },
    '@/utils/generation-session': { generationSession: { isBusy: () => false, subscribe() {} } },
    '@/utils/white-dragon-attention': {
      canWhiteDragonNudge: () => false,
      whiteDragonAttention: { getSnapshot: () => true, subscribePreview() {}, subscribe() {} },
      WhiteDragonAttentionClock: class { tick() {} reset() {} },
    },
    '@/utils/white-dragon-reactions': { whiteDragonReactions: { subscribe: fn => { notify = fn; } } },
    '@/utils/desktop-roaming': { desktopRoaming: { getSnapshot: () => ({}), start: () => false, stop() {} } },
  };
  const hook = readFileSync(new URL('../src/renderer/src/hooks/canvas/use-white-dragon-behavior.ts', import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(hook, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, { exports, require: name => dependencies[name], performance: { now: () => now },
  document: { visibilityState: 'visible', addEventListener() {} }, window: { setInterval() {} } });
  exports.useWhiteDragonBehavior(true, { current: { playEffect: cue => { played.push({ ...cue }); return true; }, clearEffect() {} } });
  notify('happy'); now = 1000; notify('proud'); now = 5000; notify('happy');
  now = 10000; notify('proud'); now = 15000; notify('shy'); now = 20000; notify('concerned');
  assert.deepEqual(played.map(cue => cue.gesture), ['delight', undefined, 'sway', 'proud', 'bashful', 'comfort']);
  currentProfile = { ...profile, focus: 'work' }; now = 25000; notify('happy');
  currentProfile = { ...profile, mode: 'quiet' }; now = 30000; notify('proud');
  currentProfile = { ...profile }; pendingCount = 1; now = 35000; notify('warm');
  assert.ok(played.slice(-3).every(cue => cue.gesture === undefined));
  currentProfile = { ...profile, reducedMotion: true }; notify('happy');
  currentProfile = { ...profile, mode: 'off' }; notify('proud');
  assert.equal(played.length, 9);
});
