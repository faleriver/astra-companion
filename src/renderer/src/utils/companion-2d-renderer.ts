import {
  companion2DExpressions,
  type Companion2DExpressionId,
  type Companion2DProfile,
} from './companion-2d-profiles';
import {
  bindCompanionPoint,
  COMPANION_GRID_COLUMNS,
  COMPANION_GRID_ROWS,
  evaluateCompanionSurface,
  prepareCompanionSurface,
  type CompanionSurfaceBinding,
} from './companion-2d-surface';
import { fitWhiteDragonDesktopRest } from './white-dragon-delivery-actions';
import {
  createWhiteDragonGpuWarp,
  sampleWhiteDragonWarpAlpha,
  type WhiteDragonWarpFrame,
} from './white-dragon-gpu-warp';
import { createWhiteDragonMaterialMotion } from './white-dragon-material-motion';
import {
  neutralWhiteDragonPerformancePose,
  type WhiteDragonPerformancePose,
} from './white-dragon-performance-motion';
import { whiteDragonBeautyScale } from './white-dragon-render-quality';
import type { DragonLayout } from './white-dragon-rig';

export interface Companion2DDrawOptions {
  pose?: Readonly<WhiteDragonPerformancePose>;
  mouth?: number;
  expression?: Companion2DExpressionId | 'base';
  at?: number;
}

type PixelRect = { left: number; top: number; width: number; height: number };

const COLUMNS = COMPANION_GRID_COLUMNS;
const ROWS = COMPANION_GRID_ROWS;
const EXPRESSION_FADE_SECONDS = 0.16;

const unit = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (value: number) => {
  const t = unit(value);
  return t * t * (3 - 2 * t);
};

function loadOptionalImage(url: string, onLoad: (img: HTMLImageElement) => void): HTMLImageElement {
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    if (img.naturalWidth > 0 && img.naturalHeight > 0) onLoad(img);
  };
  img.src = url;
  return img;
}

/**
 * Software bilinear 2D lattice warp matching White Dragon's CPU fallback path.
 * Automatically used if WebGL2 is unavailable or context is lost.
 */
