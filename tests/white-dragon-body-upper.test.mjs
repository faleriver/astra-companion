import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const modules = new Map();
function load(name) {
  if (modules.has(name)) return modules.get(name);
  const file = new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInThisContext(`(function(exports, require) {${outputText}\n})`, { filename: file.pathname })(
    exports, dependency => load(dependency.slice(2)));
  modules.set(name, exports);
  return exports;
}

const { bodyUpperRegion, createBodyUpperMesh, createWhiteDragonBodyUpper, sampleBodyUpperPose, transformBodyUpperPoint } =
  load('white-dragon-body-upper');
const { armTorsoArt: { right: arm } } = load('white-dragon-arm-torso-art');
const { placeArmTorsoPoint } = load('white-dragon-arm-torso-poses');
const { waistTrimMeshColumns, waistTrimMeshRows } = load('white-dragon-waist-trim');
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const near = (actual, target, tolerance = 1e-7) => assert.ok(Math.abs(actual - target) < tolerance, `${actual} ≠ ${target}`);
const rest = sampleBodyUpperPose(0);
const apex = sampleBodyUpperPose(1);

function projectMeshPoint({ vertices, positions, indices }, [x, y]) {
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2;
    const ax = vertices[b] - vertices[a], ay = vertices[b + 1] - vertices[a + 1];
    const bx = vertices[c] - vertices[a], by = vertices[c + 1] - vertices[a + 1];
    const dx = x - vertices[a], dy = y - vertices[a + 1];
    const area = ax * by - ay * bx;
    const u = (dx * by - dy * bx) / area, v = (ax * dy - ay * dx) / area;
    if (u < -1e-7 || v < -1e-7 || u + v > 1 + 1e-7) continue;
    return [positions[a] + u * (positions[b] - positions[a]) + v * (positions[c] - positions[a]),
      positions[a + 1] + u * (positions[b + 1] - positions[a + 1]) + v * (positions[c + 1] - positions[a + 1])];
  }
  assert.fail(`Artwork point ${x},${y} was outside mesh`);
}

test('dressed low forearm uses the original shoulder, elbow and wrist with a perceptible wrist lift', () => {
  assert.deepEqual(rest.shoulder, [510, 300]);
  assert.deepEqual(rest.elbow, [582, 495]);
  assert.deepEqual(rest.wrist, [649, 573]);
  assert.deepEqual(apex.shoulder, [511, 298]);
  near(apex.elbow[0], 591.771663710136);
  near(apex.elbow[1], 489.5331259638831);
  near(apex.wrist[0], 675.1291867575409);
  near(apex.wrist[1], 549.7371403765562);
  assert.ok(rest.wrist[1] - apex.wrist[1] > 23);
  assert.deepEqual(sampleBodyUpperPose(NaN), rest);
  assert.deepEqual(sampleBodyUpperPose(-1), rest);
  assert.deepEqual(sampleBodyUpperPose(2), apex);
});

test('all sampled motion keeps shoulder-to-elbow and elbow-to-wrist lengths and shared shoulder attachment', () => {
  for (let frame = 0; frame <= 120; frame++) {
    const pose = sampleBodyUpperPose(frame / 120);
    assert.deepEqual(pose.clavicle, rest.clavicle);
    near(distance(pose.shoulder, pose.elbow), distance(rest.shoulder, rest.elbow));
    near(distance(pose.elbow, pose.wrist), distance(rest.elbow, rest.wrist));
    near(distance(pose.wrist, pose.tip), distance(rest.wrist, rest.tip));
    for (const anchor of ['clavicle', 'shoulder', 'elbow', 'wrist', 'tip']) {
      near(distance(transformBodyUpperPoint(rest[anchor], pose), pose[anchor]), 0);
    }
  }
});

