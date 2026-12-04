import { useState } from 'react';
import type { HostAccessState } from '../../../../shared/astra';
import { hostPresentation } from './permissions-presenter';
import './permissions.css';

/** Admin controls are named native IPC; the model has no activation capability. */
export default function HostAccessPanel({ status }: { status?: HostAccessState }): JSX.Element {
  const [opening, setOpening] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState('');
  const presentation = hostPresentation(status);
  const configuredMode = status?.configured_approval_mode || status?.approval_mode;
  const configuredAuto = configuredMode === 'session_auto' || configuredMode === 'auto';
  const cancelCommands = async () => {
    if (!window.astra || cancelling) return;
    setCancelling(true);
    try {
      const result = await window.astra.hostCancelCommands();
      setNotice(result.ok ? '核心已处理命令停止请求；已完成的写入不会回滚。' : `命令停止未确认：${result.error_code || 'UNKNOWN'}`);
    } catch { setNotice('命令停止未确认'); }
    finally { setCancelling(false); }
  };
  const changeAdmin = async (start: boolean) => {
    const api = window.astra;
    if (!api || (start ? opening : stopping)) return;
    if (start) setOpening(true); else setStopping(true);
    setNotice(start ? '等待本次管理员身份授权…' : '正在关闭管理员通道…');
    try {
      const result = await (start ? api.hostAdminStart() : api.hostAdminStop());
      if (!result.ok) {
        setNotice(result.error_code === 'CANCELLED' ? '本次操作已取消' : `操作未完成：${result.error_code || 'UNKNOWN'}`);
        return;
      }
      const checked = await api.state();
      if (!checked.ok || typeof checked.data?.host_access?.admin_active !== 'boolean') {
        setNotice('操作已返回，但无法核实核心状态，请刷新后确认。'); return;
      }
      setNotice(checked.data.host_access.admin_active === start
        ? start ? '核心已确认管理员通道开启' : '核心已确认管理员通道关闭'
        : '核心状态与请求不一致，请刷新后确认。');
    } catch { setNotice('本地管理员通道调用失败'); }
    finally { if (start) setOpening(false); else setStopping(false); }
  };
  return <section className="permissions-panel permission-host" aria-label="完整本机访问">
    <div className="permission-section-heading"><div><h3>本机访问</h3><p>访问范围和执行确认分别管理，以核心返回的实际状态为准。</p></div><span className={`permission-badge ${presentation.known && status?.enabled ? 'positive' : 'neutral'}`}>{presentation.known ? status?.enabled ? '已启用' : '已关闭' : '待核实'}</span></div>
    <div className="permission-access-grid">
      <div className="permission-access-card"><span className="permission-eyebrow">访问范围</span><strong>{presentation.scope}</strong><p>{presentation.scopeDetail}</p></div>
      <div className="permission-access-card"><span className="permission-eyebrow">写入与运行</span><strong>{presentation.approval}</strong><p>{!presentation.known ? '连接核心后核实当前执行规则。' : status?.approval_mode === 'per_action' ? '每次写文件或运行命令，都先由你审核。' : status?.approval_mode === 'auto' ? '已启用完全自主执行，建项目、改代码与运行测试无需逐次弹窗。' : '按本次管理员会话的现有授权策略执行。'}</p></div>
    </div>
    <div className="permission-admin-card">
      <div className="permission-card-heading"><div><h4>管理员会话</h4><p>需要读取系统文件或执行 root 操作时开启。</p></div><span className={`permission-badge ${presentation.known && status?.admin_active ? 'positive' : 'neutral'}`}>{presentation.administrator}</span></div>
      <p className="permission-description">普通工具使用当前账号。管理员会话单独认证，退出或重启核心后需要重新开启。</p>
      {configuredAuto && status?.admin_active !== true && <p className="permission-inline-note">现有配置将在管理员会话开启后使用会话授权；开启前的原生窗口会说明该规则。</p>}
      {status?.root_helper_installed === false && <p className="permission-inline-note">管理员组件尚未安装，暂时不能开启。</p>}
      <div className="permission-actions">
        <button className="permission-primary" disabled={!presentation.canStart || opening || stopping}
          onClick={(event) => { if (event.isTrusted) void changeAdmin(true); }}>{opening ? '等待身份认证…' : '开启管理员会话…'}</button>
        <button disabled={stopping} onClick={(event) => { if (event.isTrusted) void changeAdmin(false); }}>{stopping ? '正在关闭…' : '关闭管理员会话'}</button>
      </div>
      <small>关闭会话会停止当前主机命令；普通用户工具仍按现有规则可用。已完成的写入不会回滚。</small>
    </div>
    <div className="permission-running"><div><strong>运行中的本机命令</strong><p>{typeof status?.running_count === 'number' ? `${status.running_count} 项正在运行` : '数量待核实'}</p></div><button disabled={cancelling} onClick={(event) => { if (event.isTrusted) void cancelCommands(); }}>{cancelling ? '正在停止…' : '停止本机命令'}</button></div>
    {status?.error_code && <p className="permission-inline-note" role="alert">暂时无法核实管理员状态：{status.error_code}</p>}
    {notice && <p className="permission-inline-note" role="status">{notice}</p>}
    <details className="permission-technical"><summary>了解权限范围</summary><p>当前本机工具不套用旧项目目录白名单。普通账号可读取的内容由系统权限决定；管理员工具通过独立执行器运行。记忆开关、对话文本和模型自述都不会授予管理员权限或批准操作。</p><p>执行过的命令可能已经产生文件或服务更改，停止操作不等同于撤销这些效果。</p></details>
  </section>;
}
