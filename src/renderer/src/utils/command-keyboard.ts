interface CommandKeyEvent {
  key: string;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean; keyCode?: number };
}
export type CommandKeyAction = { kind: 'none' } | { kind: 'move' | 'choose'; index: number };

export function clampCommandIndex(index: number, count: number): number {
  if (!Number.isSafeInteger(count) || count <= 0) return -1;
  return Number.isFinite(index) ? Math.min(count - 1, Math.max(0, Math.trunc(index))) : 0;
}

export function commandKeyAction(event: CommandKeyEvent, composing: boolean, selected: number, count: number): CommandKeyAction {
  if (composing || event.nativeEvent?.isComposing || event.keyCode === 229 || event.nativeEvent?.keyCode === 229) return { kind: 'none' };
  const index = clampCommandIndex(selected, count);
  if (index < 0) return { kind: 'none' };
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') return { kind: 'move', index: (index + (event.key === 'ArrowDown' ? 1 : -1) + count) % count };
  if (event.key === 'Enter') return { kind: 'choose', index };
  return { kind: 'none' };
}

interface CommandListViewport {
  scrollTop: number;
  clientHeight: number;
  clientTop?: number;
  getBoundingClientRect(): { top: number };
}
interface CommandOption { getBoundingClientRect(): { top: number; bottom: number }; }

/** Move only the results viewport, leaving the dialog and document untouched. */
export function keepCommandVisible(list: CommandListViewport, option: CommandOption): void {
  if (list.clientHeight <= 0) return;
  const top = list.getBoundingClientRect().top + (list.clientTop || 0);
  const bottom = top + list.clientHeight;
  const bounds = option.getBoundingClientRect();
  const delta = bounds.top < top ? bounds.top - top : bounds.bottom > bottom ? bounds.bottom - bottom : 0;
  if (Number.isFinite(delta) && delta !== 0) list.scrollTop = Math.max(0, list.scrollTop + delta);
}