function transferCpuWarp(
  source: ImageData,
  result: ImageData,
  map: Float32Array,
  left: number,
  top: number,
  width: number,
  height: number,
  gridHeight: number,
): void {
  const { width: pitch, data: input } = source;
  const { data: output } = result;
  const inputPixels = new Uint32Array(input.buffer);
  const outputPixels = new Uint32Array(output.buffer);
  const span = width / COLUMNS;
  for (let row = 0; row < height; row++) {
    const gridRow = (row * ROWS) / gridHeight;
    const floorRow = Math.min(ROWS - 1, Math.floor(gridRow));
    const rowMix = gridRow - floorRow;
    const rowStart = floorRow * (COLUMNS + 1) * 2;
    const rowNext = rowStart + (COLUMNS + 1) * 2;
    const screenY = top + row;
    const rowPixel = screenY * pitch + left;
    let copyFrom = -1;
    for (let column = 0; column < COLUMNS; column++) {
      const a = rowStart + column * 2;
      const b = rowNext + column * 2;
      const x0 = map[a] + (map[b] - map[a]) * rowMix;
      const y0 = map[a + 1] + (map[b + 1] - map[a + 1]) * rowMix;
      const x1 = map[a + 2] + (map[b + 2] - map[a + 2]) * rowMix;
      const y1 = map[a + 3] + (map[b + 3] - map[a + 3]) * rowMix;
      const cell = column * span;
      const from = Math.max(0, Math.ceil(cell));
      const to = Math.min(width, Math.ceil((column + 1) * span));
      if (
        Math.abs(x0 - left - cell) < 0.0001
        && Math.abs(x1 - left - cell - span) < 0.0001
        && Math.abs(y0 - screenY) < 0.0001
        && Math.abs(y1 - screenY) < 0.0001
      ) {
        if (copyFrom < 0) copyFrom = from;
        continue;
      }
      if (copyFrom >= 0) {
        outputPixels.set(inputPixels.subarray(rowPixel + copyFrom, rowPixel + from), rowPixel + copyFrom);
        copyFrom = -1;
      }
      for (let col = from; col < to; col++) {
        const t = (col - cell) / span;
        const x = x0 + (x1 - x0) * t;
        const y = y0 + (y1 - y0) * t;
        const pixel = rowPixel + col;
        if (Math.abs(x - left - col) < 0.0001 && Math.abs(y - screenY) < 0.0001) {
          outputPixels[pixel] = inputPixels[pixel];
          continue;
        }
        const ix = Math.floor(x);
        const iy = Math.floor(y);
        if (ix < 0 || iy < 0 || ix >= pitch - 1 || iy >= source.height - 1) {
          outputPixels[pixel] = 0;
          continue;
        }
        const a0 = (iy * pitch + ix) * 4;
        const a1 = a0 + pitch * 4;
        const target = pixel * 4;
        const alphaTL = input[a0 + 3];
        const alphaTR = input[a0 + 7];
        const alphaBL = input[a1 + 3];
        const alphaBR = input[a1 + 7];
        if (!(alphaTL || alphaTR || alphaBL || alphaBR)) {
          outputPixels[pixel] = 0;
          continue;
        }
        const dx = x - ix;
        const dy = y - iy;
        if (alphaTL === 255 && alphaTR === 255 && alphaBL === 255 && alphaBR === 255) {
          for (let channel = 0; channel < 3; channel++) {
            const topC = input[a0 + channel] + (input[a0 + 4 + channel] - input[a0 + channel]) * dx;
            const botC = input[a1 + channel] + (input[a1 + 4 + channel] - input[a1 + channel]) * dx;
            output[target + channel] = topC + (botC - topC) * dy;
          }
          output[target + 3] = 255;
        } else {
          const p = alphaTL * (1 - dx) * (1 - dy);
          const q = alphaTR * dx * (1 - dy);
          const r = alphaBL * (1 - dx) * dy;
          const s = alphaBR * dx * dy;
          const alpha = p + q + r + s;
          if (alpha <= 0.5) {
            outputPixels[pixel] = 0;
            continue;
          }
          output[target + 3] = alpha;
          const inverse = 1 / alpha;
          for (let channel = 0; channel < 3; channel++) {
            output[target + channel] = (
              input[a0 + channel] * p
              + input[a0 + 4 + channel] * q
              + input[a1 + channel] * r
              + input[a1 + 4 + channel] * s
            ) * inverse;
          }
        }
      }
    }
    if (copyFrom >= 0) {
      outputPixels.set(inputPixels.subarray(rowPixel + copyFrom, rowPixel + width), rowPixel + copyFrom);
    }
  }
}

export interface Companion2DRendererOptions {
  /**
   * Scheme 1 (hybrid video) mode: render crisp unwarped original art with only
   * ultra-gentle sole-pinned breathing, keeping all 8 native expressions,
   * independent artist blinks/winks, blush, and live voice lip-sync.
   * Large gestures & emotions play as transparent VP9+Alpha `.webm` clips.
   */
  hybridStaticBody?: boolean;
}

/**
 * Companion 2D performance renderer for Grok-chan and Gemini-chan.
 * Defaults to Scheme 1 hybrid mode (unwarped static body + gentle breathing +
 * native expressions/blinks/voice mouth) and retains the 52x74 WebGL2/CPU
 * lattice warp path when `hybridStaticBody` is set to `false`.
 */
