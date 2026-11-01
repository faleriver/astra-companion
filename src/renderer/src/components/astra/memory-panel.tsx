import { useEffect, useState } from 'react';
import type { AstraState, MemoryFields, MemoryScope, Result, Row } from '../../../../shared/astra';
import { useGenerationSession } from '@/hooks/utils/use-generation-session';
import { generationSession } from '@/utils/generation-session';
import { wsService } from '@/services/websocket-service';
import { useVAD } from '@/context/vad-context';

interface Props { state: AstraState; busy: boolean; run(promise: Promise<Result>): Promise<void>; }
type Draft = { content: string; kind: MemoryScope['kind']; scopeId: string; tags: string; expires: string };
type ProposalEdit = {draft:Draft;version:number;hash:string};
const blank: Draft = {content:'',kind:'personal',scopeId:'',tags:'',expires:''};
const draftFrom = (row: Row): Draft => ({content:row.content || '',kind:row.scope?.kind || 'personal',scopeId:row.scope?.id || '',tags:(row.topic_tags || []).join(', '),expires:row.expires_at || ''});
const stamp = (value: unknown) => typeof value === 'string' && value ? new Date(value).toLocaleString('zh-CN') : '无';
function fields(draft: Draft): MemoryFields {
  if (!draft.content.trim()) throw new Error('请输入要预览的内容');
  if (draft.kind !== 'personal' && !draft.scopeId) throw new Error('请填写主题或选择已授权项目');
  const tags = draft.tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
  if (tags.length > 8 || tags.some((tag) => tag.length > 40)) throw new Error('最多8个标签，每个不超过40字');
  if (draft.expires && (!Number.isFinite(Date.parse(draft.expires)) || !/(Z|[+-]\d\d:\d\d)$/.test(draft.expires))) throw new Error('到期时间需要有效ISO格式及明确时区');
  return {content:draft.content.trim(),scope:draft.kind === 'personal' ? {kind:'personal'} : {kind:draft.kind,id:draft.scopeId},topic_tags:tags,expires_at:draft.expires ? new Date(draft.expires).toISOString() : null};
}
function Metadata({row}:{row:Row}) {
  return <small>{row.type} · 版本 {row.version ?? '旧版'} · 来源 {row.source_kind || row.source || '未报告'} · {row.source_status || ''}<br />来源标识：{typeof row.source_ref === 'string' ? row.source_ref : row.source_ref ? JSON.stringify(row.source_ref) : '无'}<br />范围：{row.scope?.kind || 'personal'} {row.scope?.id || ''} · 标签：{(row.topic_tags || []).join('、') || '无'}<br />到期：{stamp(row.expires_at)} · 仅本机 · 不允许云端<br />依赖：{(row.dependency_ids || []).map((item:Row) => `${item.id}@${item.version}`).join('、') || '无'}</small>;
}
function DraftFields({draft,onChange,projects,label}:{draft:Draft;onChange(value:Draft):void;projects:Row[];label:string}) {
  return <>
    <textarea aria-label={label} maxLength={4000} value={draft.content} onChange={(e) => onChange({...draft,content:e.target.value})} />
    <details><summary>范围、标签与到期时间</summary>
      <select aria-label="记忆作用域" value={draft.kind} onChange={(e) => onChange({...draft,kind:e.target.value as Draft['kind'],scopeId:''})}><option value="personal">个人通用</option><option value="topic">指定主题</option><option value="project">已授权项目</option></select>
      {draft.kind === 'topic' && <input aria-label="记忆主题" maxLength={128} value={draft.scopeId} onChange={(e) => onChange({...draft,scopeId:e.target.value})} />}
      {draft.kind === 'project' && <select aria-label="记忆项目" value={draft.scopeId} onChange={(e) => onChange({...draft,scopeId:e.target.value})}><option value="">请选择已授权项目</option>{projects.map((row) => <option key={row.id} value={row.id}>{row.label || row.id}</option>)}</select>}
      <input aria-label="记忆标签" placeholder="标签，以逗号分隔，例如 Go, 学习风格" maxLength={320} value={draft.tags} onChange={(e) => onChange({...draft,tags:e.target.value})} />
      <input aria-label="记忆到期时间" placeholder="可空；ISO时间，例如 2026-12-01T20:00:00+08:00" maxLength={40} value={draft.expires} onChange={(e) => onChange({...draft,expires:e.target.value})} />
    </details>
  </>;
}

