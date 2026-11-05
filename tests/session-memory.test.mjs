import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function load(file){const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports});return exports;}
const {SessionMemoryControls}=load('../src/renderer/src/utils/session-memory.ts');
const {GenerationSession}=load('../src/renderer/src/utils/generation-session.ts');
const ack=(session_id='chat_a',revision=0,use_memory=true,allow_proposals=true)=>({session_id,revision,use_memory,allow_proposals});
const plain=value=>JSON.parse(JSON.stringify(value));
test('controls never treat malformed or nonboolean metadata as a confirmed preference',()=>{
 const c=new SessionMemoryControls();assert.equal(c.getSnapshot().confirmed,false);assert.throws(()=>c.request({use_memory:false,allow_proposals:false}),/NOT_READY/);
 for(const raw of [{...ack(),revision:'0'},{...ack(),use_memory:0},{...ack(),session_id:'<html>'},{...ack(),allow_proposals:'false'}])c.receive(raw);
 assert.equal(c.getSnapshot().confirmed,false);c.receive(ack());assert.equal(c.getSnapshot().confirmed,true);
 assert.throws(()=>c.request({use_memory:0,allow_proposals:true}),/INVALID_MEMORY_PREFERENCES/);
});
test('user changes stay pending and block sending until the actual matching server ACK',()=>{
 const c=new SessionMemoryControls();c.receive(ack());c.request({use_memory:false,allow_proposals:true});
 assert.equal(c.getSnapshot().use_memory,true);assert.equal(c.getSnapshot().pending,true);assert.equal(c.getSnapshot().blocked,true);
 c.receive(ack());assert.equal(c.getSnapshot().pending,true);
 c.receive(ack('chat_a',1,false,true));assert.equal(c.getSnapshot().use_memory,false);assert.equal(c.getSnapshot().allow_proposals,true);assert.equal(c.getSnapshot().blocked,false);
});
test('unexpected disconnect reapplies both restrictive choices before a new connection can send',()=>{
 const c=new SessionMemoryControls();c.receive(ack());c.request({use_memory:false,allow_proposals:false});c.receive(ack('chat_a',1,false,false));c.disconnected();
 assert.equal(c.getSnapshot().confirmed,false);assert.equal(c.getSnapshot().blocked,true);
 const replay=c.receive(ack('chat_b'));assert.deepEqual(plain(replay),{use_memory:false,allow_proposals:false});
 assert.equal(c.getSnapshot().confirmed,false);assert.equal(c.getSnapshot().blocked,true);
 c.receive(ack('chat_b',1,false,false));assert.equal(c.getSnapshot().confirmed,true);assert.equal(c.getSnapshot().blocked,false);
});
test('new-history ACK during restoration cannot permit memory or duplicate a pending request',()=>{
 const c=new SessionMemoryControls();c.receive(ack());c.request({use_memory:false,allow_proposals:false});c.receive(ack('chat_a',1,false,false));c.disconnected();
 c.receive(ack('socket_b'));assert.equal(c.getSnapshot().pending,true);
 assert.equal(c.receive(ack('history_b')),null);assert.equal(c.getSnapshot().blocked,true);assert.equal(c.getSnapshot().use_memory,false);
 c.receive(ack('history_b',1,false,false));assert.equal(c.getSnapshot().confirmed,true);
});
test('old revisions and retired session ACKs never overwrite a newer confirmed policy',()=>{
 const c=new SessionMemoryControls();c.receive(ack());c.request({use_memory:false,allow_proposals:true});c.receive(ack('chat_a',2,false,true));
 c.receive(ack('chat_a',1));assert.equal(c.getSnapshot().use_memory,false);
 c.newChat();c.receive(ack('chat_b'));assert.equal(c.getSnapshot().use_memory,true);
 c.receive(ack('chat_a',999,false,false));assert.equal(c.getSnapshot().session_id,'chat_b');assert.equal(c.getSnapshot().use_memory,true);
});
test('explicit new chat restores defaults without changing any global consent field',()=>{
 const c=new SessionMemoryControls();c.receive(ack());c.request({use_memory:false,allow_proposals:false});c.receive(ack('chat_a',1,false,false));
 c.newChat();assert.equal(c.getSnapshot().blocked,true);c.receive(ack('chat_b'));assert.equal(c.getSnapshot().use_memory,true);assert.equal(c.getSnapshot().allow_proposals,true);
 assert.equal('enable_memory' in c.getSnapshot(),false);assert.equal('settings' in c.getSnapshot(),false);
});
test('opening a saved chat accepts its policy and ignores a late ACK from the prior session',()=>{
 const c=new SessionMemoryControls();c.receive(ack());c.newChat();
 c.receive(ack('chat_a',1));assert.equal(c.getSnapshot().blocked,true);
 assert.equal(c.receive(ack('saved_chat',0,false,false)),null);
 assert.equal(c.getSnapshot().confirmed,true);assert.equal(c.getSnapshot().blocked,false);
 assert.equal(c.getSnapshot().use_memory,false);assert.equal(c.getSnapshot().allow_proposals,false);
});
test('errors never claim success; retry uses exactly the last user choice',()=>{
 const c=new SessionMemoryControls();c.receive(ack());c.request({use_memory:false,allow_proposals:true});c.failed('MEMORY_SETTINGS_TIMEOUT');
 assert.equal(c.getSnapshot().confirmed,false);assert.equal(c.getSnapshot().blocked,true);assert.deepEqual(plain(c.retry()),{use_memory:false,allow_proposals:true});
 c.receive(ack('chat_a',1,false,true));assert.equal(c.getSnapshot().error,'');assert.equal(c.getSnapshot().blocked,false);
});
test('policy switch revokes old replies and references but preserves authoritative global revision',()=>{
 const c=new GenerationSession();c.begin('current');c.receiveBundle({request_id:'current',memory_revision:7,enabled:true,items:[{id:'m',version:1,short_content:'old preference',scope:{kind:'personal'}}]});
 c.memoryPolicyChanging();assert.equal(c.accepts('current'),false);assert.equal(c.getSnapshot().bundle.items.length,0);assert.equal(c.getSnapshot().memory_revision,7);assert.equal(c.getSnapshot().active.stopping,true);
 assert.throws(()=>c.begin('next'),/GENERATION_BUSY/);c.receiveState({request_id:'current',mode:'normal',state:'cancelled'});c.begin('next');
 assert.equal(c.receiveBundle({request_id:'next',session_memory_disabled:true,enabled:false,items:[],memory_revision:null}),true);
 assert.equal(c.getSnapshot().bundle.session_memory_disabled,true);assert.equal(c.getSnapshot().bundle.memory_revision,null);assert.equal(c.getSnapshot().memory_revision,7);
 assert.equal(c.receiveBundle({request_id:'next',session_memory_disabled:true,enabled:false,items:[{id:'leaked',short_content:'private'}],memory_revision:null}),false);
 assert.equal(c.receiveBundle({request_id:'old',session_memory_disabled:true,enabled:false,items:[],memory_revision:null}),false);
});
