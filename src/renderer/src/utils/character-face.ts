export type CharacterFaceMode = 'natural' | 'basic';
type Preference = Readonly<{ mode: CharacterFaceMode }>;
const key = 'astra.character-face.v1';
const valid = (mode: unknown): mode is CharacterFaceMode => mode === 'natural' || mode === 'basic';
let mode: CharacterFaceMode = 'natural';
try {
  const stored = localStorage.getItem(key);
  if (valid(stored)) mode = stored;
} catch { /* The preference also works for this session without storage. */ }
let snapshot: Preference = { mode };
const listeners = new Set<() => void>();

export const characterFacePreferences = {
  getSnapshot: (): Preference => snapshot,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  setMode(next: CharacterFaceMode): void {
    if (!valid(next) || snapshot.mode === next) return;
    snapshot = { mode: next };
    try { localStorage.setItem(key, next); } catch { /* Retain the in-memory choice. */ }
    listeners.forEach(listener => listener());
  },
};
