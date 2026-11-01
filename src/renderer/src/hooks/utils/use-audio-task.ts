/* eslint-disable func-names */
/* eslint-disable no-underscore-dangle */
/* eslint-disable @typescript-eslint/ban-ts-comment */
import { useRef, useEffect, useCallback } from 'react';
import { useAiState } from '@/context/ai-state-context';
import { useSubtitle } from '@/context/subtitle-context';
import { useChatHistory } from '@/context/chat-history-context';
import { audioTaskQueue } from '@/utils/task-queue';
import { useWebSocket } from '@/context/websocket-context';
import { DisplayText } from '@/services/websocket-service';
import { useLive2DExpression } from '@/hooks/canvas/use-live2d-expression';
import { voiceOutputEnabled } from '@/utils/voice-output';

// Simple type alias for Live2D model
type Live2DModel = any;

interface AudioTaskOptions {
  audioBase64: string
  volumes: number[]
  sliceLength: number
  displayText?: DisplayText | null
  expressions?: string[] | number[] | null
  speaker_uid?: string
  forwarded?: boolean
}

/**
 * Custom hook for handling audio playback tasks with Live2D lip sync
 */
export const useAudioTask = () => {
  const { aiState, backendSynthComplete, setBackendSynthComplete } = useAiState();
  const { setSubtitleText } = useSubtitle();
  const { appendResponse, appendAIMessage } = useChatHistory();
  const { sendMessage } = useWebSocket();
  const { setExpression } = useLive2DExpression();

  // State refs to avoid stale closures
  const stateRef = useRef({
    aiState,
    setSubtitleText,
    appendResponse,
    appendAIMessage,
  });

  // Track current audio and model
  const finishAudioRef = useRef<(() => void) | null>(null);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const currentModelRef = useRef<Live2DModel | null>(null);

  stateRef.current = {
    aiState,
    setSubtitleText,
    appendResponse,
    appendAIMessage,
  };

  /**
   * Stop current audio playback and lip sync
   */
  const stopCurrentAudioAndLipSync = useCallback(() => {
    if (currentAudioRef.current) {
      console.log('Stopping current audio and lip sync');
      const audio = currentAudioRef.current;
      audio.pause();
      audio.src = '';
      audio.load();

      const model = currentModelRef.current;
      if (model && model._wavFileHandler) {
        try {
          // Release PCM data to stop lip sync calculation in update()
          model._wavFileHandler.releasePcmData();
          console.log('Called _wavFileHandler.releasePcmData()');

          // Additional reset of state variables as fallback
          model._wavFileHandler._lastRms = 0.0;
          model._wavFileHandler._sampleOffset = 0;
          model._wavFileHandler._userTimeSeconds = 0.0;
          console.log('Also reset _lastRms, _sampleOffset, _userTimeSeconds as fallback');
        } catch (e) {
          console.error('Error stopping/resetting wavFileHandler:', e);
        }
      } else if (model) {
        console.warn('Current model does not have _wavFileHandler to stop/reset.');
      } else {
        console.log('No associated model found to stop lip sync.');
      }

      currentAudioRef.current = null;
      currentModelRef.current = null;
    } else {
      console.log('No current audio playing to stop.');
    }
    finishAudioRef.current?.();
    finishAudioRef.current = null;
  }, []);

  useEffect(() => {
    const stop = () => { audioTaskQueue.clearQueue(); stopCurrentAudioAndLipSync(); };
    window.addEventListener('astra-stop-audio', stop);
    window.addEventListener('astra-mute-audio', stopCurrentAudioAndLipSync);
    window.addEventListener('astra-backend-offline', stop);
    return () => { window.removeEventListener('astra-mute-audio', stopCurrentAudioAndLipSync); window.removeEventListener('astra-stop-audio', stop); window.removeEventListener('astra-backend-offline', stop); stop(); };
  }, [stopCurrentAudioAndLipSync]);

  /**
   * Handle audio playback with Live2D lip sync
   */
  const handleAudioPlayback = (options: AudioTaskOptions): Promise<void> => new Promise((resolve) => {
    if (stateRef.current.aiState === 'interrupted') { resolve(); return; }
    const { audioBase64, displayText, expressions, forwarded } = options;
    if (displayText) {
      stateRef.current.appendResponse(displayText.text);
      stateRef.current.appendAIMessage(displayText.text, displayText.name, displayText.avatar);
      stateRef.current.setSubtitleText(displayText.text);
      if (!forwarded) sendMessage({ type: 'audio-play-start', display_text: displayText, forwarded: true });
    }
    if (!audioBase64 || !voiceOutputEnabled()) { resolve(); return; }
    try {
      const audioUrl = `data:audio/wav;base64,${audioBase64}`;
      const model = (window as any).getLive2DManager?.()?.getModel(0);
      const adapter = (window as any).getLAppAdapter?.();
      if (adapter && expressions?.[0] !== undefined) setExpression(expressions[0], adapter);
      const audio = new Audio(audioUrl);
      currentAudioRef.current = audio; currentModelRef.current = model || null;
      let finished = false;
      const cleanup = () => {
        if (finished) return; finished = true;
        if (currentAudioRef.current === audio) { currentAudioRef.current = null; currentModelRef.current = null; }
        finishAudioRef.current = null; resolve();
      };
      finishAudioRef.current = cleanup;
      audio.addEventListener('canplaythrough', () => {
        if (!voiceOutputEnabled() || stateRef.current.aiState === 'interrupted' || currentAudioRef.current !== audio) { cleanup(); return; }
        void audio.play().catch(cleanup);
        model?._wavFileHandler?.start(audioUrl);
      }, { once: true });
      audio.addEventListener('ended', cleanup, { once: true });
      audio.addEventListener('error', cleanup, { once: true });
      audio.addEventListener('abort', cleanup, { once: true });
      audio.load();
    } catch { currentAudioRef.current = null; currentModelRef.current = null; resolve(); }
  });

  // Handle backend synthesis completion
  useEffect(() => {
    let isMounted = true;

    const handleComplete = async () => {
      await audioTaskQueue.waitForCompletion();
      if (isMounted && backendSynthComplete) {
        stopCurrentAudioAndLipSync();
        sendMessage({ type: "frontend-playback-complete" });
        setBackendSynthComplete(false);
      }
    };

    handleComplete();

    return () => {
      isMounted = false;
    };
  }, [backendSynthComplete, sendMessage, setBackendSynthComplete, stopCurrentAudioAndLipSync]);

  /**
   * Add a new audio task to the queue
   */
  const addAudioTask = async (options: AudioTaskOptions) => {
    const { aiState: currentState } = stateRef.current;

    if (currentState === 'interrupted') {
      console.log('Skipping audio task due to interrupted state');
      return;
    }

    // Chat contents are never written to the console.
    audioTaskQueue.addTask(() => handleAudioPlayback(options));
  };

  return {
    addAudioTask,
    appendResponse,
    stopCurrentAudioAndLipSync,
  };
};
