import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(name, dependencies = {}) {
  const src = readFileSync(new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url), 'utf8');
  const code = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: name => { assert.ok(name in dependencies); return dependencies[name]; } });
  return exports;
}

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
