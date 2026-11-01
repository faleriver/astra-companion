import { Box, Text } from '@chakra-ui/react';
import { useTranslation } from 'react-i18next';
import { useAiState } from '@/context/ai-state-context';
import { footerStyles } from './footer-styles';
import { useGenerationSession } from '@/hooks/utils/use-generation-session';
import { phaseLabels } from '@/utils/generation-session';

function AIStateIndicator(): JSX.Element {
  const { t } = useTranslation();
  const { aiState } = useAiState();
  const styles = footerStyles.aiIndicator;
  const {active}=useGenerationSession();
  let phase=active ? phaseLabels[active.state] : '';
  if(active?.state === 'budget_exceeded') phase=active.final_content_seen === false ? active.mode === 'deep' ? '本次思考达到预算，尚未形成最终答案' : '本轮达到预算，尚未形成最终答案' : '最终回答不完整（达到预算）';
  if(active?.state === 'completed' && active.mode === 'summary') phase='摘要候选已生成，仍待预览采纳';

  return (
    <Box {...styles.container} title={active ? `${phase} · ${active.mode} · ${Math.floor(active.elapsed_seconds)}秒` : ''} role="status" data-astra-generation-state={active?.state || 'idle'}>
      <Text {...styles.text}>{active ? `${active.stopping ? '正在停止，等待后端释放' : active.invalidated ? '请求已结束，记忆引用失效' : phase} · ${active.mode === 'deep' ? '深入' : active.mode === 'summary' ? '摘要' : '普通'} · ${Math.floor(active.elapsed_seconds)}秒` : aiState === 'thinking-speaking' ? '正在处理' : t(`aiState.${aiState}`)}</Text>
    </Box>
  );
}

export default AIStateIndicator;
