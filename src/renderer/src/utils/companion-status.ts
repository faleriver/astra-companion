import type { AstraState } from '../../../shared/astra';
export interface CompanionStatus { connected:boolean;memoryEnabled:boolean;memoryCount:number;memoryPendingCount:number;pendingCount:number;hostEnabled:boolean;adminActive:boolean|null;approvalMode:'per_action'|'session_auto'|'auto'|'unknown'; }
let value:CompanionStatus={connected:false,memoryEnabled:false,memoryCount:0,memoryPendingCount:0,pendingCount:0,hostEnabled:false,adminActive:null,approvalMode:'unknown'};
const listeners=new Set<()=>void>();
export const companionStatus={
  getSnapshot:()=>value,
  subscribe:(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn);};},
  update(data:AstraState|null){value=data ? {connected:true,memoryEnabled:data.settings.enable_memory===true,memoryCount:data.memories.length,memoryPendingCount:data.memory_proposals.filter(row=>row.status==='pending').length,pendingCount:data.approvals.filter(row=>row.status==='pending').length,hostEnabled:data.host_access?.enabled===true,adminActive:typeof data.host_access?.admin_active==='boolean'?data.host_access.admin_active:null,approvalMode:data.host_access?.approval_mode==='per_action'?'per_action':data.host_access?.approval_mode==='session_auto'?'session_auto':data.host_access?.approval_mode==='auto'?'auto':'unknown'}:{...value,connected:false,adminActive:null,approvalMode:'unknown'};listeners.forEach(fn=>fn());},
};
