import type { DragonChoreographyManifest, DragonPoseLayer, DragonSpriteSpec } from './white-dragon-choreography';

type Point = readonly [number, number];
type BodySpace = { feet: Point; height: number };

// Atlas coordinates are pixels in the unmodified, imagegen-authored PNGs.
// Walking parts have a different drawing scale from the complete body views.
const frames: Record<string, DragonSpriteSpec> = {
  'turn-front-0': { atlas: 'turnFront', rect: [0, 0, 512, 768], feet: [256, 727], bodyHeight: 708 },
  'turn-front-1': { atlas: 'turnFront', rect: [512, 0, 512, 768], feet: [221, 727], bodyHeight: 712 },
  'turn-front-2': { atlas: 'turnFront', rect: [0, 768, 512, 768], feet: [228, 730], bodyHeight: 719 },
  'turn-front-3': { atlas: 'turnFront', rect: [512, 768, 512, 768], feet: [201, 730], bodyHeight: 719 },
  'turn-back-0': { atlas: 'turnBack', rect: [0, 0, 512, 768], feet: [225, 753], bodyHeight: 736 },
  'turn-back-1': { atlas: 'turnBack', rect: [512, 0, 512, 768], feet: [205, 753], bodyHeight: 736 },
  'turn-back-2': { atlas: 'turnBack', rect: [0, 768, 512, 768], feet: [250, 756], bodyHeight: 739 },
  'turn-back-3': { atlas: 'turnBack', rect: [512, 768, 512, 768], feet: [255, 754], bodyHeight: 732 },
  'fold-body': { atlas: 'fold', rect: [0, 0, 512, 768], feet: [254, 765], bodyHeight: 752 },
  'fold-right-arm': { atlas: 'fold', rect: [766, 157, 174, 518] },
  'fold-left-arm': { atlas: 'fold', rect: [106, 893, 145, 504] },
  'fold-crossed-arms': { atlas: 'fold', rect: [616, 916, 294, 496] },
  // Tight cells also exclude the faint painted cell-border pixels in this atlas.
  'walk-body': { atlas: 'walkLayers', rect: [88, 3, 362, 506], feet: [157, 502], bodyHeight: 500 },
  'walk-near-arm': { atlas: 'walkLayers', rect: [655, 29, 190, 472] },
  'walk-far-arm': { atlas: 'walkLayers', rect: [192, 538, 184, 481] },
  'walk-bent-leg': { atlas: 'walkLayers', rect: [685, 522, 145, 490] },
  'walk-straight-leg': { atlas: 'walkLayers', rect: [195, 1033, 104, 494] },
  // The wings' bounding boxes overlap the tail. Two rectangles per wing retain
  // the complete outer tips without duplicating a slice of the tail artwork.
  'walk-left-wing': { atlas: 'walkLayers', rect: [522, 1035, 237, 188] },
  'walk-left-wing-tip': { atlas: 'walkLayers', rect: [522, 1223, 105, 81] },
  'walk-right-wing': { atlas: 'walkLayers', rect: [775, 1035, 241, 188] },
  'walk-right-wing-tip': { atlas: 'walkLayers', rect: [947, 1223, 69, 81] },
  // Its upper corners contain detached wing fragments. The root and lower curl
  // use adjacent rectangles around the connected painted tail only.
  'walk-tail': { atlas: 'walkLayers', rect: [715, 1219, 182, 155] },
  'walk-tail-curl': { atlas: 'walkLayers', rect: [603, 1374, 294, 158] },
  // Reuse the authored gown as foreground occluders. Both thigh attachments
  // remain underneath the waist; the stride appears in a narrow lower slit.
  'walk-gown-waist': { atlas: 'walkLayers', rect: [177, 193, 137, 139] },
  'walk-gown-front': { atlas: 'walkLayers', rect: [257, 217, 191, 289] },
  'walk-gown-outer': { atlas: 'walkLayers', rect: [88, 329, 107, 177] },
  // Retained source-pose references; their inconsistent foot ordering is not
  // used as a flipbook. The live walk is built from the articulated layers.
  'walk-reference-0': { atlas: 'walkReference', rect: [0, 0, 512, 768], feet: [196, 679], bodyHeight: 663 },
  'walk-reference-1': { atlas: 'walkReference', rect: [512, 0, 512, 768], feet: [195, 679], bodyHeight: 663 },
  'walk-reference-2': { atlas: 'walkReference', rect: [0, 768, 512, 768], feet: [194, 680], bodyHeight: 663 },
  'walk-reference-3': { atlas: 'walkReference', rect: [512, 768, 512, 768], feet: [194, 680], bodyHeight: 663 },
};

const foldedBody: BodySpace = { feet: [254, 765], height: 752 };
const walkingBody: BodySpace = { feet: [245, 505], height: 500 };

/** Place one cutout by a painted anatomical anchor, preserving its aspect. */
function attach(frame: string, space: BodySpace, sourceAnchor: Point, destinationAnchor: Point,
  scale = 1, motion: Partial<DragonPoseLayer> = {}): DragonPoseLayer {
  const [left, top, width, height] = frames[frame].rect;
  return {
    frame,
    at: [(destinationAnchor[0] + (left - sourceAnchor[0]) * scale - space.feet[0]) / space.height,
      (destinationAnchor[1] + (top - sourceAnchor[1]) * scale - space.feet[1]) / space.height],
    size: [width * scale / space.height, height * scale / space.height],
    pivot: [(sourceAnchor[0] - left) / width, (sourceAnchor[1] - top) / height],
    ...motion,
  };
}

