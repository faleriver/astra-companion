import { useEffect, useState } from 'react';
import type { AstraState, Result, Row } from '../../../../shared/astra';
import { canResolve, canReview, expiryState, isHostOperation, operationIdentity, operationOutcome, operationTitle, outputUnavailable, visibleText } from './permissions-presenter';
import './permissions.css';

interface Props { state: AstraState; busy: boolean; run(promise: Promise<Result>, showDetails?: boolean): Promise<void>; }
const stamp = (value: unknown): string => {
  const date = new Date(typeof value === 'number' ? value * 1000 : typeof value === 'string' ? value : NaN);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN') : '时间未记录';
};
function TechnicalDetails({ row }: { row: Row }) {
  return <details className="permission-technical"><summary>请求与技术详情</summary>
    <dl><dt>请求编号</dt><dd>{visibleText(row.id)}</dd><dt>参数校验</dt><dd>{visibleText(row.params_hash)}</dd></dl>
    <pre>{visibleText(JSON.stringify({ action: row.action, params: row.params, status: row.status, result: row.result }, null, 2))}</pre>
  </details>;
}
function RequestPreview({ row }: { row: Row }) {
  const params = row.params || {};
  if (row.action === 'host.exec') return <div className="permission-preview">
    <span className="permission-field-label">将运行的命令</span><pre>{typeof params.command === 'string' ? visibleText(params.command) : '命令正文已不可用，不能审核这条旧请求。'}</pre>
    <dl><dt>工作目录</dt><dd>{visibleText(params.cwd) || '执行器默认目录'}</dd><dt>最长运行</dt><dd>{typeof params.timeout_seconds === 'number' ? `${params.timeout_seconds} 秒` : '由核心核验'}</dd></dl>
  </div>;
  if (row.action === 'host.write') return <div className="permission-preview">
    <span className="permission-field-label">{params.create === true ? '新建文件' : '替换文件内容'}</span><p className="permission-path">{visibleText(params.path) || '路径正文已不可用'}</p>
    <details open><summary>要写入的内容</summary><pre>{typeof params.content === 'string' ? visibleText(params.content) : '内容已不可用，不能审核这条旧请求。'}</pre></details>
    {params.create !== true && <small>替换绑定当前文件的 SHA256；文件改变后旧授权不能继续使用。</small>}
  </div>;
  if (row.action === 'app.launch') return <div className="permission-preview"><span className="permission-field-label">应用</span><p>{visibleText(params.app_id) || '查看请求详情'}</p>{params.executable && <small>{visibleText(params.executable)}</small>}</div>;
  return <div className="permission-preview"><pre>{visibleText(JSON.stringify(params, null, 2))}</pre></div>;
}
function Receipt({ row }: { row: Row }) {
  const receipt = row.result;
  const outcome = operationOutcome(row);
  return <>
    <p className="permission-description">{outcome.description}</p>
    {outputUnavailable(row) && <p className="permission-inline-note">完整输出已不可用，可能已重启核心或超出本次会话保留范围。这里只展示已有元数据，不会重新执行。</p>}
    {receipt && <details className="permission-receipt"><summary>查看执行回执</summary>
      <dl>{typeof receipt.exit_code === 'number' && <><dt>退出码</dt><dd>{receipt.exit_code}</dd></>}{typeof receipt.duration_seconds === 'number' && <><dt>耗时</dt><dd>{receipt.duration_seconds.toFixed(2)} 秒</dd></>}{typeof receipt.bytes_written === 'number' && <><dt>已写入</dt><dd>{receipt.bytes_written} 字节</dd></>}{receipt.error_code && <><dt>返回状态</dt><dd>{visibleText(receipt.error_code)}</dd></>}</dl>
      {typeof receipt.output === 'string' && <><span className="permission-field-label">输出</span><pre>{visibleText(receipt.output) || '命令没有产生文本输出。'}</pre></>}
      {receipt.truncated === true && <small>输出达到单次上限，以上为截取内容。</small>}
    </details>}
  </>;
}

