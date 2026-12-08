import type { CharacterModel } from './character-model';
import type { WhiteDragonModelEmotion } from './white-dragon-dialogue-cues';
import type { WhiteDragonLifeArtId } from './white-dragon-life-art';

export type CompanionVideoAspect = '2:3' | '9:16' | '4:3';
export type CompanionVideoSupportKind = 'feet' | 'floor';
export type CompanionVideoPoseFamily = 'a-pose' | 'relaxed' | 'seated';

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
  /** 片段首尾帧手臂静止姿态所属的族；slot-to-slot 切换时，两端族不同就用更宽的交叉淡化。 */
  poseFamily?: CompanionVideoPoseFamily;
  /** Loop seamlessly until user cancels, speaks, or switches action (e.g. 4:3 seated idle). */
  loop?: boolean;
  /** Optional legacy alpha-noise scrub (`alpha <= 2 -> 0`); omitted/false skips per-frame `getImageData`. */
  scrubAlpha?: boolean;
  /** Optional static 2K life-art pose fallback if a not-yet-dropped `.webm` clip is clicked. */
  fallbackLifeArt?: WhiteDragonLifeArtId;
  /** Dialogue emotions that can auto-trigger this clip when silent/settled. */
  emotions?: readonly WhiteDragonModelEmotion[];
}

export type CompanionStateVideoRole = 'idle' | 'talk';

