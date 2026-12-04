import type { CharacterModel } from './character-model';
import type { WhiteDragonModelEmotion } from './white-dragon-dialogue-cues';
import type { WhiteDragonLifeArtId } from './white-dragon-life-art';

export type CompanionVideoAspect = '2:3' | '9:16' | '4:3';
export type CompanionVideoSupportKind = 'feet' | 'floor';

export interface CompanionVideoClip {
  /** Stable action id (dispatched via `video-<id>` or legacy `delivery-<id>`). */
  id: string;
  label: string;
  detail: string;
  /** Primary relative path under `public/` (e.g. `./characters/grok/videos/action_heart.webm`). */
  file: string;
  /** Optional fallback video path when migrating from legacy 2:3 clips to new 9:16 clips. */
  fallbackFile?: string;
  /** Reference aspect ratio for catalog documentation and fallback dimensions. */
  aspect: CompanionVideoAspect;
  /** True when the `.webm` file is bundled in the repo today; false marks ready-to-drop slots. */
  bundled: boolean;
  /** Coordinate space matching `bounds` & `sole` (automatically scaled to actual `videoWidth x videoHeight`). */
  refWidth: number;
  refHeight: number;
  /** Visible opaque silhouette `[left, top, right, bottom]` inside `refWidth x refHeight`. */
  bounds: readonly [left: number, top: number, right: number, bottom: number];
  /** Ground contact anchor `[x, y]` inside `refWidth x refHeight` (pinned directly onto rest sole!). */
  sole: readonly [x: number, y: number];
  /** Nominal standing height inside `refWidth x refHeight` (keeps bowed/curtsy poses from zooming up). */
  refStandingHeight?: number;
  /** Optional fallback `refWidth/refHeight/bounds/sole` used if `fallbackFile` plays instead of `file`. */
  fallbackGeometry?: {
    refWidth: number;
    refHeight: number;
    bounds: readonly [left: number, top: number, right: number, bottom: number];
    sole: readonly [x: number, y: number];
    refStandingHeight?: number;
  };
  supportKind: CompanionVideoSupportKind;
  /** Loop seamlessly until user cancels, speaks, or switches action (e.g. 4:3 seated idle). */
  loop?: boolean;
  /** Optional static 2K life-art pose fallback if a not-yet-dropped `.webm` clip is clicked. */
  fallbackLifeArt?: WhiteDragonLifeArtId;
  /** Dialogue emotions that can auto-trigger this clip when silent/settled. */
  emotions?: readonly WhiteDragonModelEmotion[];
}

export interface CompanionRestAnchor {
  width: number;
  height: number;
  /** Visible character standing height in source pixels (head crown -> sole). */
  standingHeight: number;
  /** Foot sole anchor `[x, y]` in source pixels. */
  sole: readonly [x: number, y: number];
}

// Legacy White Dragon 2:3 2048x3072 coordinates (matches white-dragon-delivery-actions.ts).
const legacyWhiteDragonShoe: readonly [number, number] = [949, 2690];
// Standard 9:16 1080x1920 green-screen plate coordinates (standing height 1240px, sole y=1749, x=540).
const plate9x16Sole: readonly [number, number] = [540, 1749];
const plate9x16StandingBounds: readonly [number, number, number, number] = [90, 510, 990, 1749];
const plate9x16BowBounds: readonly [number, number, number, number] = [104, 548, 976, 1749];
// Standard 4:3 1440x1080 seated floor plate coordinates.
const plate4x3SitBounds: readonly [number, number, number, number] = [144, 185, 1294, 963];
const plate4x3SitSole: readonly [number, number] = [720, 963];

export const companionRestAnchors: Readonly<Record<CharacterModel, CompanionRestAnchor>> = {
  // Cropped white-dragon.png (903x1379), whiteDragonSole ≈ (410.3, 1348.7), crown ≈ y=24 -> ~1325px.
  'white-dragon': {
    width: 903,
    height: 1379,
    standingHeight: 1325,
    sole: [410.3, 1348.7],
  },
  // grok/front.png (937x1679), bounds [20, 22, 894, 1595], sole (472, 1616).
  grok: {
    width: 937,
    height: 1679,
    standingHeight: 1595,
    sole: [472, 1616],
  },
  // gemini/front.png (937x1678), bounds [21, 38, 901, 1582], sole (454, 1619).
  gemini: {
    width: 937,
    height: 1678,
    standingHeight: 1582,
    sole: [454, 1619],
  },
};