function aligned(frame: string, space: BodySpace): DragonPoseLayer {
  return attach(frame, space, space.feet, space.feet);
}

const foldedLayers: DragonPoseLayer[] = [
  aligned('fold-body', foldedBody),
  attach('fold-right-arm', foldedBody, [790, 177], [309, 174], 1, {
    keyframes: [
      { time: 0 }, { time: .26 }, { time: .68, rotation: .48 },
      { time: .72, rotation: .48, alpha: 0, step: true }, { time: 2.86, rotation: .48, alpha: 0 },
      { time: 2.90, rotation: .48, step: true }, { time: 3.42 }, { time: 3.80 },
    ],
  }),
  attach('fold-left-arm', foldedBody, [215, 950], [209, 183], 1, {
    keyframes: [
      { time: 0 }, { time: .26 }, { time: .68, rotation: -.22 },
      { time: .72, rotation: -.22, alpha: 0, step: true }, { time: 2.86, rotation: -.22, alpha: 0 },
      { time: 2.90, rotation: -.22, step: true }, { time: 3.42 }, { time: 3.80 },
    ],
  }),
  attach('fold-crossed-arms', foldedBody, [763, 930], [260.5, 174], 97 / 110, {
    keyframes: [
      { time: 0, alpha: 0 }, { time: .68, alpha: 0 }, { time: .72, step: true },
      { time: 2.86 }, { time: 2.90, alpha: 0, step: true }, { time: 3.80, alpha: 0 },
    ],
  }),
];

// This fixed gown opening follows the diagonal fall of the dress. It is in
// body space, so the cloth conceals the hip while the legs swing behind it.
const strideSlit: readonly Point[] = [
  [182, 382], [209, 353], [228, 337], [246, 316], [263, 298], [271, 514], [153, 514],
].map(([x, y]) => [(x - walkingBody.feet[0]) / walkingBody.height,
  (y - walkingBody.feet[1]) / walkingBody.height] as Point);

const walkingLayers: DragonPoseLayer[] = [
  attach('walk-tail', walkingBody, [757, 1237], [311, 258], .62, { swing: .035, phase: .9 }),
  attach('walk-tail-curl', walkingBody, [757, 1237], [311, 258], .62, { swing: .035, phase: .9 }),
  attach('walk-left-wing', walkingBody, [709, 1055], [261, 221], .42, { swing: .023, phase: .35 }),
  attach('walk-left-wing-tip', walkingBody, [709, 1055], [261, 221], .42, { swing: .023, phase: .35 }),
  attach('walk-right-wing', walkingBody, [820, 1055], [282, 223], .42, { swing: -.025, phase: .65 }),
  attach('walk-right-wing-tip', walkingBody, [820, 1055], [282, 223], .42, { swing: -.025, phase: .65 }),
  attach('walk-far-arm', walkingBody, [232, 566], [232, 125], .50, { swing: .10, phase: Math.PI }),
  aligned('walk-body', walkingBody),
  attach('walk-bent-leg', walkingBody, [775, 547], [234, 270], .52, { swing: .13, phase: Math.PI, clip: strideSlit, gait: 'far' }),
  attach('walk-straight-leg', walkingBody, [249, 1060], [239, 263], .52, { swing: .13, phase: 0, clip: strideSlit, gait: 'near' }),
  attach('walk-near-arm', walkingBody, [775, 51], [261, 120], .55, { swing: .11, phase: 0 }),
];

export const whiteDragonChoreographyAnchors = {
  fold: { ...foldedBody, leftShoulder: [209, 183], rightShoulder: [309, 174], crossedShoulders: [[212, 174], [309, 174]] },
  walk: { ...walkingBody, nearShoulder: [261, 120], farShoulder: [232, 125], nearHip: [239, 263], farHip: [234, 270] },
  turn: { orderedViews: 'front → near-three-quarter → three-quarter → near-profile → profile → rear-three-quarter → rear', wholeRotationDegrees: 180 },
} as const;

export const whiteDragonChoreographyManifest: DragonChoreographyManifest = {
  atlases: {
    turnFront: './characters/white-dragon-v2/turn-front.png',
    turnBack: './characters/white-dragon-v2/turn-back.png',
    fold: './characters/white-dragon-v2/fold-layers.png',
    walkLayers: './characters/white-dragon-v2/walk-layers.png',
    walkReference: './characters/white-dragon-v2/walk-left.png',
  },
  frames,
  turn: {
    // The first back-atlas view is still a three-quarter front view. Ordering
    // by the painted pose avoids reversing direction at the atlas boundary.
    frames: ['turn-front-0', 'turn-front-1', 'turn-front-2', 'turn-back-0', 'turn-front-3', 'turn-back-1', 'turn-back-2', 'turn-back-3'],
    seconds: 3.6,
  },
  walk: { frames: [], layers: walkingLayers, stepsPerSecond: 1.15, travelPx: 24, seconds: 5.4 },
  armsfold: { layers: foldedLayers, seconds: 3.8 },
};
