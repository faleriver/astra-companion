import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './helpers/electron-harness.mjs';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const configured = { enabled:true, admin_active:false, approval_mode:'per_action', configured_approval_mode:'session_auto', root_helper_installed:true };
test('admin activation rejects extra renderer options and unauthorized frames before privilege handling', async () => {
  const h = await harness(); h.state.host_access = configured;
  for (const value of [{command:'id'}, {helper:'/tmp/forged'}, {approval_mode:'session_auto'}, null, true, []]) {
    assert.equal((await h.invoke('astra:host-admin-start', value)).error_code, 'INVALID_PARAMS');
  }
  for (const name of ['host-admin-start','host-admin-stop','host-cancel']) {
    const result = await h.handlers.get('astra:'+name)({sender:h.contents,senderFrame:{url:h.contents.mainFrame.url}});
    assert.equal(result.error_code,'UNTRUSTED_SENDER');
  }
  assert.equal(h.network.length,0); assert.equal(h.dialogs.length,0);
});
test('disabled full-host feature cannot be activated by the renderer', async () => {
  const h = await harness(); h.state.host_access = {...configured,enabled:false};h.respond(1);
  assert.equal((await h.invoke('astra:host-admin-start')).error_code,'HOST_ACCESS_DISABLED');
  assert.equal(h.dialogs.length,0);assert.equal(h.network.filter(x=>x.body?.action==='host.admin.start').length,0);
});
test('activation previews the configured automatic policy before auth, with denial default', async () => {
  const h = await harness(); h.state.host_access = configured;
  assert.equal((await h.invoke('astra:host-admin-start')).error_code,'CANCELLED');
  assert.equal(h.dialogs[0].defaultId,0);assert.equal(h.dialogs[0].cancelId,0);
  assert.match(h.dialogs[0].detail,/root/);assert.match(h.dialogs[0].detail,/自动执行/);
  assert.match(h.dialogs[0].detail,/不要在聊天中输入密码/);
  assert.equal(h.network.filter(x=>x.body?.action==='host.admin.start').length,0);
  const perAction=await harness();perAction.state.host_access={...configured,configured_approval_mode:'per_action'};
  await perAction.invoke('astra:host-admin-start');assert.match(perAction.dialogs[0].detail,/逐次审核/);
  assert.equal(perAction.dialogs[0].detail.includes('不再逐次弹窗'),false);
});
test('native activation only requests the named Core action with no root argv or credentials', async () => {
  const h = await harness();h.state.host_access=configured;h.respond(1);
  await h.invoke('astra:host-admin-start');const request=h.network.at(-1);
  assert.equal(request.body.action,'host.admin.start');assert.deepEqual(Object.keys(request.body.params),[]);
  assert.equal(request.timeout,120000);
  assert.equal(h.handlers.has('astra:host-exec'),false);assert.equal(h.handlers.has('astra:root-shell'),false);
});
test('admin close does not require another confirmation and cannot take forged parameters', async () => {
  const h=await harness();
  assert.equal((await h.invoke('astra:host-admin-stop',{command:'id'})).error_code,'INVALID_PARAMS');
  await h.invoke('astra:host-admin-stop');assert.equal(h.dialogs.length,0);
  assert.equal(h.network.at(-1).body.action,'host.admin.stop');
});
test('command cancellation is a named empty action even when the admin feature is off', async () => {
  const h=await harness();
  assert.equal((await h.invoke('astra:host-cancel',{command:'id'})).error_code,'INVALID_PARAMS');
  await h.invoke('astra:host-cancel');assert.equal(h.dialogs.length,0);
  assert.equal(h.network.at(-1).body.action,'host.cancel');assert.deepEqual(Object.keys(h.network.at(-1).body.params),[]);
});
test('root command approval displays the frozen command, cwd, identity and hash, with bounded long response wait', async () => {
  const h=await harness();h.state.approvals=[{id:'host-exec',status:'pending',action:'host.exec',params:{command:'id\nprintf fixture',cwd:'/tmp',timeout_seconds:300,as_root:true},params_hash:'a'.repeat(64),expires_at:'2099-01-01'}];h.respond(1);
  await h.invoke('astra:approval-resolve','host-exec',true,'a'.repeat(64));
  const preview=h.dialogs[0];assert.match(preview.detail,/root 管理员/);assert.match(preview.detail,/id\nprintf fixture/);
  assert.match(preview.detail,/\/tmp/);assert.match(preview.detail,/300秒/);assert.match(preview.detail,/a{64}/);
  assert.equal(preview.defaultId,0);assert.equal(h.network.at(-1).timeout,340000);
  assert.equal(h.network.at(-1).body.params.params_hash,'a'.repeat(64));
});
test('host write approval shows exact target and replacement binding; stale hashes cannot mutate', async () => {
  const h=await harness();h.state.approvals=[{id:'host-write',status:'pending',action:'host.write',params:{path:'/etc/astra-fixture',content:'synthetic replacement\n',create:false,expected_sha256:'b'.repeat(64),as_root:true},params_hash:'a'.repeat(64)}];
  assert.equal((await h.invoke('astra:approval-resolve','host-write',true,'forged')).error_code,'STALE_APPROVAL');
  assert.equal(h.dialogs.length,0);
  await h.invoke('astra:approval-resolve','host-write',true,'a'.repeat(64));
  assert.match(h.dialogs[0].detail,/\/etc\/astra-fixture/);assert.match(h.dialogs[0].detail,/synthetic replacement/);
  assert.match(h.dialogs[0].detail,/b{64}/);assert.equal(h.network.at(-1).body.params.approve,false);
});
test('invisible command controls are visible in native preview and cannot rewrite approved request identity', async () => {
  const h=await harness();h.state.approvals=[{id:'host-invisible',status:'pending',action:'host.exec',params:{command:'printf "\u202e"',cwd:'/tmp',timeout_seconds:1,as_root:false},params_hash:'a'.repeat(64)}];h.respond(1);
  await h.invoke('astra:approval-resolve','host-invisible',true,'a'.repeat(64));
  assert.match(h.dialogs[0].detail,/\\u202e/);assert.equal(h.dialogs[0].detail.includes('\u202e'),false);
  assert.equal(h.network.at(-1).body.params.request_id,'host-invisible');
  assert.equal(h.network.at(-1).body.params.params_hash,'a'.repeat(64));
});
test('forwarded and speech-only interrupts cannot cancel host commands; explicit stop can cancel without an active generation', async () => {
  const exports={};const cancelled=[];const sent=[];let requestId='current';
  const dependencies={
    '@/context/ai-state-context':{useAiState:()=>({setAiState(){}})},
    '@/context/websocket-context':{useWebSocket:()=>({sendMessage:(value)=>sent.push(value)})},
    '@/context/chat-history-context':{useChatHistory:()=>({clearResponse(){}})},
    '@/utils/task-queue':{audioTaskQueue:{clearQueue(){}}},
    '@/context/subtitle-context':{useSubtitle:()=>({setSubtitleText(){}})},
    './use-audio-task':{useAudioTask:()=>({stopCurrentAudioAndLipSync(){}})},
    '@/utils/generation-session':{generationSession:{stopRequested:()=>requestId}},
    '@/components/ui/toaster':{toaster:{create(){}}},
  };
  const source=readFileSync(new URL('../src/renderer/src/hooks/utils/use-interrupt.ts',import.meta.url),'utf8');
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,Event,require:name=>dependencies[name],window:{dispatchEvent(){},astra:{hostCancelCommands:async()=>{cancelled.push(true);return{ok:true};}}}});
  const h=exports.useInterrupt();h.interrupt(false,true);h.interrupt(true,false);
  assert.equal(cancelled.length,0);assert.equal(sent.length,1);
  requestId=null;h.interrupt(true,true);await Promise.resolve();
  assert.equal(cancelled.length,1);assert.equal(sent.length,1);
});
