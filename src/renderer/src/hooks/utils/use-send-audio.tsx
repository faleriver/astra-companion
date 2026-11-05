import { useCallback } from 'react';
import { useWebSocket } from '@/context/websocket-context';
import { generationSession } from '@/utils/generation-session';
import { wsService } from '@/services/websocket-service';
import { sessionMemoryControls } from '@/utils/session-memory';
import { historyNavigation } from '@/utils/history-navigation';
export function useSendAudio() {
  const { sendMessage } = useWebSocket();
  const sendAudioPartition = useCallback(async (audio: Float32Array) => {
    if(historyNavigation.getSnapshot().blocked)throw new Error('HISTORY_NOT_CONFIRMED');
    if(sessionMemoryControls.getSnapshot().blocked)throw new Error('MEMORY_SETTINGS_NOT_CONFIRMED');
    if(wsService.getCurrentState() !== 'OPEN') throw new Error('BACKEND_OFFLINE');
    const request=generationSession.begin(crypto.randomUUID());
    for (let offset = 0; offset < audio.length; offset += 4096) sendMessage({ type: 'mic-audio-data', audio: Array.from(audio.subarray(offset, offset + 4096)) });
    sendMessage({ type: 'mic-audio-end', mode:request.mode, request_id:request.request_id });
  }, [sendMessage]);
  return { sendAudioPartition };
}
