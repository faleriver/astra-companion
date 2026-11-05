export type GenerationMode = 'normal' | 'deep';
export type GenerationPhase = 'submitted' | 'queued' | 'preparing' | 'thinking' | 'answering' | 'remembering' | 'waiting_tool' | 'waiting_approval' | 'completed' | 'cancelled' | 'timeout' | 'budget_exceeded' | 'incomplete' | 'error';
export interface FeatureFlags { enabled: boolean; memory_enabled: boolean; thinking_enabled: boolean; }
export interface BundleItem { id: string; version: number; content: string; type:string; source_kind: string; source_status:string; scope: string; reason: string; }
export interface MemoryBundle { request_id: string; memory_revision: number|null; session_memory_disabled?:boolean; items: BundleItem[]; invalidated: boolean; enabled: boolean; error_code?: string; budget?: {limit:number;estimated_tokens:number;estimated:boolean}; }
export interface TranscriptEntry { message_id: string; request_id: string; role: 'user' | 'assistant'; content: string; source_kind: 'user_statement' | 'assistant_final_unverified'; memory_revision?: number; }
export interface CandidateNotice { request_id: string; proposal_id: string; content_hash: string; version: number; content: string; memory_revision:number; received_at_ms:number; }
export type AutoMemoryReceipt = { session_id: string; request_id: string; memory_id: string; version: number; saved_memory_revision: number; };
export interface GenerationRequest {
  request_id: string;
  mode: GenerationMode | 'summary';
  state: GenerationPhase;
  started_at_ms: number;
  elapsed_seconds: number;
  memory_revision?: number;
  profile_revision?: number | string;
  final_content_seen?: boolean;
  reason_code?: string;
  input_budget_exceeded?: boolean;
  normal_retry_available?: boolean;
  stopping: boolean;
  invalidated: boolean;
}
export interface GenerationSnapshot { selection: GenerationMode; features: FeatureFlags; active: GenerationRequest | null; bundle: MemoryBundle | null; transcript: TranscriptEntry[]; candidate: CandidateNotice | null; memory_revision: number | null; notice: string; }
const phases = new Set<GenerationPhase>(['queued','preparing','thinking','answering','remembering','waiting_tool','waiting_approval','completed','cancelled','timeout','budget_exceeded','incomplete','error']);
const terminal = new Set<GenerationPhase>(['completed','cancelled','timeout','budget_exceeded','incomplete','error']);
const inputBudgetReasons = new Set(['CONTEXT_BUDGET_EXCEEDED', 'ACTUAL_INPUT_BUDGET_EXCEEDED', 'NATIVE_CONTEXT_BUDGET_REJECTED']);
const statusReasons = new Set([...inputBudgetReasons, 'GENERATION_TIMEOUT', 'GENERATION_BUDGET_EXCEEDED', 'GENERATION_OUTPUT_BUDGET_EXCEEDED', 'MODEL_ROUND_LIMIT']);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const text = (value: unknown, max: number): string => typeof value === 'string' ? value.slice(0, max) : '';
export const phaseLabels: Record<GenerationPhase, string> = { submitted:'已发送，等待后端确认',queued:'排队中',preparing:'准备输入',thinking:'正在思考',answering:'正在回答',remembering:'正在整理记忆…',waiting_tool:'等待工具回执',waiting_approval:'等待你的审批',completed:'本轮完成',cancelled:'已取消',timeout:'已超时',budget_exceeded:'达到预算，结果未完整',incomplete:'回答未完整',error:'本轮未完成' };

