import { useState } from 'react';
import type { HostAccessState } from '../../../../shared/astra';

/** Admin controls are named native IPC; the model has no activation capability. */
export default function HostAccessPanel({ status }: { status?: HostAccessState }): JSX.Element {
  const [opening, setOpening] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState('');
  const configuredAuto = (status?.configured_approval_mode || status?.approval_mode) === 'session_auto';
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
  return <section aria-label="完整本机访问">
    <h3>完整本机访问</h3>
    <p>{status?.enabled ? '已开放本机全部绝对路径及终端工具。' : '完整本机访问未开启。'}</p>
    <p role="status">管理员通道：{status?.admin_active === true ? '已开启 · root' : '未开启'}<br />
      当前执行方式：{status?.approval_mode === 'session_auto' ? '会话内自动执行' : '写文件和运行命令逐次确认'}<br />
      运行中的主机命令：{typeof status?.running_count === 'number' ? status.running_count : '未知'}</p>
    {status?.enabled && <p className="astra-muted">普通用户工具使用当前账号权限；root 工具通过独立管理员执行器。关闭管理员通道后，普通用户工具仍可使用。</p>}
    {configuredAuto && status?.admin_active !== true && <p>已配置：管理员会话开启后，命令和文件写入自动执行。</p>}
    {status?.root_helper_installed === false && <p>管理员执行器尚未安装，请先完成本机安装。</p>}
    {status?.error_code && <p role="alert">管理员状态：{status.error_code}</p>}
    <div className="astra-row">
      <button disabled={!status?.enabled || status.admin_active || opening || stopping || status.root_helper_installed === false}
        onClick={(event) => { if (event.isTrusted) void changeAdmin(true); }}>{opening ? '等待管理员授权…' : '开启本次管理员会话…'}</button>
      <button className="danger" disabled={stopping || (!opening && !status?.enabled && status?.admin_active !== true)}
        onClick={(event) => { if (event.isTrusted) void changeAdmin(false); }}>{stopping ? '正在关闭…' : '关闭通道并停止主机命令'}</button>
      <button disabled={cancelling} onClick={(event) => { if (event.isTrusted) void cancelCommands(); }}>{cancelling ? '正在停止…' : '停止本机命令'}</button>
    </div>
    <small>本机系统文件可被读取和修改，root 命令也具有修改系统权限的能力。关闭会话会停止当前普通用户及 root 主机命令；已完成的写入不会回滚。管理员开关位于本窗口，主机工具按这里显示的执行策略工作。</small>
    {notice && <p role="alert">{notice}</p>}
  </section>;
}
