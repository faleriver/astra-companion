import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import vm from 'node:vm';
import ts from 'typescript';

// Decode the real non-interlaced RGBA PNGs using only Node built-ins. CPU canvas
// cropping/masks below retain real opacity for mesh audits, without GPU access.
function rgbaPNG(bytes) {
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  assert.deepEqual([...bytes.subarray(24, 29)], [8, 6, 0, 0, 0]);
  const chunks = [];
  for (let offset = 8; offset < bytes.length;) {
    const size = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT') chunks.push(bytes.subarray(offset + 8, offset + 8 + size));
    offset += size + 12;
  }
  const scan = inflateSync(Buffer.concat(chunks)), stride = width * 4, rgba = new Uint8ClampedArray(width * height * 4);
  const paeth = (a, b, c) => { const p = a + b - c, x = Math.abs(p - a), y = Math.abs(p - b), z = Math.abs(p - c); return x <= y && x <= z ? a : y <= z ? b : c; };
  for (let y = 0; y < height; y++) {
    const row = y * stride, from = y * (stride + 1), filter = scan[from];
    assert.ok(filter <= 4);
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? rgba[row + x - 4] : 0, b = y ? rgba[row + x - stride] : 0, c = y && x >= 4 ? rgba[row + x - stride - 4] : 0;
      const predicted = filter === 1 ? a : filter === 2 ? b : filter === 3 ? Math.floor((a + b) / 2) : filter === 4 ? paeth(a, b, c) : 0;
      rgba[row + x] = (scan[from + x + 1] + predicted) & 255;
    }
  }
  return { width, height, rgba };
}
const inside = (x, y, polygon) => {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) result = !result;
  }
  return result;
};
// This checks anatomical registration/geometry, not final rendered visual QA.
const drawCalls = [], clips = [];
function cpuCanvas() {
  const canvas = { width: 0, height: 0, sourceImage: null };
  let pixels = null, polygon = [], clipped = false;
  const context = {
    beginPath() { polygon = []; }, moveTo(x, y) { polygon.push([x, y]); }, lineTo(x, y) { polygon.push([x, y]); },
    closePath() {}, clip() { clips.push({ canvas, polygon }); clipped = true; },
    drawImage(image, ...args) {
      drawCalls.push({ canvas, image, args }); canvas.sourceImage = image;
      if (args.length === 8) {
        const [x, y, width, height] = args;
        assert.ok(x >= 0 && y >= 0 && x + width <= image.naturalWidth && y + height <= image.naturalHeight,
          `Source crop must fit actual PNG dimensions: ${image.src} ${args}`);
        assert.deepEqual(args.slice(4), [0, 0, canvas.width, canvas.height]);
        assert.equal(width, canvas.width); assert.equal(height, canvas.height);
        const data = new Uint8ClampedArray(width * height * 4);
        for (let row = 0; row < height; row++) {
          const offset = ((y + row) * image.width + x) * 4;
          data.set(image.rgba.subarray(offset, offset + width * 4), row * width * 4);
        }
        if (clipped) for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
          if (!inside(px + .5, py + .5, polygon)) data[(py * width + px) * 4 + 3] = 0;
        }
        pixels = { data };
      }
    },
    getImageData() {
      if (!pixels || pixels.data.length !== canvas.width * canvas.height * 4) {
        pixels = { data: new Uint8ClampedArray(canvas.width * canvas.height * 4) };
      }
      return pixels;
    },
    putImageData(value) { pixels = value; },
  };
  canvas.getContext = kind => { assert.equal(kind, '2d', 'Asset tests never create GPU contexts'); return context; };
  return canvas;
}
class CPUImage {
  set src(value) {
    this.url = value;
    const bytes = readFileSync(new URL(value));
    Object.assign(this, rgbaPNG(bytes));
    this.naturalWidth = this.width; this.naturalHeight = this.height;
    queueMicrotask(() => this.onload());
  }
  get src() { return this.url; }
}
const modules = {
  '../assets/white-dragon-palm/aperture.json': {
    default: JSON.parse(readFileSync(new URL('../src/renderer/src/assets/white-dragon-palm/aperture.json', import.meta.url), 'utf8')),
  },
};
const publicBase = new URL('../src/renderer/public/index.html', import.meta.url).href;
for (const name of ['white-dragon-turn-mesh', 'white-dragon-articulation', 'white-dragon-gait', 'white-dragon-rig',
  'white-dragon-palm-aperture', 'white-dragon-renderer', 'white-dragon-puppet-motion', 'white-dragon-puppet']) {
  const exported = {};
  const code = ts.transpileModule(readFileSync(new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports: exported, require: id => { assert.ok(modules[id], id); return modules[id]; },
    Float32Array, Uint16Array, Uint8Array, Uint8ClampedArray, URL, Image: CPUImage,
    document: { baseURI: publicBase, createElement: name => { assert.equal(name, 'canvas'); return cpuCanvas(); } } });
  modules[`./${name}`] = exported;
}
const { preloadWhiteDragonPuppetAssets, sampleWhiteDragonPuppetPlacements, whiteDragonPuppetRestPose } = modules['./white-dragon-puppet'];
const { createDragonPuppetMotion, dragonPuppetBoneNames } = modules['./white-dragon-puppet-motion'];
const assets = await preloadWhiteDragonPuppetAssets(publicBase);
const partMap = new Map(assets.parts.map(part => [part.id, part]));

