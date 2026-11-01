import { useAiState } from '@/context/ai-state-context';
import { useWebSocket } from '@/context/websocket-context';
import { useChatHistory } from '@/context/chat-history-context';
import { audioTaskQueue } from '@/utils/task-queue';
import { useSubtitle } from '@/context/subtitle-context';
import { useAudioTask } from './use-audio-task';
import { generationSession } from '@/utils/generation-session';
import { toaster } from '@/components/ui/toaster';

export const useInterrupt = () => {
  const { setAiState } = useAiState();
  const { sendMessage } = useWebSocket();
  const { clearResponse } = useChatHistory();
  // const { currentModel } = useLive2DModel();
  const { setSubtitleText } = useSubtitle();
  const { stopCurrentAudioAndLipSync } = useAudioTask();

  const interrupt = (sendSignal = true, cancelHostCommands = false) => {
    const requestId=generationSession.stopRequested();

    window.dispatchEvent(new Event('astra-stop-audio'));
    stopCurrentAudioAndLipSync();

    audioTaskQueue.clearQueue();

    // The explicit Stop button cancels owned commands as well. A forwarded
    // backend interrupt or another view's speech cleanup cannot issue this IPC.
    if (sendSignal && cancelHostCommands) {
      void window.astra?.hostCancelCommands().then((result) => {
        if (!result.ok) toaster.create({title:`本机命令停止请求未确认（${result.error_code || 'UNKNOWN'}）`,type:'error'});
      }).catch(() => toaster.create({title:'本机命令停止请求未确认',type:'error'}));
    }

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
