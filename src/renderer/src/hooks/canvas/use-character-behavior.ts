import { useEffect } from 'react';
import { useAiState } from '@/context/ai-state-context';
import { useMode } from '@/context/mode-context';
import { useVAD } from '@/context/vad-context';
import { useGenerationSession } from '@/hooks/utils/use-generation-session';
import { companionMotionRuntime, characterActivity } from '../../../WebSDK/src/companionmotion';
import { characterMotionPreferences } from '@/utils/character-motion';

/** Passive metadata only; this hook never starts audio, AI requests or tools. */
export function useCharacterBehavior(): void {
  const { aiState } = useAiState();
  const { micOn } = useVAD();
  const generation = useGenerationSession();
  const { mode, chatOpen } = useMode();
  useEffect(() => {
    const state = generation.active;
    const phase = state && !state.stopping ? state.state : '';
    const update = () => {
      const playing = document.documentElement.getAttribute('data-astra-audio-stage') === 'playing'
        && document.documentElement.getAttribute('data-astra-audio-enabled') === 'true';
      const activity = characterActivity({ recording: micOn || aiState === 'listening', audioPlaying: playing,
        phase, stopping: state?.stopping, interrupted: aiState === 'interrupted' });
      companionMotionRuntime.update({ activity });
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-astra-audio-stage', 'data-astra-audio-enabled'] });
    return () => observer.disconnect();
  }, [aiState, micOn, generation.active]);
  useEffect(() => {
    const update = () => companionMotionRuntime.update({ desktopIdleEligible: mode === 'pet' && !chatOpen && document.visibilityState === 'visible' });
    update();
    document.addEventListener('visibilitychange', update);
    return () => { document.removeEventListener('visibilitychange', update); companionMotionRuntime.update({ desktopIdleEligible: false }); };
  }, [mode, chatOpen]);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const reduce = () => characterMotionPreferences.setReducedMotion(media.matches);
    reduce(); media.addEventListener('change', reduce);
    const focus = (event: Event) => {
      const value = (event as CustomEvent).detail;
      if (value === 'work' || value === 'rest' || value === 'off') companionMotionRuntime.update({ focus: value });
    };
    const stop = () => { companionMotionRuntime.update({ activity: 'idle' }); companionMotionRuntime.cancel(); };
    window.addEventListener('astra-focus', focus);
    window.addEventListener('astra-stop-audio', stop);
    window.addEventListener('astra-backend-offline', stop);
    return () => { media.removeEventListener('change', reduce); window.removeEventListener('astra-focus', focus); window.removeEventListener('astra-stop-audio', stop); window.removeEventListener('astra-backend-offline', stop); };
  }, []);
}
