/** CPU-only replay of the current Puppet sampler. Emits JSON to stdout. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { arch, cpus, platform } from 'node:os';
import { performance } from 'node:perf_hooks';
import vm from 'node:vm';
import ts from '../apps/desktop/node_modules/typescript/lib/typescript.js';

const sources = {};
const modules = new Map();
const sourceRoot = 'apps/desktop/src/renderer/src/utils/';
function load(name) {
  if (modules.has(name)) return modules.get(name);
  const exports = {};
  modules.set(name, exports);
  const file = sourceRoot + name + '.ts';
  const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  sources[file] = createHash('sha256').update(source).digest('hex');
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  vm.runInNewContext(code, { exports, require: dependency => load(dependency.replace(/^\.\//, '')) }, { filename: file });
  return exports;
}

const { createDragonPuppetMotion, whiteDragonPuppetRest: rest } = load('white-dragon-puppet-motion');
const { fitDragon } = load('white-dragon-rig');
const viewport = { width: 360, height: 520 };
const layout = fitDragon(viewport.width, viewport.height, rest.width, rest.height, true);
const scale = layout.height / rest.height;
const route = { duration: 4.7, distance: 300 / scale, direction: -1 };
const interruptAt = 2.5;
const seconds = 5;
const rates = [30, 60];
const tips = ['tail4', 'wingL2', 'wingR2'];
const sides = ['left', 'right'];
const cases = [
  { id: 'idle' },
  { id: 'happy', cue: { emotion: 'happy' } },
  { id: 'flutter', cue: { gesture: 'flutter' } },
  { id: 'delight', cue: { gesture: 'delight', emotion: 'happy' } },
  { id: 'native-route-interrupted', travel: true },
];

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const rounded = (value, digits = 6) => Number(value.toFixed(digits));

function replay(hz, test, measure) {
  const motion = createDragonPuppetMotion();
  const frames = [];
  const samples = [];
  for (let index = 0; index <= hz * seconds; index++) {
    const elapsed = index / hz;
    const input = { elapsed, dt: 1 / hz, cue: test.cue, cueAge: elapsed,
      walk: test.travel && elapsed < interruptAt ? { ...route, elapsed } : null };
    const started = measure ? performance.now() : 0;
    const pose = motion.sample(input);
    if (measure) {
      samples.push(performance.now() - started);
      frames.push(pose);
    }
  }
  return { frames, samples };
}

function summarize(hz, test, replayed, idle) {
  const { frames, samples } = replayed;
  const sorted = [...samples].sort((a, b) => a - b);
  const quantile = q => rounded(sorted[Math.ceil(q * sorted.length) - 1], 4);
  let maxBoneLengthError = 0, maxSolePenetration = 0, dualAirborneFrames = 0;
  let maxAdjacentPlantedHeelDelta = 0, maxSettledAnkleError = 0;
  const tipMetrics = Object.fromEntries(tips.map(name => [name, { fromRest: 0, fromIdle: 0 }]));
  for (const [index, pose] of frames.entries()) {
    for (const [name, bone] of Object.entries(pose.bones)) {
      maxBoneLengthError = Math.max(maxBoneLengthError, Math.abs(distance(bone.start, bone.end) - rest.bones[name].length));
    }
    if (sides.every(side => !pose.feet[side].supporting)) dualAirborneFrames++;
    for (const side of sides) {
      const foot = pose.feet[side], previous = frames[index - 1]?.feet[side];
      maxSolePenetration = Math.max(maxSolePenetration, foot.heel[1] - rest.groundY, foot.toe[1] - rest.groundY);
      if (test.travel && index / hz < interruptAt && previous?.supporting && foot.supporting) {
        maxAdjacentPlantedHeelDelta = Math.max(maxAdjacentPlantedHeelDelta, distance(foot.worldHeel, previous.worldHeel));
      }
      if (index === frames.length - 1) {
        maxSettledAnkleError = Math.max(maxSettledAnkleError, distance(foot.ankle, rest.bones[side + 'Foot'].start));
      }
    }
    for (const name of tips) {
      const endpoint = pose.bones[name].end;
      const metrics = tipMetrics[name];
      metrics.fromRest = Math.max(metrics.fromRest, distance(endpoint, rest.bones[name].end));
      metrics.fromIdle = Math.max(metrics.fromIdle, distance(endpoint, idle[index].bones[name].end));
    }
  }
  return {
    case: test.id, hz, frames: frames.length,
    poseSampleMs: { p50: quantile(.5), p95: quantile(.95), max: quantile(1) },
    maxBoneLengthError: rounded(maxBoneLengthError, 9), maxSolePenetration: rounded(maxSolePenetration, 9),
    dualAirborneFrames, maxAdjacentPlantedHeelDelta: test.travel ? rounded(maxAdjacentPlantedHeelDelta, 9) : null,
    maxSettledAnkleError: rounded(maxSettledAnkleError, 9),
    tips: Object.fromEntries(tips.map(name => {
      const { fromRest, fromIdle } = tipMetrics[name];
      return [name, { maxFromRest: rounded(fromRest), maxFromIdle: rounded(fromIdle), maxFromIdleCss: rounded(fromIdle * scale) }];
    })),
  };
}

// Unmeasured warm-up covers all branches, including the walk-to-stand transition.
for (let i = 0; i < 2; i++) for (const test of cases) replay(60, test, false);
const rows = rates.flatMap(hz => {
  const idle = replay(hz, cases[0], true);
  return cases.map(test => summarize(hz, test, test.id === 'idle' ? idle : replay(hz, test, true), idle.frames));
});
console.log(JSON.stringify({
  timestamp: new Date().toISOString(),
  scope: 'Pure Node/TypeScript DragonPuppetMotion.sample only. CPU wall time, no renderer, skinning, GPU, Electron, compositor, or model inference.',
  host: { platform: platform(), arch: arch(), cpu: cpus()[0]?.model ?? 'unknown', node: process.version, typescript: ts.version },
  sources,
  fixture: { seconds, warmup: '2 passes over all cases at 60 Hz', viewportCss: viewport, characterCss: layout,
    routeDistanceDip: 300, routeDurationSeconds: route.duration, routeInterruptSeconds: interruptAt, groundY: rest.groundY,
    positionUnits: 'canonical source pixels unless suffixed Css' },
  rows,
}, null, 2));
