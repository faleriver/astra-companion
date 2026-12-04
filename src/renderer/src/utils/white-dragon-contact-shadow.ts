import { fitWhiteDragonDesktopRest, whiteDragonSole } from './white-dragon-delivery-actions';
import { dragonArtworkCrop } from './white-dragon-rig';
import type { WhiteDragonLifeSample } from './white-dragon-desktop-life';

/** A support shadow stays on the desktop while real cloth/limbs move above it. */
export function drawWhiteDragonContactShadow(canvas: HTMLCanvasElement, character: HTMLCanvasElement,
  state: WhiteDragonLifeSample['shadow'], desktop: boolean, visible = true) {
  if (canvas.width !== character.width || canvas.height !== character.height) {
    canvas.width = character.width; canvas.height = character.height;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!visible || !desktop || !character.clientWidth) return;
  const { width, height } = dragonArtworkCrop;
  const layout = fitWhiteDragonDesktopRest(character.clientWidth, character.clientHeight, width, height, desktop);
  if (!layout) return;
  const dpr = canvas.width / character.clientWidth;
  const x = (layout.left + layout.width * whiteDragonSole.x / width + state.offsetX) * dpr;
  const y = (layout.top + layout.height * whiteDragonSole.y / height + 4 + state.offsetY) * dpr;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(Math.max(20, layout.width * .14) * state.widthScale * dpr, 4.2 * dpr);
  const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  shade.addColorStop(0, `rgba(41,31,57,${Math.min(.22, Math.max(0, state.opacity))})`);
  shade.addColorStop(.5, `rgba(41,31,57,${Math.min(.1, Math.max(0, state.opacity * .4))})`);
  shade.addColorStop(1, 'rgba(41,31,57,0)');
  ctx.fillStyle = shade;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}
