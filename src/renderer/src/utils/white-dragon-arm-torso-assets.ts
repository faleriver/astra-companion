import type { Point } from './white-dragon-arm-torso-art';

export type Rect = readonly [number, number, number, number];

export function canvas(w: number, h: number): HTMLCanvasElement {
  const element = document.createElement('canvas');
  element.width = w;
  element.height = h;
  return element;
}

export function context(element: HTMLCanvasElement): CanvasRenderingContext2D {
  const result = element.getContext('2d', { willReadFrequently: true });
  if (!result) throw new Error('ARM_TORSO_ART_CANVAS');
  return result;
}

export function polygon(ctx: CanvasRenderingContext2D, points: readonly Point[], x = 0, y = 0): void {
  ctx.beginPath();
  points.forEach(([px, py], index) => index ? ctx.lineTo(px - x, py - y) : ctx.moveTo(px - x, py - y));
  ctx.closePath();
}
