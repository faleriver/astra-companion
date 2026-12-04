export type CharacterModel = 'white-dragon' | 'grok' | 'gemini';
type ModelPreference = { model: CharacterModel; revision: number };

export interface CharacterModelMeta {
  value: CharacterModel;
  label: string;
  shortLabel: string;
  detail: string;
}

export const characterModels: readonly CharacterModelMeta[] = [
  {
    value: 'white-dragon',
    label: '白龙 · GPT 娘',
    shortLabel: '白龙',
    detail: '白龙原画 · 礼服、双翼与龙尾',
  },
  {
    value: 'grok',
    label: 'Grok 娘',
    shortLabel: 'Grok 娘',
    detail: '哥特黑金礼服 · 透肉黑袜 · 双马尾',
  },
  {
    value: 'gemini',
    label: 'Gemini 娘',
    shortLabel: 'Gemini 娘',
    detail: '星辉紫发猫耳 · 粉金异瞳 · 绒尾',
  },
] as const;

const key = 'astra.character-model.v1';
const valid = (value: unknown): value is CharacterModel =>
  value === 'white-dragon' || value === 'grok' || value === 'gemini';

let model: CharacterModel = 'white-dragon';
try {
  const saved = localStorage.getItem(key);
  if (valid(saved)) model = saved;
  // Legacy 'mao' or unknown values migrate cleanly to the default White Dragon.
} catch { /* The default is also usable without storage. */ }

let preference: ModelPreference = { model, revision: 0 };
const listeners = new Set<() => void>();

export const characterModelPreferences = {
  getSnapshot: () => preference,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  setModel(next: CharacterModel): void {
    if (!valid(next) || next === preference.model) return;
    preference = { model: next, revision: preference.revision + 1 };
    try { localStorage.setItem(key, next); } catch { /* Keep the choice for this run. */ }
    listeners.forEach(listener => listener());
  },
};
