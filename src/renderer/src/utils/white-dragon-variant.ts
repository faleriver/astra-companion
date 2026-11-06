export type WhiteDragonVariant = 'classic' | 'detailed' | 'retake' | 'coordinated';
const key = 'astra.white-dragon-variant.v1';
const valid = (value: unknown): value is WhiteDragonVariant => value === 'classic' || value === 'detailed' || value === 'retake' || value === 'coordinated';
let variant: WhiteDragonVariant = 'detailed';
try { const saved = localStorage.getItem(key); if (valid(saved)) variant = saved; } catch { /* Optional preferences. */ }
if (typeof location !== 'undefined') {
  const query = new URLSearchParams(location.search);
  if (query.get('astra_coordinated') === '1') variant = 'coordinated';
  else if (query.get('astra_retake') === '1') variant = 'retake';
}
const listeners = new Set<() => void>();
export const whiteDragonVariant = {
  getSnapshot: () => variant,
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  set(value: WhiteDragonVariant) {
    if (!valid(value) || variant === value) return;
    variant = value;
    try { localStorage.setItem(key, value); } catch { /* Active choice still applies. */ }
    listeners.forEach(listener => listener());
  },
};
