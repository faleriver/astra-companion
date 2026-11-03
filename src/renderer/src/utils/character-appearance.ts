import { companionAppearanceRuntime, type CharacterAppearanceStyle } from '../../WebSDK/src/companionappearance';
export type { CharacterAppearanceStyle } from '../../WebSDK/src/companionappearance';
export interface CharacterAppearancePreferences { style: CharacterAppearanceStyle; }
const validStyles = new Set(['soft', 'bright', 'original']);
const key = 'astra.character-appearance.v1';
let initial: CharacterAppearanceStyle = 'soft';
try { const saved = localStorage.getItem(key); if (saved && validStyles.has(saved)) initial = saved as CharacterAppearanceStyle; } catch { /* Storage is optional. */ }
let snapshot: CharacterAppearancePreferences = { style: initial };
const listeners = new Set<() => void>();
companionAppearanceRuntime.setStyle(initial);
export const characterAppearancePreferences = {
  getSnapshot: (): CharacterAppearancePreferences => snapshot,
  subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; },
  setStyle(style: CharacterAppearanceStyle): void {
    if (!validStyles.has(style)) return;
    if (style !== snapshot.style) {
      snapshot = { style }; companionAppearanceRuntime.setStyle(style); listeners.forEach((listener) => listener());
    }
    try { localStorage.setItem(key, style); } catch { /* The selected style still works for this run. */ }
  },
};
