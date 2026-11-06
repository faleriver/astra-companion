/** Offline visual fixture, not a desktop recording.
 * Run from any directory with node tests/desktop_roaming_preview.mjs.
 * Uses only production artwork/motion and the actual main-process travel curve.
 * No app credentials, chat contents, microphone or desktop capture are accessed.
 */
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import ts from '../apps/desktop/node_modules/typescript/lib/typescript.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const desktop = join(root, 'apps/desktop');
const output = join(root, 'docs/desktop-roaming-20261106');
const scratch = await mkdtemp(join(root, '.runtime/roam-preview-'));
const frameDir = join(scratch, 'frames');
await mkdir(output, { recursive: true });
await mkdir(frameDir);
const hashes = {};
const modules = new Map();
for (const name of ['white-dragon-rig', 'white-dragon-renderer', 'white-dragon-choreography', 'white-dragon-choreography-manifest', 'white-dragon-turn-mesh', 'white-dragon-articulation', 'white-dragon-gait', 'white-dragon-arm-poses']) {
  const source = await readFile(join(desktop, 'src/renderer/src/utils', name + '.ts'), 'utf8');
  hashes[name] = createHash('sha256').update(source).digest('hex');
  modules.set('/' + name, ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText);
}
const main = await readFile(join(desktop, 'src/main/index.ts'), 'utf8');
hashes['main/index.ts'] = createHash('sha256').update(main).digest('hex');
const travelFunction = main.slice(main.indexOf('function roamProgress('), main.indexOf('function stepRoam('));
if (!travelFunction.startsWith('function roamProgress(')) throw Error('Production travel function not found');
const curve = ts.transpileModule(travelFunction, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const durationExpression = main.match(/const durationMs = (Math\.round\(distancePx[^;]+);/)?.[1];
if (!durationExpression) throw Error('Production travel duration not found');
const image = await readFile(join(desktop, 'src/renderer/public/characters/white-dragon.png'));
hashes['white-dragon.png'] = createHash('sha256').update(image).digest('hex');
for (const name of ['turn-front', 'turn-back', 'fold-layers', 'walk-left', 'walk-layers']) {
  hashes[name + '.png'] = createHash('sha256').update(await readFile(join(desktop, 'src/renderer/public/characters/white-dragon-v2', name + '.png'))).digest('hex');
}
hashes['articulated-arms.png'] = createHash('sha256').update(await readFile(join(desktop, 'src/renderer/public/characters/white-dragon-v3/articulated-arms.png'))).digest('hex');
const html = `<!doctype html><meta charset="utf-8"><title>Astra isolated roaming preview</title>
<script type="module">
import * as rig from '/white-dragon-rig';
import * as render from '/white-dragon-renderer';
import {preloadDragonChoreography,createDragonChoreography} from '/white-dragon-choreography';
import {whiteDragonChoreographyManifest as manifest} from '/white-dragon-choreography-manifest';
${curve}
const width=1280,height=720,petWidth=360,petHeight=520,margin=16;
const originX=width-petWidth-margin,targetX=margin,petY=height-petHeight-margin;
const distancePx=originX-targetX,durationMs=${durationExpression},rampMs=Math.min(700,durationMs/3);
const walkDuration=durationMs/1000;
const base=document.createElement('canvas'),overlay=document.createElement('canvas');
base.width=overlay.width=720;base.height=overlay.height=1040;
const source=new Image();source.src='/art';await source.decode();
const artwork=render.prepareDragonArtwork(source),mesh=rig.createDragonMesh();
const renderer=render.createDragonRenderer(base,artwork,mesh);
const assets=await preloadDragonChoreography(manifest),player=createDragonChoreography(overlay,assets);
const layout=rig.fitDragon(petWidth,petHeight,artwork.width,artwork.height,true);
const scene=document.createElement('canvas');scene.width=width;scene.height=height;
const ctx=scene.getContext('2d');
const neutral={angleX:0,angleY:0,angleZ:0,bodyX:0,eyeX:0,eyeY:0,breath:0};
let cursor=0,currentX=originX;
const sequence=[];
for(const [action,seconds,direction] of [['idle',.6],['walk',walkDuration,'left'],['idle',.3],['turn',manifest.turn.seconds],['idle',.3],['armsfold',manifest.armsfold.seconds],['idle',.3],['walk',walkDuration,'right'],['idle',.3],['bow',3.3],['idle',.3],['shy',2.6],['idle',.6]]){
 const endX=action==='walk'?(direction==='left'?targetX:originX):currentX;
 sequence.push({action,direction,start:cursor,end:cursor+seconds,startX:currentX,endX});cursor+=seconds;currentX=endX;
}
const labels={idle:'轻轻陪在你身边',walk:'走向桌面另一边',turn:'转身 · 回眸',armsfold:'轻抬手臂 · 优雅抱臂',bow:'轻轻欠身',shy:'害羞 · 温柔回应'};
function character(action,age,t,direction='left'){
 let cue=null;
 if(action==='walk'){
  player.play('walk',0);player.draw({now:age,viewWidth:petWidth,viewHeight:petHeight,layout,
   walk:{elapsed:age,duration:walkDuration,direction,distance:distancePx}});return overlay;
 }
 if(action==='turn'||action==='armsfold'){
  player.play(action,0);player.draw({now:age,viewWidth:petWidth,viewHeight:petHeight,layout});return overlay;
 }
 if(action==='bow')cue={gesture:'bow',emotion:'warm'};
 if(action==='shy')cue={emotion:'shy'};
 const effect=cue?rig.sampleDragonEffect(cue,age,1):null;
 rig.poseDragon(mesh,neutral,t,1,effect);
 const blink=rig.dragonBlink(t),rightBlink=rig.dragonBlink(t-.011);
 renderer.draw({layout,viewWidth:petWidth,viewHeight:petHeight,eyeX:effect?.eyeX??0,eyeY:effect?.eyeY??0,
  leftBlink:blink+(1-blink)*(effect?.leftLid??0),rightBlink:rightBlink+(1-rightBlink)*(effect?.rightLid??0),blush:effect?.blush??0,mouth:0});
 return base;
}
function background(){
 const gradient=ctx.createLinearGradient(0,0,width,height);gradient.addColorStop(0,'#192331');gradient.addColorStop(.6,'#1c2233');gradient.addColorStop(1,'#30283d');ctx.fillStyle=gradient;ctx.fillRect(0,0,width,height);
 ctx.strokeStyle='#ffffff0b';ctx.lineWidth=1;
 for(let x=40;x<width;x+=80){ctx.beginPath();ctx.moveTo(x,115);ctx.lineTo(x,height-58);ctx.stroke();}
 for(let y=155;y<height-55;y+=80){ctx.beginPath();ctx.moveTo(40,y);ctx.lineTo(width-40,y);ctx.stroke();}
 ctx.fillStyle='#f4f1fc';ctx.font='500 28px sans-serif';ctx.fillText('Astra · 桌面漫步',42,54);
 ctx.fillStyle='#aab4c9';ctx.font='15px sans-serif';ctx.fillText('隔离演示 · 实际动作代码与原生移动曲线 · 1280 × 720 工作区',44,85);
 ctx.strokeStyle='#9c8bb42d';ctx.setLineDash([4,8]);ctx.beginPath();ctx.moveTo(40,petY+layout.top+layout.height+10);ctx.lineTo(width-40,petY+layout.top+layout.height+10);ctx.stroke();ctx.setLineDash([]);
 ctx.fillStyle='#aab4c9';ctx.font='13px sans-serif';ctx.fillText('示意桌面，不包含真实屏幕、聊天或私人内容',42,height-25);
}
window.qa={
 duration:cursor,sequence,walkDuration,distancePx,originX,targetX,durationMs,
 frame(t){
  const state=sequence.find(s=>t>=s.start&&t<s.end)||sequence.at(-1),age=t-state.start;
  let x=state.startX;
  if(state.action==='walk')x=Math.round(state.startX+(state.endX-state.startX)*roamProgress(age*1000,durationMs,rampMs));
  const draw=character(state.action,age,t,state.direction);
  background();
  ctx.drawImage(draw,x,petY,petWidth,petHeight);
  ctx.fillStyle='#e1d6f7';ctx.font='500 18px sans-serif';ctx.fillText(labels[state.action],width-280,53);
  ctx.fillStyle='#aab4c9';ctx.font='13px monospace';ctx.fillText(t.toFixed(1)+' s / '+cursor.toFixed(1)+' s',width-280,80);
  ctx.fillStyle='#fff';ctx.globalAlpha=.12;ctx.fillRect(42,104,width-84,2);ctx.globalAlpha=.75;ctx.fillStyle='#b5a2dc';ctx.fillRect(42,104,(width-84)*t/cursor,2);ctx.globalAlpha=1;
  return scene.toDataURL();
 },
 sheet(){
  const at=(action,fraction,direction)=>{const s=sequence.find(s=>s.action===action&&(!direction||s.direction===direction));return s.start+(s.end-s.start)*fraction;};
  const times=[.4,at('walk',.28,'left'),at('walk',.72,'left'),at('turn',.24),at('armsfold',.3),at('armsfold',.58),at('walk',.5,'right'),at('bow',.45),at('shy',.48)];
  const sheet=document.createElement('canvas');sheet.width=1920;sheet.height=1080;const c=sheet.getContext('2d');
  for(const [i,t] of times.entries()){this.frame(t);c.drawImage(scene,(i%3)*640,Math.floor(i/3)*360,640,360);}
  return sheet.toDataURL();
 },
 detailSheet(action){
  const end=action==='walk'?walkDuration:manifest[action].seconds;
  const times=action==='walk'?[.15,.65,1.2,1.7,2.25,end-.15]:[.02,.16,.30,.44,.68,.94].map(t=>t*end);
  const sheet=document.createElement('canvas');sheet.width=2160;sheet.height=1128;const c=sheet.getContext('2d');
  for(let row=0;row<2;row++){
   c.fillStyle=row?'#e8e8e8':'#202738';c.fillRect(0,row*564,2160,564);
   for(const [column,age] of times.entries()){
    const draw=character(action,age,age,row&&action==='walk'?'right':'left');
    c.drawImage(draw,column*360,row*564+44,360,520);
    c.fillStyle=row?'#202738':'#dde4f6';c.font='17px sans-serif';c.fillText(action+' / '+age.toFixed(2)+'s'+(action==='walk'?(row?' right':' left'):''),column*360+16,row*564+27);
   }
  }
  return sheet.toDataURL();
 },
 metadata(){return {width,height,petWidth,petHeight,sequence,duration:cursor,walkDuration,distancePx,originX,targetX,durationMs,
  source:'Production rig/renderer/choreography, mesh deformation, articulated limbs and planted gait + extracted main-process travel curve on a synthetic desktop. This does not verify native movement or capture the user desktop.'};}
};window.ready=true;
</script>`;
const server=createServer(async(req,res)=>{
 try{
  if(req.url==='/')return res.writeHead(200,{'content-type':'text/html'}).end(html);
  if(req.url==='/art')return res.writeHead(200,{'content-type':'image/png'}).end(image);
  if(modules.has(req.url))return res.writeHead(200,{'content-type':'text/javascript'}).end(modules.get(req.url));
  if(/^\/characters\/white-dragon-v[23]\/[a-z-]+\.png$/.test(req.url))return res.writeHead(200,{'content-type':'image/png'}).end(await readFile(join(desktop,'src/renderer/public',req.url)));
  res.writeHead(404).end();
 }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const profile=await mkdtemp(join(tmpdir(),'astra-roam-preview-'));
const runner=join(profile,'main.cjs');
await writeFile(runner,`const {app,BrowserWindow}=require('electron');const fs=require('node:fs/promises');
app.setPath('userData',${JSON.stringify(profile)});
app.whenReady().then(async()=>{try{
 const w=new BrowserWindow({show:false,width:1280,height:720,webPreferences:{backgroundThrottling:false}});
 await w.loadURL(${JSON.stringify('http://127.0.0.1:'+server.address().port+'/')});
 for(let i=0;i<300;i++){if(await w.webContents.executeJavaScript('Boolean(window.ready)'))break;await new Promise(r=>setTimeout(r,50));}
 const metadata=await w.webContents.executeJavaScript('qa.metadata()');metadata.sourceHashes=${JSON.stringify(hashes)};metadata.fps=30;
 await fs.writeFile(${JSON.stringify(join(output,'preview-metadata.json'))},JSON.stringify(metadata,null,2));
 const sheet=await w.webContents.executeJavaScript('qa.sheet()');await fs.writeFile(${JSON.stringify(join(output,'preview-contact-sheet.png'))},Buffer.from(sheet.split(',')[1],'base64'));
 for(const action of ['walk','turn','armsfold']){
  const detail=await w.webContents.executeJavaScript('qa.detailSheet('+JSON.stringify(action)+')');
  await fs.writeFile(${JSON.stringify(output)}+'/detail-'+action+'-frames.png',Buffer.from(detail.split(',')[1],'base64'));
 }
 for(let i=0;i<Math.ceil(metadata.duration*30);i++){
  const data=await w.webContents.executeJavaScript('qa.frame('+(i/30)+')');
  await fs.writeFile(${JSON.stringify(frameDir)}+'/frame-'+String(i).padStart(4,'0')+'.png',Buffer.from(data.split(',')[1],'base64'));
  if(i%150===0)console.log('Rendered '+i+' frames');
 }
 w.destroy();app.quit();
}catch(e){console.error(e);app.exit(1);}});`);
const child=spawn('/usr/bin/aa-exec',['-p','unconfined','--',join(desktop,'node_modules/electron/dist/electron'),'--no-sandbox','--user-data-dir='+profile,'--ozone-platform=x11',runner],{stdio:['ignore','pipe','pipe']});
let stderr='';child.stdout.on('data',data=>process.stdout.write(data));child.stderr.on('data',data=>stderr+=data);
const deadline=setTimeout(()=>child.kill('SIGTERM'),300000);
const code=await new Promise(r=>child.once('close',r));clearTimeout(deadline);server.close();await rm(profile,{recursive:true,force:true});
if(code!==0){console.error(stderr.slice(-3000));throw Error('Preview render failed');}
execFileSync('ffmpeg',['-v','error','-y','-framerate','30','-i',join(frameDir,'frame-%04d.png'),'-c:v','libx264','-preset','fast','-crf','19','-pix_fmt','yuv420p','-movflags','+faststart',join(output,'astra-desktop-roaming-preview.mp4')]);
await rm(scratch,{recursive:true,force:true});
console.log(JSON.stringify({output,video:'astra-desktop-roaming-preview.mp4',sheet:'preview-contact-sheet.png'}));
