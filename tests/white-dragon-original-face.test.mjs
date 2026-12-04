import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(name, dependencies = {}) {
  const src = readFileSync(new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url), 'utf8');
  const code = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: name => {
    if (name === './white-dragon-face-finish') return load('white-dragon-face-finish', { './white-dragon-rig': load('white-dragon-rig') });
    assert.ok(name in dependencies); return dependencies[name];
  } });
  return exports;
}

test('opt-in eye finish does not accumulate through repeated expressions or neutral recovery', () => {
  const rig = load('white-dragon-rig');
  const { createOriginalDragonFace } = load('white-dragon-original-face', { './white-dragon-rig': rig });
  const writes = [];
  const image = (width, height) => {
    const output = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    for (let p = 0; p < output.data.length; p += 4) output.data.set([132, 103, 151, 255], p);
    return output;
  };
  const face = createOriginalDragonFace({ width: 903, height: 1379, getContext: () => ({
    getImageData: () => image(123, 97), createImageData: image,
    putImageData: value => writes.push(value.data.slice()),
  }) }, { beauty: true });
  const finishedRest = writes[0];
  const rest = { eyeX: 0, eyeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: 0 };
  for (let frame = 0; frame < 8; frame++) {
    face.apply({ ...rest, mouth: .5 });
    if (frame) assert.deepEqual(writes.at(-1), writes[1], 'finished pigment must not darken on successive frames');
    face.apply(rest);
    assert.deepEqual(writes.at(-1), finishedRest, 'neutral recovery restores the same finished face');
  }
});

test('face expression writes a bounded patch, preserves alpha and restores the source byte for byte', () => {
  const rig = load('white-dragon-rig');
  const { createOriginalDragonFace } = load('white-dragon-original-face', { './white-dragon-rig': rig });
  let original;
  const writes = [];
  const image = (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
  const artwork = { width: 903, height: 1379, getContext: () => ({
    getImageData: (_left, _top, w, h) => {
      original = image(w, h);
      for (let i = 0; i < original.data.length; i += 4) original.data.set([210 + i % 29, 193, 205, 255], i);
      return original;
    },
    createImageData: image,
    putImageData: (value, left, top) => writes.push({ left, top, width: value.width, height: value.height, data: Uint8ClampedArray.from(value.data) }),
  }) };
  const face = createOriginalDragonFace(artwork);
  const neutral = { eyeX: 0, eyeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: 0 };
  face.apply(neutral);
  assert.equal(writes.length, 0);
  face.apply({ ...neutral, eyeX: .5, rightBlink: 1, blush: .4, mouth: .6 });
  const [animated] = writes;
  assert.ok(animated.left > 350 && animated.left + animated.width < 500);
  assert.ok(animated.top > 130 && animated.top + animated.height < 250);
  assert.notDeepEqual(animated.data, original.data);
  for (let i = 3; i < animated.data.length; i += 4) assert.equal(animated.data[i], original.data[i]);
  face.apply(neutral);
  assert.deepEqual(writes[1].data, original.data);
  face.apply(neutral);
  assert.equal(writes.length, 2);
});

test('local expression is the eye sampling source, while live blinking and mouth opening keep ownership', () => {
  const rig = load('white-dragon-rig');
  const { createOriginalDragonFace } = load('white-dragon-original-face', { './white-dragon-rig': rig });
  let source;
  const writes=[];
  const image=(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)});
  const canvas={width:903,height:1379,getContext:()=>({
    getImageData:(_l,_t,w,h)=>{source=image(w,h);for(let p=0;p<source.data.length;p+=4)source.data.set([236,212,220,255],p);return source;},
    createImageData:image,
    putImageData:value=>writes.push(Uint8ClampedArray.from(value.data)),
  })};
  const face=createOriginalDragonFace(canvas);
  const regions=Object.fromEntries(['eyeL','eyeR','mouth','effects'].map(k=>[k,new Uint8ClampedArray(source.data.length)]));
  // A real spatial marker, rather than only asserting input properties.
  for(let y=176;y<188;y++)for(let x=382;x<402;x++)regions.eyeL.set([62,36,80,255],((y-139)*123+x-359)*4);
  for(let y=206;y<209;y++)for(let x=420;x<431;x++)regions.mouth.set([91,42,63,255],((y-139)*123+x-359)*4);
  const expression={id:'soft_smile',width:123,height:97,regions};
  const before=Object.fromEntries(Object.entries(regions).map(([k,v])=>[k,Uint8ClampedArray.from(v)]));
  const neutral={eyeX:0,eyeY:0,leftBlink:0,rightBlink:0,blush:0,mouth:0};
  face.apply(neutral,expression);const rest=writes.at(-1);
  face.apply({...neutral,leftBlink:1},expression);const closed=writes.at(-1);
  face.apply({...neutral,mouth:1},expression);const talking=writes.at(-1);
  const difference=(a,b,rect)=>{let energy=0;for(let y=rect[1];y<rect[3];y++)for(let x=rect[0];x<rect[2];x++){const p=((y-139)*123+x-359)*4;for(let k=0;k<3;k++)energy+=Math.abs(a[p+k]-b[p+k]);}return energy;};
  assert.ok(difference(rest,closed,[378,172,410,193])>10000,'live lid must actually move the expression pixels');
  assert.ok(difference(rest,talking,[414,198,436,222])>3000,'live opening must actually change the expression mouth');
  assert.equal(difference(rest,closed,[416,201,435,216]),0,'blink must not replace mouth art');
  assert.equal(difference(rest,talking,[378,172,410,193]),0,'audio must not replace eye art');
  for(const output of writes)for(let p=3;p<output.length;p+=4)assert.equal(output[p],source.data[p]);
  assert.deepEqual(regions,before,'prepared source regions remain immutable');
  face.apply(neutral);assert.deepEqual(writes.at(-1),source.data,'explicit release restores original exactly');
});

