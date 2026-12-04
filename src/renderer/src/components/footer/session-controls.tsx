import { useCompanionStatus } from '@/hooks/utils/use-session-memory';

export function openSettings(tab = '总览') {
  window.dispatchEvent(new CustomEvent('astra-open-assistant', { detail: { tab } }));
}

export default function SessionControls() {
  const core = useCompanionStatus();
  return (
    <div className="session-controls">
      <button className="session-chip" onClick={() => openSettings('权限')}>
        {!core.connected
          ? '权限未连接'
          : core.approvalMode === 'per_action'
            ? '操作逐次确认'
            : core.approvalMode === 'session_auto'
              ? '会话自动执行'
              : core.approvalMode === 'auto'
                ? '自主开发执行'
                : '权限待核实'}
        {core.adminActive === true ? ' · root 已就绪' : ''}
      </button>
      {core.pendingCount > 0 && (
        <button className="session-chip session-attention" onClick={() => openSettings('审批')}>
          {core.pendingCount} 项待你审核
        </button>
      )}
    </div>
  );
}
