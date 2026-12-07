import type {
  Companion2DExpressionId,
  Companion2DFaceModulationPatch,
  Companion2DProfile,
} from './companion-2d-profiles';

export interface Companion2DFaceInput {
  expression: Companion2DExpressionId | 'base';
  gazeX: number;
  gazeY: number;
  leftBlink: number;
  rightBlink: number;
  blush: number;
  mouth: number;
  at: number;
  /**
   * Scales `profile.temperament.baseFace` when `expression === 'base'` (`0..1`).
   * Defaults to `0` so basic mode, `.webm` transition relaxation, and exact identity
   * rest snapshots render pristine unmodified `front.png` pixels.
   */
  baselineScale?: number;
}

type Rgb = readonly [r: number, g: number, b: number];

interface FaceModulation {
  browLift: number;
  browTilt: number;
  leftLid: number;
  rightLid: number;
  closeEyes: number;
  happyArc: number;
  mouthCurve: number;
  mouthPinch: number;
  mouthOpen: number;
  mouthClose: number;
  mouthWave: number;
  mouthSkew: number;
  eyeWide: number;
  blush: number;
  gazeX: number;
  gazeY: number;
}

const zeroMod: Readonly<FaceModulation> = Object.freeze({
  browLift: 0,
  browTilt: 0,
  leftLid: 0,
  rightLid: 0,
  closeEyes: 0,
  happyArc: 0,
  mouthCurve: 0,
  mouthPinch: 0,
  mouthOpen: 0,
  mouthClose: 0,
  mouthWave: 0,
  mouthSkew: 0,
  eyeWide: 0,
  blush: 0,
  gazeX: 0,
  gazeY: 0,
});

const modKeys = Object.keys(zeroMod) as (keyof FaceModulation)[];

/**
 * Subtle, artist-faithful in-place facial modulations for each catalog expression.
 * Operates strictly on the original `front.png` pixels (never stamps opaque oval
 * expression stickers over forehead bangs or cheeks), matching White Dragon's
 * seamless local face compositor philosophy.
 */
const expressionPresets: Readonly<Record<Companion2DExpressionId | 'base', Readonly<FaceModulation>>> = {
  base: zeroMod,
  neutral: {
    ...zeroMod,
    browLift: 0.08,
    browTilt: -0.06,
    mouthCurve: -0.08,
    mouthPinch: 0.08,
  },
  smile: {
    ...zeroMod,
    browLift: 0.14,
    leftLid: 0.06,
    rightLid: 0.06,
    happyArc: 0.25,
    mouthCurve: 0.34,
    blush: 0.14,
    gazeY: 0.04,
  },
  happy_closed: {
    ...zeroMod,
    browLift: 0.24,
    browTilt: -0.08,
    closeEyes: 1,
    happyArc: 1,
    mouthCurve: 0.56,
    blush: 0.42,
  },
  shy: {
    ...zeroMod,
    browLift: 0.08,
    browTilt: 0.46,
    leftLid: 0.42,
    rightLid: 0.42,
    mouthCurve: -0.18,
    mouthPinch: 0.22,
    blush: 0.78,
    gazeX: -0.34,
    gazeY: -0.22,
  },
  pout: {
    ...zeroMod,
    browLift: -0.24,
    browTilt: -0.38,
    leftLid: 0.42,
    rightLid: 0.22,
    mouthCurve: -0.44,
    mouthPinch: 0.68,
    blush: 0.24,
    gazeX: 0.16,
  },
  surprise: {
    ...zeroMod,
    browLift: 0.76,
    browTilt: -0.10,
    mouthPinch: 0.18,
    mouthOpen: 0.34,
    eyeWide: 0.72,
    blush: 0.08,
    gazeY: 0.08,
  },
  serious: {
    ...zeroMod,
    browLift: -0.40,
    browTilt: -0.20,
    leftLid: 0.30,
    rightLid: 0.30,
    mouthCurve: -0.24,
    mouthPinch: 0.15,
    gazeY: -0.05,
  },
  sad: {
    ...zeroMod,
    browLift: 0.26,
    browTilt: 0.80,
    leftLid: 0.24,
    rightLid: 0.24,
    mouthCurve: -0.68,
    mouthPinch: 0.16,
    blush: 0.08,
    gazeY: -0.18,
  },
};

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const unit = (value: number) => (Number.isFinite(value) ? clamp(value, 0, 1) : 0);
const signed = (value: number) => (Number.isFinite(value) ? clamp(value, -1, 1) : 0);