test('invalid local registration fails before repaint and does not poison later neutral state', () => {
  const rig=load('white-dragon-rig');
  const {createOriginalDragonFace}=load('white-dragon-original-face',{'./white-dragon-rig':rig});
  const image=(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)});let writes=0;
  const face=createOriginalDragonFace({width:903,height:1379,getContext:()=>({getImageData:(_x,_y,w,h)=>image(w,h),createImageData:image,putImageData:()=>writes++})});
  const neutral={eyeX:0,eyeY:0,leftBlink:0,rightBlink:0,blush:0,mouth:0};
  assert.throws(()=>face.apply(neutral,{id:'shy',width:124,height:97,regions:{eyeL:new Uint8ClampedArray(4)}}),/REGISTRATION/);
  face.apply(neutral);assert.equal(writes,0);
});

test('authored lids and mouth replace their rest channel, stay independent, and close when audio stops', () => {
  const rig=load('white-dragon-rig');
  const {createOriginalDragonFace}=load('white-dragon-original-face',{'./white-dragon-rig':rig});
  const w=123,h=97,size=w*h*4;let latest;
  const image=(width,height)=>{const result={width,height,data:new Uint8ClampedArray(width*height*4)};for(let p=0;p<result.data.length;p+=4)result.data.set([238,217,225,255],p);return result;};
  const controller=createOriginalDragonFace({width:903,height:1379,getContext:()=>({getImageData:()=>image(w,h),createImageData:image,putImageData:v=>latest=Uint8ClampedArray.from(v.data)})});
  const point=(x,y)=>((y-139)*w+x-359)*4;
  const left=point(392,182),right=point(448,165),mouth=point(424,207);
  const patch=(p,colour)=>{const a=new Uint8ClampedArray(size);a.set([...colour,255],p);return a;};
  const regions={eyeL:patch(left,[60,44,74]),eyeR:patch(right,[61,45,75]),mouth:patch(mouth,[100,55,70]),effects:new Uint8ClampedArray(size)};
  const drawings={eyeL:[0,1,2,3].map(i=>patch(left,[80+i,60+i,90+i])),eyeR:[0,1,2,3].map(i=>patch(right,[90+i,70+i,100+i])),mouth:[0,1,2].map(i=>patch(mouth,[120+i,40+i,60+i]))};
  const expression={id:'soft_smile',width:w,height:h,regions,drawings};
  const neutral={eyeX:0,eyeY:0,leftBlink:0,rightBlink:0,blush:0,mouth:0};
  controller.apply({...neutral,leftBlink:1,mouth:1},expression);
  assert.deepEqual([...latest.slice(left,left+4)],[83,63,93,255],'drawn closed eye remains exact, no procedural lash line');
  assert.deepEqual([...latest.slice(right,right+4)],[61,45,75,255],'other eye keeps its independent open drawing');
  assert.deepEqual([...latest.slice(mouth,mouth+4)],[122,42,62,255],'actual mouth drawing wins, no procedural oval');
  controller.apply({...neutral,rightBlink:1},expression);
  assert.deepEqual([...latest.slice(left,left+4)],[60,44,74,255]);
  assert.deepEqual([...latest.slice(right,right+4)],[93,73,103,255]);
  assert.deepEqual([...latest.slice(mouth,mouth+4)],[100,55,70,255],'silence returns the preset-specific closed mouth');
  const before=Uint8ClampedArray.from(latest);
  controller.apply({...neutral,rightBlink:1,eyeX:1,eyeY:-1},expression);
  assert.deepEqual(latest,before,'unproven iris extension is not simulated by moving the whole eye block');
});

