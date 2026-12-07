import type { CompanionParticleKind } from './companion-2d-temperament';

export type CompanionParticleTheme = 'grok-devil' | 'gemini-star';

interface Particle {
  kind: CompanionParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  spin: number;
  age: number;
  life: number;
  color: string;
  glow: string;
}

const MAX_PARTICLES = 8;

const palettes: Readonly<Record<CompanionParticleTheme, readonly { color: string; glow: string }[]>> = {
  'grok-devil': [
    { color: 'rgba(232, 72, 110, 0.88)', glow: 'rgba(232, 72, 110, 0.32)' }, // crimson devil heart/spark
    { color: 'rgba(232, 192, 108, 0.86)', glow: 'rgba(232, 192, 108, 0.28)' }, // antique gothic gold
  ],
  'gemini-star': [
    { color: 'rgba(248, 158, 196, 0.90)', glow: 'rgba(248, 158, 196, 0.34)' }, // soft rose-pink star
    { color: 'rgba(255, 224, 138, 0.90)', glow: 'rgba(255, 224, 138, 0.34)' }, // warm starlight gold
  ],
};

function drawHeart(ctx: CanvasRenderingContext2D, r: number): void {
  ctx.beginPath();
  ctx.moveTo(0, r * 0.72);
  ctx.bezierCurveTo(-r * 1.15, r * 0.05, -r * 0.98, -r * 0.92, 0, -r * 0.32);
  ctx.bezierCurveTo(r * 0.98, -r * 0.92, r * 1.15, r * 0.05, 0, r * 0.72);
  ctx.closePath();
  ctx.fill();
}

function drawStar4(ctx: CanvasRenderingContext2D, r: number): void {
  const inner = r * 0.26;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : inner;
    const px = Math.cos(angle) * rad;
    const py = Math.sin(angle) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

function drawSpark(ctx: CanvasRenderingContext2D, r: number): void {
  // Sharp cheeky diamond-spark suited for Grok's goth devil tease.
  ctx.beginPath();
  ctx.moveTo(0, -r * 1.15);
  ctx.lineTo(r * 0.42, 0);
  ctx.lineTo(0, r * 1.15);
  ctx.lineTo(-r * 0.42, 0);
  ctx.closePath();
  ctx.fill();
}

/**
 * Minimal, restrained micro-particle accent layer for Grok & Gemini.
 * - Strictly 0 particles & 0 canvas clears while idle.
 * - Emits only 1-3 tiny translucent shapes on explicit tap / delight / shy / wink moments.
 * - Hard-capped at 8 particles and bypassed cleanly under `reducedMotion`.
 */
export function createCompanion2DParticles(theme: CompanionParticleTheme) {
  const items: Particle[] = [];
  let hadInk = false;
  let seq = 0;

  function emit(
    kind: CompanionParticleKind,
    count: number,
    anchorX: number,
    anchorY: number,
    spreadX: number,
    spreadY: number,
    scale = 1,
  ): void {
    const clampedCount = Math.max(0, Math.min(3, Math.round(count)));
    if (!clampedCount || !Number.isFinite(anchorX) || !Number.isFinite(anchorY)) return;
    const colors = palettes[theme];
    for (let i = 0; i < clampedCount; i++) {
      if (items.length >= MAX_PARTICLES) items.shift();
      const tone = colors[(seq + i) % colors.length];
      const side = ((seq + i) % 2 === 0 ? 1 : -1);
      const frac = clampedCount === 1 ? 0 : (i / (clampedCount - 1)) * 2 - 1;
      const jitterX = (Math.random() - 0.5) * 0.45;
      const jitterY = (Math.random() - 0.5) * 0.40;
      const s = Math.max(0.65, Math.min(1.8, scale));
      items.push({
        kind,
        x: anchorX + (side * 0.68 + frac * 0.32 + jitterX) * spreadX,
        y: anchorY + (jitterY - 0.15) * spreadY,
        vx: (side * 10 + (Math.random() - 0.5) * 14) * s,
        vy: -(24 + Math.random() * 18) * s,
        size: (kind === 'heart' ? 5.6 : kind === 'star4' ? 6.2 : 5.2) * (0.85 + Math.random() * 0.30) * s,
        rotation: (Math.random() - 0.5) * 0.55,
        spin: (Math.random() - 0.5) * 1.1,
        age: 0,
        life: 0.88 + Math.random() * 0.36,
        color: tone.color,
        glow: tone.glow,
      });
    }
    seq += clampedCount;
  }

  function step(dt: number): number {
    if (!items.length || !(dt > 0)) return items.length;
    const h = Math.min(0.08, dt);
    for (let i = items.length - 1; i >= 0; i--) {
      const p = items[i];
      p.age += h;
      if (p.age >= p.life) {
        items.splice(i, 1);
        continue;
      }
      p.x += p.vx * h;
      p.y += p.vy * h;
      p.vx *= Math.exp(-h * 1.8);
      p.vy *= Math.exp(-h * 0.9);
      p.rotation += p.spin * h;
    }
    return items.length;
  }

  function render(canvas: HTMLCanvasElement, dt: number, visible: boolean): void {
    if (!visible) {
      if (items.length) items.length = 0;
      if (hadInk) {
        const ctx = canvas.getContext('2d', { alpha: true });
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
        hadInk = false;
      }
      return;
    }
    step(dt);
    if (!items.length) {
      if (hadInk) {
        const ctx = canvas.getContext('2d', { alpha: true });
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
        hadInk = false;
      }
      return;
    }
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of items) {
      const t = p.age / p.life;
      const fadeIn = Math.min(1, t / 0.18);
      const fadeOut = 1 - Math.max(0, (t - 0.42) / 0.58);
      const alpha = fadeIn * fadeOut * fadeOut;
      if (alpha <= 0.01) continue;
      const pop = 0.65 + 0.45 * Math.sin(Math.min(1, t / 0.35) * Math.PI * 0.5);
      const r = p.size * pop * (1 - 0.18 * t);

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.globalAlpha = alpha * 0.92;
      ctx.fillStyle = p.glow;
      if (p.kind === 'heart') drawHeart(ctx, r * 1.42);
      else if (p.kind === 'star4') drawStar4(ctx, r * 1.38);
      else drawSpark(ctx, r * 1.38);
      ctx.fillStyle = p.color;
      if (p.kind === 'heart') drawHeart(ctx, r);
      else if (p.kind === 'star4') drawStar4(ctx, r);
      else drawSpark(ctx, r);
      ctx.restore();
    }
    hadInk = true;
  }

  return {
    emit,
    step,
    render,
    clear() {
      items.length = 0;
    },
    get activeCount() {
      return items.length;
    },
  };
}
