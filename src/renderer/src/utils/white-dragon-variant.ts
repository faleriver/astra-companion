export const whiteDragonVariant = 'original';
const key = 'astra.white-dragon-variant.v1';

// Migrate only the legacy White Dragon selector. Formal rendering never reads
// a stitched model, including when local storage cannot be written.
try {
  const saved = localStorage.getItem(key);
  if (saved !== null && saved !== whiteDragonVariant) localStorage.setItem(key, whiteDragonVariant);
} catch { /* The original also works without storage. */ }