export interface CompanionRestAnchor {
  width: number;
  height: number;
  /** Visible character standing height in source pixels (head crown -> sole). */
  standingHeight: number;
  /** Foot sole anchor `[x, y]` in source pixels. */
  sole: readonly [x: number, y: number];
}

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
      detail: '透明动作视频 · 展翼双手比心眨眼致意',
      file: './characters/white-dragon/videos/action_heart.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [12, 95, 706, 996],
      sole: [340.67, 979.36],
      refStandingHeight: 864.89,
      supportKind: 'feet',
      fallbackLifeArt: 'heart-pose',
      emotions: ['happy', 'warm'],
    },
    {
      id: 'bow',
      label: '优雅鞠躬',
      detail: '新版透明动作视频 · 闭眼按胸优雅俯身礼',
      file: './characters/white-dragon/videos/action_bow.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [49, 143, 675, 1065],
      sole: [338.85, 1058.25],
      refStandingHeight: 890.85,
      supportKind: 'feet',
      fallbackLifeArt: 'elegant-bow',
    },
    {
      id: 'dance',
      label: '展翼轻舞',
      detail: '透明动作视频 · 舒展双翼轻扬龙尾起舞',
      file: './characters/white-dragon/videos/action_wing_dance.webm',
      aspect: '4:3',
      bundled: true,
      refWidth: 1080,
      refHeight: 810,
      bounds: [132, 18, 1046, 766],
      sole: [526.1, 750.61],
      refStandingHeight: 682.4,
      supportKind: 'feet',
      fallbackLifeArt: 'wing-dance',
      emotions: ['proud'],
    },
    {
      id: 'shy',
      label: '娇羞眨眼',
      detail: '透明动作视频 · 轻歪头脸红闭眼微笑',
      file: './characters/white-dragon/videos/action_shy_kiss.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [60, 120, 666, 1055],
      sole: [333.45, 1046.1],
      refStandingHeight: 902.4,
      supportKind: 'feet',
      emotions: ['shy'],
    },
    {
      id: 'side-turn',
      label: '转身回眸',
      detail: '透明动作视频 · 侧身轻转浅笑回望',
      file: './characters/white-dragon/videos/action_side_turn.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [55, 107, 680, 1057],
      sole: [333.15, 1049.1],
      refStandingHeight: 896.55,
      supportKind: 'feet',
      fallbackLifeArt: 'side-turn',
      emotions: ['curious'],
    },
    {
      id: 'moon-magic',
      label: '月辉魔法',
      detail: '透明动作视频 · 展翼唤出弦月流光与冰蓝星辉',
      file: './characters/white-dragon/videos/action_moon_magic.webm',
      aspect: '4:3',
      bundled: true,
      refWidth: 1080,
      refHeight: 810,
      bounds: [36, 43, 1046, 757],
      sole: [506.25, 754.0],
      refStandingHeight: 702,
      supportKind: 'feet',
    },
    {
      id: 'sit-loop',
      label: '坐地休息',
      detail: '透明循环视频 · 坐姿舒展龙翼轻摇龙尾',
      file: './characters/white-dragon/videos/action_sit_loop.webm',
      aspect: '4:3',
      bundled: true,
      refWidth: 1080,
      refHeight: 810,
      bounds: [23, 104, 1053, 721],
      sole: [538.0, 718.0],
      supportKind: 'floor',
      loop: true,
      fallbackLifeArt: 'sit',
    },
  ],
  grok: [
    {
      id: 'heart',
      label: '双手比心',
      detail: '透明动作视频 · 双手比心俏皮致意',
      file: './characters/grok/videos/action_heart.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [79, 69, 642, 1013],
      sole: [358.5, 1011.75],
      refStandingHeight: 939.9,
      supportKind: 'feet',
      fallbackLifeArt: 'heart-pose',
      emotions: ['happy', 'warm'],
    },
    {
      id: 'bow',
      label: '优雅提裙礼',
      detail: '透明动作视频 · 优雅提裙屈膝礼',
      file: './characters/grok/videos/action_bow.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [12, 71, 709, 1017],
      sole: [357.0, 1011.0],
      refStandingHeight: 937.5,
      supportKind: 'feet',
      fallbackLifeArt: 'elegant-bow',
    },
    {
      id: 'shy',
      label: '俏皮眨眼',
      detail: '透明动作视频 · 叉腰挥手俏皮眨眼',
      file: './characters/grok/videos/action_shy_wink.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [60, 69, 672, 1013],
      sole: [359.5, 1009.0],
      refStandingHeight: 938.0,
      supportKind: 'feet',
      emotions: ['shy'],
    },
    {
      id: 'side-turn',
      label: '侧身轻转',
      detail: '透明动作视频 · 侧身轻转微笑陪伴',
      file: './characters/grok/videos/action_side_turn.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [50, 71, 673, 1015],
      sole: [358.5, 1011.75],
      refStandingHeight: 939.9,
      supportKind: 'feet',
      fallbackLifeArt: 'side-turn',
      emotions: ['curious'],
    },
    {
      id: 'dance',
      label: '礼服旋舞',
      detail: '透明动作视频 · 提裙轻扬礼服旋舞',
      file: './characters/grok/videos/action_dance.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [53, 70, 704, 1013],
      sole: [358.5, 1011.75],
      refStandingHeight: 939.9,
      supportKind: 'feet',
      fallbackLifeArt: 'wing-dance',
      emotions: ['proud'],
    },
    {
      id: 'lean-closer',
      label: '贴近比心',
      detail: '透明动作视频 · 撩发眨眼贴近屏幕双手比心',
      file: './characters/grok/videos/action_lean_closer.webm',
      aspect: '4:3',
      bundled: true,
      refWidth: 1080,
      refHeight: 810,
      bounds: [211, 4, 872, 809],
      sole: [536.5, 757.5],
      refStandingHeight: 703,
      supportKind: 'feet',
    },
    {
      id: 'sit-loop',
      label: '坐姿休息',
      detail: '透明循环视频 · 坐姿轻绕发梢微笑轻晃',
      file: './characters/grok/videos/action_sit_loop.webm',
      aspect: '4:3',
      bundled: true,
      refWidth: 1080,
      refHeight: 810,
      bounds: [94, 72, 988, 765],
      sole: [541.0, 762.0],
      supportKind: 'floor',
      loop: true,
      fallbackLifeArt: 'sit',
    },
  ],
  gemini: [
    {
      id: 'bow',
      label: '优雅提裙礼',
      detail: '透明动作视频 · 优雅提裙屈膝礼',
      file: './characters/gemini/videos/action_bow.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [50, 72, 672, 1044],
      sole: [330.0, 1014.75],
      refStandingHeight: 942.3,
      supportKind: 'feet',
      fallbackLifeArt: 'elegant-bow',
    },
    {
      id: 'shy',
      label: '猫耳害羞 Wink',
      detail: '透明动作视频 · 叉腰挥手俏皮眨眼',
      file: './characters/gemini/videos/action_shy_wink.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [70, 64, 654, 1018],
      sole: [345.0, 1014.75],
      refStandingHeight: 942.2,
      supportKind: 'feet',
      emotions: ['shy'],
    },
    {
      id: 'side-turn',
      label: '侧身轻转',
      detail: '透明动作视频 · 侧身轻转摇尾眨眼',
      file: './characters/gemini/videos/action_side_turn.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [25, 70, 697, 1014],
      sole: [306.0, 1012.5],
      refStandingHeight: 937.5,
      supportKind: 'feet',
      fallbackLifeArt: 'side-turn',
      emotions: ['curious'],
    },
    {
      id: 'heart',
      label: '双手比心',
      detail: '透明动作视频 · 轻跳双手胸前比心',
      file: './characters/gemini/videos/action_heart.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [31, 72, 687, 1013],
      sole: [348.0, 1012.5],
      refStandingHeight: 937.5,
      supportKind: 'feet',
      fallbackLifeArt: 'heart-pose',
      emotions: ['happy', 'warm'],
    },
    {
      id: 'dance',
      label: '星辉舞姿',
      detail: '透明动作视频 · 高举单臂星辉眨眼舞',
      file: './characters/gemini/videos/action_dance.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [34, 21, 681, 1015],
      sole: [372.0, 1010.25],
      refStandingHeight: 937.8,
      supportKind: 'feet',
      fallbackLifeArt: 'wing-dance',
      emotions: ['proud'],
    },
    {
      id: 'star-magic',
      label: '星辉魔法',
      detail: '透明动作视频 · 眨眼轻点指尖唤出星辉星芒',
      file: './characters/gemini/videos/action_star_magic.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [72, 115, 710, 974],
      sole: [422.0, 972.5],
      refStandingHeight: 859,
      supportKind: 'feet',
    },
    {
      id: 'sit-loop',
      label: '坐姿休息',
      detail: '透明循环视频 · 坐姿轻摆猫尾浅笑陪伴',
      file: './characters/gemini/videos/action_sit_loop.webm',
      aspect: '4:3',
      bundled: true,
      refWidth: 1080,
      refHeight: 810,
      bounds: [65, 75, 1028, 753],
      sole: [546.5, 751.0],
      supportKind: 'floor',
      loop: true,
      fallbackLifeArt: 'sit',
    },
  ],
};

