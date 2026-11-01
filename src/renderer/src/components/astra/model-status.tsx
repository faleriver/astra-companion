import { backendModelView } from '@/utils/backend-model-status';
export default function ModelStatus({ status }: { status: unknown }): JSX.Element {
  const view = backendModelView(status);
  return <section aria-label="本地模型状态">
    <h3>本地模型</h3><strong>{view.displayName}</strong>
    <p role="status" style={{ color: view.warning ? '#ffc3c8' : '#b8d8ef' }}>{view.loadLabel}</p>
    <dl style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
      <dt>配置所选模型</dt><dd>{view.selectedModel}</dd>
      <dt>实际请求模型</dt><dd>{view.model}</dd>
      <dt>所选模型锁摘要</dt><dd style={{ fontFamily: 'monospace', fontSize: 11 }}>{view.digest}</dd>
      <dt>Ollama 版本</dt><dd>{view.runnerVersion}</dd>
      <dt>实际驻留（{view.residents.length}）</dt><dd>{view.residents.length === 0 ? '当前未驻留 / 未报告' : view.residents.map((row, index) => <div key={index} style={{ marginBottom: 6 }}><div>{row.model}</div><div style={{ fontFamily: 'monospace', fontSize: 11 }}>{row.digest}</div><small>上下文：{row.context}</small></div>)}</dd>
    </dl>
    {view.errorCode && <small>后端状态码：{view.errorCode}</small>}
    <small>{view.asrLabel} · {view.ttsLabel}</small>
    <small>模型身份来自本机后端元数据；未驻留表示尚未加载。</small>
  </section>;
}
