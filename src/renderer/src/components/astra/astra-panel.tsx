import { useCallback, useEffect, useState } from 'react';
import type { AstraState, Result, Row } from '../../../../shared/astra';
import { useVAD } from '@/context/vad-context';
import { useMode } from '@/context/mode-context';
import { wsService } from '@/services/websocket-service';
import './astra-panel.css';
import ModelStatus from './model-status';
import { setVoiceOutputEnabled } from '@/utils/voice-output';
import MemoryPanel from './memory-panel';
import { generationSession } from '@/utils/generation-session';
import { useGenerationSession } from '@/hooks/utils/use-generation-session';
import HostAccessPanel from './host-access-panel';
import ApprovalPanel from './approval-panel';
import { companionStatus } from '@/utils/companion-status';
import CharacterMotionSettings from './character-motion-settings';
import CharacterAppearanceSettings from './character-appearance-settings';
import '@/product.css';

const emptyState: AstraState = { projects: [], todos: [], reminders: [], memories: [], memory_proposals: [], approvals: [], settings: {}, study_sessions: [], audit: [], services: [], apps: [], focus: 'off' };
const names = ['总览', '权限', '待办', '记忆', '学习', '审批'] as const;
const tabLabels:Record<typeof names[number],string>={总览:'常规',权限:'权限与访问',待办:'待办与提醒',记忆:'记忆与偏好',学习:'学习',审批:'操作记录'};
const errors: Record<string, string> = { CORE_OFFLINE: '本地核心服务未连接，请启动 Core 后重试', BACKEND_OFFLINE: '对话服务未连接', MEMORY_DISABLED: '请先开启长期记忆', NO_UI: '审批界面离线', CANCELLED: '已取消', EXPIRED: '请求已过期', STALE_APPROVAL: '请求已变化或过期，请刷新', FORBIDDEN: '此操作未授权', INVALID_PARAMS: '参数格式有误', PATH_DENIED: '此目录不可授权', LIMIT_EXCEEDED: '内容超过限制' };
Object.assign(errors,{MEMORY_FEATURE_DISABLED:'记忆增强特性已关闭；现有记录保留',VERSION_CONFLICT:'版本已改变，请重新读取并预览',PREVIEW_CHANGED:'候选已修改，请重新预览当前版本',STALE_PROPOSAL:'候选已变化或失效，请重新预览',STALE_MEMORY:'记忆已变化，请重新读取后更正',STALE_SOURCE:'来源范围已失效，请重新选择',SOURCE_SCOPE_BOUND:'来源绑定的作用域不可扩大',SCOPE_UNAUTHORIZED:'此项目范围未获授权',SENSITIVE_MEMORY_REJECTED:'检测到敏感内容，未创建记忆',PERMISSION_IS_NOT_MEMORY:'授权与审批规则不能保存为可执行记忆'});
const stamp = (text: any) => text ? new Date(typeof text === 'number' ? text * 1000 : text).toLocaleString('zh-CN') : '未设置';
const pretty = (data: unknown) => JSON.stringify(data, null, 2);

