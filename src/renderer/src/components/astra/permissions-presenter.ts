import type { HostAccessState, Row } from '../../../../shared/astra';

export type OutcomeTone = 'neutral' | 'positive' | 'warning' | 'danger';
export type OperationOutcome = { label: string; description: string; tone: OutcomeTone; complete: boolean; success: boolean };

export function visibleText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
export const isHostOperation = (row: Row): boolean => row.action === 'host.exec' || row.action === 'host.write' || row.action === 'host.edit';
export function operationTitle(action: unknown): string {
  const labels: Record<string, string> = {
    'host.exec': '运行本机命令', 'host.write': '写入本机文件', 'host.edit': '编辑本机文件', 'app.launch': '打开应用',
    'todo.create': '添加待办', 'todo.update': '修改待办', 'todo.complete': '完成待办', 'todo.delete': '删除待办',
    'reminder.create': '添加提醒', 'reminder.cancel': '取消提醒',
    'memory.accept': '保存记忆', 'memory.update': '更正记忆', 'memory.delete': '删除记忆',
    'host.cancel': '停止本机命令', 'host.admin.start': '开启管理员会话', 'host.admin.stop': '关闭管理员会话',
  };
  return typeof action === 'string' ? labels[action] || visibleText(action) : '本机操作';
}
export function operationIdentity(row: Row): string {
  if (!isHostOperation(row)) return '当前用户';
  const root = typeof row.params?.as_root === 'boolean' ? row.params.as_root : row.result?.as_root;
  return root === true ? '管理员 · root' : root === false ? '当前用户' : '执行身份待核实';
}
export function expiryState(expiresAt: unknown, nowMs = Date.now()): { expired: boolean; label: string } {
  const milliseconds = typeof expiresAt === 'number' ? expiresAt * 1000
    : typeof expiresAt === 'string' ? Date.parse(expiresAt) : NaN;
  if (!Number.isFinite(milliseconds)) return { expired: false, label: '有效期由核心核验' };
  const seconds = Math.ceil((milliseconds - nowMs) / 1000);
  return seconds <= 0 ? { expired: true, label: '有效期已过，尚未执行' }
    : { expired: false, label: seconds < 60 ? `剩余 ${seconds} 秒` : `剩余 ${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` };
}
export function canResolve(row: Row, nowMs = Date.now()): boolean {
  return row.status === 'pending' && !expiryState(row.expires_at, nowMs).expired
    && typeof row.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(row.id)
    && typeof row.params_hash === 'string' && /^[a-f0-9]{64}$/.test(row.params_hash);
}
export function canReview(row: Row, nowMs = Date.now()): boolean {
  if (!canResolve(row, nowMs)) return false;
  if (row.action === 'host.exec') return typeof row.params?.command === 'string';
  if (row.action === 'host.write') return typeof row.params?.path === 'string' && typeof row.params?.content === 'string';
  return true;
}
export function operationOutcome(row: Row): OperationOutcome {
  const state = row.status;
  if (state === 'pending') return { label: '等待确认', description: '还没有执行。', tone: 'warning', complete: false, success: false };
  if (state === 'executing') return { label: '正在执行', description: '已获准，等待核心返回执行结果。', tone: 'neutral', complete: false, success: false };
  if (state === 'denied') return { label: '已拒绝', description: '此请求没有执行。', tone: 'neutral', complete: true, success: false };
  if (state === 'expired') return { label: '已过期', description: '授权已失效，此请求没有执行。', tone: 'neutral', complete: true, success: false };
  if (state === 'unknown') return { label: '结果待核实', description: '核心未能确认最终结果，不会自动重试。', tone: 'warning', complete: true, success: false };
  const receipt = row.result && typeof row.result === 'object' ? row.result : {};
  // Outcome flags and nonzero exits take precedence over an optimistic success
  // bit. "executed" records an attempt, never proof that a host task succeeded.
  if (receipt.cancelled === true) return { label: '已停止', description: '执行已停止；已完成的更改不会自动撤销。', tone: 'warning', complete: true, success: false };
  if (receipt.timed_out === true) return { label: '执行超时', description: '未在时限内完成，请检查回执后再决定。', tone: 'warning', complete: true, success: false };
  if (state === 'failed' || receipt.success === false || (typeof receipt.exit_code === 'number' && receipt.exit_code !== 0) || typeof receipt.error_code === 'string') {
    return { label: '未完成', description: typeof receipt.exit_code === 'number' ? `退出码 ${receipt.exit_code}；请查看回执。` : '操作返回失败，请查看详情。', tone: 'danger', complete: true, success: false };
  }
  if (state === 'executed' && (!isHostOperation(row) || receipt.success === true)) return { label: '已完成', description: '核心已返回成功回执。', tone: 'positive', complete: true, success: true };
  return { label: '结果待核实', description: '尚无可信的成功回执，不会把口头说明当作完成。', tone: 'warning', complete: true, success: false };
}
export function outputUnavailable(row: Row): boolean {
  if (!isHostOperation(row) || row.status !== 'executed') return false;
  if (row.output_unavailable === true || row.result?.output_unavailable === true) return true;
  return row.action === 'host.exec' && typeof row.result?.output !== 'string';
}
export function hostPresentation(status?: HostAccessState) {
  const known = Boolean(status && typeof status.enabled === 'boolean' && typeof status.admin_active === 'boolean' && !status.error_code);
  return {
    known,
    scope: !known ? '访问状态待核实' : status!.enabled ? '完整本机访问' : '本机工具已关闭',
    scopeDetail: !known ? '连接核心后显示实际可用范围。' : status!.enabled ? '可请求读取本机任意绝对路径；实际读取权限由当前身份决定。' : '当前不能使用完整本机文件与终端工具。',
    administrator: !known ? '状态待核实' : status!.admin_active ? '已开启' : '未开启',
    approval: !known ? '执行规则待核实' : status!.approval_mode === 'per_action' ? '逐次确认' : status!.approval_mode === 'session_auto' ? '会话内授权' : status!.approval_mode === 'auto' ? '完全自主执行' : '执行规则待核实',
    canStart: known && status!.enabled && !status!.admin_active && status!.root_helper_installed !== false,
  };
}