test('adjacent voice opening samples blend the actual mouth drawings without a visible threshold jump', () => {
  const rig = load('white-dragon-rig');
  const { createOriginalDragonFace } = load('white-dragon-original-face', { './white-dragon-rig': rig });
  const size = 123 * 97 * 4, writes = [];
  const image = (width, height) => {
    const result = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    for (let p = 0; p < result.data.length; p += 4) result.data.set([238, 217, 225, 255], p);
    return result;
  };
  const face = createOriginalDragonFace({ width: 903, height: 1379, getContext: () => ({
    getImageData: () => image(123, 97), createImageData: image,
    putImageData: value => writes.push(Uint8ClampedArray.from(value.data)),
  }) });
  const pixel = ((207 - 139) * 123 + 424 - 359) * 4;
  const patch = colour => { const data = new Uint8ClampedArray(size); data.set([...colour, 255], pixel); return data; };
  const clear = () => new Uint8ClampedArray(size);
  const expression = { id: 'neutral', width: 123, height: 97,
    regions: { eyeL: clear(), eyeR: clear(), mouth: patch([100, 55, 70]), effects: clear() },
    drawings: { eyeL: [clear(), clear(), clear(), clear()], eyeR: [clear(), clear(), clear(), clear()],
      mouth: [patch([140, 45, 70]), patch([55, 24, 45]), patch([95, 36, 60])] } };
  const neutral = { eyeX: 0, eyeY: 0, leftBlink: 0, rightBlink: 0, blush: 0 };
  for (const mouth of [.399, .401, .749, .751, 0]) face.apply({ ...neutral, mouth }, expression);
  for (const [a, b] of [[0, 1], [2, 3]]) {
    const difference = Math.max(...writes[a].slice(pixel, pixel + 3).map((value, k) => Math.abs(value - writes[b][pixel + k])));
    assert.ok(difference <= 2, 'an adjacent RMS sample must not jump to another mouth form');
  }
  assert.deepEqual([...writes.at(-1).slice(pixel, pixel + 4)], [100, 55, 70, 255]);
});

