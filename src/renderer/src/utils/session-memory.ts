export interface ChatMemoryPreferences { use_memory:boolean; allow_proposals:boolean; }
export interface ChatMemorySnapshot extends ChatMemoryPreferences { confirmed:boolean; pending:boolean; blocked:boolean; session_id:string|null; revision:number; error:string; }
const defaults:ChatMemoryPreferences={use_memory:true,allow_proposals:true};
const validId=(v:unknown):v is string=>typeof v==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
/** Per-chat preferences acknowledged by the backend, separate from global consent. */
export class SessionMemoryControls {
  private value:ChatMemorySnapshot={...defaults,confirmed:false,pending:false,blocked:false,session_id:null,revision:-1,error:''};
  private desired:ChatMemoryPreferences|null=null;
  private awaitingChat=false;
  private retired=new Set<string>();
  private listeners=new Set<()=>void>();
  getSnapshot=()=>this.value;
  subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};
  private change(patch:Partial<ChatMemorySnapshot>){this.value={...this.value,...patch};this.listeners.forEach(fn=>fn());}
  request(next:ChatMemoryPreferences):ChatMemoryPreferences {
    if(typeof next.use_memory!=='boolean'||typeof next.allow_proposals!=='boolean')throw new Error('INVALID_MEMORY_PREFERENCES');
    if(!this.value.confirmed||this.value.pending)throw new Error('MEMORY_SETTINGS_NOT_READY');
    this.desired={...next};this.change({pending:true,blocked:true,error:''});return {...next};
  }
  receive(raw:Record<string,unknown>):ChatMemoryPreferences|null {
    if(!validId(raw.session_id)||!Number.isSafeInteger(raw.revision)||Number(raw.revision)<0||typeof raw.use_memory!=='boolean'||typeof raw.allow_proposals!=='boolean')return null;
    if(this.retired.has(raw.session_id))return null;
    const same=this.value.session_id===raw.session_id;
    if(same && this.awaitingChat)return null;
    if(same && Number(raw.revision)<this.value.revision)return null;
    if(!same && this.value.session_id){this.retired.add(this.value.session_id);if(this.retired.size>64)this.retired.delete(this.retired.values().next().value!);}
    this.awaitingChat=false;
    const actual={use_memory:raw.use_memory,allow_proposals:raw.allow_proposals};
    const mismatch=this.desired && (actual.use_memory!==this.desired.use_memory||actual.allow_proposals!==this.desired.allow_proposals);
    if(mismatch){
      const send=!this.value.pending;
      this.change({session_id:raw.session_id,revision:Number(raw.revision),confirmed:false,pending:true,blocked:true,error:''});
      return send ? {...this.desired!}:null;
    }
    this.desired={...actual};this.change({...actual,session_id:raw.session_id,revision:Number(raw.revision),confirmed:true,pending:false,blocked:false,error:''});return null;
  }
  disconnected(){this.awaitingChat=false;this.change({confirmed:false,pending:false,blocked:this.desired!==null,error:''});}
  newChat(){this.desired=null;this.awaitingChat=true;this.change({confirmed:false,pending:false,blocked:true,error:''});}
  failed(code='MEMORY_SETTINGS_UNCONFIRMED'){this.change({confirmed:false,pending:false,blocked:true,error:/^[A-Z_]{1,80}$/.test(code)?code:'MEMORY_SETTINGS_UNCONFIRMED'});}
  retry():ChatMemoryPreferences|null {if(!this.desired||this.value.pending)return null;this.change({pending:true,blocked:true,error:''});return {...this.desired};}
}
export const sessionMemoryControls=new SessionMemoryControls();
