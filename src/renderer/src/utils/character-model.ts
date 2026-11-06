export type CharacterModel = 'white-dragon' | 'mao';
type ModelPreference = { model: CharacterModel; revision: number };

const key = 'astra.character-model.v1';
const valid = (value: unknown): value is CharacterModel => value === 'white-dragon' || value === 'mao';
let model: CharacterModel = 'white-dragon';
try {
  const saved = localStorage.getItem(key);
  if (valid(saved)) model = saved;
} catch { /* The default is also usable without storage. */ }
if (typeof location !== 'undefined') {
  const query = new URLSearchParams(location.search);
  if (query.get('astra_retake') === '1' || query.get('astra_coordinated') === '1') model = 'white-dragon';
}

let preference: ModelPreference = { model, revision: 0 };
const listeners = new Set<() => void>();

export const characterModelPreferences = {
  getSnapshot: () => preference,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  setModel(model: CharacterModel): void {
    if (!valid(model) || model === preference.model) return;
    preference = { model, revision: preference.revision + 1 };
    try { localStorage.setItem(key, model); } catch { /* Keep the choice for this run. */ }
    listeners.forEach(listener => listener());
  },
};
