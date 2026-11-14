import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {VRMLoaderPlugin,VRMUtils} from '@pixiv/three-vrm';
import {validateVrm,MAX_BYTES} from './validate-vrm.mjs';
import {ModelSlot,FrameMeter} from './model-slot.mjs';

const $=id=>document.getElementById(id);
const status=window.astraLabStatus={ready:false,modelLoaded:false,modelApproved:false,sourcePosePreserved:null,sourcePosePolicy:'Keep imported node transforms; no normalized pose reset. Original glTF comparison not yet verified.',importedPoseBaselineCaptured:false,renderFrames:0,networkMode:'local-embedded-only',avatarIncluded:false,errors:[]};
let renderer,vrm=null,gltf=null,baseline=[],bones=[],loadGeneration=0,animationTime=0;
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(32,1,.01,100);
camera.position.set(0,1.2,3.2);
const target=new THREE.Object3D();scene.add(target);
const directional=new THREE.DirectionalLight(0xffffff,2);directional.position.set(2,3,4);scene.add(directional,new THREE.HemisphereLight(0xf3edff,0x616782,2));
const controlsState={head:0,gaze:0,dragon:0};
const nodeSettings=['left-wing','right-wing','tail'];
const axisVectors={x:new THREE.Vector3(1,0,0),y:new THREE.Vector3(0,1,0),z:new THREE.Vector3(0,0,1)};
const error=message=>{$('error').textContent=message;status.errors.push(message);};

function releaseObject(object){
  const closed=new Set();
  object.traverse(node=>{
    for(const material of (Array.isArray(node.material)?node.material:[node.material]).filter(Boolean))
      for(const value of Object.values(material)) if(value?.isTexture && value.image?.close && !closed.has(value.image)){closed.add(value.image);value.image.close();}
    node.skeleton?.dispose();
  });
  VRMUtils.deepDispose(object);
}
const modelSlot=new ModelSlot(loaded=>{
  scene.remove(loaded.scene);releaseObject(loaded.scene);
  loaded.parser?.sourceCache?.clear?.();loaded.parser?.textureCache?.clear?.();
});
function restoreSourcePose(){
  for(const entry of baseline){entry.node.position.copy(entry.position);entry.node.quaternion.copy(entry.quaternion);entry.node.scale.copy(entry.scale);if(entry.morph) entry.node.morphTargetInfluences.splice(0,entry.morph.length,...entry.morph);}
  if(vrm?.expressionManager){vrm.expressionManager.resetValues();vrm.expressionManager.update();}
  // Expression update clears previous deltas; authored morph values win after reset.
  for(const entry of baseline) if(entry.morph) entry.node.morphTargetInfluences.splice(0,entry.morph.length,...entry.morph);
  if(vrm?.lookAt){vrm.lookAt.autoUpdate=false;vrm.lookAt.target=null;}
  vrm?.scene.updateMatrixWorld(true);
}
function resetControls(){
  for(const name of ['head','gaze','dragon']) {$(name).checked=false;controlsState[name]=0;}
  $('expression').value='';animationTime=0;restoreSourcePose();
}
function unload(){
  loadGeneration++; resetControls();
  modelSlot.clear();
  vrm=null;gltf=null;baseline=[];bones=[];
  renderer?.renderLists.dispose();
  $('controls').disabled=true;$('restore').disabled=true;$('unload').disabled=true;
  $('empty').style.display='flex';$('metadata').textContent='仅接受资源全部嵌入的 VRM。文件留在本机。';
  $('status').textContent='尚未加载模型 · 形象与动作未验收';
  Object.assign(status,{modelLoaded:false,modelApproved:false,sourcePosePreserved:null,importedPoseBaselineCaptured:false,modelName:null});
}

function fitCamera(model){
  const box=new THREE.Box3().setFromObject(model),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
  if(!Number.isFinite(size.length()) || size.length()<1e-6 || size.length()>1000) throw new Error('模型尺寸无效；未自动缩放或改写模型。');
  const distance=Math.max(size.y,size.x/camera.aspect)*.5/Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*1.2;
  return {center,distance};
}
function applyCamera({center,distance}){
  orbit.target.copy(center);camera.position.copy(center).add(new THREE.Vector3(0,0,distance));camera.near=Math.max(.001,distance/1000);camera.far=Math.max(10,distance*20);camera.updateProjectionMatrix();orbit.update();
}

