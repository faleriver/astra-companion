import { useCallback } from 'react';
import { useWebSocket } from '@/context/websocket-context';
export function useSendAudio() {
  const { sendMessage } = useWebSocket();
  const sendAudioPartition = useCallback(async (audio: Float32Array) => {
    for (let offset = 0; offset < audio.length; offset += 4096) sendMessage({ type: 'mic-audio-data', audio: Array.from(audio.subarray(offset, offset + 4096)) });
    sendMessage({ type: 'mic-audio-end', images: [] });
  }, [sendMessage]);
  return { sendAudioPartition };
}
