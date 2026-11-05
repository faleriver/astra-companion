export interface WorkspacePreferences { sidebarExpanded: boolean; characterVisible: boolean; }
type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;
const key = 'astra.workspace-layout.v1';
const defaults: WorkspacePreferences = { sidebarExpanded: true, characterVisible: true };

export function createWorkspacePreferences(storage?: PreferenceStorage) {
  let snapshot = { ...defaults };
  const listeners = new Set<() => void>();
  try {
    const raw = storage?.getItem(key);
    const saved = raw ? JSON.parse(raw) : null;
    if (saved?.version === 1) {
      if (typeof saved.sidebarExpanded === 'boolean') snapshot.sidebarExpanded = saved.sidebarExpanded;
      if (typeof saved.characterVisible === 'boolean') snapshot.characterVisible = saved.characterVisible;
    }
  } catch { /* Optional layout storage must not prevent startup. */ }
  const update = (changes: Partial<WorkspacePreferences>) => {
    const next = { ...snapshot };
    for (const field of ['sidebarExpanded', 'characterVisible'] as const) {
      if (typeof changes[field] === 'boolean') next[field] = changes[field];
    }
    if (next.sidebarExpanded === snapshot.sidebarExpanded && next.characterVisible === snapshot.characterVisible) return;
    snapshot = next;
    try { storage?.setItem(key, JSON.stringify({ version: 1, ...snapshot })); } catch { /* Still usable in this run. */ }
    listeners.forEach(listener => listener());
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    update,
    reset: () => update(defaults),
  };
}

export function characterStageVisible(mode: string, preferred: boolean, viewportWidth: number): boolean {
  return mode === 'pet' || (preferred && viewportWidth > 1100);
}

let storage: PreferenceStorage | undefined;
try { storage = window.localStorage; } catch { /* Private or unavailable storage uses defaults. */ }
export const workspacePreferences = createWorkspacePreferences(storage);
