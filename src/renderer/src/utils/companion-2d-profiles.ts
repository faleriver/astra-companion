import type { WhiteDragonModelEmotion } from './white-dragon-dialogue-cues';
import type { WhiteDragonLifeArtId } from './white-dragon-life-art';
import type { WhiteDragonPerformanceActivity } from './white-dragon-performance-controller';
import type { WhiteDragonPerformanceAction } from './white-dragon-performance-motion';

export type Companion2DModel = 'grok' | 'gemini';
export type Companion2DExpressionId =
  | 'smile'
  | 'neutral'
  | 'surprise'
  | 'shy'
  | 'pout'
  | 'happy_closed'
  | 'serious'
  | 'sad';

export const companion2DExpressions: readonly Companion2DExpressionId[] = [
  'smile',
  'neutral',
  'surprise',
  'shy',
  'pout',
  'happy_closed',
  'serious',
  'sad',
] as const;

export interface Companion2DLifeArtEntry {
  label: string;
  detail: string;
  file: string;
  width: number;
  height: number;
  bounds: readonly [x: number, y: number, width: number, height: number];
  support: readonly [x: number, y: number];
  supportKind: 'feet' | 'floor' | 'elbow' | 'seat';
}

export interface Companion2DLifeActionCopy {
  label: string;
  detail: string;
}

export interface Companion2DRigSpec {
  /** Normalized [0..1] landmarks & smooth 2D deformation regions matching White Dragon's lattice architecture. */
  neck: readonly [x: number, y: number];
  nose: readonly [x: number, y: number];
  chin: readonly [x: number, y: number];
  frontHair: readonly [x: number, y: number];
  hips: readonly [x: number, y: number];
  leftShoulder: readonly [x: number, y: number];
  rightShoulder: readonly [x: number, y: number];
  ribs: readonly [x: number, y: number, rx: number, ry: number];
  /** Smooth 2D head region bounds in normalized [0..1] coordinates: [xIn0, xIn1, xOut0, xOut1, yOut0, yOut1]. */
  headBounds: readonly [xIn0: number, xIn1: number, xOut0: number, xOut1: number, yOut0: number, yOut1: number];
  /** Vertical fade range [start, end] for torso, waist, and stance (shoes stay 100% pinned below ankleV). */
  torsoFade: readonly [start: number, end: number];
  waistFade: readonly [start: number, end: number];
  stanceFade: readonly [topStart: number, topEnd: number, botStart: number, botEnd: number];
  lowerLimit: number;
  tailLimit: number;
  /** Left & right outer hair/twin-tail ovals [cx, cy, rx, ry] + vertical length ramp [y0, y1]. */
  hairRegions: readonly (readonly [cx: number, cy: number, rx: number, ry: number])[];
  hairLength: readonly [y0: number, y1: number];
  /** Secondary flutter regions (Grok outer gothic skirt hem; Gemini fluffy cat tail + ribbons). */
  tailRegions: readonly {
    cx: number;
    cy: number;
    rx: number;
    ry: number;
    side: -1 | 1;
    arcStart: number;
    arcEnd: number;
    gainX: number;
    gainY: number;
  }[];
  /** Outer sleeve / ribbon tip ovals for lagged sleeve sway. */
  sleeveRegions: readonly (readonly [cx: number, cy: number, rx: number, ry: number])[];
  sleeveLength: readonly [y0: number, y1: number];
}

