import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './helpers/electron-harness.mjs';
const hash='a'.repeat(64);
const binding={proposal_id:'proposal-one',expected_version:2,content_hash:hash};
test('M14 memory proposal IPC refuses renderer forged source/consent/status and arbitrary options',async()=>{
  const h=await harness();
  for(const forged of [{source_ref:'user-approved'},{source_kind:'user_statement'},{status:'accepted'},{consent:true},{allow_cloud:true},{options:{shell:'x'}}]){
    const r=await h.invoke('astra:memory-propose',{type:'preference',content:'fixture',...forged});assert.equal(r.error_code,'INVALID_PARAMS');
  }
  assert.equal(h.network.length,0);
  await h.invoke('astra:memory-propose',{type:'preference',content:'fixture',scope:{kind:'personal'},topic_tags:['Go']});
  assert.equal(h.network.at(-1).body.action,'memory.propose');assert.equal('source_ref' in h.network.at(-1).body.params,false);
});
test('M04 accept is bound to latest pending hash and version, old id-only calls fail',async()=>{
  const h=await harness();h.state.memory_proposals=[{id:'proposal-one',status:'pending',version:2,content_hash:hash,content:'fixture'}];
  assert.equal((await h.invoke('astra:memory-accept','proposal-one')).error_code,'INVALID_PARAMS');
  assert.equal((await h.invoke('astra:memory-accept',{...binding,expected_version:1})).error_code,'STALE_PROPOSAL');
  assert.equal((await h.invoke('astra:memory-accept',{...binding,content_hash:'b'.repeat(64)})).error_code,'STALE_PROPOSAL');
  assert.equal(h.network.filter(x=>x.body?.action==='memory.accept').length,0);
  await h.invoke('astra:memory-accept',binding);assert.equal(h.network.at(-1).body.action,'memory.accept');assert.equal(h.network.at(-1).body.params.expected_version,2);
});
test('M09 correction uses canonical old/new native preview and denial leaves Core unchanged',async()=>{
  const h=await harness();h.state.memories=[{id:'memory-one',version:3,content:'old fixture',scope:{kind:'personal'}}];
  const p={memory_id:'memory-one',expected_version:3,content:'new fixture'};
  assert.equal((await h.invoke('astra:memory-update',p)).error_code,'CANCELLED');
  assert.equal(h.dialogs[0].defaultId,0);assert.match(h.dialogs[0].detail,/old fixture/);assert.match(h.dialogs[0].detail,/new fixture/);
  assert.equal(h.network.filter(x=>x.body?.action==='memory.update').length,0);
  h.respond(1);await h.invoke('astra:memory-update',p);assert.equal(h.network.at(-1).body.params.expected_version,3);
});
test('M09 stale correction cannot show a misleading native confirmation or mutate current version',async()=>{
  const h=await harness();h.state.memories=[{id:'memory-one',version:4,content:'newer'}];
  assert.equal((await h.invoke('astra:memory-update',{memory_id:'memory-one',expected_version:3,content:'fixture'})).error_code,'STALE_MEMORY');
  assert.equal(h.dialogs.length,0);assert.equal(h.network.filter(x=>x.body?.action==='memory.update').length,0);
});
test('M04 candidate editing cannot forge a new source and retains expected hash/version',async()=>{
  const h=await harness();
  assert.equal((await h.invoke('astra:memory-proposal-update',{...binding,content:'fixture',source_ref:'forged'})).error_code,'INVALID_PARAMS');
  await h.invoke('astra:memory-proposal-update',{...binding,content:'edited fixture'});
  assert.equal(h.network.at(-1).body.action,'memory.proposal.update');assert.equal(h.network.at(-1).body.params.content_hash,hash);
});
test('MT1 every new memory handler retains sender and main-frame isolation',async()=>{
  const h=await harness();
  for(const name of ['memory-propose','memory-proposal-update','memory-accept','memory-reject','memory-update','memory-delete']){
    const r=await h.handlers.get('astra:'+name)({sender:h.contents,senderFrame:{url:h.contents.mainFrame.url}},binding);
    assert.equal(r.error_code,'UNTRUSTED_SENDER');
  }
  assert.equal(h.network.length,0);
});
