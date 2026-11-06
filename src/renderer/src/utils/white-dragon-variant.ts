export type WhiteDragonVariant = 'classic' | 'detailed';
const key = 'astra.white-dragon-variant.v1';
let variant: WhiteDragonVariant = 'detailed';
try { const saved = localStorage.getItem(key); if (saved === 'classic' || saved === 'detailed') variant = saved; } catch { /* Optional preferences. */ }
const listeners = new Set<() => void>();
export const whiteDragonVariant = {
  getSnapshot: () => variant,
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  set(value: WhiteDragonVariant) {
    if (value !== 'classic' && value !== 'detailed' || variant === value) return;
    variant = value;
    try { localStorage.setItem(key, value); } catch { /* Active choice still applies. */ }
    listeners.forEach(listener => listener());
  },
};
