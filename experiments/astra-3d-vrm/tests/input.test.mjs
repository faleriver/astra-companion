import test from 'node:test';
import assert from 'node:assert/strict';
import {validateVrm} from '../validate-vrm.mjs';

// Format-only in-memory fixtures. These have no avatar geometry and are never
// saved or offered as models. Tests prove input rejection, not VRM art quality.
function metadata(){return {asset:{version:'2.0'},extensions:{VRMC_vrm:{specVersion:'1.0',meta:{name:'Format check',authors:['Test']},humanoid:{humanBones:{}}}},buffers:[{byteLength:4}],nodes:[]};}
function glb(json=metadata(),bin=new Uint8Array(4)){
  const text=new TextEncoder().encode(JSON.stringify(json)),length=Math.ceil(text.length/4)*4;
  const bytes=new Uint8Array(12+8+length+8+Math.ceil(bin.length/4)*4),v=new DataView(bytes.buffer);
  v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,bytes.length,true);
  v.setUint32(12,length,true);v.setUint32(16,0x4e4f534a,true);bytes.fill(32,20,20+length);bytes.set(text,20);
  v.setUint32(20+length,Math.ceil(bin.length/4)*4,true);v.setUint32(24+length,0x004e4942,true);bytes.set(bin,28+length);return bytes.buffer;
}
test('embedded VRM metadata is returned without inventing model approval',()=>{const r=validateVrm(glb());assert.equal(r.name,'Format check');assert.equal(r.version,'1.x');assert.equal(r.modelApproved,undefined);});
test('rejects non GLB and truncation',()=>{assert.throws(()=>validateVrm(new ArrayBuffer(5)));const a=glb();new DataView(a).setUint32(0,42,true);assert.throws(()=>validateVrm(a),/GLB/);});
test('rejects declared length mismatch',()=>{const a=glb();new DataView(a).setUint32(8,100,true);assert.throws(()=>validateVrm(a),/长度/);});
test('rejects truncated chunks',()=>{const a=glb();new DataView(a).setUint32(12,100000,true);assert.throws(()=>validateVrm(a),/chunk/);});
test('rejects generic glTF without VRM identity metadata',()=>{const m=metadata();delete m.extensions;assert.throws(()=>validateVrm(glb(m)),/VRM/);});
test('rejects missing author',()=>{const m=metadata();m.extensions.VRMC_vrm.meta.authors=[];assert.throws(()=>validateVrm(glb(m)),/作者/);});
test('rejects network URL resource',()=>{const m=metadata();m.buffers[0].uri='https://example.invalid/private.bin';assert.throws(()=>validateVrm(glb(m)),/URI/);});
test('rejects local file resource and data URI',()=>{for(const uri of ['file:///home/s/private','data:application/octet-stream;base64,AA==']){const m=metadata();m.buffers[0].uri=uri;assert.throws(()=>validateVrm(glb(m)),/URI/);}});
test('rejects external extension resource',()=>{const m=metadata();m.extensions.OTHER={uri:'https://example.invalid/x'};assert.throws(()=>validateVrm(glb(m)),/URI/);});
test('rejects out of range buffer view',()=>{const m=metadata();m.bufferViews=[{buffer:0,byteOffset:3,byteLength:3}];assert.throws(()=>validateVrm(glb(m)),/bufferView/);});
test('rejects missing image data',()=>{const m=metadata();m.images=[{mimeType:'image/png',bufferView:7}];assert.throws(()=>validateVrm(glb(m)),/贴图/);});
test('rejects oversized image before decoder allocation',()=>{const png=new Uint8Array(24);const v=new DataView(png.buffer);v.setUint32(0,0x89504e47);v.setUint32(16,50000);v.setUint32(20,50000);const m=metadata();m.buffers[0].byteLength=24;m.bufferViews=[{buffer:0,byteLength:24}];m.images=[{bufferView:0,mimeType:'image/png'}];assert.throws(()=>validateVrm(glb(m,png)),/尺寸/);});
test('rejects required decoder not installed',()=>{const m=metadata();m.extensionsUsed=['KHR_draco_mesh_compression'];assert.throws(()=>validateVrm(glb(m)),/解码器/);});
test('rejects cyclic skeleton and invalid node index',()=>{for(const nodes of [[{children:[0]}],[{children:[9]}]]){const m=metadata();m.nodes=nodes;assert.throws(()=>validateVrm(glb(m)),/节点/);}});
test('does not mutate authored nodes into another pose',()=>{const m=metadata();m.nodes=[{name:'head',rotation:[.1,.2,.3,.9],translation:[1,2,3]}];const r=validateVrm(glb(m));assert.deepEqual(r.json.nodes,m.nodes);});
test('VRM 0.x embedded metadata remains supported',()=>{const m=metadata();m.extensions={VRM:{meta:{title:'Legacy format',author:'Artist'},humanoid:{humanBones:[]}}};assert.equal(validateVrm(glb(m)).version,'0.x');});