/** Frontend metadata only. Thinking bodies and arbitrary options have no field here. */
export class GenerationSession {
  private snapshot: GenerationSnapshot = { selection:'normal',features:{enabled:false,memory_enabled:false,thinking_enabled:false},active:null,bundle:null,transcript:[],candidate:null,memory_revision:null,notice:'' };
  private listeners = new Set<() => void>();
  private revoked = new Set<string>();
  private known = new Set<string>();
  private candidateOperations = new Set<string>();
  private historyUid: string | null = null;
  private deepHistories = new Set<string>();
  getSnapshot = (): GenerationSnapshot => this.snapshot;
  subscribe = (callback: () => void): (() => void) => { this.listeners.add(callback); return () => { this.listeners.delete(callback); }; };
  private change(patch: Partial<GenerationSnapshot>): void { this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach((callback) => callback()); }
  private revoke(requestId: string): void { this.revoked.add(requestId); if (this.revoked.size > 128) this.revoked.delete(this.revoked.values().next().value!); }
  isBusy(): boolean { return Boolean(this.snapshot.active && !terminal.has(this.snapshot.active.state)); }
  setFeatures(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    const flags = value as Record<string, unknown>;
    const features = { enabled:flags.enabled === true,memory_enabled:flags.memory_enabled === true,thinking_enabled:flags.thinking_enabled === true };
    const selection = !features.enabled || !features.thinking_enabled ? 'normal'
      : this.historyUid && this.deepHistories.has(this.historyUid) ? 'deep' : this.snapshot.selection;
    this.change({ features, selection });
  }
  select(mode: GenerationMode): void {
    if (mode !== 'normal' && mode !== 'deep') throw new Error('INVALID_GENERATION_MODE');
    if (mode === 'deep' && (!this.snapshot.features.enabled || !this.snapshot.features.thinking_enabled)) throw new Error('THINKING_DISABLED');
    if (this.historyUid) {
      if (mode === 'deep') this.deepHistories.add(this.historyUid);
      else this.deepHistories.delete(this.historyUid);
    }
    this.change({ selection:mode });
  }
  confirmHistory(uid: string): void {
    if (!id(uid)) return;
    const changed = uid !== this.historyUid;
    this.historyUid = uid;
    const { active, features } = this.snapshot;
    this.change({ selection: features.enabled && features.thinking_enabled && this.deepHistories.has(uid) ? 'deep' : 'normal',
      ...(changed && active?.normal_retry_available ? { active: { ...active, normal_retry_available: false } } : {}) });
  }
  forgetHistory(uid: string): void {
    this.deepHistories.delete(uid);
    if (uid === this.historyUid) {
      this.historyUid = null;
      const active = this.snapshot.active;
      this.change({ selection: 'normal',
        ...(active?.normal_retry_available ? { active: { ...active, normal_retry_available: false } } : {}) });
    }
  }
  begin(requestId: string, kind: 'chat' | 'summary' = 'chat'): GenerationRequest {
    return this.start(requestId, kind === 'summary' ? 'summary' : this.snapshot.selection);
  }
  beginNormalRetry(requestId: string): (GenerationRequest & { retry_of: string }) | null {
    const previous = this.snapshot.active;
    if (!this.historyUid || !previous?.normal_retry_available || this.isBusy()) return null;
    return { ...this.start(requestId, 'normal'), retry_of: previous.request_id };
  }
  private start(requestId: string, mode: GenerationRequest['mode']): GenerationRequest {
    if (!id(requestId) || this.known.has(requestId) || this.revoked.has(requestId)) throw new Error('INVALID_OR_REUSED_REQUEST_ID');
    if (this.isBusy()) throw new Error('GENERATION_BUSY');
    if (mode === 'summary' && (!this.snapshot.features.enabled || !this.snapshot.features.memory_enabled)) throw new Error('MEMORY_FEATURE_DISABLED');
    if (this.snapshot.active) this.revoke(this.snapshot.active.request_id);
    this.known.add(requestId);
    if (this.known.size > 256) this.known.delete(this.known.values().next().value!);
    const active: GenerationRequest = { request_id:requestId,mode,state:'submitted',started_at_ms:Date.now(),elapsed_seconds:0,stopping:false,invalidated:false };
    this.change({ active,bundle:null,candidate:null,notice:'' });
    return active;
  }
  accepts(requestId: unknown): boolean {
    return id(requestId) && requestId === this.snapshot.active?.request_id && !this.revoked.has(requestId);
  }
  autoMemoryReceipt(value: Record<string, unknown>, sessionId: string | null): AutoMemoryReceipt | null {
    if (!id(value.session_id) || value.session_id !== sessionId || !id(value.request_id)
      || !this.known.has(value.request_id) || !this.accepts(value.request_id)
      || !id(value.memory_id) || !integer(value.version) || value.version === 0
      || !integer(value.saved_memory_revision)) return null;
    return { session_id: value.session_id, request_id: value.request_id, memory_id: value.memory_id,
      version: value.version, saved_memory_revision: value.saved_memory_revision };
  }
  receiveState(value: Record<string, unknown>): boolean {
    const active = this.snapshot.active;
    if (!active || value.request_id !== active.request_id || !phases.has(value.state as GenerationPhase) || value.mode !== active.mode) return false;
    const state = value.state as GenerationPhase;
    if (this.revoked.has(active.request_id) && !terminal.has(state)) return false;
    if (terminal.has(active.state)) return false;
    const reasonCode = typeof value.reason_code === 'string' && statusReasons.has(value.reason_code) ? value.reason_code : undefined;
    this.change({ ...(this.snapshot.memory_revision === null && integer(value.memory_revision) ? {memory_revision:value.memory_revision} : {}),active:{ ...active,state,
      elapsed_seconds:typeof value.elapsed_seconds === 'number' && Number.isFinite(value.elapsed_seconds) && value.elapsed_seconds >= 0 ? Math.min(value.elapsed_seconds, 86400) : active.elapsed_seconds,
      ...(integer(value.memory_revision) ? { memory_revision:value.memory_revision } : {}),
      ...(integer(value.profile_revision) || id(value.profile_revision) ? { profile_revision:value.profile_revision } : {}),
      ...(typeof value.final_content_seen === 'boolean' ? {final_content_seen:value.final_content_seen} : {}),
      ...(reasonCode ? { reason_code: reasonCode } : {}),
      input_budget_exceeded: state === 'budget_exceeded' && (Boolean(reasonCode && inputBudgetReasons.has(reasonCode))
        || Boolean(value.budget_failure && typeof value.budget_failure === 'object' && 'input_tokens_limit' in value.budget_failure)),
      normal_retry_available: value.normal_retry_available === true && active.mode === 'deep'
        && (state === 'timeout' || state === 'budget_exceeded') && !active.invalidated && !active.stopping,
      stopping:terminal.has(state) ? false : active.stopping } });
    return true;
  }
  stopRequested(): string | null {
    const active = this.snapshot.active;
    if (!active || terminal.has(active.state)) return null;
    this.revoke(active.request_id); this.change({ active:{...active,stopping:true},bundle:null,candidate:null });
    return active.request_id;
  }
  memoryPolicyChanging(): void {
    const active=this.snapshot.active;
    if(active && !terminal.has(active.state))this.revoke(active.request_id);
    this.candidateOperations.forEach(requestId=>this.revoke(requestId));this.candidateOperations.clear();
    this.change({bundle:this.snapshot.bundle?{...this.snapshot.bundle,items:[],invalidated:true}:null,candidate:null,
      active:active ? {...active,normal_retry_available:false,...(!terminal.has(active.state) ? {stopping:true,invalidated:true} : {})} : null,
      notice:'正在更新本聊天记忆设置，已清理旧引用与待播内容。草稿保留。'});
  }
  memoryPolicyConfirmed(): void {this.change({notice:'本聊天记忆设置已更新。已显示聊天保留，后续从新的上下文继续。'});}
  receiveBundle(value: Record<string, unknown>): boolean {
    if(this.accepts(value.request_id) && value.session_memory_disabled===true && value.enabled===false && Array.isArray(value.items) && value.items.length===0){
      this.change({bundle:{request_id:value.request_id as string,memory_revision:null,items:[],invalidated:false,enabled:false,session_memory_disabled:true}});return true;
    }
    if (!this.accepts(value.request_id) || !integer(value.memory_revision) || !Array.isArray(value.items)) return false;
    if (this.snapshot.memory_revision !== null && value.memory_revision < this.snapshot.memory_revision) return false;
    const items: BundleItem[] = [];
    for (const raw of value.items.slice(0, 5)) {
      if (!raw || typeof raw !== 'object' || !id(raw.id) || !integer(raw.version)) return false;
      items.push({id:raw.id,version:raw.version,content:text(raw.short_content,1200),type:text(raw.type,40),source_kind:text(raw.source_kind,80),source_status:text(raw.source_status,80),scope:text(raw.scope?.kind,40)+(typeof raw.scope?.id === 'string' ? ` / ${raw.scope.id.slice(0,128)}` : ''),reason:text(raw.reason,240)});
    }
    const budget=value.budget && typeof value.budget === 'object' ? value.budget as Record<string,unknown> : null;
    this.change({ bundle:{request_id:value.request_id as string,memory_revision:value.memory_revision,items,invalidated:false,enabled:value.enabled === true,...(value.error_code === 'MEMORY_UNAVAILABLE' ? {error_code:'MEMORY_UNAVAILABLE'} : {}),...(budget && integer(budget.limit) && integer(budget.estimated_tokens) ? {budget:{limit:budget.limit,estimated_tokens:budget.estimated_tokens,estimated:budget.estimated === true}} : {})},memory_revision:value.memory_revision });
    return true;
  }
  receiveTranscript(value: Record<string, unknown>): boolean {
    if (!id(value.message_id) || !id(value.request_id) || !this.known.has(value.request_id) || this.revoked.has(value.request_id) || typeof value.content !== 'string' || value.content.length > 16000) return false;
    if (value.role !== 'user' && value.role !== 'assistant') return false;
    const source = value.role === 'user' ? 'user_statement' : 'assistant_final_unverified';
    if (value.source_kind !== source) return false;
    const entry: TranscriptEntry = {message_id:value.message_id,request_id:value.request_id,role:value.role,content:value.content,source_kind:source,...(integer(value.memory_revision) ? {memory_revision:value.memory_revision} : {})};
    const transcript = this.snapshot.transcript.filter((row) => row.message_id !== entry.message_id);
    this.change({transcript:[...transcript,entry].slice(-100)}); return true;
  }
  receiveCandidate(value: Record<string, unknown>): boolean {
    if (!id(value.request_id) || (!this.known.has(value.request_id) && !this.candidateOperations.has(value.request_id)) || !id(value.proposal_id) || !/^[a-f0-9]{64}$/.test(String(value.content_hash)) || !integer(value.version) || !integer(value.memory_revision) || (this.snapshot.memory_revision !== null && value.memory_revision < this.snapshot.memory_revision) || typeof value.content !== 'string' || value.content.length > 4000 || this.revoked.has(value.request_id)) return false;
    this.candidateOperations.delete(value.request_id);
    this.change({candidate:{request_id:value.request_id,proposal_id:value.proposal_id,content_hash:value.content_hash as string,version:value.version,content:value.content,memory_revision:value.memory_revision,received_at_ms:Date.now()},memory_revision:value.memory_revision}); return true;
  }
  trackCandidateOperation(requestId: string): void {
    if (!id(requestId) || this.known.has(requestId) || this.candidateOperations.has(requestId)) throw new Error('INVALID_OR_REUSED_REQUEST_ID');
    this.candidateOperations.add(requestId);
    if (this.candidateOperations.size > 20) this.candidateOperations.delete(this.candidateOperations.values().next().value!);
  }
  clearCandidate(): void { this.change({candidate:null}); }
  revisionChanged(revision: unknown): boolean {
    if (!integer(revision)) return false;
    const previous = this.snapshot.memory_revision;
    if (previous !== null && revision <= previous) return false;
    if (previous === null) { this.change({memory_revision:revision}); return false; }
    const active = this.snapshot.active;
    this.candidateOperations.forEach((requestId) => this.revoke(requestId)); this.candidateOperations.clear();
    if (active && !terminal.has(active.state)) this.revoke(active.request_id);
    this.change({memory_revision:revision,bundle:this.snapshot.bundle ? {...this.snapshot.bundle,items:[],invalidated:true,memory_revision:revision} : null,
      candidate:null,transcript:this.snapshot.transcript.filter((row) => row.role === 'user'),
      active:active ? {...active,normal_retry_available:false,...(!terminal.has(active.state) ? {stopping:true,invalidated:true} : {})} : null,
      notice:'记忆已更正、撤销或禁用；旧引用已失效，待播内容已清理。未发送草稿保留。'});
    return true;
  }
  invalidated(value: Record<string, unknown>): boolean {
    const active=this.snapshot.active;
    if (!active || value.request_id !== active.request_id) return false;
    // Server reports the captured old revision. The newest revision comes from Core state.
    this.revoke(active.request_id);
    this.candidateOperations.forEach((requestId) => this.revoke(requestId)); this.candidateOperations.clear();
    this.change({active:{...active,stopping:!terminal.has(active.state),invalidated:true,normal_retry_available:false},bundle:this.snapshot.bundle ? {...this.snapshot.bundle,items:[],invalidated:true} : null,candidate:null,transcript:this.snapshot.transcript.filter((row) => row.role === 'user'),notice:'本轮记忆版本已失效，旧引用与待播内容已清除。未发送草稿保留。'});
    return true;
  }
  failed(code = 'CONNECTION_CLOSED'): void {
    const active = this.snapshot.active;
    if (active) this.revoke(active.request_id);
    this.candidateOperations.forEach((requestId) => this.revoke(requestId)); this.candidateOperations.clear();
    this.change({active:active ? {...active,state:'error',stopping:false,normal_retry_available:false} : null,bundle:null,candidate:null,transcript:[],notice:code});
  }
  resetSession(): void {
    this.historyUid = null;
    this.known.forEach((requestId) => this.revoke(requestId));this.known.clear();
    this.candidateOperations.forEach((requestId) => this.revoke(requestId)); this.candidateOperations.clear();
    this.change({selection:'normal',active:null,bundle:null,transcript:[],candidate:null,notice:''});
  }
}
export const generationSession = new GenerationSession();
