import { useRef, useEffect, useCallback } from 'react';
import { useAiState } from '@/context/ai-state-context';
import { useSubtitle } from '@/context/subtitle-context';
import { useChatHistory } from '@/context/chat-history-context';
import { audioTaskQueue } from '@/utils/task-queue';
import { useWebSocket } from '@/context/websocket-context';
import { DisplayText } from '@/services/websocket-service';
import { useLive2DExpression } from '@/hooks/canvas/use-live2d-expression';
import { voiceOutputEnabled } from '@/utils/voice-output';
import { localAudioPlayback } from '@/utils/audio-playback';
import { reportAudioDiagnostic } from '@/utils/audio-diagnostics';
import { generationSession } from '@/utils/generation-session';
import { whiteDragonReactions } from '@/utils/white-dragon-reactions';
import { whiteDragonDialogueCues } from '@/utils/white-dragon-dialogue-cues';
import { toaster } from '@/components/ui/toaster';
interface AudioTaskOptions { audioBase64: string; volumes: number[]; sliceLength: number; displayText?: DisplayText | null; expressions?: string[] | number[] | null; emotions?: string[] | null; expressionModel?: string; speaker_uid?: string; forwarded?: boolean; requestId?: string; }
export const useAudioTask = () => {
  const { aiState, backendSynthComplete, setBackendSynthComplete } = useAiState();
  const { setSubtitleText } = useSubtitle(); const { appendResponse, appendAIMessage } = useChatHistory();
  const { sendMessage } = useWebSocket(); const { setExpression } = useLive2DExpression();
  const state = useRef({ aiState, setSubtitleText, appendResponse, appendAIMessage }); state.current = { aiState, setSubtitleText, appendResponse, appendAIMessage };
  const stopCurrentAudioAndLipSync = useCallback(() => localAudioPlayback.stop(), []);
  useEffect(() => {
    const stop = () => { audioTaskQueue.clearQueue(); localAudioPlayback.stop(); whiteDragonDialogueCues.stop(); };
    const mute = () => localAudioPlayback.stop();
    window.addEventListener('astra-stop-audio', stop); window.addEventListener('astra-mute-audio', mute); window.addEventListener('astra-backend-offline', stop);
    return () => { window.removeEventListener('astra-stop-audio', stop); window.removeEventListener('astra-mute-audio', mute); window.removeEventListener('astra-backend-offline', stop); stop(); };
  }, []);
  const handleAudioPlayback = async (options: AudioTaskOptions) => {
    if(options.requestId && !generationSession.accepts(options.requestId)) return;
    if (state.current.aiState === 'interrupted') return;
    const { audioBase64, displayText, expressions, forwarded } = options;
    if (displayText?.text) {
      state.current.appendResponse(displayText.text); state.current.appendAIMessage(displayText.text, displayText.name, displayText.avatar); state.current.setSubtitleText(displayText.text);
      if (!forwarded) sendMessage({ type: 'audio-play-start', display_text: displayText, forwarded: true });
    }
    const adapter = (window as any).getLAppAdapter?.();
    const model = (window as any).getLive2DManager?.()?.getModel(0);
    const expression = expressions?.[expressions.length - 1];
    const namedEmotions = Array.isArray(options.emotions) ? options.emotions.slice(0, 8)
      .filter(value => typeof value === 'string' && /^(warm|shy|happy|proud|curious|concerned|focused)$/.test(value)) : [];
    // Gemma may pair a specific cue with generic warmth in one sentence.
    // Preserve the specific reaction, and never let a happy tag erase concern.
    const emotion = namedEmotions.includes('concerned') ? 'concerned'
      : namedEmotions.reverse().find(value => value !== 'warm') ?? namedEmotions[0];
    if (model?.usesAstraCubismDriver?.()) {
      if (!forwarded && emotion) model.setExpression(emotion);
    } else if (adapter && expression !== undefined) setExpression(expression, adapter);
    if (options.requestId && !forwarded && (expression !== undefined || emotion !== undefined)) {
      if (emotion) whiteDragonReactions.receiveReply(options.requestId, expression, options.expressionModel, emotion);
      else whiteDragonReactions.receiveReply(options.requestId, expression, options.expressionModel);
    }
    // This is the delivered reply segment, including the server's silent
    // display payload. Avoid re-playing a cue from the forwarded group echo.
    const segment = !forwarded && (audioBase64 || displayText?.text || namedEmotions.length)
      ? whiteDragonDialogueCues.start(options.requestId, displayText?.text, namedEmotions) : null;
    if (segment && (!audioBase64 || !voiceOutputEnabled())) whiteDragonDialogueCues.text(segment);
    // Expressions are independent of speech, including a trailing action-only
    // frame. Keep empty action frames out of chat and leave the last subtitle.
    if (!audioBase64) return;
    await localAudioPlayback.play(audioBase64, {
      enabled: () => voiceOutputEnabled() && (!options.requestId || generationSession.accepts(options.requestId)),
      report: reportAudioDiagnostic,
      onClock: segment ? (clock, readClock) => whiteDragonDialogueCues.audio(segment, clock, readClock) : undefined,
      onPlaying: (buffer) => (model?.usesAstraCubismDriver?.()
        ? model.isAstraCubismReady()
        : Boolean(model?._wavFileHandler?.startBuffer(buffer)))
        || Boolean(document.querySelector('.white-dragon-static[data-ready="true"]')),
      onStop: () => {
        if (model?.usesAstraCubismDriver?.() || !model?._wavFileHandler) return;
        model._wavFileHandler.releasePcmData();
        model._wavFileHandler._lastRms = 0;
      },
      onError: (code) => toaster.create({ title: `本地语音播放失败（${code}）`, type: 'error', duration: 8000 }),
    });
  };
  useEffect(() => {
    let alive = true;
    const requestId=generationSession.getSnapshot().active?.request_id;
    if (backendSynthComplete) void audioTaskQueue.waitForCompletion().then(() => {
      if (!alive) return;
      if (!requestId || generationSession.accepts(requestId)) {
        if (requestId) whiteDragonReactions.finishReply(requestId);
        sendMessage({ type: 'frontend-playback-complete', request_id: requestId });
      }
      setBackendSynthComplete(false);
    });
    return () => { alive = false; };
  }, [backendSynthComplete, sendMessage, setBackendSynthComplete]);
  const addAudioTask = async (options: AudioTaskOptions) => { if (state.current.aiState !== 'interrupted') audioTaskQueue.addTask(() => handleAudioPlayback(options)); };
  return { addAudioTask, appendResponse, stopCurrentAudioAndLipSync };
};
