import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
function capture() {
  const output = []; let Processor;
  class AudioWorkletProcessor { constructor() { this.port = { postMessage(data) { output.push(data.type === 'pcm' ? { type: 'pcm', samples: Array.from(data.samples) } : data); } }; } }
  vm.runInNewContext(readFileSync(new URL('../src/renderer/public/libs/astra-pcm-worklet.js', import.meta.url), 'utf8'), { AudioWorkletProcessor, registerProcessor(name, Constructor) { assert.equal(name, 'astra-pcm'); Processor = Constructor; } });
  return { processor: new Processor(), output };
}
test('PCM capture preserves complete mono samples across worklet block boundaries', () => {
  const h = capture(); const input = Float32Array.from({ length: 640 }, (_, index) => (index % 16) / 16);
  for (let i = 0; i < input.length; i += 128) h.processor.process([[input.subarray(i, i + 128)]]);
  assert.equal(h.output.length, 1); assert.equal(h.output[0].samples.length, 512);
  h.processor.port.onmessage({ data: 'flush' });
  assert.deepEqual([...h.output[0].samples, ...h.output[1].samples], Array.from(input)); assert.equal(h.output[2].type, 'flushed');
});
test('stop flush includes the final partial audio and never duplicates it', () => {
  const h = capture(); h.processor.process([[new Float32Array([0.5, -0.25, 0])]]);
  assert.equal(h.output.length, 0); h.processor.port.onmessage({ data: 'flush' });
  assert.deepEqual(h.output[0].samples, [0.5, -0.25, 0]); h.processor.port.onmessage({ data: 'flush' });
  assert.equal(h.output.filter((entry) => entry.type === 'pcm').length, 1);
});
