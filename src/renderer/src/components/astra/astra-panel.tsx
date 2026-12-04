import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { FiArrowLeft, FiX, FiSliders, FiUser, FiShield, FiCheckSquare, FiBook, FiClock, FiRefreshCw, FiCheckCircle, FiGlobe, FiImage } from 'react-icons/fi';
import type { AstraState, CompanionStyle, Result, Row } from '../../../../shared/astra';
import { useVAD } from '@/context/vad-context';
import { useMode } from '@/context/mode-context';
import { wsService } from '@/services/websocket-service';
import './astra-panel.css';
import ModelStatus from './model-status';
import { setVoiceOutputEnabled } from '@/utils/voice-output';
import { generationSession } from '@/utils/generation-session';
import HostAccessPanel from './host-access-panel';
import ApprovalPanel from './approval-panel';
import { companionStatus } from '@/utils/companion-status';
import CharacterMotionSettings from './character-motion-settings';
import CharacterAppearanceSettings from './character-appearance-settings';
import WebSearchPanel from '../search/web-search-panel';
import '@/product.css';
import { settingsSections, settingsSection, resolveSettingsSection, type SettingsSection } from './settings-navigation';
import './settings-workspace.css';

const MaterialLibrary = lazy(() => import('./material-library'));

const emptyState: AstraState = { projects: [], todos: [], reminders: [], memories: [], memory_proposals: [], approvals: [], settings: {}, study_sessions: [], audit: [], services: [], apps: [], focus: 'off' };
const sectionIcons = { 总览: FiSliders, 角色: FiUser, 素材: FiImage, 权限: FiShield, 待办: FiCheckSquare, 搜索: FiGlobe, 学习: FiBook, 审批: FiClock };
const companionStyles: { value: CompanionStyle; label: string; description: string }[] = [
  { value: 'professional', label: '工作助手', description: '简洁直接，优先推进工作和学习任务。' },
  { value: 'warm', label: '自然陪伴', description: '轻松、友好，按对话自然回应。' },
  { value: 'close', label: '亲密陪伴', description: '语气更亲昵，也可以俏皮一点。' },
];
const focusableSelector = 'button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';
const errors: Record<string, string> = { CORE_OFFLINE: '本地核心服务未连接，请启动 Core 后重试', BACKEND_OFFLINE: '对话服务未连接', MEMORY_DISABLED: '请先开启长期记忆', NO_UI: '审批界面离线', CANCELLED: '已取消', EXPIRED: '请求已过期', STALE_APPROVAL: '请求已变化或过期，请刷新', FORBIDDEN: '此操作未授权', INVALID_PARAMS: '参数格式有误', PATH_DENIED: '此目录不可授权', LIMIT_EXCEEDED: '内容超过限制' };
Object.assign(errors,{MEMORY_FEATURE_DISABLED:'记忆增强特性已关闭；现有记录保留',VERSION_CONFLICT:'版本已改变，请重新读取并预览',PREVIEW_CHANGED:'候选已修改，请重新预览当前版本',STALE_PROPOSAL:'候选已变化或失效，请重新预览',STALE_MEMORY:'记忆已变化，请重新读取后更正',STALE_SOURCE:'来源范围已失效，请重新选择',SOURCE_SCOPE_BOUND:'来源绑定的作用域不可扩大',SCOPE_UNAUTHORIZED:'此项目范围未获授权',SENSITIVE_MEMORY_REJECTED:'检测到敏感内容，未创建记忆',PERMISSION_IS_NOT_MEMORY:'授权与审批规则不能保存为可执行记忆'});
const stamp = (text: any) => text ? new Date(typeof text === 'number' ? text * 1000 : text).toLocaleString('zh-CN') : '未设置';
const pretty = (data: unknown) => JSON.stringify(data, null, 2);