let orbit;
async function loadFile(file){
  if(!file)return;
  const generation=++loadGeneration;$('error').textContent='';$('status').textContent='正在检查本地模型…';
  try{
    if(file.size>MAX_BYTES)throw new Error('文件超过 256 MiB。');
    const bytes=await file.arrayBuffer(),meta=validateVrm(bytes);
    if(generation!==loadGeneration)return;
    const manager=new THREE.LoadingManager();
    // Even a malformed extension cannot fetch a resource outside this GLB.
    manager.setURLModifier(url=>{if(!url.startsWith('blob:'))throw new Error('禁止访问外部模型资源。');return url;});
    const loader=new GLTFLoader(manager);loader.register(parser=>new VRMLoaderPlugin(parser,{autoUpdateHumanBones:false}));
    const prepared=await modelSlot.load({
      parse:()=>loader.parseAsync(bytes,''),isCurrent:()=>generation===loadGeneration,
      prepare(loaded){
        const next=loaded.userData.vrm;
        if(!next)throw new Error('文件容器有效，但没有可用的 VRM humanoid 模型。');
        let pixelCount=0;const textures=new Set();
        next.scene.traverse(node=>{for(const m of (Array.isArray(node.material)?node.material:[node.material]).filter(Boolean))for(const v of Object.values(m))if(v?.isTexture)textures.add(v);});
        for(const tex of textures){const w=tex.image?.width??0,h=tex.image?.height??0;pixelCount+=w*h;if(w>8192||h>8192||pixelCount>64*1024*1024)throw new Error('解码贴图超出预览内存范围。');}
        const framing=fitCamera(next.scene),nextBaseline=[],nextBones=[];
        next.humanoid.autoUpdateHumanBones=false;if(next.lookAt)next.lookAt.autoUpdate=false;
        next.scene.traverse(node=>{nextBaseline.push({node,position:node.position.clone(),quaternion:node.quaternion.clone(),scale:node.scale.clone(),morph:node.morphTargetInfluences?.slice()});if(node.isBone)nextBones.push(node);});
        return {next,pixelCount,framing,nextBaseline,nextBones};
      },
      activate(candidate,loaded){
        scene.add(candidate.next.scene);
        vrm=candidate.next;gltf=loaded;baseline=candidate.nextBaseline;bones=candidate.nextBones;
      },
    });
    if(!prepared)return;
    applyCamera(prepared.framing);resetControls();
    $('metadata').textContent=`${meta.name}\n作者：${meta.authors.join('、')}\nVRM ${meta.version} · ${(meta.bytes/1048576).toFixed(1)} MiB · ${bones.length} 骨节点`;
    $('empty').style.display='none';$('controls').disabled=false;$('restore').disabled=false;$('unload').disabled=false;
    $('head').disabled=!vrm.humanoid.getRawBoneNode('head');$('gaze').disabled=!vrm.lookAt;
    $('expression').replaceChildren(new Option('保持作者状态',''));
    for(const name of Object.keys(vrm.expressionManager?.expressionMap??{}))$('expression').append(new Option(name,name));
    for(const name of nodeSettings){$(name).replaceChildren(new Option('未指定',''));for(const node of bones)$(name).append(new Option(`${node.name||'未命名骨骼'} · ${node.uuid.slice(0,8)}`,node.uuid));}
    $('status').textContent='已按导入姿态加载 · 原画匹配仍待验收';
    Object.assign(status,{modelLoaded:true,modelName:meta.name,modelApproved:false,sourcePosePreserved:null,importedPoseBaselineCaptured:true,normalizedPoseApplied:false,modelNodes:baseline.length,texturePixels:prepared.pixelCount});
  }catch(e){if(generation===loadGeneration){error(e.message);$('status').textContent=vrm?'保持原有模型 · 新文件未加载':'模型未加载 · 检查未通过';}}
  finally{$('model-file').value='';}
}