export default function ApprovalPanel({ state, busy, run }: Props): JSX.Element {
  const api = window.astra;
  const [view, setView] = useState<'pending' | 'history'>('pending');
  const [filter, setFilter] = useState<'all' | 'attention' | 'success'>('all');
  const [visibleCount, setVisibleCount] = useState(20);
  const [now, setNow] = useState(Date.now());
  const pending = state.approvals.filter((row) => row.status === 'pending');
  const history = state.approvals.filter((row) => row.status !== 'pending').slice().reverse();
  useEffect(() => { if (pending.length) setView('pending'); }, [pending.map((row) => row.id).join(',')]);
  useEffect(() => { if (!pending.length) return; const timer = window.setInterval(() => setNow(Date.now()), 1000);return () => clearInterval(timer); }, [pending.length]);
  const filtered = history.filter((row) => filter === 'all' || (filter === 'success' ? operationOutcome(row).success : ['warning', 'danger'].includes(operationOutcome(row).tone)));
  const resolve = (event: React.MouseEvent, row: Row, approve: boolean) => {
    if (!event.isTrusted || busy || !api || !canResolve(row, now) || (approve && !canReview(row, now))) return;
    void run(api.resolveApproval(row.id, approve, row.params_hash), isHostOperation(row));
  };
  return <div className="permissions-panel approval-center">
    <div className="permission-section-heading"><div><h3>操作与授权</h3><p>先看清请求，再决定是否执行。确认只对这一条固定请求有效。</p></div></div>
    <div className="permission-segments" role="tablist" aria-label="操作记录分类">
      <button role="tab" aria-selected={view === 'pending'} onClick={() => setView('pending')}>待你确认 <span>{pending.length}</span></button>
      <button role="tab" aria-selected={view === 'history'} onClick={() => setView('history')}>操作记录 <span>{history.length}</span></button>
    </div>
    {view === 'pending' ? <>
      {!pending.length && <div className="permission-empty"><span aria-hidden="true">✓</span><strong>没有等待确认的操作</strong><p>需要写文件、运行命令或启动应用时，请求会出现在这里。</p></div>}
      {pending.map((row) => {
        const expiry = expiryState(row.expires_at, now); const reviewable = canReview(row, now);
        return <article className="permission-request" key={row.id}>
          <header className="permission-card-heading"><div><h4>{operationTitle(row.action)}</h4><span className="permission-identity">{operationIdentity(row)}</span></div><span className={`permission-badge ${expiry.expired ? 'neutral' : 'warning'}`}>{expiry.expired ? '已过期' : '等待确认'}</span></header>
          <RequestPreview row={row} />
          <div className="permission-expiry">{expiry.expired ? expiry.label : `${expiry.label} · 尚未执行`}</div>
          <div className="permission-actions"><button disabled={!canResolve(row, now) || busy} onClick={(event) => resolve(event, row, false)}>拒绝</button><button className="permission-primary" disabled={!reviewable || busy} onClick={(event) => resolve(event, row, true)}>审核并允许一次…</button></div>
          <small>允许后还会显示原生确认框；模型不能代你批准。</small>
          <TechnicalDetails row={row} />
        </article>;
      })}
    </> : <>
      <label className="permission-filter">显示<select aria-label="筛选操作记录" value={filter} onChange={(event) => { setFilter(event.target.value as typeof filter);setVisibleCount(20); }}><option value="all">全部操作</option><option value="attention">需关注</option><option value="success">已完成</option></select></label>
      {!filtered.length && <div className="permission-empty"><strong>暂无符合条件的记录</strong><p>实际操作的结果会保存在这里。</p></div>}
      {filtered.slice(0, visibleCount).map((row) => {
        const outcome = operationOutcome(row);
        return <article className="permission-history-item" key={row.id}>
          <header className="permission-card-heading"><div><h4>{operationTitle(row.action)}</h4><span className="permission-identity">{operationIdentity(row)} · {stamp(row.created_at)}</span></div><span className={`permission-badge ${outcome.tone}`}>{outcome.label}</span></header>
          <Receipt row={row} /><TechnicalDetails row={row} />
        </article>;
      })}
      {filtered.length > visibleCount && <button onClick={() => setVisibleCount((count) => count + 20)}>再显示 20 条</button>}
      <p className="permission-footnote">停止可以中断仍在运行的命令；已经完成的写入不会自动撤销。完整输出仅在当前核心会话中暂存，请求正文可能已不可用。</p>
    </>}
    <details className="permission-audit"><summary>查看本机审计详情</summary><p>此处记录操作状态，不包含聊天正文。</p><pre>{visibleText(JSON.stringify(state.audit.slice(0, 30), null, 2))}</pre></details>
  </div>;
}
