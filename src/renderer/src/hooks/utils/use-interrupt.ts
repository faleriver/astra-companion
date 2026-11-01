import { useAiState } from '@/context/ai-state-context';
import { useWebSocket } from '@/context/websocket-context';
import { useChatHistory } from '@/context/chat-history-context';
import { audioTaskQueue } from '@/utils/task-queue';
import { useSubtitle } from '@/context/subtitle-context';
import { useAudioTask } from './use-audio-task';
import { generationSession } from '@/utils/generation-session';

export const useInterrupt = () => {
  const { setAiState } = useAiState();
  const { sendMessage } = useWebSocket();
  const { clearResponse } = useChatHistory();
  // const { currentModel } = useLive2DModel();
  const { setSubtitleText } = useSubtitle();
  const { stopCurrentAudioAndLipSync } = useAudioTask();

  const interrupt = (sendSignal = true) => {
    const requestId=generationSession.stopRequested();

    window.dispatchEvent(new Event('astra-stop-audio'));
    stopCurrentAudioAndLipSync();

    audioTaskQueue.clearQueue();

    setAiState('interrupted');

    if (sendSignal && requestId) {
      sendMessage({
        type: 'interrupt-signal',
        request_id:requestId || undefined,
        text: '',
      });
    }

    clearResponse();

    setSubtitleText('');
  };

  return { interrupt };
};