test('intermediate mouth geometry moves a single contour between wide and narrow drawings', () => {
  const rig = load('white-dragon-rig');
  const { createOriginalDragonFace } = load('white-dragon-original-face', { './white-dragon-rig': rig });
  const size = 123 * 97 * 4;
  const image = (width, height) => {
    const result = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    for (let p = 0; p < result.data.length; p += 4) result.data.set([238, 217, 225, 255], p);
    return result;
  };
  let latest;
  const face = createOriginalDragonFace({ width: 903, height: 1379, getContext: () => ({
    getImageData: () => image(123, 97), createImageData: image,
    putImageData: value => { latest = Uint8ClampedArray.from(value.data); },
  }) });
  const clear = () => new Uint8ClampedArray(size);
  const painted = (left, top, right, bottom) => {
    const raster = clear();
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
      raster.set([130, 60, 85, 255], (y * 123 + x) * 4);
    }
    return raster;
  };
  const rest = painted(63, 68, 67, 68);
  const expression = { id: 'neutral', width: 123, height: 97,
    regions: { eyeL: clear(), eyeR: clear(), mouth: rest, effects: clear() },
    drawings: { eyeL: [clear(), clear(), clear(), clear()], eyeR: [clear(), clear(), clear(), clear()],
      mouth: [painted(60, 67, 70, 69), painted(63, 64, 67, 74), painted(59, 66, 71, 71)] } };
  const neutral = { eyeX: 0, eyeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: 0 };
  face.apply({ ...neutral, mouth: .5 }, expression);
  const dark = [];
  for (let y = 54; y < 83; y++) for (let x = 47; x < 84; x++) {
    if (latest[(y * 123 + x) * 4 + 1] < 180) dark.push([x, y]);
  }
  const xs = dark.map(([x]) => x), ys = dark.map(([, y]) => y);
  assert.ok(dark.length > 25);
  assert.ok(Math.max(...xs) - Math.min(...xs) + 1 < 11, 'width must move between the two outlines');
  assert.ok(Math.max(...ys) - Math.min(...ys) + 1 < 11, 'height must move between the two outlines');
  assert.ok(latest[(68 * 123 + 65) * 4 + 1] < 100, 'aligned painted cavity retains its opacity');
  for (let p = 3; p < latest.length; p += 4) assert.equal(latest[p], 255);
  face.apply(neutral, expression);
  assert.deepEqual([...latest.slice((68 * 123 + 65) * 4, (68 * 123 + 65) * 4 + 4)], [130, 60, 85, 255]);
});

test('subtle expression detail preserves alpha and every pixel outside its brow and mouth zones', () => {
  const rig = load('white-dragon-rig');
  const { createOriginalDragonFace } = load('white-dragon-original-face', { './white-dragon-rig': rig });
  let source, latest;
  const image = (width, height) => {
    const result = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      result.data.set([150 + y % 73, 110 + x % 79, 145 + (x + y) % 61, 255], (y * width + x) * 4);
    }
    return result;
  };
  const face = createOriginalDragonFace({ width: 903, height: 1379, getContext: () => ({
    getImageData: (_x, _y, w, h) => { source = image(w, h); return source; }, createImageData: image,
    putImageData: value => { latest = Uint8ClampedArray.from(value.data); },
  }) });
  const clear = () => new Uint8ClampedArray(source.data.length);
  const expression = { id: 'neutral', width: 123, height: 97,
    regions: { eyeL: clear(), eyeR: clear(), mouth: clear(), effects: clear() },
    modulation: { browLift: .5, browTilt: .6, leftLid: 0, rightLid: 0, mouthCurve: .5 } };
  face.apply({ eyeX: 0, eyeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: 0 }, expression);
  let changed = 0;
  for (let y = 0; y < 97; y++) for (let x = 0; x < 123; x++) {
    const p = (y * 123 + x) * 4;
    assert.equal(latest[p + 3], source.data[p + 3]);
    for (let k = 0; k < 3; k++) if (latest[p + k] !== source.data[p + k]) {
      changed++;
      const px = 359 + x, py = 139 + y;
      assert.ok((px >= 369 && px <= 473 && py <= 176) || (px >= 410 && px <= 438 && py >= 195 && py <= 220));
    }
  }
  assert.ok(changed > 30, 'existing face pixels must visibly respond to the expression');
  face.apply({ eyeX: 0, eyeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: 0 });
  assert.deepEqual(latest, source.data);
});

