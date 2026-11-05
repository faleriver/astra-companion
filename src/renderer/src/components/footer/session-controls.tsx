import {useState,useEffect,useRef,useSyncExternalStore} from 'react';
import {createPortal} from 'react-dom';
import {useMode} from '@/context/mode-context';
import {useVAD} from '@/context/vad-context';
import {useSessionMemory,useCompanionStatus} from '@/hooks/utils/use-session-memory';
import {sessionMemoryControls,type ChatMemoryPreferences} from '@/utils/session-memory';
import {generationSession} from '@/utils/generation-session';
import {wsService} from '@/services/websocket-service';
import {useGenerationSession} from '@/hooks/utils/use-generation-session';
import {useWebSocket} from '@/context/websocket-context';
import {historyNavigation} from '@/utils/history-navigation';

export function openSettings(tab='总览') {window.dispatchEvent(new CustomEvent('astra-open-assistant',{detail:{tab}}));}
export default function SessionControls(){
 const {micOn}=useVAD();const {mode,chatOpen}=useMode();
 const button=useRef<HTMLButtonElement>(null);const popup=useRef<HTMLDivElement>(null);const [position,setPosition]=useState({left:12,bottom:250});
 const memory=useSessionMemory();const core=useCompanionStatus();const generation=useGenerationSession();const [open,setOpen]=useState(false);
 const {chatPersistence}=useWebSocket();
 const navigation=useSyncExternalStore(historyNavigation.subscribe,historyNavigation.getSnapshot);
 useEffect(()=>{if(!memory.pending)return;const timer=setTimeout(()=>{if(sessionMemoryControls.getSnapshot().pending)sessionMemoryControls.failed('MEMORY_SETTINGS_TIMEOUT');},20000);return()=>clearTimeout(timer);},[memory.pending]);
 useEffect(()=>{if(mode==='pet'&&!chatOpen)setOpen(false);},[mode,chatOpen]);
 useEffect(()=>{if(!open)return;const close=(e:PointerEvent)=>{if(!button.current?.contains(e.target as Node)&&!popup.current?.contains(e.target as Node))setOpen(false);};const key=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false);};const resize=()=>setOpen(false);document.addEventListener('pointerdown',close);window.addEventListener('keydown',key);window.addEventListener('resize',resize);return()=>{document.removeEventListener('pointerdown',close);window.removeEventListener('keydown',key);window.removeEventListener('resize',resize);};},[open]);
 const toggle=()=>{const rect=button.current?.getBoundingClientRect();if(rect)setPosition({left:Math.max(12,Math.min(rect.left,window.innerWidth-336)),bottom:Math.max(12,window.innerHeight-rect.top+8)});setOpen(!open);};
 const send=(next:ChatMemoryPreferences,retry=false)=>{
  try{
   const params=retry?sessionMemoryControls.retry():sessionMemoryControls.request(next);if(!params)return;
   generationSession.memoryPolicyChanging();window.dispatchEvent(new Event('astra-memory-policy-changing'));
   if(!wsService.sendMessage({type:'session-memory-settings',...params}))sessionMemoryControls.failed('BACKEND_OFFLINE');
  }catch{sessionMemoryControls.failed('MEMORY_SETTINGS_NOT_READY');}
 };
 const ready=generation.features.enabled&&generation.features.memory_enabled;
 const canChangeMemory=core.connected&&core.memoryEnabled&&ready&&memory.confirmed&&!memory.pending&&!navigation.blocked&&!micOn;
 const label=!core.connected?'记忆状态未连接':!core.memoryEnabled?'记忆已关闭':!ready?'记忆服务未就绪':memory.pending?'正在更新记忆设置':!memory.confirmed?'记忆设置待确认':memory.use_memory?memory.allow_proposals?'参考记忆':'参考记忆 · 提取已暂停':memory.allow_proposals?'不参考记忆 · 允许提取':'本聊天记忆暂停';
 return <div className="session-controls">
   <div className="session-control-wrap"><button ref={button} className="session-chip" aria-expanded={open} aria-label="本聊天记忆设置" onClick={toggle}>{label} <span>⌄</span></button>
    {open&&createPortal(<div ref={popup} className="session-popover" style={position} role="group" aria-label="本聊天记忆设置面板">
     <div className="session-popover-title"><strong>本聊天的记忆</strong><button aria-label="关闭记忆设置" onClick={()=>setOpen(false)}>×</button></div>
     <label><input type="checkbox" checked={memory.use_memory} disabled={!canChangeMemory} onChange={e=>send({use_memory:e.target.checked,allow_proposals:memory.allow_proposals})}/>参考已保存记忆</label>
     <p>为回答使用已保存的相关偏好。</p>
     <label><input type="checkbox" checked={memory.allow_proposals} disabled={!canChangeMemory} onChange={e=>send({use_memory:memory.use_memory,allow_proposals:e.target.checked})}/>允许从本聊天提取记忆</label>
     <p>手动候选需要确认。全局开启自动记忆后，本聊天也允许自动保存偏好。</p>
     {micOn&&<p>请先结束本次录音，再调整记忆设置。</p>}
     {!core.memoryEnabled&&<p>全局记忆尚未开启，可在记忆管理中选择开启。</p>}
     <small>更改时停止当前回复，已显示聊天保留，后续从新的上下文继续。聊天记录和全局记忆另行管理。{chatPersistence===true?'重新打开对话时恢复本聊天设置。':''}新对话使用默认设置。</small>
     {memory.error&&<div role="alert">设置尚未确认，请重试。<button disabled={navigation.blocked} onClick={()=>send(memory,true)}>重试</button></div>}
     <button className="session-manage" onClick={()=>{setOpen(false);openSettings('记忆');}}>管理 {core.memoryCount} 条已保存记忆 →</button>
    </div>,document.body)}
   </div>
   <button className="session-chip" onClick={()=>openSettings('权限')}>{!core.connected?'权限未连接':core.approvalMode==='per_action'?'操作逐次确认':core.approvalMode==='session_auto'?'会话自动执行':'权限待核实'}{core.adminActive===true?' · 管理员已开启':''}</button>
   {core.pendingCount>0&&<button className="session-chip session-attention" onClick={()=>openSettings('审批')}>{core.pendingCount} 项待你审核</button>}
   {(generation.candidate||core.memoryPendingCount>0)&&<button className="session-chip session-attention" onClick={()=>openSettings('记忆')}>{Math.max(core.memoryPendingCount||0,generation.candidate?1:0)} 条记忆待确认</button>}
 </div>;
}
