import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync}from'node:fs';import vm from'node:vm';import ts from'typescript';
const compile=name=>ts.transpileModule(readFileSync(new URL('../src/renderer/src/utils/'+name+'.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const ik={};vm.runInNewContext(compile('white-dragon-articulation'),{exports:ik});const arms={};vm.runInNewContext(compile('white-dragon-arm-poses'),{exports:arms,require:name=>{assert.equal(name,'./white-dragon-articulation');return ik;}});
const {sampleDragonArmPose:pose,dragonSleeveAttachment:sleeve}=arms;
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
test('the full fold and return stay reachable, with no hand or elbow jumps',()=>{
 for(const side of ['left','right']){const rig=side==='left'?ik.whiteDragonLeftArmRig:ik.whiteDragonRightArmRig;let previous;
 for(let i=0;i<=288;i++){const p=pose(side,i/60),s=ik.solveDragonLimb(rig,p);assert.ok(s.reached,`${side} unreachable at ${i/60}`);
 if(previous){assert.ok(distance(s.joint,previous.joint)<10);assert.ok(distance(s.end,previous.end)<10);}previous=s;}
 }
});
test('fold starts and finishes at rest, opposite hands cross smoothly and the second arm follows later',()=>{
 for(const side of ['left','right']){assert.deepEqual(pose(side,0),pose(side,4.8));assert.equal(pose(side,2.5).weight,1);}
 assert.ok(pose('right',.7).weight>pose('left',.7).weight);
 assert.equal(pose('left',2.5).bend,1);assert.equal(pose('right',2.5).bend,-1);
 assert.ok(pose('left',2.5).endRotation<-.7);assert.ok(pose('right',2.5).endRotation>.7);
});
test('sleeve anchor follows the upper arm while the hanging cloth stays near gravity',()=>{
 for(const side of ['left','right']){const rig=side==='left'?ik.whiteDragonLeftArmRig:ik.whiteDragonRightArmRig;let previous;
 for(let i=0;i<=96;i++){const p=pose(side,i/20),s=ik.solveDragonLimb(rig,p),cloth=sleeve(side,s,i/20,p.weight);assert.ok(Math.abs(cloth.rotation)<.09);assert.ok(cloth.anchor.every(Number.isFinite));
 if(previous)assert.ok(distance(cloth.anchor,previous)<20);previous=cloth.anchor;}
 }
});