/** Map an actual painted source UV through the exact triangles sent to WebGL. */
function displayedUV(part, positions, u, v) {
  const p = part.uv;
  for (let i = 0; i < part.indices.length; i += 3) {
    const a = part.indices[i] * 2, b = part.indices[i + 1] * 2, c = part.indices[i + 2] * 2;
    const bx = p[b] - p[a], by = p[b + 1] - p[a + 1], cx = p[c] - p[a], cy = p[c + 1] - p[a + 1];
    const determinant = bx * cy - by * cx;
    const s = ((u - p[a]) * cy - (v - p[a + 1]) * cx) / determinant;
    const t = (bx * (v - p[a + 1]) - by * (u - p[a])) / determinant;
    if (s < -1e-6 || t < -1e-6 || s + t > 1.000001) continue;
    return [positions[a] + s * (positions[b] - positions[a]) + t * (positions[c] - positions[a]),
      positions[a + 1] + s * (positions[b + 1] - positions[a + 1]) + t * (positions[c + 1] - positions[a + 1])];
  }
  assert.fail(`Source UV outside displayed part ${part.id}: ${u},${v}`);
}
const error = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const painted = {
  'arm-left': [[67, 60], [146, 265], [249, 405], [329, 503]],
  'arm-right': [[323, 60], [244, 265], [141, 405], [61, 503]],
  'leg-left': [[54, 27], [50, 222], [61, 401], [15, 481]],
  // The actual painted original texels remain identical; only UVs mirror.
  'leg-right': [[54, 27], [50, 222], [61, 401], [15, 481]],
};

test('every asset fits the real PNG and every vertex binds to existing normalized bone weights', () => {
  assert.ok(drawCalls.length >= 20);
  assert.equal(new Set(assets.parts.map(part => part.id)).size, assets.parts.length);
  const bones = new Set(dragonPuppetBoneNames);
  for (const binding of assets.bindings) {
    if (binding.limb) {
      for (const name of binding.limb.bones) assert.ok(bones.has(name), `${binding.part.id}: ${name}`);
    } else for (const weights of binding.weights) {
      assert.ok(weights.length > 0);
      let sum = 0;
      for (const [name, weight] of weights) {
        assert.ok(bones.has(name), `${binding.part.id} refers to missing bone ${name}`);
        assert.ok(Number.isFinite(weight) && weight >= 0 && weight <= 1);
        sum += weight;
      }
      assert.ok(Math.abs(sum - 1) < 1e-7);
    }
  }
  sampleWhiteDragonPuppetPlacements(assets, createDragonPuppetMotion().sample({ elapsed: 0 }));
  for (const p of assets.placements) assert.ok(p.positions.every(Number.isFinite), p.part);
});