test('chest, face and skirt protectors stay still and region perimeter matches its original neighbors', () => {
  const { pose, positions, vertices } = createBodyUpperMesh();
  const [x, y, width, height] = bodyUpperRegion;
  pose(1);
  let boundaryVertices = 0;
  for (let index = 0; index < positions.length; index += 2) {
    const [sx, sy] = vertices.slice(index, index + 2);
    if (sx !== x && sx !== x + width && sy !== y && sy !== y + height) continue;
    assert.equal(positions[index], sx);
    assert.equal(positions[index + 1], sy);
    boundaryVertices++;
  }
  assert.ok(boundaryVertices > 200);
  for (const point of [[433, 220], [439, 342], [456, 701], [482, 630], [503, 592], [667, 867]]) {
    assert.deepEqual(transformBodyUpperPoint(point, apex), point);
  }
  for (const guide of [660, 790]) {
    assert.ok(vertices.filter((value, index) => index % 2 && value === guide).length > 45);
  }
  pose(0);
  assert.deepEqual(positions, vertices);
});

test('original outer wing edge and tip are stationary through the actual rendered mesh', () => {
  const mesh = createBodyUpperMesh();
  mesh.pose(1);
  const outline = [[679, 450], [712, 470], [742, 490], [776, 510], [786, 530], [799, 550], [811, 570],
    [822, 590], [830, 610], [836, 630], [840, 650], [843, 670], [843, 690], [841, 710], [836, 730], [832, 740]];
  const movement = Math.max(...outline.map(point => distance(projectMeshPoint(mesh, point), point)));
  assert.ok(movement < .05, `Maximum rendered outline movement ${movement} pixels`);
  console.log({ wingOutlineMaximumMovement: movement });
});

test('painted forearm, cuff and fingertips stay with their segment transforms in the rendered mesh', () => {
  const mesh = createBodyUpperMesh();
  const roles = [
    { name: 'forearm', points: arm.forearm, pivot: 'elbow', rotation: 'lowerRotation', limit: 1.8 },
    { name: 'cuff', points: arm.cuff, pivot: 'elbow', rotation: 'lowerRotation', limit: 2 },
    { name: 'hand', points: arm.hand, pivot: 'wrist', rotation: 'handRotation', limit: 1.35 },
  ];
  const errors = Object.fromEntries(roles.map(({ name }) => [name, 0]));
  for (const amount of [0, .25, .5, .75, 1]) {
    const pose = mesh.pose(amount);
    for (const { name, points, pivot, rotation, limit } of roles) {
      const maximum = Math.max(...points.map(point => distance(projectMeshPoint(mesh, point),
        placeArmTorsoPoint(point, arm[pivot], pose[pivot], pose[rotation]))));
      errors[name] = Math.max(errors[name], maximum);
      assert.ok(maximum < limit, `${name} error at ${amount}: ${maximum} pixels`);
    }
  }
  console.log({ maximumPaintedRoleDriftPx: errors });
});

test('continuous mesh has no folded triangle from neutral to apex and back', () => {
  const mesh = createBodyUpperMesh();
  let smallest = Infinity, largest = 0;
  const poseHashes = [];
  for (let index = 0; index <= 120; index++) {
    const amount = Math.min(index, 120 - index) / 60;
    const metrics = mesh.pose(amount);
    assert.equal(metrics.flippedTriangles, 0);
    smallest = Math.min(smallest, metrics.minAreaRatio);
    largest = Math.max(largest, metrics.maxAreaRatio);
    assert.ok(metrics.triangles > 4500);
    const positions = Buffer.from(mesh.positions.buffer);
    if (index <= 60) poseHashes.push(Buffer.from(positions));
    else assert.deepEqual(positions, poseHashes[120 - index]);
  }
  // The mesh tapers the hand motion into the transparent wing opening.
  // Keep even this part of the continuous mesh well away from a fold.
  assert.ok(smallest > .25 && largest < 1.65, `triangle area ratio ${smallest}–${largest}`);
  console.log({ upperTriangleAreaMin: smallest, upperTriangleAreaMax: largest });
});

