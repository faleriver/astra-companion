const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {join}=require('node:path');
const {app,BrowserWindow,ipcMain}=require('electron');
const stage=process.env.ASTRA_QA_STAGE,scratch=process.env.ASTRA_QA_SCRATCH;
const report={revealed:[],materialCalls:[],scope:'Native material-library UI with actual indexed asset reads; isolated fixture Core/WebSocket. File reveal is recorded without launching another application. No backend inference, TTS, ASR or user history.',realBackend:false,realAudio:false,mutedOutput:true,profileIsolated:true,blockedIpc:[],blockedNetwork:[]};
app.setPath('userData',join(scratch,'profile'));
report.picturesPathBeforeFixture=app.getPath('pictures');
// The deliberately empty XDG config has no localized user-dirs.dirs.
// Fix the QA source directory explicitly instead of reading the user's config.
app.setPath('pictures','/home/s/图片');
report.picturesPath=app.getPath('pictures');
for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
const state={projects:[],todos:[],reminders:[],memories:[],memory_proposals:[],approvals:[],study_sessions:[],audit:[],services:[],apps:[],focus:'rest',settings:{voice_enabled:true,enable_memory:false,auto_memory_enabled:false,auto_web_search:false},memory_revision:0,mt1_memory_enabled:false};
const handle=ipcMain.handle.bind(ipcMain);
ipcMain.handle=(channel,handler)=>{
  if(channel==='astra:state')return handle(channel,()=>({ok:true,data:state}));
  if(channel==='astra:backend-status')return handle(channel,()=>({ok:true,data:{ok:true,tts_available:true,asr_available:false,qa_fixture:true}}));
  if(channel==='astra:settings')return handle(channel,(_event,patch)=>{if(typeof patch?.voice_enabled==='boolean')state.settings.voice_enabled=patch.voice_enabled;return{ok:true,data:state};});
  if(channel==='astra:host-cancel')return handle(channel,()=>({ok:true,data:{cancelled:0}}));
  const local=/^astra:(?:pet-|mode$|renderer-ready$|original-dragon-frame$|live2d-frame$|audio-status$|frame-stats$)/.test(channel);
  if(channel.startsWith('astra:material-')) return handle(channel,async(...args)=>{report.materialCalls.push(channel);return handler(...args);});
  if(local)return handle(channel,handler);
  return handle(channel,()=>{report.blockedIpc.push(channel);return{ok:false,error_code:'QA_EXTERNAL_ACTION_DISABLED'};});
};
app.on('web-contents-created',(_event,contents)=>{
  contents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(details,callback)=>{report.blockedNetwork.push(details.url);callback({cancel:true});});
});
BrowserWindow.prototype.show=function(){this.setIgnoreMouseEvents(true);this.setFocusable(false);this.setOpacity(.012);this.webContents.setBackgroundThrottling(false);this.showInactive();};
require('electron').shell.showItemInFolder=path=>report.revealed.push(path);
require(join(stage,'main/index.js'));
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(read,label,limit=15000){const end=Date.now()+limit;do{const result=await read();if(result)return result;await wait(30);}while(Date.now()<end);throw Error('Timed out: '+label);}
app.whenReady().then(async()=>{
 const window=await until(()=>BrowserWindow.getAllWindows()[0],'native window');const contents=window.webContents;contents.setAudioMuted(true);
 const run=s=>contents.executeJavaScript(s);
 const click=async(selector,text)=>{
  const p=await until(()=>run(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(selector)})].find(x=>!${JSON.stringify(text||'')}||x.textContent.trim()===${JSON.stringify(text||'')});if(!b||b.disabled)return null;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return r.width&&r.height?{x:Math.floor((r.left+r.right)/2),y:Math.floor((r.top+r.bottom)/2)}:null;})()`),'button '+(text||selector));
  contents.sendInputEvent({type:'mouseMove',...p});contents.sendInputEvent({type:'mouseDown',...p,button:'left',clickCount:1});await wait(25);contents.sendInputEvent({type:'mouseUp',...p,button:'left',clickCount:1});await wait(80);
 };
 try{
  await until(()=>run(`document.querySelector('.white-dragon-static')?.dataset.ready==='true'`),'character ready');
  await click('button[aria-label="角色小动作"]');await click('[role="menuitem"]','浏览角色素材库');
  await until(()=>run(`document.querySelectorAll('.material-tile').length===24`),'first page');
  await wait(350);report.initial=await run(`({tiles:document.querySelectorAll('.material-tile').length,images:document.querySelectorAll('.material-tile img').length,text:document.querySelector('.material-library').innerText})`);
  assert.equal(report.initial.tiles,24);assert.ok(report.initial.images<=24);assert.match(report.initial.text,/23,137/);
  await fs.writeFile(join(scratch,'library-first-page.png'),(await contents.capturePage(undefined,{stayHidden:true})).toPNG());
  const search=async text=>{await click('input[aria-label="搜索素材"]');contents.sendInputEvent({type:'keyDown',keyCode:'A',modifiers:['control']});contents.sendInputEvent({type:'keyUp',keyCode:'A',modifiers:['control']});await contents.insertText(text);await wait(400);await until(()=>run(`document.querySelector('.material-library')?.getAttribute('aria-busy')==='false'`),'search settles');};
  await search('制作中素材');
  report.derivatives=await run(`({tiles:document.querySelectorAll('.material-tile').length,text:document.querySelector('.material-library').innerText})`);
  assert.equal(report.derivatives.tiles,22);
  await fs.writeFile(join(scratch,'derived-candidate-list.png'),(await contents.capturePage(undefined,{stayHidden:true})).toPNG());
  await search('B18 原图与结构研究对照'); await click('.material-tile');
  await until(()=>run(`document.querySelector('.material-preview')?.complete===true`),'candidate preview');
  report.b18=await run(`({text:document.querySelector('.material-detail').innerText,play:document.querySelectorAll('.material-play').length})`);
  assert.equal(report.b18.play,0);assert.match(report.b18.text,/候选/);assert.match(report.b18.text,/不接入桌宠/);
  await fs.writeFile(join(scratch,'B18-candidate-preview.png'),(await contents.capturePage(undefined,{stayHidden:true})).toPNG());
  await click('.material-back'); await search('B28 抱臂接缝与微小离布诊断');await click('.material-tile');
  await until(()=>run(`document.querySelector('.material-preview')?.complete===true`),'B28 preview');
  report.b28=await run(`({text:document.querySelector('.material-detail').innerText,play:document.querySelectorAll('.material-play').length})`);
  assert.equal(report.b28.play,0);assert.match(report.b28.text,/不是完整抱臂动画/);
  await fs.writeFile(join(scratch,'B28-contact-preview.png'),(await contents.capturePage(undefined,{stayHidden:true})).toPNG());
  await click('.material-back');await search('B10 可编辑结构研究 · PSD');await click('.material-tile');
  report.psd=await run(`document.querySelector('.material-detail').innerText`);
  await click('.material-actions button','定位原文件');
  assert.ok(report.revealed[0].endsWith('/derived-review-20261114-v1/B10-independent-structure-v1.psd'));
  // The native main process verifies actual catalog boundaries as well as the unit fixtures.
  report.forged=await run(`window.astra.materialPreview({id:'/etc/passwd'})`);assert.equal(report.forged.ok,false);
  report.errors=await run('window.__voiceQA.errors');report.runtimeErrors=report.errors.filter(e=>e!=='ResizeObserver loop completed with undelivered notifications.');assert.deepEqual(report.runtimeErrors,[]);assert.deepEqual(report.blockedNetwork,[]);
  report.ok=true;
 }catch(error){report.ok=false;report.error=String(error.stack||error);try{report.last=await run('document.body.innerText');}catch{}}
 finally{try{await run('window.__voiceQA?.finish()');await fs.writeFile(join(scratch,'final-window.png'),(await contents.capturePage(undefined,{stayHidden:true})).toPNG());}catch{}await fs.writeFile(join(scratch,'result.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({ok:report.ok,error:report.error,materialCalls:report.materialCalls.length}));app.exit(report.ok?0:1);}
}).catch(error=>{console.error(error);app.exit(1)});