function updateDemo(dt){
  if(!vrm)return;
  animationTime+=dt;
  // Reapply only authored local bone transforms before adding small demo offsets.
  // No normalized skeleton pose / T-pose / bind-pose reset is performed.
  for(const entry of baseline) if(entry.node.isBone)entry.node.quaternion.copy(entry.quaternion);
  const ease=1-Math.exp(-dt*8);
  for(const key of Object.keys(controlsState))controlsState[key]+=((+$(key).checked)-controlsState[key])*ease;
  const head=vrm.humanoid.getRawBoneNode('head');
  vrm.expressionManager?.resetValues();
  if(head)head.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(animationTime*.65)*.045*controlsState.head,Math.sin(animationTime*.48)*.13*controlsState.head,0)));
  if(vrm.lookAt && controlsState.gaze>.001){
    const p=head?.getWorldPosition(new THREE.Vector3())??orbit.target;
    target.position.copy(p).add(new THREE.Vector3(Math.sin(animationTime*.7)*.45*controlsState.gaze,.06,2));
    vrm.lookAt.target=target;vrm.lookAt.autoUpdate=true;vrm.lookAt.update(dt);
  }else if(vrm.lookAt){vrm.lookAt.autoUpdate=false;vrm.lookAt.target=null;}
  if(vrm.expressionManager){
    const name=$('expression').value;if(name)vrm.expressionManager.setValue(name,Number($('strength').value));
    vrm.expressionManager.update();
    if(!name&&controlsState.gaze<.001)for(const entry of baseline)if(entry.morph)entry.node.morphTargetInfluences.splice(0,entry.morph.length,...entry.morph);
  }
  const chosen=new Set();
  for(const [i,name] of nodeSettings.entries()){
    const id=$(name).value,node=bones.find(b=>b.uuid===id);
    if(!node||chosen.has(id))continue;chosen.add(id);
    node.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(axisVectors[$('axis').value],Math.sin(animationTime*.8-i*.35)*.08*controlsState.dragon));
  }
  for(const material of vrm.materials??[])material.update?.(dt);
  vrm.scene.updateMatrixWorld(true);
}

try{
  renderer=new THREE.WebGLRenderer({canvas:$('canvas'),alpha:true,antialias:true,powerPreference:'default'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.outputColorSpace=THREE.SRGBColorSpace;
  orbit=new OrbitControls(camera,renderer.domElement);orbit.enableDamping=true;orbit.target.set(0,1,0);orbit.update();
  const resize=()=>{const r=$('viewport').getBoundingClientRect();renderer.setSize(r.width,r.height,false);camera.aspect=r.width/r.height;camera.updateProjectionMatrix();};
  new ResizeObserver(resize).observe($('viewport'));resize();
  const clock=new THREE.Clock(),frameMeter=new FrameMeter();
  renderer.setAnimationLoop(()=>{const wallDt=clock.getDelta();updateDemo(Math.min(wallDt,.05));orbit.update();renderer.render(scene,camera);status.renderFrames++;const measurement=frameMeter.sample(wallDt);if(measurement){$('perf').textContent=`${Math.round(measurement.fps)} fps · ${renderer.info.memory.textures} 纹理`;status.frameMeasurement=measurement;status.rendererMemory={...renderer.info.memory};}});
  $('model-file').addEventListener('change',event=>loadFile(event.target.files[0]));
  $('unload').onclick=unload;$('restore').onclick=()=>{resetControls();$('status').textContent='已恢复作者原姿 · 不改变默认站姿';};
  renderer.domElement.addEventListener('webglcontextlost',event=>{event.preventDefault();renderer.setAnimationLoop(null);error('图形上下文丢失，请关闭并重新打开独立预览。二维桌宠未受此窗口控制。');status.ready=false;});
  addEventListener('beforeunload',()=>{unload();renderer.setAnimationLoop(null);orbit.dispose();renderer.dispose();});
  status.ready=true;status.webgl2=renderer.capabilities.isWebGL2;status.originalReference='figure2.png';
}catch(e){error(`3D 预览初始化失败：${e.message}`);status.ready=false;}
