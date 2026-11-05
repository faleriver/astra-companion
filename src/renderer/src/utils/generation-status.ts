import { phaseLabels, type GenerationRequest } from './generation-session';

export function generationElapsedSeconds(request: GenerationRequest, running: boolean, now: number): number {
  const localElapsed = running ? (now - request.started_at_ms) / 1000 : 0;
  return Math.floor(Math.max(request.elapsed_seconds, localElapsed));
}

export function generationStatusLabel(request: GenerationRequest): string {
  if (request.stopping) return '正在停止，等待后端释放';
  if (request.invalidated) return '请求已结束，记忆引用失效';
  if (request.reason_code === 'HISTORY_STORAGE_ERROR') return '本机对话存档暂时无法保存';
  if (request.state === 'preparing') return '正在准备';
  if (request.state === 'timeout') {
    return request.final_content_seen ? '本轮超时，处理未完成' : '本轮超时，尚未形成答案';
  }
  if (request.state === 'budget_exceeded') {
    if (request.input_budget_exceeded) return '输入超出上下文预算';
    if (request.reason_code === 'MODEL_ROUND_LIMIT') return '已达工具处理轮次上限';
    return request.final_content_seen ? '生成预算已用完，回答未完整' : '生成预算已用完，尚未形成答案';
  }
  if (request.state === 'completed' && request.mode === 'summary') return '摘要候选已生成，仍待预览采纳';
  return phaseLabels[request.state];
}
