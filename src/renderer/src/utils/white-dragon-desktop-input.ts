import type { DesktopInputRegions } from '../../../shared/astra';

/** Low-resolution coverage for native input only; it is never rendered. */
export function createWhiteDragonDesktopInput(getCanvas: () => HTMLCanvasElement | null,
  options: { dragging(): boolean; chatOpen(): boolean; enabled(): boolean }) {
  const sampled = document.createElement('canvas');
  const context = sampled.getContext('2d', { willReadFrequently: true });
  let sequence = 0, alive = true, sending = false;
  async function publish() {
    const api = window.astra;
    if (!alive || sending || !api?.setPetInputRegions || !context) return;
    const canvas = getCanvas();
    if (!canvas || !canvas.width || !canvas.height) return;
    const area = canvas.getBoundingClientRect();
    if (!area.width || !area.height) return;
    const width = 72, height = Math.min(180, Math.max(1, Math.round(width * canvas.height / canvas.width)));
    if (sampled.width !== width || sampled.height !== height) { sampled.width = width; sampled.height = height; }
    context.clearRect(0, 0, width, height);
    context.drawImage(canvas, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    const alpha = Array.from({ length: width * height }, (_, index) => pixels[index * 4 + 3]);
    const rects: DesktopInputRegions['rects'] = [];
    if (options.chatOpen()) rects.push({ x: 0, y: 0, width: innerWidth, height: innerHeight });
    else for (const element of document.querySelectorAll<HTMLElement>(
      '[role="menu"],.pet-character-actions-menu,.astra-desktop-life,button,input,textarea,select,[role="dialog"]')) {
      const box = element.getBoundingClientRect(), style = getComputedStyle(element);
      if (box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
        && Number(style.opacity) > .01 && box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight) {
        rects.push({ x: box.left, y: box.top, width: box.width, height: box.height });
        if (rects.length === 32) break;
      }
    }
    const payload: DesktopInputRegions = { sequence: sequence = Math.max(sequence + 1, Math.floor(performance.now() * 1000)),
      viewport: { width: innerWidth, height: innerHeight },
      mask: { width, height, data: alpha, bounds: { x: area.left, y: area.top, width: area.width, height: area.height } },
      rects, dragging: options.dragging() };
    sending = true;
    try { await api.setPetInputRegions(payload); } catch { /* Native TTL restores normal input on connection loss. */ }
    finally { sending = false; }
  }
  const timer = window.setInterval(() => { if (options.enabled()) void publish(); }, 350);
  return { publish, dispose() { alive = false; clearInterval(timer); sampled.width = sampled.height = 1; } };
}