export interface Companion2DProfile {
  id: Companion2DModel;
  name: string;
  shortName: string;
  subtitle: string;
  avatarFile: string;
  front: {
    file: string;
    width: number;
    height: number;
    bounds: readonly [x: number, y: number, width: number, height: number];
    sole: readonly [x: number, y: number];
    neckY: number;
    waistY: number;
    hipY: number;
    kneeY: number;
    ankleY: number;
  };
  rig: Companion2DRigSpec;
  face: {
    faceRect: readonly [x: number, y: number, width: number, height: number];
    mouthCenter: readonly [x: number, y: number];
    leftEye: readonly [x: number, y: number];
    rightEye: readonly [x: number, y: number];
    /** In-place eye geometry `[cx, cy, halfX, halfY, slope, browDy]` in `front.png` coordinates. */
    leftEyeBox: readonly [cx: number, cy: number, halfX: number, halfY: number, slope: number, browDy: number];
    rightEyeBox: readonly [cx: number, cy: number, halfX: number, halfY: number, slope: number, browDy: number];
    /** In-place mouth box `[cx, cy, halfX, halfY]` in `front.png` coordinates. */
    mouthBox: readonly [cx: number, cy: number, halfX: number, halfY: number];
    mouthSlope: number;
    hairKey: 'blonde' | 'lavender';
    hasFangs: boolean;
    skinTone: string;
    lidSkinTone: string;
    lidShadeTone: string;
    lashColor: string;
    lashSoftColor: string;
    mouthInterior: string;
    mouthTongue: string;
    mouthLip: string;
    blushColor: string;
  };
  lifeArt: Readonly<Partial<Record<WhiteDragonLifeArtId, Companion2DLifeArtEntry>>>;
  lifeActionCopy: Readonly<Record<Exclude<WhiteDragonLifeArtId, 'window-seat'>, Companion2DLifeActionCopy>>;
  lifeArtFallback: Readonly<Partial<Record<WhiteDragonLifeArtId, {
    action: WhiteDragonPerformanceAction;
    expression: Companion2DExpressionId;
  }>>>;
}

