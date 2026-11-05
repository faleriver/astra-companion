/** Call only from an explicit copy action. Never reads clipboard contents. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* Electron can deny the async API; a user-gesture fallback remains. */ }
  const previous = document.activeElement;
  const selection = window.getSelection();
  const ranges: Range[] = [];
  if (selection) for (let index = 0; index < selection.rangeCount; index += 1) ranges.push(selection.getRangeAt(index).cloneRange());
  const field = document.createElement('textarea');
  field.value = text; field.readOnly = true; field.setAttribute('aria-hidden', 'true');
  Object.assign(field.style, { position: 'fixed', left: '-10000px', top: '0', opacity: '0' });
  try {
    document.body.appendChild(field); field.focus(); field.select();
    return document.execCommand('copy') === true;
  } catch { return false; }
  finally {
    field.remove();
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    if (selection) { selection.removeAllRanges(); for (const range of ranges) { try { selection.addRange(range); } catch { /* The source may have rerendered. */ } } }
  }
}
