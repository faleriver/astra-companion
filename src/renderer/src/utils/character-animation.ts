export type CharacterAnimationMode = 'video' | 'interactive-2d';

type Preference = Readonly<{ mode: CharacterAnimationMode }>;

const key = 'astra.character-animation.v1';
const valid = (mode: unknown): mode is CharacterAnimationMode =>
  mode === 'video' || mode === 'interactive-2d';

// Default to seamless video-loop quality (Route A+); automatically falls back
// to live 2D until `idle_loop.webm` / `talk_loop.webm` are bundled or under reducedMotion.
let mode: CharacterAnimationMode = 'video';
try {
  const stored = localStorage.getItem(key);
  if (valid(stored)) mode = stored;
} catch { /* The preference also works for this session without storage. */ }

let snapshot: Preference = { mode };
const listeners = new Set<() => void>();

export const characterAnimationPreferences = {
  getSnapshot: (): Preference => snapshot,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  setMode(next: CharacterAnimationMode): void {
    if (!valid(next) || snapshot.mode === next) return;
    snapshot = { mode: next };
    try { localStorage.setItem(key, next); } catch { /* Retain the in-memory choice. */ }
    listeners.forEach(listener => listener());
  },
};
