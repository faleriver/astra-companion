export const characterActionLoadingEvent = 'astra-character-action-loading';
export type CharacterActionLoading = { phase: 'idle' | 'loading' | 'error'; label?: string };

/** Feedback only: the existing show player owns playback and cancellation. */
export function createCharacterActionLoading(notify: (state: CharacterActionLoading) => void) {
  let revision = 0, disposed = false;
  let state: CharacterActionLoading = { phase: 'idle' };
  const publish = (next: CharacterActionLoading) => { state = next; notify(next); };
  const clear = () => {
    revision++;
    if (state.phase !== 'idle') publish({ phase: 'idle' });
  };
  return {
    begin(label: string): number {
      if (disposed) return -1;
      const token = ++revision;
      publish({ phase: 'loading', label });
      return token;
    },
    finish(token: number, ready: boolean): boolean {
      if (disposed || token !== revision || state.phase !== 'loading') return false;
      publish(ready ? { phase: 'idle' } : { phase: 'error', label: state.label });
      return true;
    },
    clear,
    dispose(): void { if (!disposed) { clear(); disposed = true; } },
  };
}
