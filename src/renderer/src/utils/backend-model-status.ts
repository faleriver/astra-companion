export interface BackendModelView {
  displayName: string; selectedModel: string; model: string; digest: string; runnerVersion: string;
  loadLabel: string; warning: boolean; loadedModel: string; loadedDigest: string;
  loadedContext: string; residents: { model: string; digest: string; context: string }[]; errorCode: string; asrLabel: string; ttsLabel: string;
}
const labels: Record<string, string> = {
  loaded: '已加载', unloaded: '未驻留（首次请求时加载）', not_ready: '模型未准备',
  digest_mismatch: '摘要不匹配，模型不可用', error: '模型状态检查失败', loading: '正在加载',
};
const text = (value: unknown, max = 200): string | undefined => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;
const digest = (value: unknown) => {
  const raw = text(value, 80);
  if (!raw) return '未报告';
  return /^(sha256:)?[a-f0-9]{64}$/i.test(raw) ? raw : '摘要格式异常';
};
export function backendModelView(input: unknown): BackendModelView {
  const status = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const model = text(status.model) || '未报告';
  const state = text(status.load_state, 32);
  const residentRows = Array.isArray(status.loaded_models) ? status.loaded_models.slice(0, 8) : status.loaded_model ? [{ model: status.loaded_model, digest: status.loaded_digest, context_length: status.loaded_context_length }] : [];
  const residents = residentRows.filter((row) => row && typeof row === 'object').map((row: Record<string, unknown>) => ({ model: text(row.name) || text(row.model) || '未报告', digest: digest(row.digest), context: typeof row.context_length === 'number' && Number.isInteger(row.context_length) && row.context_length > 0 ? String(row.context_length) : '未报告' }));
  const context = status.loaded_context_length;
  return {
    displayName: text(status.display_name) || (model === '未报告' ? '等待后端模型状态' : model),
    selectedModel: text(status.selected_model) || model, model, digest: digest(status.digest), runnerVersion: text(status.runner_version, 80) || '未报告',
    loadLabel: state ? labels[state] || '后端状态未识别' : '后端尚未报告加载状态',
    residents, errorCode: text(status.error_code, 80) || '',
    warning: ['not_ready', 'digest_mismatch', 'error'].includes(state || ''),
    loadedModel: text(status.loaded_model) || '无 / 未报告', loadedDigest: digest(status.loaded_digest),
    loadedContext: typeof context === 'number' && Number.isInteger(context) && context > 0 ? String(context) : '未报告',
    asrLabel: status.asr_available === true ? '本地识别可用' : status.asr_available === false ? '本地识别未就绪' : '识别状态未报告',
    ttsLabel: status.tts_available === true ? '本地合成可用' : status.tts_available === false ? '本地合成未就绪' : '合成状态未报告',
  };
}