export default function AstraPanel(): JSX.Element | null {
  const api = window.astra;
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<typeof names[number]>('总览');
  const [state, setState] = useState<AstraState>(emptyState);
  const [connected, setConnected] = useState(false);
  const [backend, setBackend] = useState<Row>({});
  const [snapshot, setSnapshot] = useState<Row>({});
  const [notice, setNotice] = useState('');
  const [editor, setEditor] = useState<{ kind: 'todo'; id: string; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [details, setDetails] = useState('');
  const [title, setTitle] = useState('');
  const [notifyAt, setNotifyAt] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [appId, setAppId] = useState('');
  const [topic, setTopic] = useState('Java');
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const { micOn, startMic, stopMic } = useVAD();
  const { mode, setMode, setChatOpen } = useMode();
  const [wsState, setWsState] = useState(wsService.getCurrentState());
  const pending = state.approvals.filter((p) => p.status === 'pending');
  const generation = useGenerationSession();
  const applyCoreState = useCallback((data:AstraState,readStartedAt:number) => {
    setState(data); companionStatus.update(data); setVoiceOutputEnabled(Boolean(data.settings.voice_enabled));
    window.dispatchEvent(new CustomEvent('astra-focus', {detail:data.focus}));
    if (generationSession.revisionChanged(data.memory_revision)) window.dispatchEvent(new Event('astra-memory-invalidated'));
    const candidate=generationSession.getSnapshot().candidate;
    if(candidate && candidate.received_at_ms < readStartedAt && !data.memory_proposals.some((row) => row.id === candidate.proposal_id && row.status === 'pending')) generationSession.clearCandidate();
  }, []);

  const refresh = useCallback(async () => {
    if (!api) return;
    const readStartedAt=Date.now();const result = await api.state();
    setConnected(result.ok);if(!result.ok)companionStatus.update(null);
    if (result.ok && result.data) applyCoreState(result.data,readStartedAt);
  }, [api,applyCoreState]);
  useEffect(() => {
    if (!api) return;
    let alive = true;
    const poll = async () => {
      const readStartedAt=Date.now();const result = await api.state();
      if (!alive) return;
      setConnected(result.ok);if(!result.ok)companionStatus.update(null);
      if (result.ok && result.data) {
        applyCoreState(result.data,readStartedAt);
      }
      const status = await api.backendStatus();
      if (alive) {setBackend(status.ok ? status.data : {});if(status.ok)generationSession.setFeatures(status.data?.mt1);}
    };
    void poll(); const timer = window.setInterval(() => void poll(), 3000);
    const ws = wsService.onStateChange(setWsState);
    return () => { alive = false; clearInterval(timer); ws.unsubscribe(); };
  }, [api,applyCoreState]);
  useEffect(() => {
    const openMemory = () => {setOpen(true);setTab('记忆');setChatOpen(true);};
    const openAssistant = (event:Event) => {const requested=(event as CustomEvent).detail?.tab;if(names.includes(requested))setTab(requested);setOpen(true);setChatOpen(true);};
    window.addEventListener('astra-open-assistant',openAssistant);
    window.addEventListener('astra-open-memory',openMemory);
    return () => {window.removeEventListener('astra-open-memory',openMemory);window.removeEventListener('astra-open-assistant',openAssistant);};
  }, [setChatOpen]);
  useEffect(() => {if(generation.candidate)void refresh();}, [generation.candidate?.proposal_id,generation.candidate?.version,refresh]);
  useEffect(() => {const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setOpen(false);};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);}, []);
  useEffect(() => { if (pending.length) { setOpen(true); setTab('审批'); setChatOpen(true); } }, [pending.map((p) => p.id).join(','),setChatOpen]);
  const run = async (promise: Promise<Result>, showDetails = false) => {
    setBusy(true); setNotice('处理中…');
    try {
      const result = await promise;
      const receipt = result.data?.result || result.data;
      const resultNotice = result.data?.status === 'pending' ? result.data?.content_hash ? '记忆候选已建立，确认后才会保存' : '待你审核；本次操作尚未执行'
        : result.data?.status === 'denied' ? '已拒绝，本次操作未执行'
        : receipt?.success === false ? `操作返回失败${typeof receipt.exit_code === 'number' ? `（退出码 ${receipt.exit_code}）` : ''}，请查看执行回执`
          : '已收到本地核心确认';
      setNotice(result.ok ? resultNotice : (errors[result.error_code || ''] || `操作未完成：${result.error_code || 'UNKNOWN'}`));
      if (showDetails) setDetails(pretty(result));
      await refresh();
    } catch { setNotice('本地服务调用失败，请检查服务后重试'); }
    finally { setBusy(false); }
  };
  const click = (event: React.MouseEvent, task: () => void) => { if (event.isTrusted && !busy) task(); };
  if (!api) return <div className="astra-shell"><span className="astra-launch">权限、待办与记忆中心请使用 Astra 桌面版 · Web 仅提供本机对话</span></div>;
  return <div className="astra-shell">
    <button className="astra-launch" onClick={() => {setOpen(!open);if(!open)setChatOpen(true);}} aria-expanded={open}>✦ Astra 助手 {pending.length > 0 && <b>{pending.length}</b>}</button>
    <aside hidden={!open} className="astra-panel" aria-label="Astra 设置与活动">
      <header><div><strong>设置与活动</strong><small>记忆、访问权限和本地偏好，由你掌控</small></div><button aria-label="关闭设置" onClick={() => setOpen(false)}>×</button></header>
      <nav>{names.map((name) => <button key={name} className={tab === name ? 'selected' : ''} onClick={() => {setTab(name);setNotice('');}}>{tabLabels[name]}{name === '审批' && pending.length ? ` ${pending.length}` : ''}</button>)}</nav>
      <div role="status" className={`astra-status ${connected ? '' : 'offline'}`}>{connected ? '● 核心服务在线' : '○ 核心服务离线'} · 对话 {wsState === 'OPEN' ? '在线' : '离线'}<button onClick={() => { void refresh(); wsService.disconnect();wsService.connect('ws://127.0.0.1:12393/client-ws'); }}>重新连接</button></div>
      {notice && <div className="astra-notice" role="status"><span>{notice}</span><button aria-label="关闭提示" onClick={()=>setNotice('')}>×</button></div>}
      <div className="astra-body">
        {!connected&&<p className="astra-offline-note" role="alert">核心服务暂不可用，以下为上次读取的信息。草稿会保留，连接后再更改。</p>}
        {editor && <section aria-label="编辑内容"><h3>修改待办</h3><textarea aria-label="编辑后的内容" value={editor.value} maxLength={300} onChange={(e) => setEditor({ ...editor, value: e.target.value })} /><div className="astra-row"><button disabled={!editor.value.trim() || busy} onClick={(e) => click(e, () => { const item = editor; void run(api.updateTodo({ todo_id: item.id, title: item.value.trim() })); setEditor(null); })}>保存更改</button><button onClick={() => setEditor(null)}>取消</button></div></section>}

        {tab === '总览' && <>
          <CharacterMotionSettings />
          <CharacterAppearanceSettings />
          <section><h3>陪伴与专注</h3><p>对话与语音在本机运行。聊天记录与长期记忆分别管理；关闭记忆不会自动删除聊天记录。</p>
            <div className="astra-row">{(['work', 'rest', 'off'] as const).map((value, i) => <button key={value} className={state.focus === value ? 'active' : ''} disabled={busy} onClick={(e) => click(e, () => void run(api.setFocus(value)))}>{['工作专注', '休闲陪伴', '关闭主动提醒'][i]}</button>)}</div>
            <small>工作时减少动画打扰；提醒按你的设置保留，不主动插话。</small>
          </section>
          <section><h3>语音与隐私</h3><p>按下“开始录音”后才会请求麦克风。再次点击结束并发送，或在 60 秒后自动结束。</p>
            <div className="astra-row"><button className={micOn ? 'danger' : ''} onClick={(e) => click(e, () => { if (micOn) stopMic(); else void startMic(); })}>{micOn ? '● 结束并发送' : '开始录音'}</button><button onClick={(e) => click(e, () => { stopMic(); window.dispatchEvent(new Event('astra-stop-audio')); })}>停止全部语音</button></div>
            <label><input type="checkbox" checked={Boolean(state.settings.voice_enabled)} onChange={(e) => { if (e.nativeEvent.isTrusted) void run(api.updateSettings({ voice_enabled: e.target.checked })); }} />允许本地语音回复</label>
            <p className="astra-muted">摄像头与屏幕捕获关闭；云端模型和云端语音关闭。</p>
          </section>
          <details className="astra-advanced"><summary>本地模型与运行详情</summary><ModelStatus status={backend} /></details>
          <section><h3>本机运行状态</h3><p>需要时查看当前资源，不持续扫描你的工作内容。</p><button disabled={busy} onClick={(e) => click(e, () => { void api.systemSnapshot().then((r) => { if (r.ok) setSnapshot(r.data); else setNotice('暂时无法读取本机状态，请稍后重试'); }); })}>刷新资源状态</button>{Object.keys(snapshot).length>0 && <><div className="astra-resource-grid"><div><small>CPU 使用率</small><strong>{typeof snapshot.cpu?.percent==='number'?`${snapshot.cpu.percent.toFixed(0)}%`:'未报告'}</strong></div><div><small>内存使用率</small><strong>{typeof snapshot.memory?.percent==='number'?`${snapshot.memory.percent.toFixed(0)}%`:'未报告'}</strong></div><div><small>磁盘可用</small><strong>{typeof snapshot.disk?.free==='number'?`${(snapshot.disk.free/2**30).toFixed(1)} GB`:'未报告'}</strong></div></div><details className="astra-advanced"><summary>GPU、进程与完整读数</summary><pre>{pretty(snapshot)}</pre></details></>}</section>
          <section><h3>窗口模式</h3><p>当前：{mode === 'window' ? '普通窗口（稳定）' : '透明桌宠'}</p><button onClick={() => setMode(mode === 'window' ? 'pet' : 'window')}>{mode === 'window' ? '切换透明桌宠' : '返回普通窗口'}</button><small>桌宠通过应用内 XWayland 兼容运行；点击角色聊天，拖动角色移动，右键打开位置和置顶菜单。</small></section>
        </>}
        {tab === '权限' && <>
          <HostAccessPanel status={connected?state.host_access:undefined} />
          <section><h3>项目只读授权</h3><p>仅选择一个具体项目；敏感文件与符号链接始终排除。读取授权不会允许代码上传或执行。</p><button disabled={busy} onClick={(e) => click(e, () => void run(api.grantProject()))}>选择项目目录…</button>
            {state.projects.length === 0 && <p>尚未授权任何项目。</p>}{state.projects.map((row) => <article key={row.id}><b>{row.label || '已授权项目'}</b><p className="astra-path">{row.path}</p><button className="danger" onClick={(e) => click(e, () => void run(api.revokeProject(row.id)))}>撤销只读授权</button></article>)}
          </section>
          <details className="astra-advanced"><summary>高级：服务查询白名单</summary><section><h3>服务白名单</h3><form onSubmit={(e) => { e.preventDefault(); if (e.nativeEvent.isTrusted && serviceId) void run(api.allowService(serviceId, true)); }}><input aria-label="服务 ID" placeholder="例如 ollama.service" value={serviceId} maxLength={128} onChange={(e) => setServiceId(e.target.value)} /><button disabled={busy}>允许只读查询</button></form>
            {state.services.map((row) => { const id = row.service_id || row.id; return <article key={id}><b>{id}</b><div className="astra-row"><button onClick={(e) => click(e, () => void run(api.serviceStatus(id), true))}>状态</button><button onClick={(e) => click(e, () => void run(api.serviceLogs(id), true))}>最近日志</button><button onClick={(e) => click(e, () => void run(api.allowService(id, false)))}>撤销</button></div></article>; })}
          </section>
          </details><details className="astra-advanced"><summary>高级：应用启动白名单</summary><section><h3>程序启动白名单</h3><form onSubmit={(e) => { e.preventDefault(); if (e.nativeEvent.isTrusted && appId) void run(api.allowApp(appId, true)); }}><input aria-label="应用 ID" placeholder="org.gnome.Calculator.desktop" value={appId} maxLength={128} onChange={(e) => setAppId(e.target.value)} /><button disabled={busy}>加入白名单</button></form>
            {state.apps.map((row) => { const id = row.app_id || row.id; return <article key={id}><b>{id}</b><div className="astra-row"><button onClick={(e) => click(e, () => void run(api.launchApp(id), true))}>请求启动（需审批）</button><button onClick={(e) => click(e, () => void run(api.allowApp(id, false)))}>撤销</button></div></article>; })}
          </section></details><section><h3>数据出境</h3><p>对话模型和语音继续在本机运行。完整本机终端工具可以调用网络程序；这与对话界面的云模型开关是不同能力。</p></section>
        </>}
        {tab === '待办' && <>
          <section><h3>新建待办与提醒</h3><input aria-label="待办标题" placeholder="写下要做的事" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} /><div className="astra-row"><button disabled={!title.trim() || busy} onClick={(e) => click(e, () => { void run(api.createTodo({ title: title.trim(), idempotency_key: crypto.randomUUID() })); setTitle(''); })}>添加待办</button></div>
            <label>一次性提醒（本机时区）<input type="datetime-local" value={notifyAt} onChange={(e) => setNotifyAt(e.target.value)} /></label><button disabled={!title.trim() || !notifyAt || busy} onClick={(e) => click(e, () => { void run(api.createReminder({ title: title.trim(), notify_at: new Date(notifyAt).toISOString(), idempotency_key: crypto.randomUUID() })); setTitle(''); })}>设置提醒</button>
          </section>
          <section><h3>待办列表</h3>{state.todos.length === 0 && <p>暂无待办。</p>}{state.todos.map((row) => <article key={row.id}><b>{row.status === 'completed' ? '✓ ' : '○ '}{row.title}</b><small>{row.status} · {stamp(row.due_at)}</small><div className="astra-row"><button disabled={busy || row.status === 'completed'} onClick={(e) => click(e, () => void run(api.completeTodo(row.id)))}>完成</button><button onClick={(e) => click(e, () => { setEditor({ kind: 'todo', id: row.id, value: row.title }); })}>修改</button><button className="danger" onClick={(e) => click(e, () => { if (window.confirm(`删除待办“${row.title}”？`)) void run(api.deleteTodo(row.id)); })}>删除</button></div></article>)}</section>
          <section><h3>提醒与补记</h3>{state.reminders.map((row) => <article key={row.id}><b>{row.title}</b><small>{stamp(row.notify_at)} · {row.status}</small>{row.status === 'pending' && <button onClick={(e) => click(e, () => void run(api.cancelReminder(row.id)))}>取消提醒</button>}</article>)}<small>休眠错过的提醒标为 missed，避免恢复后重复弹出；已触发记录保留在此处。</small></section>
        </>}
        <div hidden={tab !== '记忆'}><MemoryPanel state={state} busy={busy||!connected} run={run} /></div>
        {tab === '学习' && <>
          <section><h3>练习与错题复习</h3><select aria-label="学习主题" value={topic} onChange={(e) => setTopic(e.target.value)}>{['Java', 'Go', '408', 'C'].map((value) => <option key={value}>{value}</option>)}</select><button disabled={busy} onClick={(e) => click(e, () => void run(api.createStudy({ topic, difficulty: 'basic', count: 5 })))}>开始 5 题基础练习</button><small>本地参考题库，确定性批改；不冒充模型生成或权威考试答案。</small></section>
          {[...state.study_sessions].reverse().map((row) => <section key={row.id}><h3>{row.topic} · {stamp(row.created_at)}</h3><small>来源：{row.source}</small>{row.questions?.map((question: Row, index: number) => <article key={index}><b>{index + 1}. {question.question}</b>{question.options && <p>{pretty(question.options)}</p>}{!row.result ? <textarea aria-label={`第${index + 1}题答案`} value={answers[row.id]?.[index] || ''} maxLength={2000} onChange={(e) => setAnswers((old) => { const values = [...(old[row.id] || Array(row.questions.length).fill(''))]; values[index] = e.target.value; return { ...old, [row.id]: values }; })} /> : <><p>我的答案：{row.result.items?.[index]?.answer}</p><p>{row.result.items?.[index]?.correct ? '✓ 正确' : '待复习'} · 参考：{question.reference_answer}</p><p>解析：{question.explanation}</p><p>易错点：{question.pitfall}</p><p>加分点：{question.bonus}</p></>}</article>)}{row.result ? <b>得分：{row.result.score} / {row.result.total}</b> : <button disabled={busy} onClick={(e) => click(e, () => void run(api.submitStudy({ session_id: row.id, answers: answers[row.id] || Array(row.questions?.length || 5).fill('') })))}>提交并批改</button>}</section>)}
        </>}
        {tab === '审批' && <ApprovalPanel state={state} busy={busy||!connected} run={run} />}
        {details && <details open><summary>查询结果</summary><pre>{details}</pre><button onClick={() => setDetails('')}>清除显示</button></details>}
      </div>
      <footer>本地模型与数据 · 操作以真实回执为准</footer>
    </aside>
  </div>;
}