export function createCompanion2DRenderer(
  canvas: HTMLCanvasElement,
  frontImage: HTMLImageElement,
  profile: Companion2DProfile,
  options: Companion2DRendererOptions = {},
) {
  const hybridStaticBody = options.hybridStaticBody ?? true;
  const output = canvas.getContext('2d', { alpha: true });
  if (!output) throw new Error('2D canvas context unavailable');

  const { width: artW, height: artH, sole } = profile.front;
  const [fx, fy, fw, fh] = profile.face.faceRect;

  // Full-resolution offscreen face scratch buffer for crisp expression/blink/mouth compositing.
  const faceBuffer = document.createElement('canvas');
  faceBuffer.width = fw;
  faceBuffer.height = fh;
  const faceCtx = faceBuffer.getContext('2d', { alpha: true });

  // Screen-resolution source canvas used to produce baseline/raster ImageData and face patches.
  const scaled = document.createElement('canvas');
  const source = scaled.getContext('2d', { alpha: true, willReadFrequently: true });
  if (!faceCtx || !source) throw new Error('Offscreen 2D context unavailable');

  // Async-load 8 native artist-drawn expressions + left/right blink patches.
  const expressions = new Map<Companion2DExpressionId, HTMLImageElement>();
  let blinkLeft: HTMLImageElement | null = null;
  let blinkRight: HTMLImageElement | null = null;
  let assetsRevision = 0;
  const pendingImages: HTMLImageElement[] = [];
  let disposed = false;

  const baseDir = `./characters/${profile.id}/expressions/`;
  for (const id of companion2DExpressions) {
    pendingImages.push(
      loadOptionalImage(new URL(`${baseDir}${id}.png`, document.baseURI).href, loaded => {
        if (!disposed) {
          expressions.set(id, loaded);
          assetsRevision++;
        }
      }),
    );
  }
  pendingImages.push(
    loadOptionalImage(new URL(`${baseDir}blink_left.png`, document.baseURI).href, loaded => {
      if (!disposed) {
        blinkLeft = loaded;
        assetsRevision++;
      }
    }),
  );
  pendingImages.push(
    loadOptionalImage(new URL(`${baseDir}blink_right.png`, document.baseURI).href, loaded => {
      if (!disposed) {
        blinkRight = loaded;
        assetsRevision++;
      }
    }),
  );

  const materialMotion = createWhiteDragonMaterialMotion();
  const map = new Float32Array((COLUMNS + 1) * (ROWS + 1) * 2);

  let layout: DragonLayout | null = null;
  let previousSize: { width: number; height: number; scale: number; desktop: boolean } | undefined;
  let baseline: ImageData | undefined;
  let raster: ImageData | undefined;
  let result: ImageData | undefined;
  let displayed: ImageData | undefined;
  let displayedWarp: WhiteDragonWarpFrame | undefined;
  let faceRectScreen: PixelRect | undefined;
  let gridRect: PixelRect | undefined;
  let surfaceBinding: CompanionSurfaceBinding[] = [];

  // Crossfade & dirty-tracking state for the face patch.
  let activeExpr: Companion2DExpressionId | 'base' = 'base';
  let prevExpr: Companion2DExpressionId | 'base' = 'base';
  let exprChangedAt = -Infinity;
  let lastFaceSignature = '';
  let lastDrawOptions: Companion2DDrawOptions = {};
  let lastDrawMs = 0;

  let gpu: ReturnType<typeof createWhiteDragonGpuWarp>;
  function releaseGpu(): void {
    gpu?.dispose();
    gpu = undefined;
    displayedWarp = undefined;
    displayed = undefined;
    canvas.dataset.warpBackend = 'canvas2d';
  }
  function onGpuLost(): void {
    releaseGpu();
    if (!disposed) draw(lastDrawOptions);
  }
  if (!hybridStaticBody) {
    try {
      gpu = createWhiteDragonGpuWarp(COLUMNS, ROWS, false, onGpuLost, false);
    } catch {
      gpu = undefined;
    }
  }
  canvas.dataset.warpBackend = hybridStaticBody ? 'hybrid-static' : (gpu ? 'webgl2' : 'canvas2d');

  function paintScaledFront(): void {
    if (!layout) return;
    source!.clearRect(0, 0, scaled.width, scaled.height);
    source!.imageSmoothingEnabled = true;
    source!.imageSmoothingQuality = 'high';
    source!.drawImage(frontImage, layout.left, layout.top, layout.width, layout.height);
  }

  function updateFacePatch(
    pose: Readonly<WhiteDragonPerformancePose>,
    mouth: number,
    expression: Companion2DExpressionId | 'base',
    at: number,
  ): void {
    if (!layout || !raster || !faceRectScreen || !faceCtx || !source) return;
    if (expression !== activeExpr) {
      prevExpr = activeExpr;
      activeExpr = expression;
      exprChangedAt = at;
    }
    const blend = Number.isFinite(at) && Number.isFinite(exprChangedAt)
      ? smooth((at - exprChangedAt) / EXPRESSION_FADE_SECONDS)
      : 1;

    const blushBase = Math.max(0, Math.min(1, pose.blush));
    const blushGain = activeExpr === 'shy' ? blushBase * 0.25 : blushBase;
    const alreadyClosed = activeExpr === 'happy_closed' && blend > 0.85;
    const leftAmt = alreadyClosed ? 0 : smooth((pose.leftBlink - 0.16) / 0.62);
    const rightAmt = alreadyClosed ? 0 : smooth((pose.rightBlink - 0.16) / 0.62);
    const open = Number.isFinite(mouth) && mouth > 0.03 ? Math.min(1, mouth) : 0;

    // Skip face re-rasterization and GPU texSubImage2D when facial inputs are unchanged.
    const signature = [
      assetsRevision,
      activeExpr,
      blend < 0.999 ? prevExpr : '',
      Math.round(blend * 64),
      Math.round(blushGain * 32),
      Math.round(leftAmt * 32),
      Math.round(rightAmt * 32),
      Math.round(open * 40),
    ].join('|');
    if (signature === lastFaceSignature) return;
    lastFaceSignature = signature;

    // 1. Composite crisp native expression, blush, artist blinks & voice mouth at source resolution.
    faceCtx.save();
    faceCtx.clearRect(0, 0, fw, fh);
    faceCtx.drawImage(frontImage, fx, fy, fw, fh, 0, 0, fw, fh);

    if (blend < 0.999 && prevExpr !== 'base') {
      const prevImg = expressions.get(prevExpr);
      if (prevImg) {
        faceCtx.globalAlpha = 1 - blend;
        faceCtx.drawImage(prevImg, 0, 0, fw, fh);
      }
    }
    if (activeExpr !== 'base') {
      const nextImg = expressions.get(activeExpr);
      if (nextImg) {
        faceCtx.globalAlpha = blend;
        faceCtx.drawImage(nextImg, 0, 0, fw, fh);
      }
    }
    faceCtx.globalAlpha = 1;

    if (blushGain > 0.02) {
      const [lx, ly] = profile.face.leftEye;
      const [rx, ry] = profile.face.rightEye;
      const cheeks: readonly [number, number][] = [
        [lx - fx - 4, ly - fy + 22],
        [rx - fx + 4, ry - fy + 22],
      ];
      for (const [cx, cy] of cheeks) {
        faceCtx.save();
        faceCtx.translate(cx, cy);
        faceCtx.scale(22, 11);
        const grad = faceCtx.createRadialGradient(0, 0, 0, 0, 0, 1);
        grad.addColorStop(0, profile.face.blushColor);
        grad.addColorStop(1, 'rgba(244, 128, 146, 0)');
        faceCtx.globalAlpha = blushGain;
        faceCtx.fillStyle = grad;
        faceCtx.fillRect(-1, -1, 2, 2);
        faceCtx.restore();
      }
    }

    if (leftAmt > 0.01 && blinkLeft) {
      faceCtx.globalAlpha = leftAmt;
      faceCtx.drawImage(blinkLeft, 0, 0, fw, fh);
    }
    if (rightAmt > 0.01 && blinkRight) {
      faceCtx.globalAlpha = rightAmt;
      faceCtx.drawImage(blinkRight, 0, 0, fw, fh);
    }
    faceCtx.globalAlpha = 1;

    if (open > 0.03) {
      const mx = profile.face.mouthCenter[0] - fx;
      const my = profile.face.mouthCenter[1] - fy;
      const maskStrength = smooth((open - 0.03) / 0.14);
      faceCtx.save();
      faceCtx.translate(mx, my);
      faceCtx.scale(19, 12);
      const cover = faceCtx.createRadialGradient(0, 0, 0.25, 0, 0, 1);
      cover.addColorStop(0, profile.face.skinTone);
      cover.addColorStop(0.7, profile.face.skinTone);
      cover.addColorStop(1, 'rgba(252, 234, 228, 0)');
      faceCtx.globalAlpha = maskStrength * 0.96;
      faceCtx.fillStyle = cover;
      faceCtx.fillRect(-1, -1, 2, 2);
      faceCtx.restore();

      const mw = 6.5 + open * 8.5;
      const mh = 2.4 + open * 11.5;
      faceCtx.save();
      faceCtx.translate(mx, my + open * 1.4);
      faceCtx.beginPath();
      faceCtx.moveTo(-mw, -mh * 0.25);
      faceCtx.quadraticCurveTo(0, -mh * 0.65, mw, -mh * 0.25);
      faceCtx.quadraticCurveTo(mw * 0.82, mh * 0.95, 0, mh);
      faceCtx.quadraticCurveTo(-mw * 0.82, mh * 0.95, -mw, -mh * 0.25);
      faceCtx.closePath();
      faceCtx.fillStyle = profile.face.mouthInterior;
      faceCtx.fill();
      if (open > 0.18) {
        faceCtx.save();
        faceCtx.clip();
        faceCtx.fillStyle = profile.face.mouthTongue;
        faceCtx.beginPath();
        faceCtx.ellipse(0, mh * 0.62, mw * 0.72, mh * 0.52, 0, 0, Math.PI * 2);
        faceCtx.fill();
        faceCtx.restore();
      }
      faceCtx.strokeStyle = profile.face.mouthLip;
      faceCtx.lineWidth = 1.4;
      faceCtx.stroke();
      faceCtx.restore();
    }
    faceCtx.restore();

    // 2. Project face patch cleanly onto the screen-scaled source canvas & update only faceRectScreen.
    const { left, top, width, height } = faceRectScreen;
    if (!(width > 0 && height > 0)) return;
    const sx = layout.width / artW;
    const sy = layout.height / artH;
    source.save();
    try {
      source.beginPath();
      source.rect(left, top, width, height);
      source.clip();
      source.clearRect(left, top, width, height);
      source.imageSmoothingEnabled = true;
      source.imageSmoothingQuality = 'high';
      source.drawImage(frontImage, layout.left, layout.top, layout.width, layout.height);
      source.drawImage(faceBuffer, layout.left + fx * sx, layout.top + fy * sy, fw * sx, fh * sy);
      const patch = source.getImageData(left, top, width, height);
      for (let row = 0; row < height; row++) {
        const srcOff = row * width * 4;
        const dstOff = ((top + row) * scaled.width + left) * 4;
        raster.data.set(patch.data.subarray(srcOff, srcOff + width * 4), dstOff);
      }
      gpu?.updateSourcePatch(left, top, patch, patch);
    } finally {
      source.restore();
    }
  }

  function resize(dpr = window.devicePixelRatio || 1, desktop = true): boolean {
    if (disposed) return false;
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    if (!(cssW > 0 && cssH > 0)) return false;
    const scale = whiteDragonBeautyScale(cssW, cssH, dpr);
    if (
      layout
      && previousSize?.width === cssW
      && previousSize.height === cssH
      && previousSize.scale === scale
      && previousSize.desktop === desktop
    ) {
      return true;
    }
    const placement = fitWhiteDragonDesktopRest(cssW, cssH, artW, artH, desktop);
    if (!placement) {
      layout = null;
      displayed = undefined;
      displayedWarp = undefined;
      return false;
    }
    previousSize = { width: cssW, height: cssH, scale, desktop };
    canvas.width = scaled.width = Math.max(1, Math.round(cssW * scale));
    canvas.height = scaled.height = Math.max(1, Math.round(cssH * scale));
    layout = {
      left: placement.left * scale,
      top: placement.top * scale,
      width: placement.width * scale,
      height: placement.height * scale,
    };

    paintScaledFront();
    baseline = source!.getImageData(0, 0, scaled.width, scaled.height);
    raster = source!.createImageData(scaled.width, scaled.height);
    raster.data.set(baseline.data);
    result = source!.createImageData(scaled.width, scaled.height);
    result.data.set(baseline.data);
    if (gpu && !gpu.resize(raster, raster, raster)) releaseGpu();
    output!.putImageData(baseline, 0, 0);
    displayed = baseline;
    displayedWarp = undefined;
    lastFaceSignature = '';

    const area = (u0: number, v0: number, u1: number, v1: number): PixelRect => {
      const l = Math.max(0, Math.floor(layout!.left + layout!.width * u0));
      const t = Math.max(0, Math.floor(layout!.top + layout!.height * v0));
      const r = Math.min(scaled.width, Math.ceil(layout!.left + layout!.width * u1));
      const b = Math.min(scaled.height, Math.ceil(layout!.top + layout!.height * v1));
      return { left: l, top: t, width: Math.max(0, r - l), height: Math.max(0, b - t) };
    };

    faceRectScreen = area(
      (fx - 4) / artW,
      (fy - 4) / artH,
      (fx + fw + 4) / artW,
      (fy + fh + 4) / artH,
    );
    gridRect = area(-0.075, -0.025, 1.075, profile.rig.tailLimit);

    surfaceBinding = [];
    for (let row = 0; row <= ROWS; row++) {
      for (let col = 0; col <= COLUMNS; col++) {
        const px = gridRect.left + (gridRect.width * col) / COLUMNS;
        const py = gridRect.top + (gridRect.height * row) / ROWS;
        const u = (px - layout.left) / layout.width;
        const v = (py - layout.top) / layout.height;
        surfaceBinding.push(bindCompanionPoint(u, v, profile));
      }
    }
    return true;
  }

  function draw(options: Companion2DDrawOptions = {}): void {
    if (disposed || !output) return;
    lastDrawOptions = options;
    if ((!layout || !raster || !baseline || !result || !gridRect) && !resize()) return;
    if (!layout || !raster || !baseline || !result || !gridRect || !faceRectScreen) return;

    const started = performance.now();
    const pose = options.pose ?? neutralWhiteDragonPerformancePose;
    const mouth = options.mouth ?? 0;
    const expression = options.expression ?? 'base';
    const at = options.at ?? started / 1000;

    if (!options.pose) materialMotion.reset();
    const materials = materialMotion.sample(pose, at);

    // 1. Update facial expression, blink, blush, and voice mouth in raster & GPU texture.
    updateFacePatch(pose, mouth, expression, at);

    // Scheme 1 hybrid mode: crisp unwarped sprite with only ultra-subtle sole-pinned breathing.
    if (hybridStaticBody) {
      const breath = options.pose && Number.isFinite(pose.breath) ? Math.max(-1, Math.min(1, pose.breath)) : 0;
      const scaleY = 1 + breath * 0.0042;
      const scaleX = 1 - breath * 0.0016;
      output.save();
      output.setTransform(1, 0, 0, 1, 0, 0);
      output.clearRect(0, 0, canvas.width, canvas.height);
      if (Math.abs(breath) > 0.001) {
        const px = layout.left + (sole[0] / artW) * layout.width;
        const py = layout.top + (sole[1] / artH) * layout.height;
        output.translate(px, py);
        output.scale(scaleX, scaleY);
        output.translate(-px, -py);
      }
      output.imageSmoothingEnabled = true;
      output.imageSmoothingQuality = 'high';
      output.drawImage(scaled, 0, 0);
      output.restore();
      displayed = raster;
      displayedWarp = undefined;
      lastDrawMs = performance.now() - started;
      return;
    }

    // 2. Check if any body deformation is active; if pure rest, present crisp unwarped raster directly.
    const hasBody = Boolean(
      pose.lean || pose.turn || pose.spineFlex || pose.bow
      || pose.headPitch || pose.headRoll || pose.headYaw || pose.headTilt || pose.headTurn
      || pose.gazeX || pose.gazeY || pose.shrug || pose.breath || pose.settle
      || pose.wing || pose.tail || pose.hipShift || pose.hipTurn || pose.nearKnee || pose.farKnee
      || materials.active,
    );
    if (!hasBody) {
      output.putImageData(raster, 0, 0);
      displayed = raster;
      displayedWarp = undefined;
      lastDrawMs = performance.now() - started;
      return;
    }

    // 3. Evaluate continuous 52x74 inverse-warp lattice (exact White Dragon architecture).
    const surface = prepareCompanionSurface(pose, materials);
    const total = surfaceBinding.length;
    for (let i = 0; i < total; i++) {
      const [srcU, srcV] = evaluateCompanionSurface(surfaceBinding[i], surface, profile);
      map[i * 2] = layout.left + srcU * layout.width;
      map[i * 2 + 1] = layout.top + srcV * layout.height;
    }

    const bottom = gridRect.top + gridRect.height;

    // 4. Prefer WebGL2 GPU warp (identical to White Dragon), with seamless CPU bilinear fallback.
    if (gpu) {
      const frame: WhiteDragonWarpFrame = {
        original: raster,
        body: raster,
        grid: gridRect,
        bottom,
        bodyMap: map,
      };
      if (gpu.draw('original', frame)) {
        output.save();
        try {
          output.globalCompositeOperation = 'copy';
          output.drawImage(gpu.canvas, 0, 0);
        } catch {
          releaseGpu();
        } finally {
          output.restore();
        }
        if (gpu) {
          displayedWarp = frame;
          displayed = undefined;
          lastDrawMs = performance.now() - started;
          return;
        }
      } else {
        releaseGpu();
      }
    }

    // Software CPU fallback.
    result.data.set(raster.data);
    if (gridRect.width > 0 && gridRect.height > 0) {
      transferCpuWarp(raster, result, map, gridRect.left, gridRect.top, gridRect.width, gridRect.height, gridRect.height);
    }
    output.putImageData(result, 0, 0);
    displayed = result;
    displayedWarp = undefined;
    lastDrawMs = performance.now() - started;
  }

  function hitTest(clientX: number, clientY: number): boolean {
    const frame = displayedWarp?.original ?? displayed;
    if (disposed || !frame || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return false;
    const bounds = canvas.getBoundingClientRect();
    if (clientX < bounds.left || clientX >= bounds.right || clientY < bounds.top || clientY >= bounds.bottom) {
      return false;
    }
    const x = Math.floor(((clientX - bounds.left) * frame.width) / bounds.width);
    const y = Math.floor(((clientY - bounds.top) * frame.height) / bounds.height);
    if (!(x >= 0 && x < frame.width && y >= 0 && y < frame.height)) return false;
    if (displayedWarp) {
      return sampleWhiteDragonWarpAlpha(displayedWarp, x, y, COLUMNS, ROWS) >= 31.5;
    }
    return frame.data[(y * frame.width + x) * 4 + 3] >= 32;
  }

  function dispose(): void {
    disposed = true;
    releaseGpu();
    for (const img of pendingImages) {
      img.onload = img.onerror = null;
      img.removeAttribute('src');
    }
    expressions.clear();
    blinkLeft = null;
    blinkRight = null;
    baseline = raster = result = displayed = undefined;
    displayedWarp = undefined;
    surfaceBinding = [];
    layout = null;
    scaled.width = scaled.height = 1;
    faceBuffer.width = faceBuffer.height = 1;
  }

  return {
    resize,
    draw,
    hitTest,
    dispose,
    get layout() { return layout; },
    get frameCosts() { return { drawMs: lastDrawMs }; },
  };
}
