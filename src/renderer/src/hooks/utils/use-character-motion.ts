import { useSyncExternalStore } from 'react';
import { characterMotionPreferences } from '@/utils/character-motion';
export const useCharacterMotion = () => useSyncExternalStore(characterMotionPreferences.subscribe, characterMotionPreferences.getSnapshot);
