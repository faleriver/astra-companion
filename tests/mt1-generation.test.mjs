import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/renderer/src/utils/generation-session.ts', import.meta.url), 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports});
const enabled={enabled:true,memory_enabled:true,thinking_enabled:true};
const session=()=>{const s=new exports.GenerationSession();s.setFeatures(enabled);return s;};
const backendCapture=JSON.parse(readFileSync(new URL('./fixtures/mt1-backend-envelopes.json',import.meta.url),'utf8'));
test('a server-approved Deep failure retries in normal for one turn without changing the chat selection', () => {
  const s = session();
  s.confirmHistory('chat');
  s.select('deep');
  const deep = s.begin('original-deep');
  assert.ok(Number.isFinite(deep.started_at_ms));
  assert.equal(s.beginNormalRetry('premature'), null);
  s.receiveState({ request_id: deep.request_id, mode: 'deep', state: 'timeout',
    reason_code: 'GENERATION_TIMEOUT', normal_retry_available: true });
  const retry = s.beginNormalRetry('retry-normal');
  assert.equal(retry?.mode, 'normal');
  assert.equal(retry?.retry_of, deep.request_id);
  assert.equal(s.getSnapshot().selection, 'deep');
  assert.equal(s.beginNormalRetry('duplicate'), null);
  assert.equal(s.accepts(deep.request_id), false);
  assert.equal(s.receiveState({ request_id: retry.request_id, mode: 'normal', state: 'completed' }), true);
  assert.equal(s.begin('next-deep').mode, 'deep');
});
test('only the current eligible Deep failure can expose retry, and navigation or memory revokes it', () => {
  const fail = (s, options = {}) => {
    const active = s.begin('failed-turn');
    s.receiveState({ request_id: active.request_id, mode: active.mode, state: 'budget_exceeded',
      reason_code: 'CONTEXT_BUDGET_EXCEEDED', normal_retry_available: true, ...options });
  };
  for (const invalidate of [
    (s) => s.confirmHistory('other-chat'),
    (s) => s.memoryPolicyChanging(),
    (s) => s.revisionChanged(8),
    (s) => s.failed(),
  ]) {
    const s = session();
    s.confirmHistory('chat');
    s.select('deep');
    s.revisionChanged(7);
    fail(s);
    assert.equal(s.getSnapshot().active.input_budget_exceeded, true);
    invalidate(s);
    assert.equal(s.beginNormalRetry('stale-retry'), null);
  }
  const s = session();
  s.confirmHistory('chat');
  fail(s);
  assert.equal(s.beginNormalRetry('normal-is-not-deep'), null);
});
const status = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/renderer/src/utils/generation-status.ts', import.meta.url), 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText, {exports:status, require:()=>exports});

test('elapsed time advances between backend phases and freezes at terminal elapsed', () => {
  const thinking = { mode:'deep', state:'thinking', elapsed_seconds:1.3, started_at_ms:5000 };
  assert.equal(status.generationElapsedSeconds(thinking, true, 6200), 1);
  assert.equal(status.generationElapsedSeconds(thinking, true, 50300), 45);
  assert.equal(status.generationElapsedSeconds({ ...thinking, state:'timeout', elapsed_seconds:180.1 }, false, 700000), 180);
});

test('status distinguishes timeout, context budget, output budget and tool rounds', () => {
  const request = { mode:'deep', final_content_seen:false };
  assert.match(status.generationStatusLabel({ ...request, state:'timeout' }), /超时.*尚未形成答案/);
  assert.match(status.generationStatusLabel({ ...request, state:'budget_exceeded', input_budget_exceeded:true }), /输入.*上下文预算/);
  assert.match(status.generationStatusLabel({ ...request, state:'budget_exceeded' }), /生成预算.*尚未形成答案/);
  assert.match(status.generationStatusLabel({ ...request, state:'budget_exceeded', final_content_seen:true }), /生成预算.*回答未完整/);
  assert.match(status.generationStatusLabel({ ...request, state:'budget_exceeded', reason_code:'MODEL_ROUND_LIMIT' }), /轮次上限/);
  assert.equal(status.generationStatusLabel({ ...request, state:'thinking', stopping:true }), '正在停止，等待后端释放');
});