/**
 * Dedicated standing base-state loops (`idle_loop.webm` @ 15fps & `talk_loop.webm` @ 24fps)
 * kept separate from the 6-item manual action menu catalog (`companionVideoCatalog`).
 * Flip `bundled: true` and update measured `bounds`/`sole`/`refStandingHeight` once each
 * character's green-screen loop video is converted and copied into `public/characters/<id>/videos/`.
 */
export const companionStateVideoCatalog: Readonly<
  Record<CharacterModel, Readonly<Record<CompanionStateVideoRole, CompanionVideoClip>>>
> = {
  'white-dragon': {
    idle: {
      id: 'idle-loop',
      label: '站姿待机循环',
      detail: '15fps 透明待机循环 · 优雅呼吸与龙翼龙尾轻摆',
      file: './characters/white-dragon/videos/idle_loop.webm',
      aspect: '4:3',
      bundled: true,
      refWidth: 1080,
      refHeight: 810,
      bounds: [281, 55, 812, 757],
      sole: [506.2, 754.0],
      refStandingHeight: 697,
      supportKind: 'feet',
      loop: true,
    },
    talk: {
      id: 'talk-loop',
      label: '站姿说话循环',
      detail: '24fps 透明说话循环 · 温和口型与轻点头',
      file: './characters/white-dragon/videos/talk_loop.webm',
      aspect: '4:3',
      bundled: true,
      refWidth: 1080,
      refHeight: 810,
      bounds: [299, 55, 814, 757],
      sole: [506.2, 754.0],
      refStandingHeight: 701,
      supportKind: 'feet',
      loop: true,
    },
  },
  grok: {
    idle: {
      id: 'idle-loop',
      label: '站姿待机循环',
      detail: '15fps 透明待机循环 · 半睁眼坏笑与双马尾微晃',
      file: './characters/grok/videos/idle_loop.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [73, 69, 644, 1013],
      sole: [365.5, 1011.5],
      refStandingHeight: 938,
      supportKind: 'feet',
      loop: true,
    },
    talk: {
      id: 'talk-loop',
      label: '站姿说话循环',
      detail: '24fps 透明说话循环 · 俏皮打趣口型与轻歪头',
      file: './characters/grok/videos/talk_loop.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [84, 72, 656, 1013],
      sole: [366.0, 1011.5],
      refStandingHeight: 940,
      supportKind: 'feet',
      loop: true,
    },
  },
  gemini: {
    idle: {
      id: 'idle-loop',
      label: '站姿待机循环',
      detail: '15fps 透明待机循环 · 猫耳微颤与星尾轻摆',
      file: './characters/gemini/videos/idle_loop.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [82, 102, 699, 988],
      sole: [440.0, 985.5],
      refStandingHeight: 884,
      supportKind: 'feet',
      loop: true,
    },
    talk: {
      id: 'talk-loop',
      label: '站姿说话循环',
      detail: '24fps 透明说话循环 · 元气口型与欢快摇尾',
      file: './characters/gemini/videos/talk_loop.webm',
      aspect: '2:3',
      bundled: true,
      refWidth: 720,
      refHeight: 1080,
      bounds: [94, 106, 703, 989],
      sole: [448.0, 986.5],
      refStandingHeight: 875,
      supportKind: 'feet',
      loop: true,
    },
  },
};

export function resolveCompanionPoseFamily(clip: CompanionVideoClip): CompanionVideoPoseFamily {
  return clip.poseFamily ?? (clip.supportKind === 'floor' ? 'seated' : 'a-pose');
}

export function findCompanionStateVideo(
  model: CharacterModel,
  role: CompanionStateVideoRole,
  requireBundled = true,
): CompanionVideoClip | undefined {
  const clip = companionStateVideoCatalog[model]?.[role];
  if (!clip) return undefined;
  return !requireBundled || clip.bundled ? clip : undefined;
}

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
