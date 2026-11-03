import { companionMotionRuntime, type CharacterMotionMode, type CharacterGesture } from '../../WebSDK/src/companionmotion';
export type { CharacterMotionMode, CharacterGesture } from '../../WebSDK/src/companionmotion';
export interface CharacterMotionPreferences { mode: CharacterMotionMode; reducedMotion: boolean; }
const validModes = new Set(['natural', 'quiet', 'off']);
const key = 'astra.character-motion.v1';
let initial: CharacterMotionMode = 'natural';
try { const saved = localStorage.getItem(key); if (saved && validModes.has(saved)) initial = saved as CharacterMotionMode; } catch { /* Preference storage is optional. */ }
let snapshot: CharacterMotionPreferences = { mode: initial, reducedMotion: false };
const listeners = new Set<() => void>();
function change(patch: Partial<CharacterMotionPreferences>): void {
  if (patch.mode === snapshot.mode && patch.reducedMotion === undefined || patch.reducedMotion === snapshot.reducedMotion && patch.mode === undefined) return;
  snapshot = { ...snapshot, ...patch }; companionMotionRuntime.update(snapshot); listeners.forEach((listener) => listener());
}
companionMotionRuntime.update(snapshot);
export const characterMotionPreferences = {
  getSnapshot: () => snapshot,
  subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; },
  setMode(mode: CharacterMotionMode): void {
    if (!validModes.has(mode)) return;
    change({ mode });
    try { localStorage.setItem(key, mode); } catch { /* The active choice still works without storage. */ }
  },
  setReducedMotion(reducedMotion: boolean): void { if (typeof reducedMotion === 'boolean') change({ reducedMotion }); },
  preview(gesture: CharacterGesture = 'nod'): void { companionMotionRuntime.preview(gesture); },
};
