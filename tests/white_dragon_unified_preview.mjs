/** Isolated artwork fixture. Never attaches to the production app or its data.
 * --prepare: compile/inspect sources only (no Electron, no GPU).
 * --render: explicitly run one bounded, serialized graphics preview.
 * --dme-baseline: capture the existing Detailed appendage cues at pet size.
 */
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, relative, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import ts from '../apps/desktop/node_modules/typescript/lib/typescript.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const desktop = join(root, 'apps/desktop');
const sourceRoot = join(desktop, 'src/renderer/src');
const publicRoot = join(desktop, 'src/renderer/public');
const dragonBaseline = process.argv.includes('--dme-baseline');
const output = join(root, dragonBaseline ? 'docs/dragon-motion-phase0' : 'docs/white-dragon-unified-20261106');
const runtime = join(root, '.runtime');
const lock = join(runtime, 'astra-visual-qa.lock');
const staticMode = process.argv.includes('--static');
const software = dragonBaseline || process.argv.includes('--software');
const renderRequested = process.argv.includes('--render') || staticMode || dragonBaseline;
if (process.argv.some(arg => arg.startsWith('--') && !['--render', '--prepare', '--static', '--software', '--dme-baseline'].includes(arg))) throw Error('Use --prepare, --render, --static or --dme-baseline, optionally --software');
if (process.argv.includes('--prepare') && renderRequested) throw Error('Choose one mode');
if (dragonBaseline && (staticMode || process.argv.includes('--render'))) throw Error('Choose one render preset');
const { width, height } = dragonBaseline ? { width: 360, height: 520 } : { width: 960, height: 720 };
const fps = dragonBaseline ? 60 : 30, duration = dragonBaseline ? 3 : 24;
const modules = new Map(), hashes = {};
const digest = buffer => createHash('sha256').update(buffer).digest('hex');
hashes['tests/white_dragon_unified_preview.mjs'] = digest(await readFile(fileURLToPath(import.meta.url)));
if (dragonBaseline) {
  const main = await readFile(join(desktop, 'src/main/index.ts'), 'utf8');
  hashes['apps/desktop/src/main/index.ts'] = digest(main);
  const petSize = main.match(/\bconst petWindowSize\s*=\s*\{\s*width:\s*(\d+),\s*height:\s*(\d+)\s*\}/);
  if (!petSize || Number(petSize[1]) !== width || Number(petSize[2]) !== height) throw Error('Update baseline to match the pet window');
}

async function resolveModule(parent, id) {
  const base = id.startsWith('@/') ? join(sourceRoot, id.slice(2))
    : id.startsWith('.') ? resolve(dirname(parent), id) : null;
  if (!base || !base.startsWith(sourceRoot + '/')) throw Error(`Unsupported preview module import: ${id}`);
  for (const candidate of [base, base + '.ts', base + '.tsx', join(base, 'index.ts')]) {
    if (await stat(candidate).then(info => info.isFile()).catch(() => false)) return candidate;
  }
  throw Error(`Missing preview dependency: ${base}`);
}

