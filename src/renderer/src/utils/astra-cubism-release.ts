import manifest from 'virtual:astra-cubism-package';

const storageKey = 'astra.white-dragon.playback.v1';
const listeners = new Set<() => void>();
let fallback = false;
try { fallback = localStorage.getItem(storageKey) === 'original'; } catch { /* Use the release default. */ }

export const approvedAstraCubism = manifest;
export const astraCubismPreference = {
  getSnapshot: () => fallback,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  setFallback(value: boolean) {
    if (value === fallback) return;
    fallback = value;
    try { localStorage.setItem(storageKey, value ? 'original' : 'auto'); } catch { /* Keep this session's choice. */ }
    listeners.forEach(listener => listener());
  },
};