test('original face UVs preserve exact canonical anatomical positions and alone receive facial animation', () => {
  const head = partMap.get('original-head');
  assert.equal(assets.parts.filter(part => part.face).length, 1);
  assert.equal(head.sourceWidth, 903);
  assert.equal(head.sourceHeight, 1379);
  assert.ok(head.source.sourceImage.src.endsWith('/characters/white-dragon.png'));
  const placements = sampleWhiteDragonPuppetPlacements(assets, whiteDragonPuppetRestPose());
  const headPositions = placements.find(p => p.part === head.id).positions;
  for (let i = 0; i < head.uv.length; i += 2) {
    assert.ok(Math.abs(headPositions[i] - head.uv[i] * 903) < .0001);
    assert.ok(Math.abs(headPositions[i + 1] - head.uv[i + 1] * 1379) < .0001);
  }
  for (const name of ['leftEye', 'rightEye', 'mouth', 'leftCheek', 'rightCheek']) {
    const [u, v] = modules['./white-dragon-rig'].dragonLandmarks[name];
    assert.ok(error(displayedUV(head, headPositions, u, v), [u * 903, v * 1379]) < .0001, name);
  }
});

test('head texture preserves original facial RGBA and RGB exactly while feathering only the neck alpha', () => {
  const head = partMap.get('original-head');
  const reference = modules['./white-dragon-renderer'].prepareDragonArtwork(head.source.sourceImage);
  const expected = reference.getContext('2d').getImageData(0, 0, reference.width, reference.height).data;
  const actual = head.source.getContext('2d').getImageData(0, 0, head.source.width, head.source.height).data;
  let rgbChanges = 0, faceAlphaChanges = 0, alphaIncreases = 0, featheredPixels = 0, maskMismatch = 0;
  // The original-head UV rectangle is x235..635, y0..288. Face and hair above
  // y250 must stay byte-identical; only the neck overlap below it may fade.
  for (let y = 0; y < 288; y++) for (let x = 235; x < 635; x++) {
    const pixel = y * head.sourceWidth + x, offset = pixel * 4;
    for (let channel = 0; channel < 3; channel++) if (actual[offset + channel] !== expected[offset + channel]) rgbChanges++;
    if (y < 250 && actual[offset + 3] !== expected[offset + 3]) faceAlphaChanges++;
    if (actual[offset + 3] > expected[offset + 3]) alphaIncreases++;
    if (y >= 250 && actual[offset + 3] < expected[offset + 3]) featheredPixels++;
    if (head.alphaMask.data[pixel] !== actual[offset + 3]) maskMismatch++;
  }
  assert.equal(rgbChanges, 0, 'The visible original face/hair/neck color channels must not be regenerated or recolored');
  assert.equal(faceAlphaChanges, 0, 'Neck feathering must not erase any original face or head pixel');
  assert.equal(alphaIncreases, 0, 'The seam treatment must not make the paper/background opaque');
  assert.ok(featheredPixels > 1000, 'The neck overlap actually softens instead of retaining the hard rectangular edge');
  assert.equal(maskMismatch, 0, 'Interaction opacity must use the same feathered head texture');
});

test('all cues preserve one asset set, draw order and position buffers without pose artwork swaps', () => {
  const parts = [...assets.parts], sources = parts.map(part => part.source), placements = assets.placements;
  const buffers = placements.map(p => p.positions), order = placements.map(p => p.part);
  const motion = createDragonPuppetMotion();
  let elapsed = 0;
  for (const cue of [null, { gesture: 'wave' }, { emotion: 'shy' }, { choreography: 'armsfold' }, { choreography: 'turn' }]) {
    for (let frame = 0; frame < 180; frame++) {
      const pose = motion.sample({ elapsed, dt: 1 / 60, cue, cueAge: frame / 60, mouth: .5 });
      assert.equal(sampleWhiteDragonPuppetPlacements(assets, pose), placements);
      placements.forEach((p, index) => {
        assert.equal(p.positions, buffers[index]);
        assert.equal(p.part, order[index]);
        assert.equal(assets.parts[index], parts[index]);
        assert.equal(assets.parts[index].source, sources[index]);
        assert.ok(p.positions.every(Number.isFinite));
      });
      elapsed += 1 / 60;
    }
  }
});