test('nearby collar ink never joins or moves with the central mouth contour', () => {
  const rig = load('white-dragon-rig');
  const { createOriginalDragonFace } = load('white-dragon-original-face', { './white-dragon-rig': rig });
  const width = 123, height = 97, size = width * height * 4;
  const clear = () => new Uint8ClampedArray(size);
  const painted = (left, top, right, bottom) => {
    const data = clear();
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
      data.set([130, 60, 85, 255], (y * width + x) * 4);
    }
    return data;
  };
  const drawings = { eyeL: [clear(), clear(), clear(), clear()], eyeR: [clear(), clear(), clear(), clear()],
    mouth: [painted(60, 67, 70, 69), painted(63, 64, 67, 74), painted(59, 66, 71, 71)] };
  const render = (noise, opening, weak = false, curve = .8) => {
    const original = { width, height, data: clear() };
    for (let p = 0; p < size; p += 4) original.data.set([248, 230, 232, 255], p);
    // Two real lip segments separated by one antialiased pixel.
    if (weak) {
      // The real neutral lip has two tiny dark groups and much lighter ink
      // between them. Neither two-pixel group meets the contour confidence.
      for (const [x, y, colour] of [[63, 68, [220, 207, 207]], [63, 69, [207, 193, 190]],
        [66, 68, [200, 186, 187]], [67, 68, [211, 197, 197]]]) {
        original.data.set([...colour, 255], (y * width + x) * 4);
      }
    } else for (let x = 59; x <= 71; x++) if (x !== 64) original.data.set([130, 60, 85, 255], (68 * width + x) * 4);
    if (noise) for (let y = 78; y <= 82; y++) for (let x = 79; x <= 83; x++) {
      original.data.set([80, 50, 70, 255], (y * width + x) * 4);
    }
    let output;
    const face = createOriginalDragonFace({ width: 903, height: 1379, getContext: () => ({
      getImageData: () => original,
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: value => { output = Uint8ClampedArray.from(value.data); },
    }) });
    face.apply({ eyeX: 0, eyeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: opening }, {
      id: 'soft_smile', width, height,
      regions: { eyeL: clear(), eyeR: clear(), mouth: clear(), effects: clear() }, drawings,
      modulation: { browLift: 0, browTilt: 0, leftLid: 0, rightLid: 0, mouthCurve: curve },
    });
    return { output, original: original.data };
  };
  for (const weak of [false, true]) for (const opening of [0, .1, .5]) {
    const clean = render(false, opening, weak), noisy = render(true, opening, weak);
    for (let y = 58; y <= 75; y++) for (let x = 50; x <= 78; x++) {
      const p = (y * width + x) * 4;
      assert.deepEqual(noisy.output.slice(p, p + 4), clean.output.slice(p, p + 4), 'collar must not alter the selected lip contour');
    }
    for (let y = 78; y <= 82; y++) for (let x = 79; x <= 83; x++) {
      const p = (y * width + x) * 4;
      assert.deepEqual(noisy.output.slice(p, p + 4), noisy.original.slice(p, p + 4), 'collar pixels must stay exact');
    }
    for (let p = 3; p < size; p += 4) assert.equal(noisy.output[p], noisy.original[p]);
  }
  const uncertain = render(true, .1, true, 0), expected = new Uint8ClampedArray(4);
  const point = (68 * width + 65) * 4;
  for (let k = 0; k < 3; k++) expected[k] = uncertain.original[point + k] * .7 + [130, 60, 85][k] * .3;
  expected[3] = 255;
  assert.deepEqual(uncertain.output.slice(point, point + 4), expected, 'an uncertain central lip must use the authored blend instead of selecting distant collar ink');
});
