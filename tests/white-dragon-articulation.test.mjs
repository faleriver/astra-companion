import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const exports={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/renderer/src/utils/white-dragon-articulation.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports});
const {solveDragonLimb,createDragonLimbMesh,poseDragonLimbMesh,hitDragonLimbMesh,drawDragonLimbMesh,whiteDragonStraightLegRig:rig}=exports;
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const near=(actual,expected,tolerance=1e-6)=>assert.ok(Math.abs(actual-expected)<tolerance,`${actual} != ${expected}`);

test('IK keeps thigh and calf lengths and the same knee side throughout a full walking stride',()=>{
 const upper=dist(rig.root,rig.joint),lower=dist(rig.joint,rig.end);
 for(let i=0;i<=240;i++){
  const phase=i/240*Math.PI*2,target=[rig.end[0]+Math.cos(phase)*35,rig.end[1]-Math.max(0,Math.sin(phase))*26];
  const s=solveDragonLimb(rig,{target,bend:1});assert.ok(s);
  near(dist(s.root,s.joint),upper);near(dist(s.joint,s.end),lower);
  assert.ok((s.end[0]-s.root[0])*(s.joint[1]-s.root[1])-(s.end[1]-s.root[1])*(s.joint[0]-s.root[0])>=0);
  assert.ok([...s.root,...s.joint,...s.end].every(Number.isFinite));
 }
});
test('unreachable and coincident foot targets clamp without hyperextension, NaN or stretching',()=>{
 for(const target of [[54,27],[20000,27],[54,-20000]]){
  const s=solveDragonLimb(rig,{target,bend:1});assert.ok(s);assert.equal(s.reached,false);
  near(dist(s.root,s.joint),dist(rig.root,rig.joint));near(dist(s.joint,s.end),dist(rig.joint,rig.end));
 }
 assert.equal(solveDragonLimb(rig,{target:[Infinity,20]}),null);
 assert.equal(solveDragonLimb(rig,{target:rig.end,bend:0}),null);
});
test('rest target reproduces the source without a stretched knee or displaced hand/foot',()=>{
 const mesh=createDragonLimbMesh(104,494,rig);
 const s=poseDragonLimbMesh(mesh,{target:rig.end,endRotation:0});assert.ok(s.reached);
 for(let i=0;i<mesh.source.length;i++)near(mesh.positions[i],mesh.source[i],.0001);
});
test('lifting the ankle bends the knee and preserves the foot orientation independently',()=>{
 const mesh=createDragonLimbMesh(104,494,rig);
 const s=poseDragonLimbMesh(mesh,{target:[rig.end[0]-15,rig.end[1]-38],endRotation:0,bend:1});
 assert.ok(s.joint[0]<rig.joint[0]-55,'knee must bend visibly rather than move as a straight stick');
 const points=[];
 for(let i=0;i<mesh.positions.length;i+=2)if(mesh.weights[i+1]>.999)points.push(i);
 assert.ok(points.length>10);
 const a=points.at(-1),b=points.at(-3);
 near(mesh.positions[b]-mesh.positions[a],mesh.source[b]-mesh.source[a],.0001);
 near(mesh.positions[b+1]-mesh.positions[a+1],mesh.source[b+1]-mesh.source[a+1],.0001);
});
test('the knee bends continuously through 60fps samples with no pose-swap step',()=>{
 const mesh=createDragonLimbMesh(104,494,rig);let previous;
 for(let i=0;i<=120;i++){
  const t=i/120,weight=t*t*(3-2*t);
  poseDragonLimbMesh(mesh,{target:[61-22*weight,401-36*weight],endRotation:0,bend:1});
  if(previous){let largest=0;for(let j=0;j<mesh.positions.length;j+=2)largest=Math.max(largest,Math.hypot(mesh.positions[j]-previous[j],mesh.positions[j+1]-previous[j+1]));assert.ok(largest<3,`frame displaced ${largest}px`);}
  previous=mesh.positions.slice();
 }
});
test('deformed mesh hit tests return the painted source point and reject outside coordinates',()=>{
 const mesh=createDragonLimbMesh(104,494,rig);
 poseDragonLimbMesh(mesh,{target:[47,370],endRotation:0,bend:1});
 for(let row=3;row<31;row+=4){
  const a=(row*9+3)*2,b=a+2,c=a+18;
  const x=(mesh.positions[a]+mesh.positions[b]+mesh.positions[c])/3,y=(mesh.positions[a+1]+mesh.positions[b+1]+mesh.positions[c+1])/3;
  const uv=hitDragonLimbMesh(mesh,x,y);assert.ok(uv);
  near(uv[0],(mesh.source[a]+mesh.source[b]+mesh.source[c])/(3*104),.00001);
  near(uv[1],(mesh.source[a+1]+mesh.source[b+1]+mesh.source[c+1])/(3*494),.00001);
 }
 assert.equal(hitDragonLimbMesh(mesh,-500,-500),null);assert.equal(hitDragonLimbMesh(mesh,NaN,4),null);
});
test('drawing uses the same triangle mapping and restores the caller transform for every triangle',()=>{
 const mesh=createDragonLimbMesh(104,494,rig,3,5);poseDragonLimbMesh(mesh,{target:[40,370],endRotation:0});
 const calls=[];const ctx=Object.fromEntries(['save','beginPath','moveTo','lineTo','closePath','clip','transform','drawImage','restore'].map(name=>[name,(...args)=>calls.push([name,...args])]));
 drawDragonLimbMesh(ctx,{},mesh);
 const triangles=mesh.indices.length/3;assert.equal(calls.filter(x=>x[0]==='drawImage').length,triangles);
 assert.equal(calls.filter(x=>x[0]==='save').length,triangles);assert.equal(calls.filter(x=>x[0]==='restore').length,triangles);
 assert.ok(calls.filter(x=>x[0]==='transform').every(x=>x.slice(1).every(Number.isFinite)));
});
test('invalid meshes and requests are rejected without corrupting the last rendered pose',()=>{
 for(const args of [[0,494,rig],[104,494,rig,0,4],[104,494,{root:[0,0],joint:[0,0],end:[1,1]}]])assert.throws(()=>createDragonLimbMesh(...args));
 const mesh=createDragonLimbMesh(104,494,rig),before=mesh.positions.slice();
 assert.equal(poseDragonLimbMesh(mesh,{target:[NaN,5]}),null);assert.deepEqual(mesh.positions,before);
});

