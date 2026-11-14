const {app,BrowserWindow,session}=require('electron');
const path=require('node:path');
const fs=require('node:fs/promises');
const {fileURLToPath}=require('node:url');
const root=__dirname, dist=path.join(root,'dist');
const qaIndex=process.argv.indexOf('--qa-dir');
const qaDir=qaIndex>=0?path.resolve(process.argv[qaIndex+1]):null;
app.setName('Astra 3D Independent Lab');
app.setPath('userData',path.join(root,'.profile',`session-${process.pid}`));
let win;
app.whenReady().then(async()=>{
  const isolated=session.fromPartition(`astra-vrm-lab-${process.pid}`);
  isolated.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false));
  isolated.setPermissionCheckHandler(()=>false);
  isolated.webRequest.onBeforeRequest((details,cb)=>{
    let allowed=false;
    try { if(details.url.startsWith('file:')) { const p=fileURLToPath(details.url); allowed=p===dist || p.startsWith(dist+path.sep); } else allowed=details.url.startsWith('blob:'); } catch {}
    cb({cancel:!allowed});
  });
  win=new BrowserWindow({width:1240,height:860,minWidth:900,minHeight:650,show:!qaDir,title:'Astra · 独立 3D 预览',backgroundColor:'#141721',webPreferences:{session:isolated,nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,devTools:true}});
  win.removeMenu();
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',(event)=>event.preventDefault());
  win.webContents.on('will-attach-webview',event=>event.preventDefault());
  await win.loadFile(path.join(dist,'index.html'));
  if(qaDir){
    await fs.mkdir(qaDir,{recursive:true});
    // Only this isolated window is captured; never the user's desktop/chat.
    await new Promise(resolve=>setTimeout(resolve,1200));
    const status=await win.webContents.executeJavaScript('window.astraLabStatus');
    await fs.writeFile(path.join(qaDir,'native-status.json'),JSON.stringify({status,gpu:app.getGPUFeatureStatus(),mainSecurity:{isolatedSession:true,nodeIntegration:false,contextIsolation:true,sandbox:true,networkBlocked:true,mainAppIPC:false}},null,2));
    const shot=await win.capturePage();await fs.writeFile(path.join(qaDir,'native-empty-state.png'),shot.toPNG());
    await win.webContents.executeJavaScript(`(()=>{const input=document.getElementById('model-file'),dt=new DataTransfer();dt.items.add(new File([new Uint8Array([1,2,3])],'invalid.vrm'));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await new Promise(resolve=>setTimeout(resolve,150));
    const invalid=await win.webContents.executeJavaScript(`({status:window.astraLabStatus,error:document.getElementById('error').textContent,controlsDisabled:document.getElementById('controls').disabled,nodeAvailable:typeof require!=='undefined'})`);
    await fs.writeFile(path.join(qaDir,'native-invalid-input.json'),JSON.stringify(invalid,null,2));
    app.quit();
  }
});
app.on('window-all-closed',()=>app.quit());