test('coordinated candidate softens sleeve pull within the authored cloth without moving its band or wrist', () => {
  const baseline = createBodyUpperMesh(), candidate = createBodyUpperMesh(true);
  for (let i = 0; i <= 60; i++) {
    const amount = i / 60;
    const original = baseline.pose(amount), changed = candidate.pose(amount);
    assert.deepEqual(changed.sleeveRoot, original.sleeveRoot);
    assert.deepEqual(changed.cuff, original.cuff);
    assert.equal(changed.flippedTriangles, 0);
    assert.ok(changed.minAreaRatio > .24 && changed.maxAreaRatio < 1.75,
      `triangle area ratio at ${amount}: ${changed.minAreaRatio}–${changed.maxAreaRatio}`);
  }
  assert.ok(distance(projectMeshPoint(candidate, [584, 707]), projectMeshPoint(baseline, [584, 707])) > 2);
  const tailRidge = [752, 734];
  const originalPull = distance(projectMeshPoint(baseline, tailRidge), tailRidge);
  assert.ok(originalPull > .5);
  assert.ok(distance(projectMeshPoint(candidate, tailRidge), tailRidge) < originalPull * .65);
  for (const point of [arm.wrist, arm.sleeveAnchors.shoulder]) {
    near(distance(projectMeshPoint(candidate, point), projectMeshPoint(baseline, point)), 0, .0001);
  }
  candidate.pose(0);
  assert.deepEqual(candidate.positions, candidate.vertices);
});

test('preview binds one unchanged texture and updates existing placements for consecutive samples', () => {
  const reference = { width: 903, height: 1379 };
  const upper = createWhiteDragonBodyUpper(reference);
  assert.deepEqual(upper.region, bodyUpperRegion);
  assert.equal(upper.parts.length, 1);
  assert.equal(upper.parts[0].source, reference);
  assert.throws(() => createWhiteDragonBodyUpper({ width: 900, height: 1379 }), /BODY_UPPER_REFERENCE_SIZE/);
  const initial = upper.pose(0), before = initial.placements[0].positions.slice();
  const active = upper.pose(1);
  assert.equal(active.placements, initial.placements);
  assert.equal(active.placements[0].part, upper.parts[0].id);
  assert.notDeepEqual(active.placements[0].positions, before);
  assert.deepEqual(upper.pose(0).placements[0].positions, before);
});

test('coordinated review binds the wing before the moving sleeve and holds the inner lobe in bind geometry', (t) => {
  // The isolated pixel capture exercises the real matte. This fixture
  // exercises the two layer placements without a browser in the unit suite.
  const blank = (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
  const context = {
    getImageData: (_x, _y, w, h) => blank(w, h), createImageData: blank,
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {},
    clearRect() {}, putImageData() {}, drawImage() {},
  };
  const reference = { width: 903, height: 1379, getContext: () => context };
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => context }) };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const upper = createWhiteDragonBodyUpper(reference, true);
  const rest = upper.pose(0);
  const [wing, moving] = rest.placements;
  assert.equal(wing.part, 'body-upper-coordinated-wing');
  assert.equal(moving.part, 'body-upper-coordinated-moving');
  const wingPart = upper.parts.find(part => part.id === wing.part);
  const movingPart = upper.parts.find(part => part.id === moving.part);
  assert.notEqual(wingPart.source, movingPart.source);
  const still = moving.positions.slice();
  const innerLobe = [[658, 540], [677, 538], [685, 553], [701, 573], [711, 596]];
  for (const amount of [.2, .6, 1]) {
    const pose = upper.pose(amount);
    assert.equal(pose.placements[0].positions, wingPart.vertices);
    assert.notDeepEqual(pose.placements[1].positions, still);
    for (const point of innerLobe) {
      near(distance(projectMeshPoint({ ...wingPart, positions: wing.positions }, point), point), 0);
    }
  }
  assert.deepEqual(upper.pose(1, false).placements.map(layer => layer.part), ['body-upper-continuous']);
  assert.deepEqual(upper.pose(0).placements[1].positions, still);
});

test('coordinated upper geometry shares exact waist trim rails with the lower texture', () => {
  const { vertices } = createBodyUpperMesh(true);
  const columns = new Set(), rows = new Set();
  for (let i = 0; i < vertices.length; i += 2) {
    columns.add(vertices[i]);
    rows.add(vertices[i + 1]);
  }
  const [left, top, width, height] = bodyUpperRegion;
  for (const x of waistTrimMeshColumns.filter(x => x >= left && x <= left + width)) assert.ok(columns.has(x), String(x));
  for (const y of waistTrimMeshRows.filter(y => y >= top && y <= top + height)) assert.ok(rows.has(y), String(y));
});