export const companion2DProfiles: Readonly<Record<Companion2DModel, Companion2DProfile>> = {
  grok: {
    id: 'grok',
    name: 'Grok 娘',
    shortName: 'Grok 娘',
    subtitle: '哥特黑金礼服 · 透肉黑袜 · 蓝瞳双马尾',
    avatarFile: 'characters/grok/avatar.png',
    front: {
      file: 'characters/grok/front.png',
      width: 937,
      height: 1679,
      bounds: [20, 22, 894, 1595],
      sole: [472, 1616],
      neckY: 334,
      waistY: 590,
      hipY: 725,
      kneeY: 1150,
      ankleY: 1465,
    },
    rig: {
      neck: [0.493, 0.203],
      nose: [0.491, 0.159],
      chin: [0.492, 0.194],
      frontHair: [0.491, 0.110],
      hips: [0.490, 0.405],
      leftShoulder: [0.345, 0.285],
      rightShoulder: [0.635, 0.285],
      ribs: [0.490, 0.295, 0.20, 0.125],
      // Covers tiara, head, elf ears, bows & upper twin-tail root, smoothly feathering across choker/neck.
      headBounds: [0.21, 0.34, 0.65, 0.78, 0.186, 0.242],
      torsoFade: [0.26, 0.56],
      waistFade: [0.37, 0.63],
      stanceFade: [0.36, 0.45, 0.74, 0.85],
      lowerLimit: 0.66,
      tailLimit: 0.94,
      hairRegions: [
        [0.18, 0.36, 0.18, 0.21],
        [0.80, 0.36, 0.18, 0.21],
      ],
      hairLength: [0.14, 0.54],
      tailRegions: [
        // Flowing left & right outer gothic dress skirt hems (keeping central stockings/knees stationary).
        { cx: 0.19, cy: 0.70, rx: 0.17, ry: 0.18, side: -1, arcStart: 0.50, arcEnd: 0.88, gainX: 14, gainY: 6 },
        { cx: 0.80, cy: 0.71, rx: 0.17, ry: 0.19, side: 1, arcStart: 0.50, arcEnd: 0.90, gainX: 14, gainY: 6 },
      ],
      sleeveRegions: [
        [0.22, 0.41, 0.12, 0.12],
        [0.76, 0.41, 0.12, 0.12],
      ],
      sleeveLength: [0.28, 0.51],
    },
    face: {
      faceRect: [365, 191, 184, 137],
      mouthCenter: [460, 295],
      leftEye: [417, 254],
      rightEye: [502, 240],
      leftEyeBox: [414.5, 253.5, 30.0, 16.5, -0.17, -33.0],
      rightEyeBox: [501.5, 239.0, 29.0, 16.5, -0.15, -31.0],
      mouthBox: [460.0, 293.5, 22.0, 11.5],
      mouthSlope: -0.16,
      hairKey: 'blonde',
      hasFangs: true,
      skinTone: '#feede6',
      lidSkinTone: '#feeee7',
      lidShadeTone: '#f7d9d1',
      lashColor: '#381d24',
      lashSoftColor: '#7c424a',
      mouthInterior: '#a24856',
      mouthTongue: '#f1989a',
      mouthLip: '#5c2a30',
      blushColor: 'rgba(244, 128, 146, 0.36)',
    },
    lifeArt: {
      'heart-pose': {
        label: '高清比心',
        detail: '2K 精选姿态 · 双手比心致意',
        file: 'characters/grok/heart-pose.png',
        width: 848,
        height: 1264,
        bounds: [82, 21, 689, 1236],
        support: [430, 1256],
        supportKind: 'feet',
      },
      'elegant-bow': {
        label: '优雅深鞠躬',
        detail: '2K 精选姿态 · 轻提黑红礼裙致意',
        file: 'characters/grok/elegant-bow.png',
        width: 848,
        height: 1264,
        bounds: [27, 16, 799, 1232],
        support: [456, 1247],
        supportKind: 'feet',
      },
      'wing-dance': {
        label: '礼服旋舞',
        detail: '2K 精选姿态 · 轻扬黑红裙摆优雅旋舞',
        file: 'characters/grok/wing-dance.png',
        width: 848,
        height: 1264,
        bounds: [82, 58, 702, 1180],
        support: [440, 1237],
        supportKind: 'feet',
      },
      'side-turn': {
        label: '侧身陪伴',
        detail: '官方设定视角 · 侧身轻转相伴',
        file: 'characters/grok/side-turn.png',
        width: 937,
        height: 1678,
        bounds: [138, 18, 725, 1594],
        support: [451, 1611],
        supportKind: 'feet',
      },
      'look-back': {
        label: '背影回望',
        detail: '官方设定视角 · 哥特裙摆与双马尾背影',
        file: 'characters/grok/look-back.png',
        width: 937,
        height: 1678,
        bounds: [21, 30, 905, 1565],
        support: [466, 1594],
        supportKind: 'feet',
      },
      sit: {
        label: '坐下陪你',
        detail: '2K 精选姿态 · 优雅坐姿安静陪伴',
        file: 'characters/grok/sit.png',
        width: 1600,
        height: 1233,
        bounds: [10, 10, 1580, 1213],
        support: [800, 1222],
        supportKind: 'floor',
      },
    },
    lifeActionCopy: {
      'heart-pose': { label: '高清比心', detail: '2K 精选姿态 · 双手比心致意' },
      'elegant-bow': { label: '优雅深鞠躬', detail: '2K 精选姿态 · 轻提黑红礼裙致意' },
      'wing-dance': { label: '礼服旋舞', detail: '2K 精选姿态 · 轻扬黑红裙摆优雅旋舞' },
      'side-turn': { label: '侧身陪伴', detail: '官方视角 · 侧身轻转相伴' },
      'look-back': { label: '背影回望', detail: '官方视角 · 优雅礼服背影' },
      sit: { label: '坐下陪你', detail: '2K 精选姿态 · 优雅坐姿安静陪伴' },
      lean: { label: '轻轻倚靠', detail: '微偏侧身 · 放松倚靠小憩' },
    },
    lifeArtFallback: {
      lean: { action: 'shy', expression: 'shy' },
    },
  },
  gemini: {
    id: 'gemini',
    name: 'Gemini 娘',
    shortName: 'Gemini 娘',
    subtitle: '紫发星辉猫耳 · 粉金异瞳 · 星空礼裙',
    avatarFile: 'characters/gemini/avatar.png',
    front: {
      file: 'characters/gemini/front.png',
      width: 937,
      height: 1678,
      bounds: [21, 38, 901, 1582],
      sole: [454, 1619],
      neckY: 350,
      waistY: 595,
      hipY: 720,
      kneeY: 1110,
      ankleY: 1445,
    },
    rig: {
      neck: [0.487, 0.209],
      nose: [0.486, 0.164],
      chin: [0.486, 0.198],
      frontHair: [0.486, 0.116],
      hips: [0.486, 0.395],
      leftShoulder: [0.370, 0.275],
      rightShoulder: [0.605, 0.275],
      ribs: [0.486, 0.295, 0.17, 0.115],
      // Covers cat ears, ahoge, side buns, star clip & face, feathering softly across choker collar.
      headBounds: [0.23, 0.35, 0.63, 0.75, 0.192, 0.248],
      torsoFade: [0.25, 0.54],
      waistFade: [0.36, 0.60],
      stanceFade: [0.34, 0.43, 0.68, 0.79],
      lowerLimit: 0.62,
      tailLimit: 0.94,
      hairRegions: [
        [0.16, 0.38, 0.17, 0.20],
        [0.80, 0.38, 0.17, 0.20],
      ],
      hairLength: [0.18, 0.56],
      tailRegions: [
        // Gemini's real fluffy purple-blue cat tail sticking out bottom-right!
        { cx: 0.86, cy: 0.65, rx: 0.15, ry: 0.14, side: 1, arcStart: 0.54, arcEnd: 0.77, gainX: 19, gainY: 10 },
      ],
      sleeveRegions: [
        [0.17, 0.55, 0.12, 0.21],
        [0.80, 0.55, 0.12, 0.21],
      ],
      sleeveLength: [0.34, 0.75],
    },
    face: {
      faceRect: [362, 205, 178, 134],
      mouthCenter: [455, 302],
      leftEye: [416, 259],
      rightEye: [494, 257],
      leftEyeBox: [408.5, 261.5, 28.0, 18.0, -0.02, -33.0],
      rightEyeBox: [493.5, 259.0, 28.0, 18.0, -0.02, -33.0],
      mouthBox: [455.0, 302.5, 14.0, 7.5],
      mouthSlope: -0.02,
      hairKey: 'lavender',
      hasFangs: false,
      skinTone: '#fde6dd',
      lidSkinTone: '#fde7de',
      lidShadeTone: '#f5d5cd',
      lashColor: '#3e222c',
      lashSoftColor: '#8a525c',
      mouthInterior: '#ae5666',
      mouthTongue: '#f2a0a8',
      mouthLip: '#703a44',
      blushColor: 'rgba(246, 138, 166, 0.34)',
    },
    lifeArt: {
      'heart-pose': {
        label: '高清比心',
        detail: '2K 精选姿态 · 双手比心致意',
        file: 'characters/gemini/heart-pose.png',
        width: 768,
        height: 1376,
        bounds: [17, 31, 740, 1297],
        support: [372, 1327],
        supportKind: 'feet',
      },
      'elegant-bow': {
        label: '优雅提裙礼',
        detail: '2K 精选姿态 · 双手轻提星辉裙摆致意',
        file: 'characters/gemini/elegant-bow.png',
        width: 848,
        height: 1264,
        bounds: [81, 32, 712, 1211],
        support: [467, 1242],
        supportKind: 'feet',
      },
      'side-turn': {
        label: '侧身陪伴',
        detail: '官方设定视角 · 侧身轻转相伴',
        file: 'characters/gemini/side-turn.png',
        width: 937,
        height: 1678,
        bounds: [181, 37, 726, 1569],
        support: [363, 1605],
        supportKind: 'feet',
      },
      'look-back': {
        label: '背影回望',
        detail: '官方设定视角 · 紫发长卷与毛绒尾巴背影',
        file: 'characters/gemini/look-back.png',
        width: 937,
        height: 1678,
        bounds: [12, 50, 910, 1561],
        support: [470, 1610],
        supportKind: 'feet',
      },
      sit: {
        label: '坐下陪你',
        detail: '2K 精选姿态 · 星尾轻摆坐姿陪伴',
        file: 'characters/gemini/sit.png',
        width: 1600,
        height: 1137,
        bounds: [9, 9, 1582, 1119],
        support: [800, 1127],
        supportKind: 'floor',
      },
    },
    lifeActionCopy: {
      'heart-pose': { label: '高清比心', detail: '2K 精选姿态 · 双手比心致意' },
      'elegant-bow': { label: '优雅提裙礼', detail: '2K 精选姿态 · 轻提星裙致意' },
      'wing-dance': { label: '星辉舞姿', detail: '轻摆星尾 · 灵动愉悦起舞' },
      'side-turn': { label: '侧身陪伴', detail: '官方视角 · 侧身轻转相伴' },
      'look-back': { label: '背影回望', detail: '官方视角 · 星空长发与尾巴背影' },
      sit: { label: '坐下陪你', detail: '2K 精选姿态 · 星尾轻摆坐姿陪伴' },
      lean: { label: '轻轻倚靠', detail: '微偏侧身 · 放松倚靠小憩' },
    },
    lifeArtFallback: {
      'wing-dance': { action: 'delight', expression: 'happy_closed' },
      lean: { action: 'shy', expression: 'shy' },
    },
  },
};