test('painted shoulder, elbow, wrist and finger endpoints attach to the actual three-bone rig', context => {
  const motion = createDragonPuppetMotion();
  const worst = {};
  const frames = [];
  let elapsed = 0;
  for (const cue of [null, { gesture: 'wave' }, { choreography: 'armsfold' }, { emotion: 'shy' }]) {
    for (let i = 0; i < 180; i++) { frames.push(motion.sample({ elapsed, dt: 1 / 60, cue, cueAge: i / 60 })); elapsed += 1 / 60; }
  }
  for (const pose of frames) {
    const placements = sampleWhiteDragonPuppetPlacements(assets, pose);
    for (const binding of assets.bindings.filter(item => item.limb)) {
      const id = binding.part.id, part = binding.part, positions = placements.find(p => p.part === id).positions;
      const [upper, lower, end] = binding.limb.bones.map(name => pose.bones[name]);
      const targets = [upper.start, lower.start, end.start, end.end];
      painted[id].forEach(([x, y], landmark) => {
        const actual = displayedUV(part, positions, x / part.sourceWidth, y / part.sourceHeight);
        const delta = error(actual, targets[landmark]);
        const key = `${id}:${['root', 'joint', 'end', 'tip'][landmark]}`;
        worst[key] = Math.max(worst[key] ?? 0, delta);
      });
    }
  }
  context.diagnostic(`Maximum painted landmark error in canonical source pixels: ${JSON.stringify(worst)}`);
  for (const [key, delta] of Object.entries(worst)) assert.ok(delta < 1.5, `${key} visibly detaches by ${delta.toFixed(3)} source pixels`);
});

test('right leg mirrors only source UVs: the same painted ankle and toe reach the right skeleton', () => {
  const pose = whiteDragonPuppetRestPose();
  const placements = sampleWhiteDragonPuppetPlacements(assets, pose);
  for (const side of ['left', 'right']) {
    const part = partMap.get(`leg-${side}`);
    for (let i = 0; i < part.uv.length; i += 2) {
      const originalX = part.vertices[i] / part.sourceWidth;
      assert.ok(Math.abs(part.uv[i] - (side === 'left' ? originalX : 1 - originalX)) < 1e-7);
      assert.ok(Math.abs(part.uv[i + 1] - part.vertices[i + 1] / part.sourceHeight) < 1e-7);
    }
  }
  for (const side of ['left', 'right']) {
    const part = partMap.get(`leg-${side}`), positions = placements.find(p => p.part === part.id).positions;
    const [ankleX, ankleY] = painted[part.id][2], [toeX, toeY] = painted[part.id][3];
    const ankle = displayedUV(part, positions, ankleX / 104, ankleY / 494);
    const toe = displayedUV(part, positions, toeX / 104, toeY / 494);
    assert.ok(error(ankle, pose.bones[`${side}Foot`].start) < 1.5);
    assert.ok(error(toe, pose.bones[`${side}Foot`].end) < 1.5);
  }
});

test('actual painted planted toes stay fixed in desktop coordinates for both walking directions', context => {
  let maximumDrift = 0;
  for (const direction of [-1, 1]) {
    const motion = createDragonPuppetMotion(), references = new Map();
    for (let frame = 0; frame <= 480; frame++) {
      const elapsed = frame / 60;
      const pose = motion.sample({ elapsed, dt: 1 / 60, walk: { elapsed, duration: 8, distance: 1600, direction } });
      const placements = sampleWhiteDragonPuppetPlacements(assets, pose);
      for (const side of ['left', 'right']) {
        if (!pose.feet[side].supporting) continue;
        const id = `leg-${side}`, part = partMap.get(id), positions = placements.find(p => p.part === id).positions;
        const [x, y] = painted[id][3];
        const toe = displayedUV(part, positions, x / part.sourceWidth, y / part.sourceHeight);
        toe[0] += direction * pose.travel.distance;
        const phase = pose.travel.distance / (1379 * .20) + (side === 'left' ? .31 : .81);
        const key = `${side}:${Math.floor(phase)}`;
        if (!references.has(key)) references.set(key, toe);
        maximumDrift = Math.max(maximumDrift, error(toe, references.get(key)));
        assert.ok(Math.abs(toe[1] - 1360) < .001, `${id}: planted source texel left the floor`);
      }
    }
  }
  context.diagnostic(`Actual source-texel stance drift: ${maximumDrift} canonical pixels`);
  assert.ok(maximumDrift < .001, `The visible planted shoe skates by ${maximumDrift} source pixels`);
});

