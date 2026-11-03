import { useSyncExternalStore } from 'react';
import { characterAppearancePreferences } from '@/utils/character-appearance';
export const useCharacterAppearance = () => useSyncExternalStore(characterAppearancePreferences.subscribe, characterAppearancePreferences.getSnapshot);