export default function AstraPanel(): JSX.Element | null {
  const api = window.astra;
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<SettingsSection>('总览');
  const panelRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const latestStateRead = useRef(0);
  const mounted = useRef(true);
  const [checkedConnection, setCheckedConnection] = useState(false);
  const [hasState, setHasState] = useState(false);
  const [state, setState] = useState<AstraState>(emptyState);
  const [connected, setConnected] = useState(false);
  const [backend, setBackend] = useState<Row>({});
  const [snapshot, setSnapshot] = useState<Row>({});
  const [notice, setNotice] = useState('');
  const [editor, setEditor] = useState<{ kind: 'todo'; id: string; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [details, setDetails] = useState('');
  const [detailsSection, setDetailsSection] = useState<SettingsSection | null>(null);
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
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const applyCoreState = useCallback((data:AstraState,_readStartedAt:number) => {
    setState(data); setHasState(true); companionStatus.update(data); setVoiceOutputEnabled(Boolean(data.settings.voice_enabled));
    window.dispatchEvent(new CustomEvent('astra-core-state', { detail: data }));
    window.dispatchEvent(new CustomEvent('astra-focus', {detail:data.focus}));
    if (generationSession.revisionChanged(data.memory_revision)) window.dispatchEvent(new Event('astra-memory-invalidated'));
  }, []);

  const refresh = useCallback(async () => {
    if (!api) return;
    const readStartedAt = Date.now();
    let result: Result;
    try { result = await api.state(); }
    catch { result = { ok: false, error_code: 'CORE_OFFLINE' }; }
    if (!mounted.current || readStartedAt < latestStateRead.current) return;
    latestStateRead.current = readStartedAt;
    setCheckedConnection(true); setConnected(result.ok);
    if (result.ok && result.data) applyCoreState(result.data, readStartedAt);
    else companionStatus.update(null);
  }, [api, applyCoreState]);
  useEffect(() => {
    if (!api) return;
    let alive = true;
    const poll = async () => {
      await refresh();
      try {
        const status = await api.backendStatus();
        if (alive) { setBackend(status.ok ? status.data : {}); if (status.ok) generationSession.setFeatures(status.data?.mt1); }
      } catch { if (alive) setBackend({}); }
    };
    void poll(); const timer = window.setInterval(() => void poll(), 3000);
    const ws = wsService.onStateChange(setWsState);
    return () => { alive = false; clearInterval(timer); ws.unsubscribe(); };
  }, [api, applyCoreState, refresh]);
  useEffect(() => {
    const openAssistant = (event:Event) => {const requested=resolveSettingsSection((event as CustomEvent).detail?.tab);if(requested)setTab(requested);setOpen(true);setChatOpen(true);};
    window.addEventListener('astra-open-assistant',openAssistant);
    return () => {window.removeEventListener('astra-open-assistant',openAssistant);};
  }, [setChatOpen]);
  useEffect(() => {
    if (!open || !api) return;
    const previous = document.activeElement;
    if (previous instanceof HTMLElement && !panelRef.current?.contains(previous)) restoreFocusRef.current = previous;
    const frame = requestAnimationFrame(() => closeRef.current?.focus({ preventScroll: true }));
    const keyboard = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); return; }
      if (event.key !== 'Tab') return;
      const elements = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(focusableSelector) || [])
        .filter(element => !element.closest('[hidden]') && element.getClientRects().length > 0);
      const first = elements[0], last = elements[elements.length - 1];
      if (!first || !last) { event.preventDefault(); closeRef.current?.focus(); return; }
      const outside = !panelRef.current?.contains(document.activeElement);
      if (event.shiftKey && (outside || document.activeElement === first)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (outside || document.activeElement === last)) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', keyboard);
    return () => {
      cancelAnimationFrame(frame); window.removeEventListener('keydown', keyboard);
      const target = restoreFocusRef.current;
      if (target?.isConnected && target.getClientRects().length) target.focus({ preventScroll: true });
      else document.querySelector<HTMLTextAreaElement>('[aria-label="消息输入框"]')?.focus({ preventScroll: true });
    };
  }, [open, api]);
  useEffect(() => { bodyRef.current?.scrollTo({ top: 0 }); }, [tab]);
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
      if (showDetails) { setDetails(pretty(result)); setDetailsSection(tab); }
      await refresh();
    } catch { setNotice('本地服务调用失败，请检查服务后重试'); }
    finally { setBusy(false); }
  };
  const unavailable = busy || !connected;
  const page = settingsSection(tab);
  const click = (event: React.MouseEvent, task: () => void) => { if (event.isTrusted && !unavailable) task(); };
  if (!api) return <div className="astra-shell"><span className="astra-launch">权限与待办中心请使用 Astra 桌面版 · Web 仅提供本机对话</span></div>;
  return <div className="astra-shell">
    <button className="astra-launch" onClick={() => {setOpen(!open);if(!open)setChatOpen(true);}} aria-expanded={open}>✦ Astra 助手 {pending.length > 0 && <b>{pending.length}</b>}</button>
    {open && <div className="astra-settings-backdrop" aria-hidden="true" onMouseDown={() => setOpen(false)} />}
    <aside ref={panelRef} hidden={!open} className="astra-panel astra-settings-panel" role="dialog" aria-modal="true" aria-labelledby="astra-settings-title" aria-describedby="astra-settings-description">
      <header className="astra-settings-header">
        <div className="astra-settings-heading"><button type="button" className="astra-settings-back" aria-label="返回聊天" title="返回聊天" onClick={() => setOpen(false)}><FiArrowLeft /></button><div><strong id="astra-settings-title">设置与活动</strong><small id="astra-settings-description">让 Astra 按你的方式陪伴与工作</small></div></div>
        <button ref={closeRef} type="button" className="astra-settings-close" aria-label="关闭设置" title="关闭设置 · Esc" onClick={() => setOpen(false)}><FiX /></button>
      </header>
      <div className="astra-settings-workspace">
        <nav className="astra-settings-navigation" aria-label="设置分类">
          {settingsSections.map((section, index) => { const Icon = sectionIcons[section.id]; return <div key={section.id}>
            {(index === 0 || settingsSections[index - 1].group !== section.group) && <span className="astra-settings-nav-label">{section.group}</span>}
            <button type="button" className={tab === section.id ? 'selected' : ''} aria-current={tab === section.id ? 'page' : undefined}
              onClick={() => { setTab(section.id); setNotice(''); }}><Icon aria-hidden="true" /><span>{section.label}</span>{section.id === '审批' && pending.length > 0 && <b>{pending.length}</b>}</button>
          </div>; })}
          <div className="astra-settings-nav-footer"><FiShield aria-hidden="true" /><span>操作权限由你掌控</span></div>
        </nav>
        <div className="astra-settings-content">
          <div className="astra-settings-page-heading"><h2>{page.label}</h2><p>{page.description}</p></div>
          <div role="status" className={`astra-status astra-settings-connection ${!checkedConnection ? 'loading' : connected ? '' : 'offline'}`}>
            <span>{!checkedConnection ? '正在连接本地服务…' : connected ? <><FiCheckCircle aria-hidden="true" />本地服务已连接<span className="astra-settings-chat-connection"> · 对话{wsState === 'OPEN' ? '在线' : '暂不可用'}</span></> : '本地服务暂未连接'}</span>
            <button type="button" title={wsState === 'OPEN' ? '刷新本地服务状态' : '重新连接对话并刷新设置'} onClick={() => { void refresh(); if (wsState !== 'OPEN') { wsService.disconnect(); wsService.connect('ws://127.0.0.1:12393/client-ws'); } }}><FiRefreshCw /><span>{connected && wsState === 'OPEN' ? '刷新状态' : '重试连接'}</span></button>
          </div>
          {notice && <div className="astra-notice" role="status"><span>{notice}</span><button type="button" aria-label="关闭提示" onClick={() => setNotice('')}><FiX /></button></div>}
          <div ref={bodyRef} className="astra-body astra-settings-body" aria-busy={busy || !checkedConnection}>
            {!connected && checkedConnection && <p className="astra-offline-note" role="alert">{hasState ? '当前显示上次读取的信息。草稿已保留，重新连接后可继续修改。' : '启动 Astra 本地服务后可读取设置。你仍可调整本机角色外观与动作。'}</p>}
        {editor && tab === '待办' && <section aria-label="编辑内容"><h3>修改待办</h3><textarea aria-label="编辑后的内容" value={editor.value} maxLength={300} onChange={(e) => setEditor({ ...editor, value: e.target.value })} /><div className="astra-row"><button disabled={!editor.value.trim() || unavailable} onClick={(e) => click(e, () => { const item = editor; void run(api.updateTodo({ todo_id: item.id, title: item.value.trim() })); setEditor(null); })}>保存更改</button><button onClick={() => setEditor(null)}>取消</button></div></section>}

        {tab === '总览' && <>
          <section><h3>陪伴与专注</h3><p>模型和语音在本机运行，网页搜索需要联网。Astra 会自动在后台总结对话风格与长期记忆。</p>
            <div className="astra-row">{(['work', 'rest', 'off'] as const).map((value, i) => <button key={value} className={hasState && state.focus === value ? 'active' : ''} disabled={unavailable} onClick={(e) => click(e, () => void run(api.setFocus(value)))}>{['工作专注', '休闲陪伴', '关闭主动提醒'][i]}</button>)}</div>
            <small>工作时减少动画打扰；提醒按你的设置保留，不主动插话。</small>
          </section>
          <details className="astra-advanced"><summary>本地模型与运行详情</summary><ModelStatus status={backend} /></details>
          <section><h3>本机运行状态</h3><p>需要时查看当前资源，不持续扫描你的工作内容。</p><button disabled={unavailable} onClick={(e) => click(e, () => { void api.systemSnapshot().then((r) => { if (r.ok) setSnapshot(r.data); else setNotice('暂时无法读取本机状态，请稍后重试'); }); })}>刷新资源状态</button>{Object.keys(snapshot).length>0 && <><div className="astra-resource-grid"><div><small>CPU 使用率</small><strong>{typeof snapshot.cpu?.percent==='number'?`${snapshot.cpu.percent.toFixed(0)}%`:'未报告'}</strong></div><div><small>内存使用率</small><strong>{typeof snapshot.memory?.percent==='number'?`${snapshot.memory.percent.toFixed(0)}%`:'未报告'}</strong></div><div><small>磁盘可用</small><strong>{typeof snapshot.disk?.free==='number'?`${(snapshot.disk.free/2**30).toFixed(1)} GB`:'未报告'}</strong></div></div><details className="astra-advanced"><summary>GPU、进程与完整读数</summary><pre>{pretty(snapshot)}</pre></details></>}</section>
          <section><h3>窗口模式</h3><p>当前：{mode === 'window' ? '普通窗口（稳定）' : '透明桌宠'}</p><button onClick={() => setMode(mode === 'window' ? 'pet' : 'window')}>{mode === 'window' ? '切换透明桌宠' : '返回普通窗口'}</button><small>桌宠通过应用内 XWayland 兼容运行；点击角色聊天，拖动角色移动，右键打开位置和置顶菜单。</small></section>
        </>}
        {tab === '素材' && open && <Suspense fallback={<p role="status">正在打开素材库…</p>}><MaterialLibrary /></Suspense>}
        {tab === '角色' && <>
          <section>
            <h3>陪伴风格</h3>
            <p>选择 Astra 和你聊天时的语气。工作专注仍优先保持简洁。</p>
            <div className="astra-row" role="group" aria-label="陪伴风格">
              {companionStyles.map(({ value, label }) => {
                const selected = state.settings.companion_style === value;
                return <button key={value} type="button" className={selected ? 'active' : ''}
                  aria-pressed={selected} disabled={unavailable}
                  onClick={(event) => click(event, () => {
                    if (!selected) void run(api.updateSettings({ companion_style: value }));
                  })}>{label}</button>;
              })}
            </div>
            <small>{companionStyles.find(({ value }) => value === state.settings.companion_style)?.description
              || '连接后读取陪伴风格。'} 你主动提出时，亲密陪伴可以进行成年人自愿的露骨角色互动。</small>
          </section>
          <section>
            <h3>自动对话风格与记忆</h3>
            <label><input type="checkbox" disabled={unavailable}
              checked={state.settings.enable_memory === true && state.settings.auto_memory_enabled === true}
              onChange={(event) => {
                if (event.nativeEvent.isTrusted && !unavailable) {
                  const enabled = event.target.checked;
                  void run(api.updateSettings({ enable_memory: enabled, auto_memory_enabled: enabled }));
                }
              }} />自动总结对话风格并形成长期记忆（仅本机运行）</label>
            <p>{state.dialogue_style?.summary
              ? `当前习得风格：${state.dialogue_style.summary}`
              : '日常聊天几轮后，Astra 会自动总结你的沟通习惯和值得记住的信息，无需手动管理。'}</p>
            <div className="astra-row">
              <small>已自动沉淀 {state.memories.length} 条长期记忆</small>
              {(state.memories.length > 0 || Boolean(state.dialogue_style?.summary)) && (
                <button type="button" disabled={unavailable}
                  onClick={(event) => click(event, () => void run(api.resetAutoMemory()))}>
                  重置风格与记忆
                </button>
              )}
            </div>
          </section>
          <CharacterMotionSettings />
          <CharacterAppearanceSettings />
          <section><h3>语音与隐私</h3><p>按下“开始录音”后才会请求麦克风。再次点击结束并发送，或在 60 秒后自动结束。</p>
            <div className="astra-row"><button className={micOn ? 'danger' : ''} disabled={!micOn && unavailable} onClick={(e) => { if (!e.isTrusted) return; if (micOn) stopMic(); else if (!unavailable) void startMic(); }}>{micOn ? '● 结束并发送' : '开始录音'}</button><button onClick={(e) => { if (e.isTrusted) { stopMic(); window.dispatchEvent(new Event('astra-stop-audio')); } }}>停止全部语音</button></div>
            <label><input type="checkbox" disabled={unavailable} checked={Boolean(state.settings.voice_enabled)} onChange={(e) => { if (e.nativeEvent.isTrusted && !unavailable) void run(api.updateSettings({ voice_enabled: e.target.checked })); }} />{hasState ? '允许本地语音回复' : '连接后读取语音回复设置'}</label>
            <p className="astra-muted">摄像头与屏幕捕获关闭；云端模型和云端语音关闭。</p>
          </section>
        </>}
        {tab === '权限' && <>
          <HostAccessPanel status={connected?state.host_access:undefined} />
          <section><h3>项目只读授权</h3><p>仅选择一个具体项目；敏感文件与符号链接始终排除。读取授权不会允许代码上传或执行。</p><button disabled={unavailable} onClick={(e) => click(e, () => void run(api.grantProject()))}>选择项目目录…</button>
            {state.projects.length === 0 && <p>{hasState ? '尚未授权任何项目。' : '连接后可查看已有项目授权。'}</p>}{state.projects.map((row) => <article key={row.id}><b>{row.label || '已授权项目'}</b><p className="astra-path">{row.path}</p><button className="danger" onClick={(e) => click(e, () => void run(api.revokeProject(row.id)))}>撤销只读授权</button></article>)}
          </section>
          <details className="astra-advanced"><summary>高级：服务查询白名单</summary><section><h3>服务白名单</h3><form onSubmit={(e) => { e.preventDefault(); if (e.nativeEvent.isTrusted && !unavailable && serviceId) void run(api.allowService(serviceId, true)); }}><input aria-label="服务 ID" placeholder="例如 ollama.service" value={serviceId} maxLength={128} onChange={(e) => setServiceId(e.target.value)} /><button disabled={unavailable}>允许只读查询</button></form>
            {state.services.map((row) => { const id = row.service_id || row.id; return <article key={id}><b>{id}</b><div className="astra-row"><button onClick={(e) => click(e, () => void run(api.serviceStatus(id), true))}>状态</button><button onClick={(e) => click(e, () => void run(api.serviceLogs(id), true))}>最近日志</button><button onClick={(e) => click(e, () => void run(api.allowService(id, false)))}>撤销</button></div></article>; })}
          </section>
          </details><details className="astra-advanced"><summary>高级：应用启动白名单</summary><section><h3>程序启动白名单</h3><form onSubmit={(e) => { e.preventDefault(); if (e.nativeEvent.isTrusted && !unavailable && appId) void run(api.allowApp(appId, true)); }}><input aria-label="应用 ID" placeholder="org.gnome.Calculator.desktop" value={appId} maxLength={128} onChange={(e) => setAppId(e.target.value)} /><button disabled={unavailable}>加入白名单</button></form>
            {state.apps.map((row) => { const id = row.app_id || row.id; return <article key={id}><b>{id}</b><div className="astra-row"><button onClick={(e) => click(e, () => void run(api.launchApp(id), true))}>请求启动（需审批）</button><button onClick={(e) => click(e, () => void run(api.allowApp(id, false)))}>撤销</button></div></article>; })}
          </section></details><section><h3>数据出境</h3><p>对话模型和语音继续在本机运行。完整本机终端工具可以调用网络程序；这与对话界面的云模型开关是不同能力。</p></section>
        </>}
        {tab === '待办' && <>
          <section><h3>新建待办与提醒</h3><input aria-label="待办标题" placeholder="写下要做的事" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} /><div className="astra-row"><button disabled={!title.trim() || unavailable} onClick={(e) => click(e, () => { void run(api.createTodo({ title: title.trim(), idempotency_key: crypto.randomUUID() })); setTitle(''); })}>添加待办</button></div>
            <label>一次性提醒（本机时区）<input type="datetime-local" value={notifyAt} onChange={(e) => setNotifyAt(e.target.value)} /></label><button disabled={!title.trim() || !notifyAt || unavailable} onClick={(e) => click(e, () => { void run(api.createReminder({ title: title.trim(), notify_at: new Date(notifyAt).toISOString(), idempotency_key: crypto.randomUUID() })); setTitle(''); })}>设置提醒</button>
          </section>
          <section><h3>待办列表</h3>{state.todos.length === 0 && <p className="astra-empty-state">还没有待办。先记下一件想完成的小事。</p>}{state.todos.map((row) => <article key={row.id}><b>{row.status === 'completed' ? '✓ ' : '○ '}{row.title}</b><small>{row.status === 'completed' ? '已完成' : '待完成'} · {row.due_at ? stamp(row.due_at) : '未设置截止时间'}</small><div className="astra-row"><button disabled={unavailable || row.status === 'completed'} onClick={(e) => click(e, () => void run(api.completeTodo(row.id)))}>完成</button><button onClick={(e) => click(e, () => { setEditor({ kind: 'todo', id: row.id, value: row.title }); })}>修改</button><button className="danger" onClick={(e) => click(e, () => { if (window.confirm(`删除待办“${row.title}”？`)) void run(api.deleteTodo(row.id)); })}>删除</button></div></article>)}</section>
          <section><h3>提醒与补记</h3>{state.reminders.map((row) => <article key={row.id}><b>{row.title}</b><small>{stamp(row.notify_at)} · {{pending:'等待提醒',fired:'已提醒',missed:'已错过',cancelled:'已取消'}[row.status as string] || '状态待核实'}</small>{row.status === 'pending' && <button onClick={(e) => click(e, () => void run(api.cancelReminder(row.id)))}>取消提醒</button>}</article>)}{state.reminders.length === 0 && <p className="astra-empty-state">还没有提醒。添加一条，让 Astra 在约定时间提醒你。</p>}<small>休眠时错过的提醒会记录在此处，恢复后不重复弹出。</small></section>
        </>}
        {tab === '学习' && <>
          <section><h3>练习与错题复习</h3><select aria-label="学习主题" value={topic} onChange={(e) => setTopic(e.target.value)}>{['Java', 'Go', '408', 'C'].map((value) => <option key={value}>{value}</option>)}</select><button disabled={unavailable} onClick={(e) => click(e, () => void run(api.createStudy({ topic, difficulty: 'basic', count: 5 })))}>开始 5 题基础练习</button><small>本地参考题库，确定性批改；不冒充模型生成或权威考试答案。</small></section>
          {[...state.study_sessions].reverse().map((row) => <section key={row.id}><h3>{row.topic} · {stamp(row.created_at)}</h3><small>来源：{row.source}</small>{row.questions?.map((question: Row, index: number) => <article key={index}><b>{index + 1}. {question.question}</b>{question.options && <p>{pretty(question.options)}</p>}{!row.result ? <textarea aria-label={`第${index + 1}题答案`} value={answers[row.id]?.[index] || ''} maxLength={2000} onChange={(e) => setAnswers((old) => { const values = [...(old[row.id] || Array(row.questions.length).fill(''))]; values[index] = e.target.value; return { ...old, [row.id]: values }; })} /> : <><p>我的答案：{row.result.items?.[index]?.answer}</p><p>{row.result.items?.[index]?.correct ? '✓ 正确' : '待复习'} · 参考：{question.reference_answer}</p><p>解析：{question.explanation}</p><p>易错点：{question.pitfall}</p><p>加分点：{question.bonus}</p></>}</article>)}{row.result ? <b>得分：{row.result.score} / {row.result.total}</b> : <button disabled={unavailable} onClick={(e) => click(e, () => void run(api.submitStudy({ session_id: row.id, answers: answers[row.id] || Array(row.questions?.length || 5).fill('') })))}>提交并批改</button>}</section>)}
        </>}
        {tab === '搜索' && <>
          <section>
            <h3>聊天智能联网</h3>
            <label><input type="checkbox" disabled={unavailable || typeof state.settings.auto_web_search !== 'boolean'}
              checked={state.settings.auto_web_search === true} onChange={event => {
                if (event.nativeEvent.isTrusted && !unavailable) {
                  const next = event.target.checked;
                  void run(api.updateSettings({ auto_web_search: next })).then(() => {
                    window.dispatchEvent(new CustomEvent('astra-web-search-setting', { detail: next }));
                  });
                }
              }} />默认开启 AI 智能联网搜索（自动判断并提取正文）</label>
            <p>AI 仅在需要查证公开信息、时效新闻或追问外部事实时调用本机 SearXNG 聚合搜索（DuckDuckGo 兜底），日常闲聊直接本地回复。说「不要联网」可本轮离线。</p>
          </section>
          <WebSearchPanel available={connected} />
        </>}
        {tab === '审批' && (hasState ? <ApprovalPanel state={state} busy={busy||!connected} run={run} /> : <p className="astra-empty-state">{checkedConnection ? '操作记录尚未读取。重新连接后可查看请求与回执。' : '正在读取待审核操作与记录…'}</p>)}
        {details && detailsSection === tab && <details className="astra-advanced"><summary>最近一次完整回执</summary><pre>{details}</pre><button onClick={() => setDetails('')}>清除显示</button></details>}
          </div>
        </div>
      </div>
      <footer><span>本地模型与数据</span><span>{connected ? '更改以本地服务确认结果为准' : '连接后可继续管理设置'}</span></footer>
    </aside>
  </div>;
}
