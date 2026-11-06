import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const modules = {};
const load = name => {
  const exported = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: exported, require: id => { assert.ok(modules[id], id); return modules[id]; } });
  modules[`./${name}`] = exported;
  return exported;
};
for (const name of ['white-dragon-turn-mesh', 'white-dragon-articulation', 'white-dragon-gait', 'white-dragon-arm-poses']) load(name);
const articulation = modules['./white-dragon-articulation'];
const gait = modules['./white-dragon-gait'];
const actualPose = articulation.poseDragonLimbMesh;
let solvedLegs = [];
articulation.poseDragonLimbMesh = (mesh, pose) => {
  const solved = actualPose(mesh, pose);
  if (mesh.rig === articulation.whiteDragonStraightLegRig) solvedLegs.push({ solved, target: [...pose.target] });
  return solved;
};
const { sampleDragonChoreography } = load('white-dragon-choreography');
const { whiteDragonChoreographyManifest: manifest } = load('white-dragon-choreography-manifest');
const assets = { manifest, sprites: new Map(Object.entries(manifest.frames).map(([id, spec]) => {
  const [, , width, height] = spec.rect;
  return [id, { source: {}, width, height, bounds: [0, 0, width, height],
    alpha: new Uint8Array(width * height).fill(255), feet: spec.feet ?? [width / 2, height], bodyHeight: spec.bodyHeight ?? height }];
})) };
const rig = articulation.whiteDragonStraightLegRig;
const legLayers = manifest.walk.layers.filter(layer => layer.limb === 'near-leg' || layer.limb === 'far-leg');

/** Locate a painted anatomical pixel in the actual mesh triangles, then apply
 * exactly the public placement transform. This measures the displayed artwork,
 * not merely the ideal IK target or the gait helper's claimed foot position. */
function displayedPoint(placement, sourcePoint) {
  const sprite = assets.sprites.get(placement.frame);
  const u = sourcePoint[0] / sprite.width, v = sourcePoint[1] / sprite.height;
  const { source, destination, triangles } = placement.mesh;
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] * 2, b = triangles[i + 1] * 2, c = triangles[i + 2] * 2;
    const x1 = source[b] - source[a], y1 = source[b + 1] - source[a + 1];
    const x2 = source[c] - source[a], y2 = source[c + 1] - source[a + 1];
    const denominator = x1 * y2 - y1 * x2;
    const s = ((u - source[a]) * y2 - (v - source[a + 1]) * x2) / denominator;
    const t = (x1 * (v - source[a + 1]) - y1 * (u - source[a])) / denominator;
    if (s < -1e-6 || t < -1e-6 || s + t > 1.000001) continue;
    const x = destination[a] + s * (destination[b] - destination[a]) + t * (destination[c] - destination[a]);
    const y = destination[a + 1] + s * (destination[b + 1] - destination[a + 1]) + t * (destination[c + 1] - destination[a + 1]);
    const px = placement.pivot[0] * placement.width, py = placement.pivot[1] * placement.height;
    const dx = (placement.flipX ? 1 - x : x) * placement.width - px, dy = y * placement.height - py;
    return [placement.x + px + dx * Math.cos(placement.rotation) - dy * Math.sin(placement.rotation),
      placement.y + py + dx * Math.sin(placement.rotation) + dy * Math.cos(placement.rotation)];
  }
  assert.fail('The calibrated painted landmark must be inside the displayed limb mesh');
}

const drawAt = (age, direction = 'left', height = 450, distance = 1528) => {
  const duration = Math.round(distance / 75 * 1000 + 700) / 1000;
  const layout = { left: 30, top: 468 - height, width: 300, height };
  solvedLegs = [];
  const sample = sampleDragonChoreography(assets, 'walk', age, {
    viewWidth: 360, viewHeight: 520, layout, walk: { elapsed: age, duration, direction, distance },
  });
  const legs = sample.placements.filter(p => p.frame === 'walk-straight-leg');
  return { legs, solved: solvedLegs, duration, layout, travel: gait.sampleDragonWalkTravel(age, duration, distance) };
};

