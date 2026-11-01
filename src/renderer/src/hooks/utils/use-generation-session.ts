import { useSyncExternalStore } from 'react';
import { generationSession } from '@/utils/generation-session';
export function useGenerationSession() {
  return useSyncExternalStore(generationSession.subscribe, generationSession.getSnapshot);
}
