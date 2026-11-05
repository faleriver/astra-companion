import { ChangeEvent, KeyboardEvent } from 'react';
import { useTextInput } from '@/hooks/footer/use-text-input';
import { useInterrupt } from '@/hooks/utils/use-interrupt';
import { useMicToggle } from '@/hooks/utils/use-mic-toggle';
import { useAiState, AiStateEnum } from '@/context/ai-state-context';
import { useGenerationSession } from '@/hooks/utils/use-generation-session';

export const useFooter = () => {
  const {
    inputText: inputValue,
    setInputText: handleChange,
    handleKeyPress: handleKey,
    handleCompositionStart,
    handleCompositionEnd,
    handleSend,
    retryNormal,
  } = useTextInput();
  const canRetryNormal = useGenerationSession().active?.normal_retry_available === true;

  const { interrupt } = useInterrupt();
  const { handleMicToggle, micOn } = useMicToggle();
  const { setAiState } = useAiState();

  const handleInputChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    handleChange({ target: { value: e.target.value } } as ChangeEvent<HTMLInputElement>);
    setAiState(AiStateEnum.WAITING);
  };

  const handleKeyPress = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    handleKey(e as any);
  };

  const handleInterrupt = () => {
    interrupt(true, true);
  };

  return {
    inputValue,
    handleInputChange,
    handleKeyPress,
    handleCompositionStart,
    handleCompositionEnd,
    handleSend,
    canRetryNormal,
    retryNormal,
    handleInterrupt,
    handleMicToggle,
    micOn,
  };
};