test('shared renderer adapter retains stable buffers and updates its normalized vertices after each pose',()=>{
 const mesh=createDragonLimbMesh(104,494,rig);const view=exports.normalizedDragonLimbMesh(mesh),source=view.source,destination=view.destination;
 poseDragonLimbMesh(mesh,{target:[45,370],endRotation:0});
 assert.equal(exports.normalizedDragonLimbMesh(mesh),view);assert.equal(view.source,source);assert.equal(view.destination,destination);
 assert.equal(view.triangles,mesh.indices);
 for(let i=0;i<mesh.positions.length;i+=2){near(view.destination[i],mesh.positions[i]/104,.000001);near(view.destination[i+1],mesh.positions[i+1]/494,.000001);}
});

test('both complete arm rigs continuously fold with fixed upper-arm and forearm lengths',()=>{
 for(const [limb,root,rest,fold,side] of [[exports.whiteDragonLeftArmRig,[209,183],[190,338],[260,300],1],[exports.whiteDragonRightArmRig,[309,174],[330,326],[242,285],-1]]){
  let previous;const mesh=createDragonLimbMesh(390,540,limb,14,26);
  for(let frame=0;frame<=120;frame++){
   const t=frame/120,w=t*t*(3-2*t),target=[limb.root[0]+((rest[0]+(fold[0]-rest[0])*w)-root[0])/.42,limb.root[1]+((rest[1]+(fold[1]-rest[1])*w)-root[1])/.42];
   const s=poseDragonLimbMesh(mesh,{target,bend:side,endRotation:-side*.86*w});
   near(dist(s.root,s.joint),dist(limb.root,limb.joint));near(dist(s.joint,s.end),dist(limb.joint,limb.end));
   if(previous)assert.ok(dist(s.joint,previous.joint)<5,'elbow must follow a continuous arc');previous=s;
  }
 }
});

test('knee and ankle falloffs prevent the inverted recovery-frame triangles caused by a narrow bend',()=>{
 const mesh=createDragonLimbMesh(104,494,rig);
 poseDragonLimbMesh(mesh,{target:[32,363],endRotation:0,bend:1});
 const p=mesh.positions;
 for(let i=0;i<mesh.indices.length;i+=3){const a=mesh.indices[i]*2,b=mesh.indices[i+1]*2,c=mesh.indices[i+2]*2;
  const area=(p[b]-p[a])*(p[c+1]-p[a+1])-(p[b+1]-p[a+1])*(p[c]-p[a]);
  assert.ok(area>20,`recovery triangle ${i/3} inverted or pinched to ${area}`);
 }
});
