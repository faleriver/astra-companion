import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const mask = JSON.parse(readFileSync(new URL('../src/renderer/src/assets/white-dragon-palm/aperture.json', import.meta.url)));
const helper = new URL('../src/renderer/src/utils/white-dragon-palm-aperture.ts', import.meta.url);
const source = stripTypeScriptTypes(readFileSync(helper, 'utf8')).replace(/^import aperture[^\n]+/m, `const aperture = ${JSON.stringify(mask)};`);
const { clearWhiteDragonHandPaper: clear } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

test('the measured background mask is confined to the picture-right hand gap', () => {
  assert.deepEqual(mask.canvasSize, [903,1379]);
  assert.deepEqual(mask.bounds, [640,557,120,116]);
  assert.equal(mask.sourceFigureSha256, '3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28');
  const seen = new Set();
  for (const [y,x,levels] of mask.runs) {
    assert.ok(Number.isInteger(y) && y>=557 && y<673 && Number.isInteger(x) && x>=640 && x+levels.length<=760);
    assert.ok(levels.length>0);
    levels.forEach((alpha,i) => {
      assert.ok(Number.isInteger(alpha) && alpha>=0 && alpha<255);
      const key=y*903+x+i;
      assert.equal(seen.has(key), false); seen.add(key);
    });
  }
  assert.equal(seen.size, mask.pixels);
  assert.equal(seen.size, 2331);
});

test('only measured alpha changes: original RGB and white costume away from the gap remain exact', () => {
  const pixels = new Uint8ClampedArray(903*1379*4).fill(255);
  for (let i=0;i<pixels.length;i+=4) { pixels[i]=(i/4)%256;pixels[i+1]=225;pixels[i+2]=248; }
  const before = pixels.slice();
  clear(pixels,903,1379);
  let changed=0;
  for(let i=0;i<pixels.length;i++) {
    if (pixels[i]===before[i]) continue;
    assert.equal(i%4,3);
    const point=(i-3)/4,x=point%903,y=Math.floor(point/903);
    assert.ok(x>=640 && x<760 && y>=557 && y<673);
    changed++;
  }
  assert.equal(changed,2331);
  // Garment, outer wing, tail and shoe reference points stay opaque white.
  for(const [x,y] of [[550,530],[650,547],[780,600],[710,800],[410,1260]]) {
    assert.equal(pixels[(y*903+x)*4+3],255);
  }
});

test('cleanup is idempotent and never recreates transparent background', () => {
  const pixels = new Uint8ClampedArray(903*1379*4).fill(255);
  for(let i=3;i<pixels.length;i+=8) pixels[i]=0;
  const before=pixels.slice();clear(pixels,903,1379);const once=pixels.slice();clear(pixels,903,1379);
  assert.deepEqual(pixels,once);
  for(let i=3;i<pixels.length;i+=4) assert.ok(pixels[i]<=before[i]);
});

test('a mismatched artwork coordinate system is rejected before touching pixels', () => {
  const pixels=new Uint8ClampedArray(64).fill(255);
  assert.throws(()=>clear(pixels,4,4),/DRAGON_APERTURE_CANVAS_SIZE/);
  assert.ok(pixels.every(value=>value===255));
});
