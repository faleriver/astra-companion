import test from 'node:test';
import assert from 'node:assert/strict';
import {ModelSlot,FrameMeter} from '../model-slot.mjs';

function fixture(){
  const disposed=[],activated=[],slot=new ModelSlot(value=>disposed.push(value.id));
  const request=value=>({parse:async()=>value,prepare:value=>({value}),isCurrent:()=>true,activate:candidate=>activated.push(candidate.value.id)});
  return {slot,disposed,activated,request};
}

test('camera fit failure disposes pending scene once and retains active model',async()=>{
  const {slot,disposed,activated,request}=fixture(),old={id:'old'},next={id:'invalid-size'};
  await slot.load(request(old));
  await assert.rejects(slot.load({...request(next),prepare(){throw new Error('camera fit failed');}}),/camera fit/);
  assert.equal(slot.current,old);assert.deepEqual(activated,['old']);assert.deepEqual(disposed,['invalid-size']);
  slot.clear();slot.clear();assert.deepEqual(disposed,['invalid-size','old']);
});
test('missing VRM/texture rejection in preparation uses the same disposal path',async()=>{
  const {slot,disposed,request}=fixture();await slot.load(request({id:'old'}));
  for(const message of ['missing VRM','texture budget'])await assert.rejects(slot.load({...request({id:message}),prepare(){throw new Error(message);}}));
  assert.equal(slot.current.id,'old');assert.deepEqual(disposed,['missing VRM','texture budget']);
});
test('late parse result cannot displace a newer accepted model',async()=>{
  const {slot,disposed,activated,request}=fixture();let resolve,version=1;
  const oldRequest=slot.load({...request({}),parse:()=>new Promise(r=>resolve=r),isCurrent:()=>version===1});
  version=2;await slot.load(request({id:'newest'}));resolve({id:'stale'});
  assert.equal(await oldRequest,null);assert.equal(slot.current.id,'newest');assert.deepEqual(activated,['newest']);assert.deepEqual(disposed,['stale']);
});
test('invalidation during asynchronous preparation disposes only candidate',async()=>{
  const {slot,disposed,request}=fixture();await slot.load(request({id:'old'}));
  let finish,current=true;
  const loading=slot.load({...request({id:'next'}),prepare:()=>new Promise(r=>finish=r),isCurrent:()=>current});
  await Promise.resolve();current=false;finish({});assert.equal(await loading,null);
  assert.equal(slot.current.id,'old');assert.deepEqual(disposed,['next']);
});
test('activation failure does not dispose active model',async()=>{
  const {slot,disposed,request}=fixture();await slot.load(request({id:'old'}));
  await assert.rejects(slot.load({...request({id:'next'}),activate(){throw new Error('attachment failed');}}),/attachment/);
  assert.equal(slot.current.id,'old');assert.deepEqual(disposed,['next']);
});
test('successful transfer disposes old only once and clear owns new exactly once',async()=>{
  const {slot,disposed,request}=fixture();await slot.load(request({id:'old'}));await slot.load(request({id:'next'}));
  assert.deepEqual(disposed,['old']);slot.clear();slot.clear();assert.deepEqual(disposed,['old','next']);
});
test('parse rejection does not dispose an absent candidate or active model',async()=>{
  const {slot,disposed,request}=fixture();await slot.load(request({id:'old'}));
  await assert.rejects(slot.load({...request({}),parse:async()=>{throw new Error('parse');}}),/parse/);
  assert.equal(slot.current.id,'old');assert.deepEqual(disposed,[]);
});
test('FPS measures 200 ms slow frames as 5 fps, not clamped 20 fps',()=>{
  const meter=new FrameMeter();let result;for(let i=0;i<4;i++)result=meter.sample(.2);
  assert.equal(result.fps,5);assert.equal(result.elapsedSeconds,.8);assert.equal(result.frames,4);
});
test('long wall stall is included and samples reset afterwards',()=>{
  const meter=new FrameMeter();assert.equal(meter.sample(2).fps,.5);assert.equal(meter.sample(.4),null);
  const next=meter.sample(.4);assert.equal(next.fps,2.5);assert.equal(next.elapsedSeconds,.8);
});
test('invalid timing does not poison the next measured interval',()=>{
  const meter=new FrameMeter();for(const dt of [0,-1,NaN,Infinity])assert.equal(meter.sample(dt),null);
  assert.equal(meter.sample(1).fps,1);
});