export function isCompanion2DModel(value: unknown): value is Companion2DModel {
  return value === 'grok' || value === 'gemini';
}

export interface Companion2DExpressionInput {
  action: WhiteDragonPerformanceAction | 'explain' | 'none';
  emotion: WhiteDragonModelEmotion | null;
  activity: WhiteDragonPerformanceActivity;
  speaking: boolean;
  tapActive: boolean;
  naturalFace: boolean;
  overrideExpression?: Companion2DExpressionId | null;
}

/**
 * Map the shared Astra performance controller & dialogue cues to each
 * character's 8 native artist-drawn expressions.
 */
export function selectCompanion2DExpression(
  input: Companion2DExpressionInput,
): Companion2DExpressionId | 'base' {
  if (!input.naturalFace) return 'base';
  if (input.overrideExpression) return input.overrideExpression;

  // Active gesture takes visual priority so preview & reaction buttons read clearly.
  switch (input.action) {
    case 'delight':
      return input.speaking ? 'smile' : 'happy_closed';
    case 'shy':
      return 'shy';
    case 'surprised':
      return 'surprise';
    case 'greet':
    case 'warm':
    case 'wink':
    case 'nod':
    case 'listen':
      return 'smile';
    case 'proud':
      return 'pout';
    case 'ponder':
    case 'curious':
    case 'look-around':
      return 'neutral';
    default:
      break;
  }

  if (input.tapActive) return input.speaking ? 'smile' : 'happy_closed';

  // Dialogue & model emotion cues during chat.
  switch (input.emotion) {
    case 'happy':
      return input.speaking ? 'smile' : 'happy_closed';
    case 'warm':
    case 'proud':
      return 'smile';
    case 'shy':
      return 'shy';
    case 'concerned':
      return 'sad';
    case 'focused':
      return 'serious';
    case 'curious':
      return 'neutral';
    default:
      break;
  }

  // Activity baseline.
  if (input.activity === 'thinking') return 'neutral';
  if (input.activity === 'listening' || input.activity === 'attention') return 'smile';
  if (input.activity === 'speaking' || input.activity === 'text') return 'smile';
  return 'base';
}