export default function MemoryPanel({state,busy,run}:Props) {
  const api = window.astra!; const session = useGenerationSession(); const { micOn } = useVAD();
  const [draft,setDraft] = useState<Draft>(blank); const [type,setType] = useState<'preference'|'summary'>('preference');
  const [query,setQuery] = useState(''); const [selectedUser,setSelectedUser] = useState('');
  const [replacement,setReplacement] = useState('');
  const [selected,setSelected] = useState<string[]>([]); const [error,setError] = useState('');
  const [edits,setEdits] = useState<Record<string,ProposalEdit>>({});
  const [correction,setCorrection] = useState<{id:string;version:number;draft:Draft}|null>(null);
  const feature = state.mt1_memory_enabled === true && session.features.enabled && session.features.memory_enabled;
  const writable = feature && state.settings.enable_memory === true;
  const pending = state.memory_proposals.filter((row) => row.status === 'pending');
  const users = session.transcript.filter((row) => row.role === 'user');
  useEffect(() => {
    const available=new Set(state.memory_proposals.filter((row) => row.status === 'pending').map((row) => row.id));
    setEdits((old) => Object.fromEntries(Object.entries(old).filter(([key]) => available.has(key))));
  }, [state.memory_proposals]);
  useEffect(() => {
    const available = new Set(session.transcript.map((row) => row.message_id));
    setSelected((old) => old.filter((key) => available.has(key)));
    setSelectedUser((old) => available.has(old) ? old : '');
  }, [session.transcript]);
  const click = (event:React.MouseEvent,task:()=>void) => { if (event.isTrusted && !busy) { setError(''); try { task(); } catch (problem) { setError(problem instanceof Error ? problem.message : '操作未完成'); } } };
  const act = (promise:Promise<Result>,success?:()=>void) => void run(promise.then((result) => { if (result.ok) success?.(); return result; }));
  const remember = () => {
    if (!selectedUser || !writable || wsService.getCurrentState() !== 'OPEN') return;
    const requestId = crypto.randomUUID(); generationSession.trackCandidateOperation(requestId);
    wsService.sendMessage({type:'remember-input',request_id:requestId,selected_message_id:selectedUser});
  };
  const summarize = () => {
    if (!selected.length || selected.length > 20 || !writable || micOn || wsService.getCurrentState() !== 'OPEN') return;
    const request = generationSession.begin(crypto.randomUUID(),'summary');
    window.dispatchEvent(new Event('astra-stop-audio'));
    wsService.sendMessage({type:'summary-input',request_id:request.request_id,selected_message_ids:selected});
  };
  return <>
    <section><h3>长期记忆与授权</h3>
      <label><input type="checkbox" checked={Boolean(state.settings.enable_memory)} disabled={busy || (!feature && !state.settings.enable_memory)} onChange={(e) => { if (e.nativeEvent.isTrusted) act(api.updateSettings({enable_memory:e.target.checked})); }} />允许使用并逐条预览采纳长期记忆</label>
      <p>{feature ? '记忆增强已启用' : 'MT1记忆特性未启用，现有记录保留'} · 修订 {state.memory_revision ?? '未报告'}</p>
      <small>关闭会保留已采纳记录但不再使用。删除与可见聊天、导出、备份分别管理；不承诺清除所有历史副本或介质痕迹。权限和审批不能靠“记住”改写。</small>
      {!writable && <p>创建或采纳前需由你明确开启记忆；应用不会自动开启。</p>}
      {error && <p role="alert">{error}</p>}
    </section>
    <section><h3>记住这条 · 选择本人消息</h3>
      <select aria-label="选择要记住的本人消息" value={selectedUser} onChange={(e) => setSelectedUser(e.target.value)}><option value="">请选择当前会话的本人消息</option>{users.map((row) => <option key={row.message_id} value={row.message_id}>{row.content.slice(0,80)}</option>)}</select>
      {selectedUser && <p>{users.find((row) => row.message_id === selectedUser)?.content}</p>}
      <button disabled={!writable || !selectedUser || busy} onClick={(e) => click(e,remember)}>将选中消息建立候选</button><small>无需模型选对工具；后端按本会话消息ID绑定真实来源，建立候选后仍需预览采纳。</small>
    </section>
    <section><h3>手工输入 · 建立候选预览</h3>
      <select aria-label="记忆类型" value={type} onChange={(e) => {setType(e.target.value as typeof type);setReplacement('');}}><option value="preference">偏好</option><option value="summary">手写摘要</option></select>
      <DraftFields draft={draft} onChange={setDraft} projects={state.projects} label="手工记忆候选内容" />
      <select aria-label="明确选择要替代的旧记忆" value={replacement} onChange={(e) => setReplacement(e.target.value)}><option value="">不指定替代旧记录</option>{state.memories.filter((row) => row.type === type).map((row) => <option key={row.id} value={row.id}>替代 {row.id}@{row.version}：{row.content.slice(0,60)}</option>)}</select>
      <button disabled={!writable || !draft.content.trim() || busy} onClick={(e) => click(e,() => act(api.proposeMemory({type,...fields(draft),...(replacement ? {replacement_for:replacement} : {})}),() => {setDraft(blank);setReplacement('');}))}>创建候选供预览</button>
    </section>
    <section><h3>总结并保存本次聊天</h3><p>请明确勾选本会话范围，最多20条。模型最终回复属于未验证内容，不能仅凭其自述认定任务完成。</p>
      {session.transcript.length === 0 && <p>尚无可选择的后端权威会话条目。</p>}
      <div style={{maxHeight:260,overflow:'auto'}}>{session.transcript.map((row) => <article key={row.message_id}><label><input type="checkbox" checked={selected.includes(row.message_id)} onChange={(e) => { const checked=e.target.checked; setSelected((old) => checked ? old.length < 20 ? [...old,row.message_id] : old : old.filter((key) => key !== row.message_id)); }} />{row.role === 'user' ? '本人陈述' : 'AI最终回复 · 未验证'}</label><details><summary>{row.content.slice(0,100)}</summary><p>{row.content}</p><small>{row.message_id}</small></details></article>)}</div>
      <button disabled={!writable || !selected.length || busy || micOn || generationSession.isBusy()} onClick={(e) => click(e,summarize)}>生成已选 {selected.length} 条的摘要候选</button>
      <small>同一Gemma，普通模式、无工具、无额外记忆；与聊天共用生成槽。只提交选择的server IDs，不扫描其他会话。返回后仍须编辑预览并采纳。</small>
    </section>
    <section><h3>等待预览采纳 · {pending.length}</h3>{pending.map((row) => {
      const binding = {proposal_id:row.id,expected_version:row.version,content_hash:row.content_hash};
      const edit = edits[row.id]; const stale = edit && (edit.version !== row.version || edit.hash !== row.content_hash);
      const changed = edit && JSON.stringify(edit.draft) !== JSON.stringify(draftFrom(row));
      return <article key={`${row.id}:${row.version}`}>
        <Metadata row={row} /><small>预览到期：{stamp(row.preview_expires_at)}</small>
        <DraftFields draft={edit?.draft || draftFrom(row)} onChange={(value) => setEdits((old) => ({...old,[row.id]:{draft:value,version:old[row.id]?.version ?? row.version,hash:old[row.id]?.hash ?? row.content_hash}}))} projects={state.projects} label={`候选 ${row.id} 编辑预览`} />
        {stale && <p role="alert">候选已由其他操作更新；旧编辑不可沿用批准，请放弃旧编辑并重新预览当前版本。</p>}
        {row.conflicts?.length > 0 && <details open><summary>同主题已有记忆，请对照</summary>{row.conflicts.map((old:Row) => <p key={old.id}>旧 {old.id}@{old.version}：{old.content}</p>)}</details>}
        <div className="astra-row">
          {changed && !stale && <button disabled={!writable || busy} onClick={(e) => click(e,() => act(api.updateMemoryProposal({proposal_id:row.id,expected_version:edit.version,content_hash:edit.hash,...fields(edit.draft)}),() => setEdits((old) => {const next={...old};delete next[row.id];return next;})))}>更新候选后重新预览</button>}
          {edit && <button onClick={() => setEdits((old) => {const next={...old};delete next[row.id];return next;})}>放弃本地编辑，重新预览</button>}
          <button disabled={!writable || busy || Boolean(changed) || Boolean(stale) || !row.content_hash || !row.version} onClick={(e) => click(e,() => {act(api.acceptMemory(binding),() => generationSession.clearCandidate());})}>我已预览，采纳此版本</button>
          <button disabled={busy || !row.content_hash || !row.version} onClick={(e) => click(e,() => {act(api.rejectMemory(binding),() => generationSession.clearCandidate());})}>拒绝并清除候选正文</button>
        </div><small>修改后不能沿用旧hash/版本批准，须先更新并重新确认；来源由Core绑定。</small>
      </article>;
    })}</section>
    <section><h3>已采纳记忆</h3><input aria-label="搜索已采纳记忆" placeholder="搜索内容、标签或来源" value={query} onChange={(e) => setQuery(e.target.value)} />
      {state.memories.filter((row) => `${row.content} ${(row.topic_tags || []).join(' ')} ${row.source_kind || ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map((row) => <article key={row.id}><p>{row.content}</p><Metadata row={row} />
        <div className="astra-row"><button disabled={!writable || busy} onClick={(e) => click(e,() => setCorrection({id:row.id,version:row.version,draft:draftFrom(row)}))}>更正为新版本…</button><button className="danger" disabled={busy} onClick={(e) => click(e,() => {if(window.confirm('删除当前库中此版本记忆？引用它的旧派生摘要将失效，聊天及手动导出/备份不会自动删除。')) act(api.deleteMemory({memory_id:row.id,expected_version:row.version}));})}>删除</button></div>
      </article>)}
      {correction && <article><h3>更正预览</h3><DraftFields draft={correction.draft} onChange={(value) => setCorrection({...correction,draft:value})} projects={state.projects} label="更正后的记忆内容" /><button disabled={!writable || busy} onClick={(e) => click(e,() => act(api.updateMemory({memory_id:correction.id,expected_version:correction.version,...fields(correction.draft)}),() => setCorrection(null)))}>查看原生新旧对照并确认</button><button onClick={() => setCorrection(null)}>保留原记录，取消编辑</button></article>}
      <button disabled={busy} onClick={(e) => click(e,() => {act(api.exportMemory());})}>导出已采纳记录JSON…</button>
    </section>
  </>;
}