async function collectModule(file) {
  const route = '/modules/' + relative(sourceRoot, file);
  if (modules.has(route)) return route;
  const source = await readFile(file, 'utf8');
  hashes[relative(root, file)] = digest(source);
  modules.set(route, '');
  let code = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
    reportDiagnostics: true,
  }).outputText;
  const imports = [...code.matchAll(/\b(?:from\s*|import\s*)(['"])([^'"\n]+)\1/g)];
  for (const match of imports) {
    const dependency = await resolveModule(file, match[2]);
    const dependencyRoute = await collectModule(dependency);
    code = code.replace(match[0], match[0].replace(match[2], dependencyRoute));
  }
  modules.set(route, code);
  return route;
}

const puppetEntry = await collectModule(join(sourceRoot, 'utils/white-dragon-puppet.ts'));
const motionEntry = await collectModule(join(sourceRoot, 'utils/white-dragon-puppet-motion.ts'));
const rendererEntry = await collectModule(join(sourceRoot, 'utils/white-dragon-puppet-renderer.ts'));
const rigEntry = await collectModule(join(sourceRoot, 'utils/white-dragon-rig.ts'));
const sceneSource = `
import {preloadWhiteDragonPuppetAssets,sampleWhiteDragonPuppetPlacements,whiteDragonPuppetRestPose} from ${JSON.stringify(puppetEntry)};
import { createDragonPuppetMotion, whiteDragonPuppetRest } from ${JSON.stringify(motionEntry)};
import { createWhiteDragonPuppetRenderer } from ${JSON.stringify(rendererEntry)};
import { dragonBlink, fitDragon } from ${JSON.stringify(rigEntry)};
const width=${width},height=${height},fps=${fps},duration=${duration};
const dragonBaseline=${dragonBaseline},stageScale=dragonBaseline?2:1;
const scene=document.createElement('canvas');scene.width=width*stageScale;scene.height=height*stageScale;
scene.style.width=width+'px';scene.style.height=height+'px';document.body.append(scene);
const ctx=scene.getContext('2d',{willReadFrequently:true});
ctx.scale(stageScale,stageScale);
const character=document.createElement('canvas');character.width=440;character.height=620;
const staticMode=${JSON.stringify(staticMode)},software=${JSON.stringify(software)};
const motion=staticMode?null:createDragonPuppetMotion();
const sourceWidth=903,sourceHeight=1379;
const frame=dragonBaseline?{width,height,layout:fitDragon(width,height,sourceWidth,sourceHeight,true),deviceScale:2}
  :{width:440,height:620,layout:{left:40,top:10,width:360,height:1379*360/903},deviceScale:1.5};
const scale=frame.layout.width/sourceWidth;
const routeStart=205,routeEnd=15,routeDistance=routeStart-routeEnd;
const sequence=dragonBaseline?[
 {action:'idle',start:0,end:.5},
 {action:'flutter',start:.5,end:1.5,cue:{gesture:'flutter',emotion:'happy'}},
 {action:'delight',start:1.5,end:2.25,cue:{gesture:'delight',emotion:'happy'}},
 {action:'release',start:2.25,end:3},
]:[
 {action:'idle',start:0,end:2},
 {action:'greet',start:2,end:5,cue:{gesture:'wave',emotion:'warm'}},
 {action:'walk',start:5,end:12},
 {action:'stop',start:12,end:14},
 {action:'shy',start:14,end:17.5,cue:{gesture:'bashful',emotion:'shy'}},
 {action:'fold',start:17.5,end:21.5,cue:{choreography:'armsfold'}},
 {action:'idle',start:21.5,end:24},
];
const labels={idle:'安静陪伴',greet:'轻轻招呼',walk:'迈步向左',stop:'停步收势',shy:'害羞回应',fold:'抬臂 · 抱臂',
 flutter:'现有 flutter + happy',delight:'现有 delight + happy',release:'移除提示 · 弹簧收势'};
const assets=await preloadWhiteDragonPuppetAssets();
const renderer=createWhiteDragonPuppetRenderer(character,assets.parts,{onContextLost:()=>{window.qaFailure='WEBGL_CONTEXT_LOST'}});
const gl=character.getContext('webgl2');
const debug=gl.getExtension('WEBGL_debug_renderer_info');
const glRenderer=gl.getParameter(debug?debug.UNMASKED_RENDERER_WEBGL:gl.RENDERER);
if(software&&!/SwiftShader/i.test(glRenderer))throw Error('Software-only preview refused renderer: '+glRenderer);
let previousFrame=-1;
function background(t,state){
 const bg=ctx.createLinearGradient(0,0,width,height);bg.addColorStop(0,'#172131');bg.addColorStop(1,'#302840');ctx.fillStyle=bg;ctx.fillRect(0,0,width,height);
 if(dragonBaseline){
  ctx.fillStyle='#dcd6ee';ctx.font='13px sans-serif';ctx.fillText('DME Phase 0 · '+labels[state.action],16,20);
  ctx.fillStyle='#9eaac3';ctx.font='12px sans-serif';ctx.fillText('Detailed 原有动作 · '+t.toFixed(2)+' s',16,height-17);
  return;
 }
 ctx.fillStyle='#f1edf9';ctx.font='500 25px sans-serif';ctx.fillText('Astra · 同一形象，连续动作',30,42);
 ctx.fillStyle='#adb6cd';ctx.font='13px sans-serif';ctx.fillText('统一分层骨骼 · 全身与上半身同步 · 隔离预览，不是桌面录像',31,69);
 ctx.fillStyle='#bba9de';ctx.font='500 16px sans-serif';ctx.fillText(labels[state.action],width-185,43);
 ctx.strokeStyle='#a797c044';ctx.beginPath();ctx.moveTo(625,94);ctx.lineTo(625,675);ctx.stroke();
 const ground=100+frame.layout.top+whiteDragonPuppetRest.groundY*scale+2;
 ctx.strokeStyle='#a797c033';ctx.setLineDash([4,8]);ctx.beginPath();ctx.moveTo(25,ground);ctx.lineTo(604,ground);ctx.stroke();ctx.setLineDash([]);
 ctx.fillStyle='#9eaac3';ctx.font='12px sans-serif';ctx.fillText('同一套身体、脸部与服装；没有切换整个人物图',30,701);
 ctx.textAlign='right';ctx.fillText(t.toFixed(2)+' / '+duration.toFixed(0)+' s',930,701);ctx.textAlign='left';
 ctx.fillStyle='#ffffff16';ctx.fillRect(30,85,900,2);ctx.fillStyle='#bba9de';ctx.fillRect(30,85,900*t/duration,2);
}
window.qa={
 sequence,duration,
 frame(index){
  if(index!==previousFrame+1)throw Error('Preview must advance one frame at a time');
  const t=index/fps,state=sequence.find(s=>t>=s.start&&t<s.end)||sequence.at(-1),age=t-state.start;
  const walk=state.action==='walk'?{elapsed:age,duration:7,distance:routeDistance/scale,direction:-1}:undefined;
  const pose=staticMode?{...whiteDragonPuppetRestPose(),face:{gazeX:0,gazeY:0,leftLid:0,rightLid:0,mouth:0,blush:0},travel:{distance:0}}
    :motion.sample({elapsed:t,dt:1/fps,cue:state.cue,cueAge:age,walk,mouth:0});
  const placements=sampleWhiteDragonPuppetPlacements(assets,pose);
  const blink=staticMode?0:dragonBlink(t),rightBlink=staticMode?0:dragonBlink(t-.011);
  renderer.draw(placements,{...frame,face:{eyeX:pose.face.gazeX,eyeY:pose.face.gazeY,
    leftBlink:blink+(1-blink)*pose.face.leftLid,rightBlink:rightBlink+(1-rightBlink)*pose.face.rightLid,
    mouth:pose.face.mouth,blush:pose.face.blush}});
  if(renderer.lost)throw Error('Unified renderer reports lost graphics context');
  const x=dragonBaseline?frame.layout.left:t<5?routeStart:t>=12?routeEnd:routeStart-pose.travel.distance*scale;
  background(t,state);
  if(dragonBaseline){ctx.drawImage(character,0,0,width,height);}
  else{
  ctx.drawImage(character,x-frame.layout.left,100,440,620);
  // A crop of the same rendered buffer, not a second renderer or pose sample.
  ctx.save();ctx.beginPath();ctx.rect(644,109,292,552);ctx.clip();
  const backingX=character.width/frame.width,backingY=character.height/frame.height;
  ctx.drawImage(character,105*backingX,10*backingY,255*backingX,435*backingY,646,113,288,491);
  ctx.restore();ctx.fillStyle='#adb6cd';ctx.font='12px sans-serif';ctx.fillText('同帧近景：肩肘、头发与神态',647,645);
  }
  previousFrame=index;
  return {image:scene.toDataURL('image/png'),state:{index,t,action:state.action,age,x,bones:Object.keys(pose.bones).length,placements:placements.length}};
 },
 staticHeads(){
  const sheet=document.createElement('canvas');sheet.width=960;sheet.height=390;const c=sheet.getContext('2d',{willReadFrequently:true});
  c.fillStyle='#202738';c.fillRect(0,0,960,390);c.fillStyle='#e6e2f3';c.font='17px sans-serif';c.fillText('原图脸部 · 像素保留',20,30);c.fillText('组合后 · 仅颈缘羽化，脸部原图',500,30);
  c.drawImage(assets.parts.find(p=>p.face).source,235,0,400,288,20,40,440,317);
  const backingX=character.width/frame.width,backingY=character.height/frame.height;
  c.drawImage(character,(frame.layout.left+235*scale)*backingX,frame.layout.top*backingY,400*scale*backingX,288*scale*backingY,500,40,440,317);
  return sheet.toDataURL('image/png');
 },
 metadata(){return {width,height,fps,duration,frameCount:staticMode?1:duration*fps,staticMode,software,glRenderer,deviceScale:frame.deviceScale,sequence,
  ...(dragonBaseline?{preset:'dme-baseline',backing:[scene.width,scene.height],video30:'Every other frame from the 60 Hz capture'}:{routeDistance,canonicalRouteDistance:routeDistance/scale}),
  parts:assets.parts.length,source:'Production unified puppet on a synthetic stage; no desktop or user content captured.'};},
 dispose(){renderer.dispose();assets.dispose?.();}
};window.ready=true;
`;

await mkdir(output, { recursive: true });
await writeFile(join(output, 'preview-source-manifest.json'), JSON.stringify({ preparedAt: new Date().toISOString(), hashes, rendered: false }, null, 2));
if (!renderRequested) {
  console.log(JSON.stringify({ mode: 'prepare', modules: modules.size, output, gpuStarted: false }));
  process.exit(0);
}

await mkdir(runtime, { recursive: true });
try { await mkdir(lock); }
catch (error) {
  if (error.code === 'EEXIST') throw Error(`Another visual QA owns ${lock}; do not run previews in parallel.`);
  throw error;
}
await writeFile(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, task: 'white-dragon-unified-preview', startedAt: new Date().toISOString() }, null, 2));
let child, childClosed, server, scratch, profile, completed = false;
let stderr = '', stdout = '';
const killChild = (signal = 'SIGTERM') => {
  if (child?.pid && child.exitCode === null) {
    try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
};
process.once('SIGINT', () => killChild());
process.once('SIGTERM', () => killChild());
try {
  scratch = await mkdtemp(join(runtime, 'unified-preview-'));
  const frameDir = join(scratch, 'frames');await mkdir(frameDir);
  profile = await mkdtemp(join(tmpdir(), 'astra-unified-preview-'));
  const html = `<!doctype html><meta charset="utf-8"><title>Astra isolated unified preview</title><style>html,body{margin:0;overflow:hidden;background:#172131}</style><script>
  window.qaFailure=null;
  window.addEventListener('error',e=>{window.qaFailure=String(e.error||e.message)});
  window.addEventListener('unhandledrejection',e=>{window.qaFailure=String(e.reason)});
  document.addEventListener('webglcontextlost',e=>{e.preventDefault();window.qaFailure='WEBGL_CONTEXT_LOST'},true);
  </script><script type="module" src="/scene"></script>`;
  server = createServer(async (req, res) => {
    try {
      if (req.url === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(html);
      if (req.url === '/scene') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(sceneSource);
      if (req.url === '/source-manifest') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(hashes));
      if (modules.has(req.url)) return res.writeHead(200, { 'content-type': 'text/javascript' }).end(modules.get(req.url));
      if (/^\/characters\/white-dragon(?:\.png|-v\d+\/[a-z0-9_-]+\.(?:png|webp))$/.test(req.url)) {
        const file = join(publicRoot, req.url);
        const data = await readFile(file);hashes[relative(root, file)] = digest(data);
        return res.writeHead(200, { 'content-type': extname(file) === '.webp' ? 'image/webp' : 'image/png' }).end(data);
      }
      res.writeHead(404).end();
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const runner = join(profile, 'main.cjs');
  await writeFile(runner, `const {app,BrowserWindow}=require('electron');const fs=require('node:fs/promises');
  app.setPath('userData',${JSON.stringify(profile)});
  let closing=false;
  const fail=e=>{if(closing)return;closing=true;console.error(String(e?.stack||e));app.exit(1)};
  app.on('child-process-gone',(_e,d)=>{if(d.type==='GPU'&&!['clean-exit','killed'].includes(d.reason))fail(new Error('GPU process gone: '+JSON.stringify(d)))});
  app.whenReady().then(async()=>{try{
    const w=new BrowserWindow({show:false,width:${width},height:${height},webPreferences:{backgroundThrottling:false}});
    w.webContents.on('render-process-gone',(_e,d)=>fail(new Error('Renderer gone: '+JSON.stringify(d))));
    w.webContents.on('console-message',(_e,...args)=>console.log('PAGE',...args.map(v=>typeof v==='object'?JSON.stringify(v):v)));
    await w.loadURL(${JSON.stringify('http://127.0.0.1:' + server.address().port + '/')});
    let ready=false;
    for(let i=0;i<600;i++){const state=await w.webContents.executeJavaScript('({ready:Boolean(window.ready),failure:window.qaFailure})');if(state.failure)throw Error(state.failure);if(state.ready){ready=true;break}await new Promise(r=>setTimeout(r,50))}
    if(!ready)throw Error('Scene readiness timed out');
    const meta=await w.webContents.executeJavaScript('qa.metadata()');
    const states=[];
    for(let i=0;i<meta.frameCount;i++){
      const failure=await w.webContents.executeJavaScript('window.qaFailure');if(failure)throw Error(failure);
      const frame=await w.webContents.executeJavaScript('qa.frame('+i+')');
      await fs.writeFile(${JSON.stringify(frameDir)}+'/frame-'+String(i).padStart(4,'0')+'.png',Buffer.from(frame.image.split(',')[1],'base64'));states.push(frame.state);
      if(meta.staticMode)await fs.writeFile(${JSON.stringify(join(output, 'static-preview.png'))},Buffer.from(frame.image.split(',')[1],'base64'));
      if(i%120===0)console.log('Rendered '+i+' frames');
    }
    if(meta.staticMode){const heads=await w.webContents.executeJavaScript('qa.staticHeads()');await fs.writeFile(${JSON.stringify(join(output, 'static-head-comparison.png'))},Buffer.from(heads.split(',')[1],'base64'))}
    meta.sourceHashes=await w.webContents.executeJavaScript('fetch("/source-manifest").then(r=>r.json())');meta.frames=states;meta.completedAt=new Date().toISOString();
    await fs.writeFile(${JSON.stringify(join(output, staticMode ? 'static-metadata.json' : 'preview-metadata.json'))},JSON.stringify(meta,null,2));
    await w.webContents.executeJavaScript('qa.dispose()');closing=true;w.destroy();app.quit();
  }catch(e){fail(e)}});`);
  child = spawn('/usr/bin/nice', ['-n', '12', '/usr/bin/aa-exec', '-p', 'unconfined', '--',
    join(desktop, 'node_modules/electron/dist/electron'), '--no-sandbox', '--user-data-dir=' + profile, '--ozone-platform=x11',
    ...(software ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-vulkan'] : []),
    ...(dragonBaseline ? ['--disable-gpu-compositing', '--disable-background-networking'] : []), runner],
  { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  child.stdout.on('data', data => { stdout += data; process.stdout.write(data); });
  child.stderr.on('data', data => { stderr += data; });
  childClosed = new Promise((resolve, reject) => { child.once('error', reject);child.once('close', (code, signal) => resolve({ code, signal })); });
  const deadline = setTimeout(() => killChild(), 240000);
  let exit;
  try { exit = await childClosed; }
  finally { clearTimeout(deadline); }
  await writeFile(join(output, staticMode ? 'static-process.log' : 'preview-process.log'), stdout + '\n--- stderr ---\n' + stderr);
  if (exit.code !== 0) throw Error('Isolated renderer failed: ' + JSON.stringify(exit));
  if (/EGL_CONTEXT_LOST|GPU process exited unexpectedly|WEBGL_CONTEXT_LOST/i.test(stderr + stdout)) throw Error('Graphics loss detected in preview log');
  const encode = args => new Promise((resolve, reject) => {
    const encoder = spawn('/usr/bin/nice', ['-n', '12', 'ffmpeg', '-v', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let errors = '';encoder.stderr.on('data', data => errors += data);encoder.once('error', reject);
    encoder.once('close', code => code === 0 ? resolve() : reject(Error('CPU encoding failed: ' + errors)));
  });
  if (dragonBaseline) {
    const input = ['-framerate', '60', '-i', join(frameDir, 'frame-%04d.png')];
    const video = ['-c:v', 'libx264', '-threads', '2', '-preset', 'fast', '-crf', '19', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];
    await encode([...input, ...video, join(output, 'existing-motion-60fps.mp4')]);
    await encode([...input, '-vf', 'fps=30', ...video, join(output, 'existing-motion-30fps.mp4')]);
    await encode([...input, '-vf', "select='eq(n,15)+eq(n,56)+eq(n,108)+eq(n,166)',scale=360:520,tile=4x1", '-frames:v', '1', join(output, 'existing-motion-keyframes.png')]);
  } else if (!staticMode) {
    await encode(['-framerate', String(fps), '-i', join(frameDir, 'frame-%04d.png'), '-c:v', 'libx264', '-threads', '2', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(output, 'white-dragon-unified-preview.mp4')]);
    const indices = [30, 105, 195, 285, 366, 450, 540, 600, 705];
    await encode(['-framerate', String(fps), '-i', join(frameDir, 'frame-%04d.png'), '-vf', `select='${indices.map(i => `eq(n,${i})`).join('+')}',scale=480:360,tile=3x3`, '-frames:v', '1', join(output, 'preview-contact-sheet.png')]);
  }
  await writeFile(join(output, 'preview-source-manifest.json'), JSON.stringify({ completedAt: new Date().toISOString(), hashes, rendered: true }, null, 2));
  completed = true;
  console.log(JSON.stringify({ output, artifact: dragonBaseline ? 'existing-motion-60fps.mp4' : staticMode ? 'static-preview.png' : 'white-dragon-unified-preview.mp4', frames: staticMode ? 1 : duration * fps, software, rendererInstances: 1 }));
} finally {
  killChild();
  if (childClosed) {
    const forced = setTimeout(() => killChild('SIGKILL'), 3000);
    try { await childClosed.catch(() => {}); } finally { clearTimeout(forced); }
  }
  server?.closeAllConnections?.();
  if (server) await new Promise(resolve => server.close(resolve));
  if (profile) await rm(profile, { recursive: true, force: true });
  if (scratch && completed) await rm(scratch, { recursive: true, force: true });
  await rm(lock, { recursive: true, force: true });
  if (!completed && scratch) console.error('Incomplete frames retained for diagnosis: ' + scratch);
}
