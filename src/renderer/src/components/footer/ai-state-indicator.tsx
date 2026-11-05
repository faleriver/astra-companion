import { Box, Text } from '@chakra-ui/react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAiState } from '@/context/ai-state-context';
import { footerStyles } from './footer-styles';
import { useGenerationSession } from '@/hooks/utils/use-generation-session';
import { generationSession } from '@/utils/generation-session';
import { generationElapsedSeconds, generationStatusLabel } from '@/utils/generation-status';

const modeLabels = { normal: '普通', deep: '深入', summary: '摘要' };

function AIStateIndicator(): JSX.Element {
  const { t } = useTranslation();
  const { aiState } = useAiState();
  const styles = footerStyles.aiIndicator;
  const { active } = useGenerationSession();
  const running = generationSession.isBusy();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [active?.request_id, running]);

  const label = active ? `${generationStatusLabel(active)} · ${modeLabels[active.mode]}`
    : aiState === 'thinking-speaking' ? '正在处理' : t(`aiState.${aiState}`);
  const elapsed = active ? generationElapsedSeconds(active, running, now) : null;
  const warning = active?.state === 'timeout' || active?.state === 'budget_exceeded';

  return (
    <Box {...styles.container} {...(warning && { color: '#efca98' })} data-astra-generation-state={active?.state || 'idle'}>
      <Text {...styles.text}>
        <span role="status">{label}</span>
        {elapsed !== null && <span> · {elapsed}秒</span>}
      </Text>
    </Box>
  );
}

export default AIStateIndicator;