function smoothstep(low: number, high: number, value: number): number {
  const t = clamp((value - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
}

function parseHexRgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  if (!Number.isFinite(n) || clean.length !== 6) return [253, 232, 224];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function sampleBilinear(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  out: Float32Array,
): void {
  const cx = clamp(x, 0, width - 1.001);
  const cy = clamp(y, 0, height - 1.001);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const dx = cx - x0;
  const dy = cy - y0;
  const w00 = (1 - dx) * (1 - dy);
  const w10 = dx * (1 - dy);
  const w01 = (1 - dx) * dy;
  const w11 = dx * dy;
  const o00 = (y0 * width + x0) * 4;
  const o10 = o00 + 4;
  const o01 = o00 + width * 4;
  const o11 = o01 + 4;
  out[0] = data[o00] * w00 + data[o10] * w10 + data[o01] * w01 + data[o11] * w11;
  out[1] = data[o00 + 1] * w00 + data[o10 + 1] * w10 + data[o01 + 1] * w01 + data[o11 + 1] * w11;
  out[2] = data[o00 + 2] * w00 + data[o10 + 2] * w10 + data[o01 + 2] * w01 + data[o11 + 2] * w11;
}

/**
 * Pure pixel-level foreground-hair protection mask computed once from `front.png`.
 * Ensures blonde (Grok) and lavender-purple (Gemini) bangs crossing the forehead
 * and upper lashes stay razor-sharp in front of descending eyelids, gaze shifts,
 * eyebrow micro-motion, and cheek blush.
 */
function buildHairAndSkinMasks(
  src: Uint8ClampedArray,
  count: number,
  hairKey: Companion2DProfile['face']['hairKey'],
): { hair: Float32Array; hairEdge: Float32Array; skin: Float32Array } {
  const hair = new Float32Array(count);
  const hairEdge = new Float32Array(count);
  const skin = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    if (src[p + 3] < 245) continue;
    const r = src[p];
    const g = src[p + 1];
    const b = src[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    let h = 0;
    let he = 0;
    if (hairKey === 'blonde') {
      const baseHair = smoothstep(13, 23, g - b) * smoothstep(32, 52, r - b) * smoothstep(130, 175, lum);
      const tanLine = smoothstep(12, 24, g - b) * smoothstep(38, 62, r - b) * smoothstep(95, 135, lum);
      h = Math.min(1, Math.max(baseHair, tanLine * 0.85));
    } else {
      const cool = smoothstep(15, 30, b - g) * smoothstep(-8, 14, b - r);
      const bright = smoothstep(115, 155, lum);
      const notPinkIris = 1 - smoothstep(18, 46, r - b);
      h = cool * bright * notPinkIris;
      // Cool dark-purple side-hair lineart (warm brown lashes have r > b, whereas purple outlines have b > r).
      he = smoothstep(16, 32, b - g) * smoothstep(6, 18, b - r) * smoothstep(18, 52, lum) * notPinkIris;
    }
    hair[i] = h;
    hairEdge[i] = Math.max(h, he);
    skin[i] = (1 - h) * smoothstep(165, 228, r) * smoothstep(2, 14, r - b);
  }
  return { hair, hairEdge, skin };
}

function mergePatch(
  base: Readonly<FaceModulation>,
  patch?: Readonly<Companion2DFaceModulationPatch>,
  scale = 1,
): FaceModulation {
  if (!patch || scale <= 0) return { ...base };
  const out: FaceModulation = { ...base };
  for (const k of modKeys) {
    const v = patch[k];
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = scale === 1 ? v : base[k] + (v - base[k]) * scale;
    }
  }
  return out;
}

export function getCompanion2DExpressionPreset(
  expression: Companion2DExpressionId | 'base',
  profile?: Companion2DProfile,
  baselineScale = 0,
): Readonly<FaceModulation> {
  if (expression === 'base') {
    const scale = unit(baselineScale);
    if (scale > 0 && profile?.temperament?.baseFace) {
      return mergePatch(zeroMod, profile.temperament.baseFace, scale);
    }
    return zeroMod;
  }
  const basePreset = expressionPresets[expression] ?? zeroMod;
  const override = profile?.temperament?.expressionOverrides?.[expression];
  return override ? mergePatch(basePreset, override, 1) : basePreset;
}

/**
 * Native in-place face compositor for Grok-chan and Gemini-chan.
 * Modeled after White Dragon's `createOriginalDragonFace`:
 * - Operates exclusively on `front.png`'s own `faceRect` pixels (zero pasted oval stickers)
 * - Protects foreground blonde/purple hair bangs crossing the forehead & upper lash
 * - Renders continuous top-down anime upper-eyelid sweep blinks (zero 50% alpha ghosting)
 * - Shifts only the inner iris/sclera cavity for crisp cursor eye tracking
 * - Smoothly interpolates in-place eyebrow, soft-lid, smile/pout, blush & lip-sync channels
 */
export function createCompanion2DFace(
  originalData: Uint8ClampedArray,
  width: number,
  height: number,
  profile: Companion2DProfile,
) {
  const count = width * height;
  const original = new Uint8ClampedArray(originalData);
  const working = new Uint8ClampedArray(originalData);
  const scratch = new Uint8ClampedArray(originalData.length);
  const rgbTmp = new Float32Array(3);

  const [fx, fy] = profile.face.faceRect;
  const { leftEyeBox, rightEyeBox, mouthBox, mouthSlope, hairKey, hasFangs } = profile.face;
  const eyes = [
    {
      side: -1 as const,
      cx: leftEyeBox[0] - fx,
      cy: leftEyeBox[1] - fy,
      hx: leftEyeBox[2],
      hy: leftEyeBox[3],
      slope: leftEyeBox[4],
      browDy: leftEyeBox[5],
    },
    {
      side: 1 as const,
      cx: rightEyeBox[0] - fx,
      cy: rightEyeBox[1] - fy,
      hx: rightEyeBox[2],
      hy: rightEyeBox[3],
      slope: rightEyeBox[4],
      browDy: rightEyeBox[5],
    },
  ];
  const mcx = mouthBox[0] - fx;
  const mcy = mouthBox[1] - fy;
  const mhx = mouthBox[2];
  const mhy = mouthBox[3];

  const lidSkin = parseHexRgb(profile.face.lidSkinTone);
  const lidShade = parseHexRgb(profile.face.lidShadeTone);
  const lashInk = parseHexRgb(profile.face.lashColor);
  const lashSoft = parseHexRgb(profile.face.lashSoftColor);
  const mouthSkin = parseHexRgb(profile.face.skinTone);
  const mouthIn = parseHexRgb(profile.face.mouthInterior);
  const mouthTongue = parseHexRgb(profile.face.mouthTongue);
  const mouthLip = parseHexRgb(profile.face.mouthLip);

  const { hair, hairEdge, skin } = buildHairAndSkinMasks(original, count, hairKey);

  // Sample exact local vertical skin gradient immediately above & below `mouthBox` so closed-mouth cover blends invisibly.
  const sampleLocalSkin = (centerY: number, fallback: Rgb): Rgb => {
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let sw = 0;
    const y0 = Math.max(0, Math.floor(centerY - 2));
    const y1 = Math.min(height - 1, Math.ceil(centerY + 2));
    const x0 = Math.max(0, Math.floor(mcx - mhx * 0.8));
    const x1 = Math.min(width - 1, Math.ceil(mcx + mhx * 0.8));
    for (let row = y0; row <= y1; row++) {
      for (let col = x0; col <= x1; col++) {
        const idx = row * width + col;
        const w = skin[idx];
        if (w < 0.72) continue;
        const p = idx * 4;
        if (original[p] < 215 || original[p + 1] < 195) continue;
        sr += original[p] * w;
        sg += original[p + 1] * w;
        sb += original[p + 2] * w;
        sw += w;
      }
    }
    return sw > 2 ? [sr / sw, sg / sw, sb / sw] : fallback;
  };
  const mouthSkinTop = sampleLocalSkin(mcy - mhy * 1.48, mouthSkin);
  const mouthSkinBot = sampleLocalSkin(mcy + mhy * 1.48, mouthSkin);

  // Smooth exponential spring state for facial expression modulation (matches WhiteDragonFaceDirector).
  const current: FaceModulation = { ...zeroMod };
  let lastAt: number | null = null;
  let lastSignature = '';
  let altered = false;

  function stepModulation(target: Readonly<FaceModulation>, at: number): void {
    const dt = lastAt === null || !Number.isFinite(at) || at < lastAt ? 0 : Math.min(0.1, at - lastAt);
    lastAt = Number.isFinite(at) ? at : lastAt;
    if (!(dt > 0)) {
      // Snap cleanly on the very first sample when evaluating a deterministic static pose.
      if (dt === 0 && lastSignature === '') {
        for (const k of modKeys) current[k] = target[k];
      }
      return;
    }
    const alpha = 1 - Math.exp(-dt / 0.11);
    const closeAlpha = 1 - Math.exp(-dt / 0.085);
    for (const k of modKeys) {
      const rate = k === 'closeEyes' || k === 'happyArc' ? closeAlpha : alpha;
      const next = current[k] + (target[k] - current[k]) * rate;
      current[k] = Math.abs(next - target[k]) < 0.002 ? target[k] : next;
    }
  }

  function applyEye(
    eye: (typeof eyes)[number],
    closed: number,
    softLid: number,
    happyArc: number,
    gx: number,
    gy: number,
    eyeWide: number,
  ): void {
    const { side, cx, cy, hx, hy, slope } = eye;
    const x0 = Math.max(0, Math.floor(cx - hx * 1.18));
    const x1 = Math.min(width - 1, Math.ceil(cx + hx * 1.18));
    const y0 = Math.max(0, Math.floor(cy - hy * 1.95 - Math.abs(slope) * hx * 1.2));
    const y1 = Math.min(height - 1, Math.ceil(cy + hy * 1.45 + Math.abs(slope) * hx * 1.2));

    const blinkWarp = smoothstep(0, 0.26, closed) * (1 - smoothstep(0.26, 0.48, closed)) * 0.32;
    const lidDrop = clamp(softLid * 0.34 + blinkWarp - eyeWide * 0.22, -0.22, 0.36);
    const needsWarp = (Math.abs(gx) > 0.002 || Math.abs(gy) > 0.002 || Math.abs(lidDrop) > 0.002) && closed < 0.96;

    if (needsWarp) {
      for (let row = y0; row <= y1; row++) {
        for (let col = x0; col <= x1; col++) {
          const idx = row * width + col;
          const p = idx * 4;
          if (original[p + 3] < 245) continue;
          const dx = col - cx;
          const ex = dx / hx;
          const absEx = Math.abs(ex);
          if (absEx >= 1.05) continue;
          const ey = (row - cy - slope * dx) / hy;
          const ex2 = Math.min(1.3, ex * ex);
          const outerT = smoothstep(0.35, 1.02, ex * side);
          const archTop = -1.08 + 0.42 * ex2 - 0.22 * outerT;
          const archBot = 0.96 - 0.34 * ex2;

          const inCore = (1 - smoothstep(0.48, 0.78, absEx))
            * smoothstep(archTop + 0.06, archTop + 0.34, ey)
            * (1 - smoothstep(archBot - 0.30, archBot + 0.05, ey));
          const skinOrEye = 1 - hair[idx] * (1 - inCore * 0.88);
          if (skinOrEye <= 0.001) continue;

          const inner = (1 - smoothstep(0.38, 0.72, absEx))
            * smoothstep(archTop + 0.28, archTop + 0.62, ey)
            * (1 - smoothstep(archBot - 0.50, archBot - 0.12, ey))
            * (1 - closed)
            * skinOrEye;

          let sx = col - gx * (hx * 0.115) * inner;
          let sy = row + gy * (hy * 0.135) * inner;
          let weight = inner;

          if (Math.abs(lidDrop) > 0.002) {
            const lw = (1 - smoothstep(0.68, 1.04, absEx))
              * smoothstep(archTop - 0.52, archTop - 0.08, ey)
              * (1 - smoothstep(0.25, 0.85, ey))
              * skinOrEye;
            if (lw > 0.001) {
              const lidPush = 1 - smoothstep(archTop, 0.52, ey);
              sy -= lidDrop * hy * (0.65 + 0.35 * lidPush) * lw;
              if (lw > weight) weight = lw;
            }
          }
          if (weight <= 0.001) continue;
          sampleBilinear(original, width, height, sx, sy, rgbTmp);
          working[p] = working[p] * (1 - weight) + rgbTmp[0] * weight;
          working[p + 1] = working[p + 1] * (1 - weight) + rgbTmp[1] * weight;
          working[p + 2] = working[p + 2] * (1 - weight) + rgbTmp[2] * weight;
        }
      }
    }

    if (closed <= 0.12) return;

    const cT = smoothstep(0.12, 1, closed);
    const enter = smoothstep(0, 0.24, cT);
    const botEnter = smoothstep(0.08, 0.42, cT);
    const foldEnter = smoothstep(0.42, 0.92, cT) * 0.22;
    const slitFade = 1 - smoothstep(0.86, 0.98, cT);
    const botPow = cT ** 1.32;

    if (cT < 0.98) {
      for (let row = y0; row <= y1; row++) {
        const off = (row * width + x0) * 4;
        scratch.set(working.subarray(off, off + (x1 - x0 + 1) * 4), off);
      }
    }

    for (let row = y0; row <= y1; row++) {
      for (let col = x0; col <= x1; col++) {
        const idx = row * width + col;
        const p = idx * 4;
        if (original[p + 3] < 245) continue;
        const dx = col - cx;
        const ex = dx / hx;
        const absEx = Math.abs(ex);
        if (absEx >= 1.14) continue;
        const ey = (row - cy - slope * dx) / hy;
        const ex2 = Math.min(1.3, ex * ex);
        const ex2Clamped = Math.min(1.15, ex * ex);
        const outerT = smoothstep(0.35, 1.02, ex * side);
        const archTop = -1.08 + 0.42 * ex2 - 0.22 * outerT;
        const archBot = 0.96 - 0.34 * ex2;

        const outerBot = smoothstep(0.14, 0.85, ey) * smoothstep(0.30, 0.96, ex * side);
        const upperOuter = (1 - smoothstep(-0.15, 0.22, ey)) * smoothstep(0.35, 0.95, ex * side);
        const sxLow = 0.78 - 0.20 * outerBot + 0.14 * upperOuter;
        const sxHigh = 1.05 - 0.05 * outerBot + 0.09 * upperOuter;
        const socketX = 1 - smoothstep(sxLow, sxHigh, absEx);
        if (socketX <= 0.001) continue;
        const topExtra = (hairKey === 'lavender' ? 0.36 : 0.04) * cT;
        const socketTop = hairKey === 'lavender'
          ? smoothstep(archTop - 0.56 - topExtra, archTop - 0.22 - topExtra * 0.55, ey)
          : smoothstep(archTop - 0.36 - topExtra, archTop - 0.02, ey);
        const socketBot = 1 - smoothstep(archBot - 0.06, archBot + 0.32, ey);
        const socket = socketX * socketTop * socketBot;
        if (socket <= 0.001 && absEx >= 1.02) continue;

        const inCore = (1 - smoothstep(0.48, 0.78, absEx))
          * smoothstep(archTop + 0.06, archTop + 0.34, ey)
          * (1 - smoothstep(archBot - 0.30, archBot + 0.05, ey));
        const outerEdgeMask = Math.max(
          smoothstep(0.64, 0.90, absEx),
          smoothstep(archTop - 0.06, archTop - 0.36, ey),
        );
        const effHair = Math.min(1, Math.max(hair[idx], hairEdge[idx] * outerEdgeMask));
        const skinOrEye = 1 - effHair * (1 - inCore * 0.88);
        if (skinOrEye <= 0.001) continue;

        const startTop = archTop + 0.24;
        const calmLine = 0.30 - 0.20 * ex2Clamped - 0.15 * outerT;
        const happyLine = -0.08 + 0.46 * ex2Clamped - 0.09 * outerT;
        const closedLine = calmLine * (1 - happyArc) + happyLine * happyArc;
        const lidY = startTop + (closedLine - startTop) * cT;
        const botY = archBot + (closedLine - archBot) * botPow;

        let rOut = working[p];
        let gOut = working[p + 1];
        let bOut = working[p + 2];

        // Compress still-visible iris softly inside the shrinking opening (zero ghosting).
        if (slitFade > 0.001 && ey > lidY - 0.03 && ey < botY + 0.03) {
          const inSlit = smoothstep(lidY - 0.03, lidY + 0.06, ey)
            * (1 - smoothstep(botY - 0.06, botY + 0.03, ey))
            * socketX * skinOrEye * slitFade;
          if (inSlit > 0.001) {
            const slitH = Math.max(0.06, botY - lidY);
            const origH = Math.max(0.25, archBot - startTop);
            const frac = clamp((ey - lidY) / slitH, 0, 1);
            const srcEy = ey + (startTop + frac * origH - ey) * (0.28 * cT);
            sampleBilinear(scratch, width, height, col, cy + slope * dx + srcEy * hy, rgbTmp);
            rOut = rOut * (1 - inSlit) + rgbTmp[0] * inSlit;
            gOut = gOut * (1 - inSlit) + rgbTmp[1] * inSlit;
            bOut = bOut * (1 - inSlit) + rgbTmp[2] * inSlit;
          }
        }

        // Exact palette-matched upper eyelid skin + faint double-eyelid crease.
        const upperW = (1 - smoothstep(lidY - 0.08, lidY + 0.06, ey)) * socket * skinOrEye * enter;
        if (upperW > 0.001) {
          const cg = smoothstep(lidY - 0.72, lidY, ey) * 0.36;
          let lr = lidSkin[0] * (1 - cg) + lidShade[0] * cg;
          let lg = lidSkin[1] * (1 - cg) + lidShade[1] * cg;
          let lb = lidSkin[2] * (1 - cg) + lidShade[2] * cg;
          if (foldEnter > 0.001 && absEx < 0.72) {
            const foldY = lidY - (0.36 + 0.07 * (1 - Math.min(1, ex * ex)));
            const fd = (ey - foldY) / 0.085;
            if (Math.abs(fd) < 2.8) {
              const fold = Math.exp(-(fd * fd)) * (1 - smoothstep(0.36, 0.72, absEx)) * skinOrEye * foldEnter;
              lr = lr * (1 - fold) + lashSoft[0] * fold;
              lg = lg * (1 - fold) + lashSoft[1] * fold;
              lb = lb * (1 - fold) + lashSoft[2] * fold;
            }
          }
          rOut = rOut * (1 - upperW) + lr * upperW;
          gOut = gOut * (1 - upperW) + lg * upperW;
          bOut = bOut * (1 - upperW) + lb * upperW;
        }

        // Lower lid skin rises to meet the upper lid cleanly at full closure.
        const lowerW = smoothstep(botY - 0.06, botY + 0.08, ey) * socket * skinOrEye * botEnter;
        if (lowerW > 0.001) {
          const bg = smoothstep(botY, botY + 0.58, ey) * 0.30;
          const br = lidSkin[0] * (1 - bg) + lidShade[0] * bg;
          const bgc = lidSkin[1] * (1 - bg) + lidShade[1] * bg;
          const bb = lidSkin[2] * (1 - bg) + lidShade[2] * bg;
          rOut = rOut * (1 - lowerW) + br * lowerW;
          gOut = gOut * (1 - lowerW) + bgc * lowerW;
          bOut = bOut * (1 - lowerW) + bb * lowerW;
        }

        // Tapered double-layer dark anime eyelash arc riding smoothly along lidY.
        if (absEx < 1.01) {
          const lashX = 1 - smoothstep(0.74, 1.01, absEx);
          const wingT = smoothstep(0.25, 0.84, ex * side) * (1 - smoothstep(0.84, 1.01, ex * side));
          const taper = 0.62 + 0.38 * (1 - Math.min(1, ex * ex)) + 0.28 * wingT;
          const thick = 0.145 * taper * (0.74 + 0.26 * cT);
          const dist = Math.abs(ey - lidY) / thick;
          if (dist < 1.62) {
            const softW = (1 - smoothstep(0.72, 1.60, dist)) * lashX * skinOrEye * enter * 0.44;
            if (softW > 0.001) {
              rOut = rOut * (1 - softW) + lashSoft[0] * softW;
              gOut = gOut * (1 - softW) + lashSoft[1] * softW;
              bOut = bOut * (1 - softW) + lashSoft[2] * softW;
            }
            const coreW = (1 - smoothstep(0.32, 1.00, dist)) * lashX * skinOrEye * enter;
            if (coreW > 0.001) {
              rOut = rOut * (1 - coreW) + lashInk[0] * coreW;
              gOut = gOut * (1 - coreW) + lashInk[1] * coreW;
              bOut = bOut * (1 - coreW) + lashInk[2] * coreW;
            }
          }
        }

        working[p] = rOut;
        working[p + 1] = gOut;
        working[p + 2] = bOut;
      }
    }
  }

  function applyBrowsAndMouth(browLift: number, browTilt: number, mouthCurve: number, mouthPinch: number): void {
    const hasBrow = Math.abs(browLift) > 0.003 || Math.abs(browTilt) > 0.003;
    const hasMouth = Math.abs(mouthCurve) > 0.003 || Math.abs(mouthPinch) > 0.003;
    if (!hasBrow && !hasMouth) return;
    scratch.set(working);

    if (hasBrow) {
      for (const eye of eyes) {
        const { side, cx, cy, hx, hy, slope, browDy } = eye;
        const bx0 = Math.max(0, Math.floor(cx - hx * 1.08));
        const bx1 = Math.min(width - 1, Math.ceil(cx + hx * 1.08));
        const by0 = Math.max(0, Math.floor(cy + browDy - hy * 0.70 - Math.abs(slope) * hx));
        const by1 = Math.min(height - 1, Math.ceil(cy + browDy + hy * 0.64 + Math.abs(slope) * hx));
        for (let row = by0; row <= by1; row++) {
          for (let col = bx0; col <= bx1; col++) {
            const idx = row * width + col;
            const p = idx * 4;
            if (original[p + 3] < 245) continue;
            const dx = col - cx;
            const bx = dx / hx;
            const by = (row - (cy + browDy) - slope * dx) / (hy * 0.54);
            const bf = (1 - smoothstep(0.45, 1.02, Math.abs(bx)))
              * (1 - smoothstep(0.22, 1.0, Math.abs(by)))
              * (1 - hair[idx] * 0.72);
            if (bf <= 0.001) continue;
            const dispY = (browLift * 4.0 + browTilt * bx * -side * 4.2) * bf;
            if (Math.abs(dispY) <= 0.02) continue;
            sampleBilinear(scratch, width, height, col, row + dispY, rgbTmp);
            working[p] = rgbTmp[0];
            working[p + 1] = rgbTmp[1];
            working[p + 2] = rgbTmp[2];
          }
        }
      }
    }

    if (hasMouth) {
      const rx = mhx * 1.42;
      const ry = mhy * 1.48;
      const spread = Math.max(0.65, 1 + Math.max(0, mouthCurve) * 0.11 - Math.max(0, -mouthCurve) * 0.09 - mouthPinch * 0.22);
      const invSpread = 1 / spread;
      const mx0 = Math.max(0, Math.floor(mcx - rx * 1.18));
      const mx1 = Math.min(width - 1, Math.ceil(mcx + rx * 1.18));
      const my0 = Math.max(0, Math.floor(mcy - ry * 1.18 - Math.abs(mouthSlope) * rx));
      const my1 = Math.min(height - 1, Math.ceil(mcy + ry * 1.18 + Math.abs(mouthSlope) * rx));
      for (let row = my0; row <= my1; row++) {
        for (let col = mx0; col <= mx1; col++) {
          const p = (row * width + col) * 4;
          if (original[p + 3] < 245) continue;
          const dx = col - mcx;
          const mx = dx / rx;
          const my = (row - mcy - mouthSlope * dx) / ry;
          const mf = (1 - smoothstep(0.55, 1.15, Math.abs(mx))) * (1 - smoothstep(0.30, 1.0, Math.abs(my)));
          if (mf <= 0.001) continue;
          const dispY = mouthCurve * 3.6 * (mx * mx - 0.25) * mf;
          const dispX = (dx * invSpread - dx) * mf;
          if (Math.abs(dispY) <= 0.02 && Math.abs(dispX) <= 0.02) continue;
          sampleBilinear(scratch, width, height, col + dispX, row + dispY, rgbTmp);
          working[p] = rgbTmp[0];
          working[p + 1] = rgbTmp[1];
          working[p + 2] = rgbTmp[2];
        }
      }
    }
  }

  /**
   * Softly closes/replaces the artist's resting mouth with a locally gradient-matched skin cover
   * and a tapered anime lip line (`pout`, `shy`, `sad` / Gemini `sorry panic`).
   * Automatically yields to voice lip-sync whenever `mouthOpen` rises above threshold.
   */
  function applyClosedMouth(
    closeAmount: number,
    mouthCurve: number,
    mouthPinch: number,
    mouthWave: number,
    mouthSkew: number,
    mouthOpen: number,
  ): void {
    const speechYield = 1 - smoothstep(0.04, 0.24, mouthOpen);
    const weight = unit(closeAmount) * speechYield;
    if (weight <= 0.02) return;

    const coverCx = hasFangs ? mcx + 2.0 : mcx + 0.5;
    const coverCy = hasFangs ? mcy - 1.8 : mcy - 2.2;
    const rxC = hasFangs ? mhx * 1.50 : mhx * 1.44;
    const ryC = hasFangs ? mhy * 1.38 : mhy * 1.22;
    const coverInner = hasFangs ? 0.58 : 0.46;
    const mx0 = Math.max(0, Math.floor(coverCx - rxC * 1.12));
    const mx1 = Math.min(width - 1, Math.ceil(coverCx + rxC * 1.12));
    const my0 = Math.max(0, Math.floor(coverCy - ryC * 1.12 - Math.abs(mouthSlope) * rxC));
    const my1 = Math.min(height - 1, Math.ceil(coverCy + ryC * 1.12 + Math.abs(mouthSlope) * rxC));

    const lineCx = hasFangs ? mcx + 1.2 + mouthSkew * 1.1 : mcx + 0.5;
    const lineCy = hasFangs ? mcy - 1.4 : mcy - 1.8;
    const halfW = hasFangs
      ? Math.max(6.8, 12.6 - clamp(mouthPinch, 0, 1) * 4.8)
      : Math.max(7.2, 12.6 - clamp(mouthPinch, 0, 1) * 2.8);
    const curveAmp = hasFangs ? 3.2 : 4.2;
    const waveFreq = hasFangs ? Math.PI * 1.6 : Math.PI * 2.0;
    const waveAmp = (hasFangs ? 1.15 : 1.35) * unit(mouthWave);
    const skewAmp = 2.0 * signed(mouthSkew);
    const baseThick = hasFangs ? 1.12 : 0.96;

    for (let row = my0; row <= my1; row++) {
      for (let col = mx0; col <= mx1; col++) {
        const idx = row * width + col;
        const p = idx * 4;
        if (original[p + 3] < 245) continue;
        const hairGuard = 1 - hair[idx];
        if (hairGuard <= 0.001) continue;

        const dx = col - coverCx;
        const slant = mouthSlope * dx;
        const cdx = dx / rxC;
        const cdy = (row - coverCy - slant) / ryC;
        const d2 = cdx * cdx + cdy * cdy;
        if (d2 >= 1.02) continue;

        const cover = (1 - smoothstep(coverInner, 1.0, d2)) * weight * hairGuard;
        let rOut = working[p];
        let gOut = working[p + 1];
        let bOut = working[p + 2];

        if (cover > 0.001) {
          const gy = clamp((row - (coverCy - ryC)) / (2 * ryC), 0, 1);
          const sr = mouthSkinTop[0] * (1 - gy) + mouthSkinBot[0] * gy;
          const sg = mouthSkinTop[1] * (1 - gy) + mouthSkinBot[1] * gy;
          const sb = mouthSkinTop[2] * (1 - gy) + mouthSkinBot[2] * gy;
          rOut = rOut * (1 - cover) + sr * cover;
          gOut = gOut * (1 - cover) + sg * cover;
          bOut = bOut * (1 - cover) + sb * cover;
        }

        const ldx = col - lineCx;
        const ux = ldx / halfW;
        const absUx = Math.abs(ux);
        if (absUx < 1.08) {
          const ux2 = Math.min(1.15, ux * ux);
          const arcY = -mouthCurve * curveAmp * (ux2 - 0.36)
            + skewAmp * ux
            + waveAmp * Math.sin(ux * waveFreq) * (1 - 0.35 * ux2);
          const targetY = lineCy + mouthSlope * ldx + arcY;
          const endFade = 1 - smoothstep(0.76, 1.06, absUx);
          const thick = baseThick * (0.62 + 0.42 * (1 - Math.min(1, ux2)));
          const dist = Math.abs(row - targetY) / thick;

          if (dist < 2.2) {
            const softW = (1 - smoothstep(0.65, 2.05, dist)) * endFade * weight * hairGuard * 0.34;
            if (softW > 0.001) {
              rOut = rOut * (1 - softW) + lashSoft[0] * softW;
              gOut = gOut * (1 - softW) + lashSoft[1] * softW;
              bOut = bOut * (1 - softW) + lashSoft[2] * softW;
            }
            const coreW = (1 - smoothstep(0.22, 1.08, dist)) * endFade * weight * hairGuard * 0.88;
            if (coreW > 0.001) {
              rOut = rOut * (1 - coreW) + mouthLip[0] * coreW;
              gOut = gOut * (1 - coreW) + mouthLip[1] * coreW;
              bOut = bOut * (1 - coreW) + mouthLip[2] * coreW;
            }
          }

          // Subtle lower-lip blush shadow dot directly beneath the closed pout center.
          if (absUx < 0.58) {
            const sx = ux / 0.58;
            const sy = (row - (targetY + 3.0)) / 1.9;
            const sd2 = sx * sx + sy * sy;
            if (sd2 < 1) {
              const shadowW = (1 - smoothstep(0.05, 1, sd2)) * weight * hairGuard * (hasFangs ? 0.24 : 0.16);
              rOut = rOut * (1 - shadowW) + lidShade[0] * shadowW;
              gOut = gOut * (1 - shadowW) + lidShade[1] * shadowW;
              bOut = bOut * (1 - shadowW) + lidShade[2] * shadowW;
            }
          }
        }

        working[p] = rOut;
        working[p + 1] = gOut;
        working[p + 2] = bOut;
      }
    }
  }

  function applyMouthOpen(opening: number): void {
    if (opening <= 0.03) return;
    const op = clamp(opening, 0, 1);
    const rx = mhx * 1.52;
    const ry = mhy * 1.65;
    const mx0 = Math.max(0, Math.floor(mcx - rx * 1.15));
    const mx1 = Math.min(width - 1, Math.ceil(mcx + rx * 1.15));
    const my0 = Math.max(0, Math.floor(mcy - ry * 1.15 - Math.abs(mouthSlope) * rx));
    const my1 = Math.min(height - 1, Math.ceil(mcy + ry * 1.25 + Math.abs(mouthSlope) * rx));

    if (hasFangs) {
      // Preserve Grok's artist-drawn smiling fang mouth by anchoring the upper lip and opening smoothly downward.
      for (let row = my0; row <= my1; row++) {
        const off = (row * width + mx0) * 4;
        scratch.set(working.subarray(off, off + (mx1 - mx0 + 1) * 4), off);
      }
      const scaleY = 0.85 + op * 0.55;
      const scaleX = 0.96 + op * 0.08;
      const wrx = mhx * 1.40;
      const wry = mhy * 1.60;
      for (let row = my0; row <= my1; row++) {
        for (let col = mx0; col <= mx1; col++) {
          const p = (row * width + col) * 4;
          if (original[p + 3] < 245) continue;
          const dx = col - mcx;
          const mx = dx / wrx;
          const my = (row - mcy - mouthSlope * dx) / wry;
          const wm = (1 - smoothstep(0.55, 1.10, Math.abs(mx))) * (1 - smoothstep(0.45, 1.10, Math.abs(my)));
          if (wm <= 0.001) continue;
          const sx = mcx + dx / (1 + (scaleX - 1) * wm);
          const anchorY = mcy - mhy * 0.52 + mouthSlope * dx;
          const sy = anchorY + (row - anchorY) / (1 + (scaleY - 1) * wm);
          sampleBilinear(scratch, width, height, sx, sy, rgbTmp);
          working[p] = working[p] * (1 - wm) + rgbTmp[0] * wm;
          working[p + 1] = working[p + 1] * (1 - wm) + rgbTmp[1] * wm;
          working[p + 2] = working[p + 2] * (1 - wm) + rgbTmp[2] * wm;
        }
      }
      return;
    }

    // Soft antialiased anime voice opening matched to exact sampled lip/skin palette (Gemini).
    const maskS = smoothstep(0.03, 0.18, op);
    const rxC = mhx * 1.48;
    const ryC = mhy * 1.32;
    const mw = 6.2 + op * 6.2;
    const mh = 2.0 + op * 8.2;
    for (let row = my0; row <= my1; row++) {
      for (let col = mx0; col <= mx1; col++) {
        const p = (row * width + col) * 4;
        if (original[p + 3] < 245) continue;
        const dx = col - mcx;
        const slant = mouthSlope * dx;
        const cdx = dx / rxC;
        const cdy = (row - (mcy + op * 1.2) - slant) / ryC;
        const cover = (1 - smoothstep(0.48, 1.0, cdx * cdx + cdy * cdy)) * maskS * 0.98;
        let rOut = working[p];
        let gOut = working[p + 1];
        let bOut = working[p + 2];
        if (cover > 0.001) {
          rOut = rOut * (1 - cover) + mouthSkin[0] * cover;
          gOut = gOut * (1 - cover) + mouthSkin[1] * cover;
          bOut = bOut * (1 - cover) + mouthSkin[2] * cover;
        }
        const ux = dx / mw;
        const absUx = Math.abs(ux);
        if (absUx < 1.06) {
          const uy = (row - (mcy + op * 1.8) - slant) / mh;
          const ux2 = Math.min(1, ux * ux);
          const topC = -0.32 - 0.16 * (1 - ux2);
          const botC = 0.95 * Math.sqrt(1 - ux2);
          const inX = 1 - smoothstep(0.88, 1.06, absUx);
          const inside = smoothstep(topC - 0.18, topC + 0.12, uy)
            * (1 - smoothstep(botC - 0.16, botC + 0.14, uy))
            * inX * maskS;
          if (inside > 0.001) {
            const shade = smoothstep(topC, botC, uy) * 0.58;
            const cr = mouthIn[0] * (1 - shade) + mouthTongue[0] * shade;
            const cg = mouthIn[1] * (1 - shade) + mouthTongue[1] * shade;
            const cb = mouthIn[2] * (1 - shade) + mouthTongue[2] * shade;
            rOut = rOut * (1 - inside) + cr * inside;
            gOut = gOut * (1 - inside) + cg * inside;
            bOut = bOut * (1 - inside) + cb * inside;
          }
          const ld = (uy - topC) / 0.18;
          if (Math.abs(ld) < 2.8) {
            const lipTop = Math.exp(-(ld * ld)) * inX * maskS * 0.82;
            rOut = rOut * (1 - lipTop) + mouthLip[0] * lipTop;
            gOut = gOut * (1 - lipTop) + mouthLip[1] * lipTop;
            bOut = bOut * (1 - lipTop) + mouthLip[2] * lipTop;
          }
        }
        working[p] = rOut;
        working[p + 1] = gOut;
        working[p + 2] = bOut;
      }
    }
  }

  function applyBlush(amount: number): void {
    if (amount <= 0.01) return;
    for (const eye of eyes) {
      const { cx, cy, hx, hy, slope } = eye;
      const rx = hx * 0.88;
      const ry = hy * 0.58;
      const bx0 = Math.max(0, Math.floor(cx - rx - 1));
      const bx1 = Math.min(width - 1, Math.ceil(cx + rx + 1));
      const by0 = Math.max(0, Math.floor(cy + hy * 1.28 - ry - Math.abs(slope) * rx - 1));
      const by1 = Math.min(height - 1, Math.ceil(cy + hy * 1.28 + ry + Math.abs(slope) * rx + 1));
      for (let row = by0; row <= by1; row++) {
        for (let col = bx0; col <= bx1; col++) {
          const idx = row * width + col;
          const sw = skin[idx];
          if (sw <= 0.001) continue;
          const dx = col - cx;
          const nx = dx / rx;
          const ny = (row - (cy + hy * 1.28) - slope * dx) / ry;
          const d2 = nx * nx + ny * ny;
          if (d2 >= 1) continue;
          const t = (1 - smoothstep(0.06, 1.0, d2)) * amount * sw;
          const p = idx * 4;
          working[p] = clamp(working[p] + 6 * t, 0, 255);
          working[p + 1] = clamp(working[p + 1] - 32 * t, 0, 255);
          working[p + 2] = clamp(working[p + 2] - 22 * t, 0, 255);
        }
      }
    }
  }

  /**
   * Re-renders `working` when facial channels change.
   * Returns `true` if pixels were updated (caller should blit & upload patch).
   */
  function update(input: Companion2DFaceInput): boolean {
    const preset = getCompanion2DExpressionPreset(input.expression, profile, input.baselineScale ?? 0);
    stepModulation(preset, input.at);

    const leftClosed = unit(Math.max(input.leftBlink, current.closeEyes));
    const rightClosed = unit(Math.max(input.rightBlink, current.closeEyes));
    const winkLeft = leftClosed - rightClosed > 0.35 ? smoothstep(0.35, 0.72, leftClosed - rightClosed) * 0.86 : 0;
    const winkRight = rightClosed - leftClosed > 0.35 ? smoothstep(0.35, 0.72, rightClosed - leftClosed) * 0.86 : 0;
    const happyL = Math.max(current.happyArc, winkLeft);
    const happyR = Math.max(current.happyArc, winkRight);
    const gx = signed(input.gazeX + current.gazeX);
    const gy = signed(input.gazeY + current.gazeY);
    const blush = unit(Math.max(input.blush, current.blush));
    const mouthOpen = unit(Math.max(input.mouth > 0.03 ? input.mouth : 0, current.mouthOpen));
    const mouthClose = unit(current.mouthClose);

    const sig = [
      Math.round(leftClosed * 48),
      Math.round(rightClosed * 48),
      Math.round(happyL * 24),
      Math.round(happyR * 24),
      Math.round(current.leftLid * 32),
      Math.round(current.rightLid * 32),
      Math.round(gx * 24),
      Math.round(gy * 24),
      Math.round(blush * 32),
      Math.round(mouthOpen * 40),
      Math.round(mouthClose * 32),
      Math.round(current.mouthWave * 24),
      Math.round(current.mouthSkew * 24),
      Math.round(current.browLift * 28),
      Math.round(current.browTilt * 28),
      Math.round(current.mouthCurve * 28),
      Math.round(current.mouthPinch * 24),
      Math.round(current.eyeWide * 24),
    ].join('|');

    if (sig === lastSignature) return false;
    lastSignature = sig;

    const isRest = leftClosed < 0.01 && rightClosed < 0.01
      && current.leftLid < 0.005 && current.rightLid < 0.005
      && Math.abs(gx) < 0.01 && Math.abs(gy) < 0.01
      && blush < 0.01 && mouthOpen <= 0.03 && mouthClose <= 0.02
      && Math.abs(current.browLift) < 0.005 && Math.abs(current.browTilt) < 0.005
      && Math.abs(current.mouthCurve) < 0.005 && current.mouthPinch < 0.005
      && current.eyeWide < 0.005;

    working.set(original);
    if (isRest) {
      const wasAltered = altered;
      altered = false;
      return wasAltered;
    }

    applyEye(eyes[0], leftClosed, current.leftLid, happyL, gx, gy, current.eyeWide);
    applyEye(eyes[1], rightClosed, current.rightLid, happyR, gx, gy, current.eyeWide);
    const warpMouthCurve = mouthClose > 0.85 && mouthOpen <= 0.04 ? 0 : current.mouthCurve;
    const warpMouthPinch = mouthClose > 0.85 && mouthOpen <= 0.04 ? 0 : current.mouthPinch;
    applyBrowsAndMouth(current.browLift, current.browTilt, warpMouthCurve, warpMouthPinch);
    applyClosedMouth(mouthClose, current.mouthCurve, current.mouthPinch, current.mouthWave, current.mouthSkew, mouthOpen);
    applyMouthOpen(mouthOpen);
    applyBlush(blush);
    altered = true;
    return true;
  }

  return {
    width,
    height,
    data: working,
    update,
    reset() {
      lastAt = null;
      lastSignature = '';
      altered = false;
      for (const k of modKeys) current[k] = 0;
      working.set(original);
    },
  };
}
