import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL(
  '../src/renderer/src/utils/white-dragon-speech-mouth.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports });
const Mouth = exports.WhiteDragonSpeechMouth;

test('silent PCM and noise never create speech, and quiet vowels remain legible', () => {
  const mouth = new Mouth();
  for (let frame = 0; frame < 60; frame++) assert.equal(mouth.sample(frame % 2 ? .006 : 0, frame / 60), 0);
  for (let frame = 60; frame < 72; frame++) mouth.sample(.028, frame / 60);
  const quiet = mouth.sample(.028, 1.2);
  assert.ok(quiet > .2 && quiet < .6, quiet);
  const stronger = mouth.sample(.085, 1.3);
  assert.ok(stronger > quiet && stronger < .88, stronger);
});

test('real syllable gaps close promptly and a stop clears retained speech level', () => {
  const mouth = new Mouth();
  for (let frame = 0; frame < 18; frame++) mouth.sample(.15, frame / 60);
  assert.ok(mouth.sample(.15, .3) > .8);
  for (let frame = 19; frame <= 29; frame++) mouth.sample(0, frame / 60);
  assert.equal(mouth.sample(0, .5), 0);
  mouth.sample(.9, .6);
  mouth.reset();
  assert.equal(mouth.sample(0, 0), 0);
  assert.ok(mouth.sample(.028, .1) > .2, 'a stopped loud turn must not suppress the next quiet turn');
});

test('articulation follows media energy at both 30 and 60 Hz with bounded opening', () => {
  const trace = hz => {
    const mouth = new Mouth(), samples = [];
    for (let frame = 0; frame <= hz * 2; frame++) {
      const at = frame / hz;
      const rms = at < .25 || at >= 1.55 ? 0 : at < .65 ? .045 : at < .8 ? 0 : at < 1.2 ? .13 : .035;
      const opening = mouth.sample(rms, at);
      assert.ok(opening >= 0 && opening <= .88);
      if (frame % (hz / 10) === 0) samples.push(opening);
    }
    return samples;
  };
  const slow = trace(30), fast = trace(60);
  for (const frame of [4, 5, 6, 9, 10, 11, 14, 15, 18, 19, 20]) {
    assert.ok(Math.abs(slow[frame] - fast[frame]) < .065, { frame, slow: slow[frame], fast: fast[frame] });
  }
  assert.equal(slow.at(-1), 0);
});

test('invalid and stale callbacks cannot revive the mouth', () => {
  const mouth = new Mouth();
  const before = mouth.sample(.1, 2);
  assert.equal(mouth.sample(1, 1), before);
  assert.equal(mouth.sample(1, NaN), before);
  for (let frame = 1; frame < 20; frame++) mouth.sample(NaN, 2 + frame / 60);
  assert.equal(mouth.sample(0, 2.4), 0);
});