/**
 * Per-character transparent VP9+Alpha `.webm` clip catalog.
 * Supports mixing legacy 2:3, new 9:16 green-screen, and 4:3 seated clips seamlessly:
 * every standing clip aligns its measured `sole` and standing height to the character's
 * live rest sprite, clamped cleanly inside the viewport.
 *
 * When upgrading a White Dragon clip, simply drop the new 9:16/4:3 `.webm` into
 * `public/characters/white-dragon/videos/<name>.webm` — it automatically takes priority
 * over the legacy 2:3 fallback clip!
 */
export const companionVideoCatalog: Readonly<Record<CharacterModel, readonly CompanionVideoClip[]>> = {
  'white-dragon': [
    {
      id: 'heart',
      label: '双手比心',
      detail: '透明动作视频 · 举手比心致意',
      file: './characters/white-dragon/videos/action_heart.webm',
      fallbackFile: './astra-delivery-motion/heart.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 1080,
      refHeight: 1920,
      bounds: plate9x16StandingBounds,
      sole: plate9x16Sole,
      fallbackGeometry: {
        refWidth: 2048,
        refHeight: 3072,
        bounds: [159, 311, 1884, 2727],
        sole: legacyWhiteDragonShoe,
        refStandingHeight: 2319,
      },
      supportKind: 'feet',
      fallbackLifeArt: 'heart-pose',
      emotions: ['happy', 'warm'],
    },
    {
      id: 'bow',
      label: '优雅鞠躬',
      detail: '透明动作视频 · 俯身问候礼',
      file: './characters/white-dragon/videos/action_bow.webm',
      fallbackFile: './astra-delivery-motion/bow.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 1080,
      refHeight: 1920,
      bounds: plate9x16BowBounds,
      sole: plate9x16Sole,
      refStandingHeight: 1240,
      fallbackGeometry: {
        refWidth: 2048,
        refHeight: 3072,
        bounds: [58, 248, 2026, 2728],
        sole: legacyWhiteDragonShoe,
        refStandingHeight: 2319,
      },
      supportKind: 'feet',
      fallbackLifeArt: 'elegant-bow',
    },
    {
      id: 'dance',
      label: '展翼轻舞',
      detail: '透明动作视频 · 翼尾舒展起舞',
      file: './characters/white-dragon/videos/action_wing_dance.webm',
      fallbackFile: './astra-delivery-motion/dance.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 1080,
      refHeight: 1920,
      bounds: plate9x16StandingBounds,
      sole: plate9x16Sole,
      fallbackGeometry: {
        refWidth: 2048,
        refHeight: 3072,
        bounds: [14, 306, 1953, 2723],
        sole: legacyWhiteDragonShoe,
        refStandingHeight: 2319,
      },
      supportKind: 'feet',
      fallbackLifeArt: 'wing-dance',
      emotions: ['proud'],
    },
    {
      id: 'wings',
      label: '展翼与收翼',
      detail: '透明动作视频 · 舒展珍珠白龙翼',
      file: './astra-delivery-motion/wings.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 2048,
      refHeight: 3072,
      bounds: [99, 341, 1909, 2730],
      sole: legacyWhiteDragonShoe,
      refStandingHeight: 2319,
      supportKind: 'feet',
      fallbackLifeArt: 'wing-dance',
    },
    {
      id: 'point',
      label: '指给你看',
      detail: '透明动作视频 · 轻抬手示意讲解',
      file: './astra-delivery-motion/point.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 2048,
      refHeight: 3072,
      bounds: [177, 284, 1871, 2725],
      sole: legacyWhiteDragonShoe,
      refStandingHeight: 2319,
      supportKind: 'feet',
    },
    {
      id: 'curious',
      label: '好奇张望',
      detail: '透明动作视频 · 歪头轻望四周',
      file: './astra-delivery-motion/curious.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 2048,
      refHeight: 3072,
      bounds: [149, 312, 1899, 2719],
      sole: legacyWhiteDragonShoe,
      refStandingHeight: 2319,
      supportKind: 'feet',
      emotions: ['curious'],
    },
    {
      id: 'shy',
      label: '娇羞眨眼',
      detail: '9:16 透明视频槽位 · 放入 action_shy_kiss.webm 即播',
      file: './characters/white-dragon/videos/action_shy_kiss.webm',
      aspect: '9:16',
      bundled: false,
      refWidth: 1080,
      refHeight: 1920,
      bounds: plate9x16StandingBounds,
      sole: plate9x16Sole,
      supportKind: 'feet',
      emotions: ['shy'],
    },
    {
      id: 'side-turn',
      label: '转身回眸',
      detail: '9:16 透明视频槽位 · 放入 action_side_turn.webm 即播',
      file: './characters/white-dragon/videos/action_side_turn.webm',
      aspect: '9:16',
      bundled: false,
      refWidth: 1080,
      refHeight: 1920,
      bounds: plate9x16StandingBounds,
      sole: plate9x16Sole,
      supportKind: 'feet',
      fallbackLifeArt: 'side-turn',
    },
    {
      id: 'sit-loop',
      label: '坐地休息',
      detail: '4:3 循环视频槽位 · 放入 action_sit_loop.webm 即播',
      file: './characters/white-dragon/videos/action_sit_loop.webm',
      aspect: '4:3',
      bundled: false,
      refWidth: 1440,
      refHeight: 1080,
      bounds: plate4x3SitBounds,
      sole: plate4x3SitSole,
      supportKind: 'floor',
      loop: true,
      fallbackLifeArt: 'sit',
    },
  ],
  grok: [
    {
      id: 'heart',
      label: '双手比心',
      detail: '9:16 视频槽位 · 放入 action_heart.webm（现退回 2K 比心图）',
      file: './characters/grok/videos/action_heart.webm',
      aspect: '9:16',
      bundled: false,
      refWidth: 1080,
      refHeight: 1920,
      bounds: [185, 510, 890, 1749],
      sole: plate9x16Sole,
      supportKind: 'feet',
      fallbackLifeArt: 'heart-pose',
      emotions: ['happy', 'warm'],
    },
    {
      id: 'bow',
      label: '优雅提裙礼',
      detail: '9:16 视频槽位 · 放入 action_bow.webm（现退回 2K 提裙图）',
      file: './characters/grok/videos/action_bow.webm',
      aspect: '9:16',
      bundled: false,
      refWidth: 1080,
      refHeight: 1920,
      bounds: [120, 548, 905, 1749],
      sole: plate9x16Sole,
      refStandingHeight: 1240,
      supportKind: 'feet',
      fallbackLifeArt: 'elegant-bow',
    },
    {
      id: 'shy',
      label: '俏皮眨眼',
      detail: '9:16 视频槽位 · 放入 action_shy_wink.webm 即播',
      file: './characters/grok/videos/action_shy_wink.webm',
      aspect: '9:16',
      bundled: false,
      refWidth: 1080,
      refHeight: 1920,
      bounds: [185, 510, 890, 1749],
      sole: plate9x16Sole,
      supportKind: 'feet',
      emotions: ['shy'],
    },
    {
      id: 'side-turn',
      label: '侧身轻转',
      detail: '9:16 视频槽位 · 放入 action_side_turn.webm（现退回侧身图）',
      file: './characters/grok/videos/action_side_turn.webm',
      aspect: '9:16',
      bundled: false,
      refWidth: 1080,
      refHeight: 1920,
      bounds: [220, 510, 865, 1749],
      sole: plate9x16Sole,
      supportKind: 'feet',
      fallbackLifeArt: 'side-turn',
      emotions: ['curious'],
    },
    {
      id: 'dance',
      label: '礼服旋舞',
      detail: '9:16 视频槽位 · 放入 action_dance.webm（现退回 2K 旋舞图）',
      file: './characters/grok/videos/action_dance.webm',
      aspect: '9:16',
      bundled: false,
      refWidth: 1080,
      refHeight: 1920,
      bounds: [163, 510, 900, 1749],
      sole: plate9x16Sole,
      supportKind: 'feet',
      fallbackLifeArt: 'wing-dance',
      emotions: ['proud'],
    },
    {
      id: 'sit-loop',
      label: '坐姿休息',
      detail: '4:3 循环视频槽位 · 放入 action_sit_loop.webm 即播',
      file: './characters/grok/videos/action_sit_loop.webm',
      aspect: '4:3',
      bundled: false,
      refWidth: 1440,
      refHeight: 1080,
      bounds: plate4x3SitBounds,
      sole: plate4x3SitSole,
      supportKind: 'floor',
      loop: true,
      fallbackLifeArt: 'sit',
    },
  ],
  gemini: [
    {
      id: 'bow',
      label: '优雅提裙礼',
      detail: '9:16 视频槽位 · 放入 action_bow.webm（现退回 2K 提裙图）',
      file: './characters/gemini/videos/action_bow.webm',
      aspect: '9:16',
      bundled: false,
      refWidth: 1080,
      refHeight: 1920,
      bounds: [155, 548, 865, 1749],
      sole: plate9x16Sole,
      refStandingHeight: 1240,
      supportKind: 'feet',
      fallbackLifeArt: 'elegant-bow',
    },
    {
      id: 'shy',
      label: '猫耳害羞 Wink',
      detail: '9:16 视频槽位 · 放入 action_shy_wink.webm 即播',
      file: './characters/gemini/videos/action_shy_wink.webm',
      aspect: '9:16',
      bundled: false,
      refWidth: 1080,
      refHeight: 1920,
      bounds: [195, 510, 910, 1749],
      sole: plate9x16Sole,
      supportKind: 'feet',
      emotions: ['shy'],
    },
    {
      id: 'side-turn',
      label: '侧身轻转',
      detail: '9:16 视频槽位 · 放入 action_side_turn.webm（现退回侧身图）',
      file: './characters/gemini/videos/action_side_turn.webm',
      aspect: '9:16',
      bundled: false,
      refWidth: 1080,
      refHeight: 1920,
      bounds: [220, 510, 970, 1749],
      sole: plate9x16Sole,
      supportKind: 'feet',
      fallbackLifeArt: 'side-turn',
      emotions: ['curious'],
    },
    {
      id: 'heart',
      label: '双手比心',
      detail: '9:16 视频槽位 · 放入 action_heart.webm（现退回 2K 比心图）',
      file: './characters/gemini/videos/action_heart.webm',
      aspect: '9:16',
      bundled: false,
      refWidth: 1080,
      refHeight: 1920,
      bounds: [201, 510, 907, 1749],
      sole: plate9x16Sole,
      supportKind: 'feet',
      fallbackLifeArt: 'heart-pose',
      emotions: ['happy', 'warm'],
    },
    {
      id: 'dance',
      label: '星辉舞姿',
      detail: '9:16 视频槽位 · 放入 action_dance.webm 即播',
      file: './characters/gemini/videos/action_dance.webm',
      aspect: '9:16',
      bundled: false,
      refWidth: 1080,
      refHeight: 1920,
      bounds: plate9x16StandingBounds,
      sole: plate9x16Sole,
      supportKind: 'feet',
      fallbackLifeArt: 'wing-dance',
      emotions: ['proud'],
    },
    {
      id: 'sit-loop',
      label: '坐姿休息',
      detail: '4:3 循环视频槽位 · 放入 action_sit_loop.webm 即播',
      file: './characters/gemini/videos/action_sit_loop.webm',
      aspect: '4:3',
      bundled: false,
      refWidth: 1440,
      refHeight: 1080,
      bounds: plate4x3SitBounds,
      sole: plate4x3SitSole,
      supportKind: 'floor',
      loop: true,
      fallbackLifeArt: 'sit',
    },
  ],
};

export function findCompanionVideoClip(model: CharacterModel, id: string): CompanionVideoClip | undefined {
  return companionVideoCatalog[model].find(clip => clip.id === id);
}

export function findEmotionVideoClip(
  model: CharacterModel,
  emotion: WhiteDragonModelEmotion | null,
  requireBundled = true,
): CompanionVideoClip | undefined {
  if (!emotion) return undefined;
  return companionVideoCatalog[model].find(
    clip => (!requireBundled || clip.bundled) && clip.emotions?.includes(emotion),
  );
}
