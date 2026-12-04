import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = new URL('../src/renderer/src/utils/white-dragon-material-motion.ts', import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const exports = {};
vm.runInNewContext(outputText, { exports }, { filename: source.pathname });
const { createWhiteDragonMaterialMotion: createMotion, rotateWhiteDragonAdornment: rotate } = exports;
const magnitude = ([x, y]) => Math.hypot(x, y);
const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const zeroPoint = point => assert.equal(magnitude(point), 0);
const numeric = value => typeof value === 'number' ? [value]
  : typeof value === 'object' ? Object.values(value).flatMap(numeric) : [];

test('hair and upper-arm sleeve trail without moving their mounted roots', () => {
  const motion = createMotion();
  assert.equal(motion.sample({}, 0).active, false);
  assert.equal(motion.sample({ wrist: 1, forearm: 1, settle: 1 }, .05).active, false);
  const head = motion.sample({ headYaw: .45, headPitch: .2 }, .10);
  zeroPoint(head.hair.root);
  zeroPoint(head.earring.root);
  assert.ok(head.hair.tip[0] < head.hair.mid[0] && head.hair.mid[0] < 0);
  assert.ok(head.hair.tip[1] < head.hair.mid[1] && head.hair.mid[1] < 0);
  assert.ok(head.earring.angle > 0);
  zeroPoint(head.sleeve.tip);
  assert.equal(head.pendant.angle, 0);

  motion.reset();
  motion.sample({}, 0);
  const lift = motion.sample({ upperArm: .45 }, .08);
  zeroPoint(lift.sleeve.root);
  assert.ok(lift.sleeve.tip[0] < lift.sleeve.mid[0] && lift.sleeve.mid[0] < 0);
  assert.ok(lift.sleeve.tip[1] > lift.sleeve.mid[1] && lift.sleeve.mid[1] > 0);
  zeroPoint(lift.hair.tip);
  assert.equal(lift.earring.angle, 0);
});

test('chain ends remain attached as cloth moves and metal rotates rigidly around each hanger', () => {
  const motion = createMotion();
  motion.sample({}, 0);
  const movement = motion.sample({ hipShift: .5, hipTurn: .28, spineFlex: .25 }, .05);
  zeroPoint(movement.pendant.root);
  assert.ok(movement.waistChain.sag < 0);
  assert.ok(movement.pendant.angle > 0);
  assert.equal(movement.earring.angle, 0);
  const start = [369, 526], end = [526, 567], length = 172;
  const chain = movement.waistChain;
  assert.equal(chain.point(0, start, end, length), start);
  assert.equal(chain.point(1, start, end, length), end);
  assert.ok(chain.point(.5, start, end, length)[1] > (start[1] + end[1]) / 2);
  let previous = start, measured = 0;
  for (let i = 1; i <= 200; i++) {
    const point = chain.point(i / 200, start, end, length);
    measured += gap(point, previous);
    previous = point;
  }
  assert.ok(Math.abs(measured - length) < .01);
  const posedAnchor = chain.point(.65, start, end, length);
  const originalAnchor = [492, 558], ornamentTip = [494, 586];
  const moved = rotate(ornamentTip, originalAnchor, posedAnchor, movement.pendant.angle);
  assert.ok(Math.abs(gap(moved, posedAnchor) - gap(ornamentTip, originalAnchor)) < 1e-10);
  assert.deepEqual(Array.from(rotate(originalAnchor, originalAnchor, posedAnchor, .2)), Array.from(posedAnchor));
});

test('tail mid follows first, tip coasts after the active target is released, and rest is exact', () => {
  const motion = createMotion();
  motion.sample({}, 0);
  const before = motion.sample({ tail: .8 }, .1);
  assert.equal(before.tail.root, 0);
  assert.ok(before.tail.mid > before.tail.tip && before.tail.tip > 0);
  const hold = motion.sample({ tail: .8 }, .6);
  assert.ok(hold.tail.tip > hold.tail.mid && hold.tail.tip > .75);
  motion.sample({}, .7);
  const coast = motion.sample({}, 1.03);
  assert.ok(coast.active && coast.tail.tip > coast.tail.mid);
  assert.equal(motion.sample({}, 3).active, false);
  assert.equal(motion.sample({ tail: .8 }, 0).tail.root, 0);
  motion.reset();
  assert.equal(motion.sample({}, 2).active, false);
});

test('breathing drives light cloth and metal follow-through around fixed attachments', () => {
  const motion = createMotion();
  motion.sample({}, 0);
  const rising = motion.sample({ breath: .08 }, .1);
  assert.ok(rising.active);
  zeroPoint(rising.hair.root);
  zeroPoint(rising.sleeve.root);
  zeroPoint(rising.earring.root);
  zeroPoint(rising.pendant.root);
  assert.ok(rising.hair.tip[1] > rising.hair.mid[1] && rising.hair.mid[1] > 0);
  assert.ok(rising.sleeve.tip[1] > rising.sleeve.mid[1] && rising.sleeve.mid[1] > 0);
  assert.ok(rising.earring.angle < 0 && rising.pendant.angle < 0);
  assert.ok(magnitude(rising.hair.tip) < .4 && magnitude(rising.sleeve.tip) < .4);
  motion.sample({}, .2);
  assert.equal(motion.sample({}, 3).active, false);
});

test('material follow-through agrees at common 30 and 60 Hz ticks and ignores duplicate times', () => {
  const take = fps => {
    const motion = createMotion();
    return Array.from({ length: fps * 3 + 1 }, (_, frame) => {
      const at = frame / fps;
      const signal = Math.max(0, 1 - Math.abs(at - .8) / .6);
      const pose = {
        headYaw: .45 * signal, headPitch: .2 * signal, upperArm: .4 * signal,
        hipShift: .35 * signal, hipTurn: .2 * signal, spineFlex: .25 * signal, tail: .8 * signal,
        breath: .08 * signal,
      };
      const value = motion.sample(pose, at);
      assert.equal(motion.sample({}, at), value);
      return numeric(value);
    });
  };
  const a = take(30), b = take(60);
  for (const [frame, values] of a.entries()) {
    for (const [index, value] of values.entries()) {
      assert.ok(Math.abs(value - b[frame * 2][index]) < 1e-9, `frame ${frame}, channel ${index}`);
    }
  }
  const motion = createMotion();
  motion.sample({}, 0);
  const value = motion.sample({ headYaw: Infinity, tail: NaN, hipShift: Infinity }, 1);
  assert.equal(value.active, false);
  assert.equal(motion.sample({ headYaw: 1 }, NaN), value);
});