test('clipping is confined to authored appendage/garment cuts rather than a moving stride slit', () => {
  const ids = clips.map(clip => assets.parts.find(part => part.source === clip.canvas)?.id);
  assert.deepEqual(ids, ['tail', 'skirt-left-ruffles', 'skirt-right-ruffles']);
  for (const binding of assets.bindings.filter(item => item.limb)) assert.ok(!clips.some(clip => clip.canvas === binding.part.source));
});

test('opaque limb triangles keep their orientation during wave, folding and walking', context => {
  const limbs = assets.bindings.filter(binding => binding.limb);
  const triangleSets = new Map(limbs.map(binding => {
    const part = binding.part, triangles = [], mask = part.alphaMask;
    for (let i = 0; i < part.indices.length; i += 3) {
      const a = part.indices[i] * 2, b = part.indices[i + 1] * 2, c = part.indices[i + 2] * 2;
      const u = (part.uv[a] + part.uv[b] + part.uv[c]) / 3, v = (part.uv[a + 1] + part.uv[b + 1] + part.uv[c + 1]) / 3;
      const alpha = mask.data[Math.min(mask.height - 1, Math.floor(v * mask.height)) * mask.width + Math.min(mask.width - 1, Math.floor(u * mask.width))];
      if (alpha >= 128) triangles.push([a, b, c]);
    }
    return [part.id, triangles];
  }));
  const motion = createDragonPuppetMotion(), inverted = {}, minimumArea = {}, worstCases = [];
  let elapsed = 0;
  const scenes = [{ cue: { gesture: 'wave' } }, { cue: { choreography: 'armsfold' } }, { direction: -1 }, { direction: 1 }];
  for (const { cue, direction } of scenes) {
    for (let n = 0; n < (direction ? 16 * 60 + 1 : 300); n++) {
      const walk = direction ? { elapsed: n / 60, duration: 16, distance: 3300, direction } : null;
      const pose = motion.sample({ elapsed, dt: 1 / 60, cue, cueAge: n / 60, walk });
      sampleWhiteDragonPuppetPlacements(assets, pose);
      for (const binding of limbs) for (const [a, b, c] of triangleSets.get(binding.part.id)) {
        const p = binding.positions, s = binding.part.vertices;
        const area = (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[a]);
        const originalArea = (s[b] - s[a]) * (s[c + 1] - s[a + 1]) - (s[b + 1] - s[a + 1]) * (s[c] - s[a]);
        const key = binding.part.id;
        minimumArea[key] = Math.min(minimumArea[key] ?? Infinity, area / originalArea);
        if (area <= 0) {
          inverted[key] = (inverted[key] ?? 0) + 1;
          worstCases.push({ part: key, cue, direction, age: n / 60, area: area / originalArea,
            source: [(s[a] + s[b] + s[c]) / 3, (s[a + 1] + s[b + 1] + s[c + 1]) / 3] });
        }
      }
      elapsed += 1 / 60;
    }
  }
  context.diagnostic(`Opaque limb triangle minimum signed area ratios: ${JSON.stringify(minimumArea)}; inverted samples: ${JSON.stringify(inverted)}`);
  if (worstCases.length) context.diagnostic(`Worst inversions: ${JSON.stringify(worstCases.sort((a, b) => a.area - b.area).slice(0, 4))}`);
  assert.equal(Object.keys(inverted).length, 0, `Visible mesh foldovers: ${JSON.stringify(inverted)}`);
  assert.ok(Object.values(minimumArea).every(value => value > .1), 'Opaque joints must retain area rather than collapsing into a sliver');
});