test('real walking manifest keeps both hips on the same grounded baseline', () => {
  assert.equal(legLayers.length, 2);
  const roots = legLayers.map(layer => layer.at[1] + layer.size[1] * layer.pivot[1]);
  assert.ok(Math.abs(roots[0] - roots[1]) < 1e-12);
});

test('actual two-bone targets remain reachable at launch, steady walking and final braking', () => {
  const failures = [];
  for (const height of [300, 450]) for (const distance of [28, 31, 50, 65, 90, 126, 1528]) {
    const duration = Math.round(distance / 75 * 1000 + 700) / 1000;
    for (let age = 0; age < duration; age += 1 / 120) {
      const { solved } = drawAt(age, 'left', height, distance);
      assert.equal(solved.length, 2);
      solved.forEach(({ solved: limb, target }, leg) => {
        assert.ok(limb);
        const error = Math.hypot(limb.end[0] - target[0], limb.end[1] - target[1]);
        if (!limb.reached || error > .001) failures.push({ height, distance, age, leg, sourcePixelError: error });
      });
    }
  }
  assert.equal(failures.length, 0, `Unreachable targets break planted feet: ${JSON.stringify([...failures].sort((a,b)=>b.sourcePixelError-a.sourcePixelError).slice(0,8))}`);
});

test('displayed shoes and ankles stay planted in world space through real travel and pelvis bob', context => {
  const worst = { ankle: 0, shoe: 0 };
  for (const direction of ['left', 'right']) for (const distance of [28, 31, 50, 126, 1528]) {
    const references = new Map();
    const duration = drawAt(0, direction, 450, distance).duration;
    for (let age = 0; age < duration; age += 1 / 120) {
      const { legs, layout, travel } = drawAt(age, direction, 450, distance);
      legs.forEach((placement, index) => {
        const phaseOffset = legLayers[index].limb === 'near-leg' ? .31 : .81;
        const strideLength = layout.height * .20;
        const phase = gait.sampleDragonGroundedGait({ distance: travel.distance, strideLength, phaseOffset });
        if (!phase.supporting) return;
        const cycle = Math.floor(travel.distance / strideLength + phaseOffset);
        for (const [name, sourcePoint] of [['ankle', rig.end], ['shoe', rig.tip]]) {
          const point = displayedPoint(placement, sourcePoint);
          point[0] += (direction === 'left' ? -1 : 1) * travel.distance;
          const key = `${index}:${cycle}:${name}`;
          if (!references.has(key)) references.set(key, point);
          const reference = references.get(key);
          worst[name] = Math.max(worst[name], Math.hypot(point[0] - reference[0], point[1] - reference[1]));
        }
      });
    }
  }
  assert.ok(worst.ankle < .15, `Displayed ankle drift: ${JSON.stringify(worst)}`);
  assert.ok(worst.shoe < .15, `Displayed planted shoe drift: ${JSON.stringify(worst)}`);
  context.diagnostic(`Measured maximum support drift in CSS pixels: ${JSON.stringify(worst)}`);
});

test('rightward walking mirrors the deformed painted ankle, shoe and knee without changing vertical placement', () => {
  for (const age of [0, .1, .4, 1, 2.7, 10.4, 20.8]) {
    const left = drawAt(age, 'left').legs.map(placement => [rig.end, rig.tip, rig.joint].map(point => displayedPoint(placement, point)));
    const right = drawAt(age, 'right').legs.map(placement => [rig.end, rig.tip, rig.joint].map(point => displayedPoint(placement, point)));
    left.forEach((points, leg) => points.forEach((point, index) => {
      assert.ok(Math.abs(point[0] + right[leg][index][0] - 360) < .0001);
      assert.ok(Math.abs(point[1] - right[leg][index][1]) < .0001);
    }));
  }
});