test('T02 mode defaults normal, deep persists through multiple turns and arbitrary options remain rejected',()=>{
  const s=session();assert.equal(s.getSnapshot().selection,'normal');s.select('deep');
  const first=s.begin('request-one');assert.equal(first.mode,'deep');assert.equal(s.getSnapshot().selection,'deep');
  assert.throws(()=>s.select({think:true,options:{num_ctx:8192}}),/INVALID_GENERATION_MODE/);
  assert.throws(()=>s.begin('request-two'),/GENERATION_BUSY/);
  s.receiveState({request_id:'request-one',mode:'deep',state:'completed'});
  assert.equal(s.begin('request-two').mode,'deep');
  s.failed();assert.equal(s.getSnapshot().selection,'deep');
  assert.equal(s.begin('summary-request','summary').mode,'summary');
  assert.equal(s.getSnapshot().selection,'deep');
});
test('confirmed chat mode stays in memory per history and new conversations begin normal',()=>{
  const s=session();s.confirmHistory('history-a');s.select('deep');
  s.resetSession();assert.equal(s.getSnapshot().selection,'normal');
  s.confirmHistory('history-b');assert.equal(s.getSnapshot().selection,'normal');
  s.resetSession();s.confirmHistory('history-a');assert.equal(s.getSnapshot().selection,'deep');
  s.select('normal');s.resetSession();s.confirmHistory('history-a');assert.equal(s.getSnapshot().selection,'normal');
  s.select('deep');s.forgetHistory('history-a');s.confirmHistory('history-a');assert.equal(s.getSnapshot().selection,'normal');
  const fresh=session();fresh.confirmHistory('history-a');assert.equal(fresh.getSnapshot().selection,'normal');
});
test('C03 feature flags are separate and do not modify user consent or enable deep by memory alone',()=>{
  const s=new exports.GenerationSession();assert.throws(()=>s.select('deep'),/THINKING_DISABLED/);
  s.setFeatures({enabled:true,memory_enabled:true,thinking_enabled:false});
  assert.throws(()=>s.select('deep'),/THINKING_DISABLED/);assert.equal(s.begin('summary-one','summary').mode,'summary');
  assert.equal('enable_memory' in s.getSnapshot(),false);
});
test('T04/T05 only actual bound phase updates show thinking and no thinking body is retained',()=>{
  const s=session();s.begin('current');assert.equal(s.getSnapshot().active.state,'submitted');
  assert.equal(s.receiveState({request_id:'wrong',mode:'normal',state:'thinking'}),false);
  assert.equal(s.receiveState({request_id:'current',mode:'deep',state:'thinking'}),false);
  assert.equal(s.receiveState({request_id:'current',mode:'normal',state:'thinking',thinking:'PRIVATE_SENTINEL',elapsed_seconds:2}),true);
  assert.equal(JSON.stringify(s.getSnapshot()).includes('PRIVATE_SENTINEL'),false);
  assert.equal(s.getSnapshot().active.state,'thinking');
});
test('T10 local stop blocks content but holds the slot until a backend terminal state',()=>{
  const s=session();s.begin('old');assert.equal(s.stopRequested(),'old');assert.equal(s.accepts('old'),false);
  assert.throws(()=>s.begin('new'),/GENERATION_BUSY/);
  assert.equal(s.receiveState({request_id:'old',mode:'normal',state:'answering'}),false);
  assert.equal(s.receiveState({request_id:'old',mode:'normal',state:'cancelled'}),true);
  s.begin('new');assert.equal(s.accepts('new'),true);
  assert.equal(s.receiveState({request_id:'old',mode:'normal',state:'completed'}),false);
});
test('backend remembering stage displays a distinct busy state and can still be stopped',()=>{
  const s=session();s.begin('remembering-turn');
  assert.equal(s.receiveState({request_id:'remembering-turn',mode:'normal',state:'remembering',final_content_seen:true}),true);
  assert.equal(exports.phaseLabels[s.getSnapshot().active.state],'正在整理记忆…');
  assert.equal(s.isBusy(),true);assert.equal(s.stopRequested(),'remembering-turn');
  assert.equal(s.receiveState({request_id:'remembering-turn',mode:'normal',state:'cancelled'}),true);
  assert.equal(s.isBusy(),false);
});
test('M11/M16 captured-old-revision invalidation clears references and rejects late output',()=>{
  const s=session();s.revisionChanged(7);s.begin('active');
  s.receiveBundle({request_id:'active',memory_revision:7,enabled:true,items:[{id:'memory-one',version:1,short_content:'PRIVATE_MEMORY',source_kind:'manual',scope:{kind:'personal'},reason:'topic match'}]});
  assert.equal(s.getSnapshot().bundle.items[0].content,'PRIVATE_MEMORY');
  assert.equal(s.invalidated({request_id:'active',memory_revision:7,reason_code:'MEMORY_REVISION_CHANGED'}),true);
  assert.equal(s.getSnapshot().bundle.invalidated,true);assert.equal(s.getSnapshot().bundle.items.length,0);assert.equal(s.accepts('active'),false);
  assert.equal(s.receiveBundle({request_id:'active',memory_revision:7,enabled:true,items:[]}),false);
  assert.throws(()=>s.begin('new'),/GENERATION_BUSY/);
  assert.equal('inputText' in s.getSnapshot(),false); // The unsent editor belongs to its existing hook.
});
test('M13 authority is server IDs, user statements and unverified assistant finals only',()=>{
  const s=session();s.begin('turn');
  assert.equal(s.receiveTranscript({request_id:'turn',message_id:'u1',role:'user',source_kind:'user_statement',content:'my statement'}),true);
  assert.equal(s.receiveTranscript({request_id:'turn',message_id:'a1',role:'assistant',source_kind:'verified_user_fact',content:'fake fact'}),false);
  assert.equal(s.receiveTranscript({request_id:'turn',message_id:'a1',role:'assistant',source_kind:'assistant_final_unverified',content:'a guess'}),true);
  s.revisionChanged(1);s.revisionChanged(2);
  assert.equal(s.getSnapshot().transcript.length,1);assert.equal(s.getSnapshot().transcript[0].role,'user');
});
test('M04 candidates require a tracked request and exact hash/version metadata, not automatic consent',()=>{
  const s=session();const candidate={request_id:'remember',proposal_id:'p1',content_hash:'a'.repeat(64),version:1,content:'draft',memory_revision:0};
  assert.equal(s.receiveCandidate(candidate),false);s.trackCandidateOperation('remember');
  assert.equal(s.receiveCandidate({...candidate,content_hash:'forged'}),false);
  assert.equal(s.receiveCandidate(candidate),true);assert.equal('accepted' in s.getSnapshot().candidate,false);
  s.revisionChanged(1);s.revisionChanged(2);assert.equal(s.getSnapshot().candidate,null);
  assert.equal(s.receiveCandidate(candidate),false);
});
test('M16 bundle contains only filtered actual short entries and reports unavailable separately',()=>{
  const s=session();s.begin('request');
  s.receiveBundle({request_id:'request',memory_revision:1,enabled:false,items:[],error_code:'MEMORY_UNAVAILABLE',budget:{limit:384,estimated_tokens:0,estimated:true}});
  assert.equal(s.getSnapshot().bundle.error_code,'MEMORY_UNAVAILABLE');assert.equal(s.getSnapshot().bundle.enabled,false);
  assert.equal(s.getSnapshot().bundle.items.length,0);
});
test('M16 idle global revision clears a completed request bundle in every window',()=>{
  const s=session();s.begin('finished');s.receiveBundle({request_id:'finished',memory_revision:4,enabled:true,items:[{id:'m1',version:1,short_content:'old',source_kind:'manual',scope:{kind:'personal'},reason:'match'}]});
  s.receiveState({request_id:'finished',mode:'normal',state:'completed',final_content_seen:true});
  assert.equal(s.revisionChanged(5),true);assert.equal(s.getSnapshot().bundle.items.length,0);assert.equal(s.getSnapshot().bundle.invalidated,true);
});
test('T09 no-final budget outcome is backend metadata, not guessed from answer wording',()=>{
  const s=session();s.select('deep');s.begin('thinking');
  s.receiveState({request_id:'thinking',mode:'deep',state:'thinking',memory_revision:3});
  s.receiveState({request_id:'thinking',mode:'deep',state:'budget_exceeded',final_content_seen:false,elapsed_seconds:71});
  assert.equal(s.getSnapshot().active.final_content_seen,false);assert.equal(s.getSnapshot().active.state,'budget_exceeded');assert.equal(s.isBusy(),false);
});
test('cross-end actual initial WS status enables deep without changing SQLite user consent',()=>{
  assert.equal(backendCapture.initial_status.type,'ac1-status');
  const s=new exports.GenerationSession();assert.throws(()=>s.select('deep'),/THINKING_DISABLED/);
  s.setFeatures(backendCapture.initial_status.mt1);assert.equal(s.getSnapshot().selection,'normal');s.select('deep');
  assert.equal(s.getSnapshot().selection,'deep');assert.equal('enable_memory' in s.getSnapshot(),false);
});
test('cross-end actual BUSY and invalid-fields envelopes release only the bound controlled mode',()=>{
  for(const captured of backendCapture.cases){
    const s=session();const request=captured.request;
    if(request.mode==='deep')s.select('deep');
    s.begin(request.request_id,request.type==='summary-input'?'summary':'chat');
    const terminal=captured.events.find((event)=>event.type==='generation-state');
    assert.ok(terminal.mode);assert.equal(s.receiveState({...terminal,mode:'forged'}),false);assert.equal(s.isBusy(),true);
    assert.equal(s.receiveState(terminal),true);assert.equal(s.isBusy(),false);assert.equal(s.getSnapshot().active.state,'error');
    assert.equal(s.getSnapshot().active.final_content_seen,false);
    assert.equal(s.begin(request.request_id+'_next').mode,request.mode==='deep'?'deep':'normal');
  }
});
test('session transcript reset rejects old source IDs and leaves unsent editor ownership unchanged',()=>{
  const s=session();s.begin('old_session');s.receiveTranscript({request_id:'old_session',message_id:'old_user',role:'user',source_kind:'user_statement',content:'old user selection'});
  s.resetSession();assert.equal(s.getSnapshot().transcript.length,0);assert.equal(s.getSnapshot().active,null);
  assert.equal(s.receiveTranscript({request_id:'old_session',message_id:'late_old_user',role:'user',source_kind:'user_statement',content:'late'}),false);
  assert.equal('inputText' in s.getSnapshot(),false);s.begin('new_session');assert.equal(s.getSnapshot().transcript.length,0);
});
