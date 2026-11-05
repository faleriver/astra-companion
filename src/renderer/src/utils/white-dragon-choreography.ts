import type { DragonLayout } from './white-dragon-rig';

export type DragonChoreographyAction = 'turn' | 'walk' | 'armsfold';
type Point = readonly [number, number];
type Rect = readonly [number, number, number, number];

export interface DragonSpriteSpec {
  atlas: string;
  rect: Rect;
  /** Source-cell pixels. Override auto-centering when a long tail shifts the silhouette. */
  feet?: Point;
  bodyHeight?: number;
}

export interface DragonPoseLayer {
  frame: string;
  /** Destination in normalized body-height coordinates, relative to the shared feet. */
  at: Point;
  size: Point;
  /** Rotation pivot in the layer's normalized local coordinates. */
  pivot?: Point;
  rotation?: number;
  swing?: number;
  phase?: number;
  bob?: number;
  sway?: number;
  keyframes?: readonly DragonLayerKeyframe[];
  /** Body-fixed occlusion polygon, in body-height units relative to the shared feet. */
  clip?: readonly Point[];
}

export interface DragonLayerKeyframe {
  /** Seconds since the special action started. Values add to the layer's base transform. */
  time: number;
  offset?: Point;
  rotation?: number;
  alpha?: number;
  scale?: number;
}

interface SpriteSequence {
  frames: readonly string[];
  seconds?: number;
}

export interface DragonChoreographyManifest {
  atlases: Record<string, string>;
  frames: Record<string, DragonSpriteSpec>;
  turn?: SpriteSequence;
  walk?: SpriteSequence & { layers?: readonly DragonPoseLayer[]; stepsPerSecond?: number; travelPx?: number };
  armsfold?: { frame?: string; layers?: readonly DragonPoseLayer[]; seconds?: number };
}

export interface DragonSprite {
  source: HTMLCanvasElement;
  width: number;
  height: number;
  alpha: Uint8Array;
  bounds: Rect;
  feet: Point;
  bodyHeight: number;
}

export interface DragonChoreographyAssets {
  manifest: DragonChoreographyManifest;
  sprites: Map<string, DragonSprite>;
}

export interface DragonChoreographyDraw {
  now: number;
  viewWidth: number;
  viewHeight: number;
  layout: DragonLayout;
}

export interface DragonSpritePlacement {
  frame: string;
  x: number;
  y: number;
  width: number;
  height: number;
  pivot: Point;
  rotation: number;
  alpha: number;
  clip?: readonly Point[];
}

export interface DragonChoreographySample {
  placements: DragonSpritePlacement[];
  alpha: number;
  done: boolean;
}

const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const smooth = (value: number) => {
  const v = clamp(value);
  return v * v * (3 - 2 * v);
};
const finite = (...values: number[]) => values.every(Number.isFinite);

function sampleLayer(layer: DragonPoseLayer, age: number): { offset: Point; rotation: number; alpha: number; scale: number } {
  const frames = layer.keyframes;
  if (!frames?.length) return { offset: [0, 0], rotation: 0, alpha: 1, scale: 1 };
  const after = frames.findIndex(frame => frame.time > age);
  const from = frames[after <= 0 ? (after < 0 ? frames.length - 1 : 0) : after - 1];
  const to = frames[after < 0 ? frames.length - 1 : after];
  const progress = smooth(to.time > from.time ? (age - from.time) / (to.time - from.time) : 0);
  const mix = (a: number, b: number) => a + (b - a) * progress;
  return {
    offset: [mix(from.offset?.[0] ?? 0, to.offset?.[0] ?? 0), mix(from.offset?.[1] ?? 0, to.offset?.[1] ?? 0)],
    rotation: mix(from.rotation ?? 0, to.rotation ?? 0),
    alpha: clamp(mix(from.alpha ?? 1, to.alpha ?? 1)),
    scale: clamp(mix(from.scale ?? 1, to.scale ?? 1), .1, 3),
  };
}

/** The atlas stays intact; each transparent sprite is decoded and masked independently. */
export async function preloadDragonChoreography(manifest: DragonChoreographyManifest): Promise<DragonChoreographyAssets> {
  const images = new Map<string, HTMLImageElement>();
  await Promise.all(Object.entries(manifest.atlases).map(async ([id, url]) => {
    const image = new Image();
    image.src = new URL(url, document.baseURI).href;
    await image.decode();
    images.set(id, image);
  }));
  const sprites = new Map<string, DragonSprite>();
  for (const [id, spec] of Object.entries(manifest.frames)) {
    const image = images.get(spec.atlas);
    const [x, y, width, height] = spec.rect;
    if (!image || !finite(x, y, width, height) || x < 0 || y < 0 || width < 1 || height < 1
      || x + width > image.naturalWidth || y + height > image.naturalHeight) throw new Error(`DRAGON_SPRITE_RECT:${id}`);
    const source = document.createElement('canvas');
    source.width = Math.round(width);
    source.height = Math.round(height);
    const context = source.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('DRAGON_SPRITE_CANVAS');
    context.drawImage(image, x, y, width, height, 0, 0, source.width, source.height);
    const pixels = context.getImageData(0, 0, source.width, source.height);
    const alpha = new Uint8Array(source.width * source.height);
    let left = source.width;
    let top = source.height;
    let right = -1;
    let bottom = -1;
    for (let i = 0; i < alpha.length; i++) {
      const opacity = pixels.data[i * 4 + 3];
      // Generated transparent atlases sometimes contain almost invisible background speckles.
      alpha[i] = Math.round(opacity * smooth((opacity - 8) / 40));
      pixels.data[i * 4 + 3] = alpha[i];
      if (opacity < 32) continue;
      const px = i % source.width;
      const py = Math.floor(i / source.width);
      left = Math.min(left, px); right = Math.max(right, px);
      top = Math.min(top, py); bottom = Math.max(bottom, py);
    }
    if (right < left || bottom < top) throw new Error(`DRAGON_SPRITE_EMPTY:${id}`);
    context.putImageData(pixels, 0, 0);
    const feet = spec.feet ?? [(left + right) / 2, bottom + 1] as const;
    const bodyHeight = spec.bodyHeight ?? feet[1] - top;
    if (!finite(...feet, bodyHeight) || bodyHeight <= 0) throw new Error(`DRAGON_SPRITE_ANCHOR:${id}`);
    sprites.set(id, { source, width: source.width, height: source.height, alpha,
      bounds: [left, top, right - left + 1, bottom - top + 1], feet, bodyHeight });
  }
  return { manifest, sprites };
}

function duration(assets: DragonChoreographyAssets, action: DragonChoreographyAction): number {
  const value = assets.manifest[action]?.seconds;
  return Number.isFinite(value) && value! > .4 ? Math.min(value!, 12) : action === 'walk' ? 4 : action === 'turn' ? 2.5 : 3.4;
}

/** Draw an individual frame around a common feet baseline, preserving its own proportions. */
function placeSprite(assets: DragonChoreographyAssets, frame: string, layout: DragonLayout,
  x: number, y: number, rotation: number, alpha: number): DragonSpritePlacement | null {
  const sprite = assets.sprites.get(frame);
  if (!sprite) return null;
  const scale = layout.height / sprite.bodyHeight;
  return { frame, x: layout.left + layout.width / 2 + x - sprite.feet[0] * scale,
    y: layout.top + layout.height + y - sprite.feet[1] * scale,
    width: sprite.width * scale, height: sprite.height * scale,
    pivot: [sprite.feet[0] / sprite.width, sprite.feet[1] / sprite.height], rotation, alpha };
}

/** A short transition is only used between adjacent authored views, never as the whole motion. */
function sequenceFrames(frames: readonly string[], position: number, secondsPerFrame: number): { frame: string; alpha: number }[] {
  if (!frames.length) return [];
  const index = Math.min(frames.length - 1, Math.max(0, Math.floor(position)));
  if (index === frames.length - 1 || frames.length === 1) return [{ frame: frames[index], alpha: 1 }];
  const fraction = clamp(position - index);
  const transition = Math.min(.045 / Math.max(.01, secondsPerFrame), .45);
  const blend = smooth((fraction - (1 - transition)) / transition);
  return blend > 0 ? [{ frame: frames[index], alpha: 1 - blend }, { frame: frames[index + 1], alpha: blend }]
    : [{ frame: frames[index], alpha: 1 }];
}

export function sampleDragonChoreography(assets: DragonChoreographyAssets, action: DragonChoreographyAction,
  age: number, draw: Omit<DragonChoreographyDraw, 'now'>): DragonChoreographySample {
  const { layout, viewWidth, viewHeight } = draw;
  if (!finite(age, viewWidth, viewHeight, layout.left, layout.top, layout.width, layout.height)
    || age < 0 || viewWidth <= 0 || viewHeight <= 0 || layout.width <= 0 || layout.height <= 0
    || !assets.manifest[action]) return { placements: [], alpha: 0, done: true };
  const end = duration(assets, action);
  if (age >= end) return { placements: [], alpha: 0, done: true };
  const alpha = smooth(age / .12) * smooth((end - age) / .14);
  const phase = age / end;
  const placements: DragonSpritePlacement[] = [];
  let x = 0;
  let y = 0;
  let rotation = 0;
  let frameSequence: { frame: string; alpha: number }[] = [];
  let layers: readonly DragonPoseLayer[] | undefined;
  let cycle = age * 1.7 * Math.PI * 2;
  if (action === 'turn') {
    const frames = assets.manifest.turn!.frames;
    // Turn away and return. Eight authored half-turn views are not advertised as a 360° model.
    // Uniform authored-frame timing keeps each optional blend below 45 ms;
    // continuous body follow-through is eased independently below.
    const progression = phase < .36 ? clamp((phase - .04) / .32)
      : phase < .63 ? 1 : 1 - clamp((phase - .63) / .32);
    frameSequence = sequenceFrames(frames, progression * (frames.length - 1), end * .32 / Math.max(1, frames.length - 1));
    rotation = Math.sin(phase * Math.PI * 2) * .018;
    y = -Math.sin(phase * Math.PI) * Math.min(3, layout.height * .006);
  } else if (action === 'walk') {
    const walk = assets.manifest.walk!;
    const pace = Number.isFinite(walk.stepsPerSecond) ? clamp(walk.stepsPerSecond!, .5, 3) : 1.4;
    cycle = age * pace * Math.PI * 2;
    const frames = walk.frames;
    const stridePosition = (age * pace * frames.length / 2) % frames.length;
    const cycleFrames = frames.length ? [...frames, frames[0]] : [];
    frameSequence = sequenceFrames(cycleFrames, stridePosition, 2 / (pace * Math.max(1, frames.length)));
    layers = walk.layers;
    const sideRoom = Math.max(0, Math.min(layout.left, viewWidth - layout.left - layout.width) - 5);
    const travel = Math.min(sideRoom, Math.max(0, Math.min(28, walk.travelPx ?? 18)));
    // Walk within this canvas. The native desktop window never moves.
    x = -travel * Math.sin(phase * Math.PI);
    y = -Math.abs(Math.sin(cycle)) * Math.min(3, layout.height * .006) * Math.sin(phase * Math.PI);
    rotation = Math.sin(cycle) * .008;
  } else {
    const arms = assets.manifest.armsfold!;
    frameSequence = arms.frame ? [{ frame: arms.frame, alpha: 1 }] : [];
    layers = arms.layers;
    rotation = Math.sin(phase * Math.PI) * -.018;
    y = -Math.sin(phase * Math.PI) * Math.min(2.5, layout.height * .005);
    cycle = age * 1.3;
  }
  if (layers?.length) {
    for (const layer of layers) {
      if (!assets.sprites.has(layer.frame)) continue;
      const layerPhase = cycle + (layer.phase ?? 0);
      const keyframe = sampleLayer(layer, age);
      const pivot = layer.pivot ?? [.5, .5];
      const baseWidth = layer.size[0] * layout.height;
      const baseHeight = layer.size[1] * layout.height;
      const anchorX = (layer.at[0] + keyframe.offset[0]) * layout.height + baseWidth * pivot[0]
        + Math.sin(layerPhase) * (layer.sway ?? 0) * layout.height;
      const anchorY = (layer.at[1] + keyframe.offset[1]) * layout.height + baseHeight * pivot[1]
        + Math.sin(layerPhase) * (layer.bob ?? 0) * layout.height;
      // First rotate the complete assembled body about its shared feet. Local
      // joint rotations/scaling then keep each registered shoulder/hip attached.
      const globalX = anchorX * Math.cos(rotation) - anchorY * Math.sin(rotation);
      const globalY = anchorX * Math.sin(rotation) + anchorY * Math.cos(rotation);
      const width = baseWidth * keyframe.scale;
      const height = baseHeight * keyframe.scale;
      const clip = layer.clip?.map(([px, py]) => [
        layout.left + layout.width / 2 + x + layout.height * (px * Math.cos(rotation) - py * Math.sin(rotation)),
        layout.top + layout.height + y + layout.height * (px * Math.sin(rotation) + py * Math.cos(rotation)),
      ] as Point);
      placements.push({ frame: layer.frame,
        x: layout.left + layout.width / 2 + x + globalX - pivot[0] * width,
        y: layout.top + layout.height + y + globalY - pivot[1] * height,
        width, height, pivot, clip,
        rotation: (layer.rotation ?? 0) + rotation + keyframe.rotation + Math.sin(layerPhase) * (layer.swing ?? 0), alpha: alpha * keyframe.alpha });
    }
  } else for (const entry of frameSequence) {
    const placed = placeSprite(assets, entry.frame, layout, x, y, rotation, alpha * entry.alpha);
    if (placed) placements.push(placed);
  }
  return { placements, alpha, done: placements.length === 0 };
}

/** Alpha hit-testing follows the exact rendered layer transform, including rotation and walk travel. */
export function hitDragonChoreography(assets: DragonChoreographyAssets, placements: readonly DragonSpritePlacement[],
  x: number, y: number): boolean {
  if (!finite(x, y)) return false;
  let opacity = 0;
  for (const placed of placements) {
    const sprite = assets.sprites.get(placed.frame);
    if (!sprite || placed.alpha <= 0 || placed.width <= 0 || placed.height <= 0) continue;
    if (placed.clip && !insidePolygon(placed.clip, x, y)) continue;
    const pivotX = placed.pivot[0] * placed.width;
    const pivotY = placed.pivot[1] * placed.height;
    const localX = x - placed.x - pivotX;
    const localY = y - placed.y - pivotY;
    const cos = Math.cos(placed.rotation);
    const sin = Math.sin(placed.rotation);
    const pixelX = Math.floor((localX * cos + localY * sin + pivotX) / placed.width * sprite.width);
    const pixelY = Math.floor((-localX * sin + localY * cos + pivotY) / placed.height * sprite.height);
    if (pixelX < 0 || pixelY < 0 || pixelX >= sprite.width || pixelY >= sprite.height) continue;
    const layerOpacity = sprite.alpha[pixelY * sprite.width + pixelX] / 255 * placed.alpha;
    opacity += layerOpacity * (1 - opacity);
  }
  return opacity >= .13;
}

function insidePolygon(points: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export interface DragonChoreography {
  readonly active: boolean;
  readonly action: DragonChoreographyAction | null;
  readonly opacity: number;
  play(action: DragonChoreographyAction, now: number): boolean;
  draw(state: DragonChoreographyDraw): boolean;
  hitTest(cssX: number, cssY: number): boolean;
  cancel(): void;
  dispose(): void;
}

export function createDragonChoreography(canvas: HTMLCanvasElement, assets: DragonChoreographyAssets): DragonChoreography {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('DRAGON_CHOREOGRAPHY_CANVAS');
  let action: DragonChoreographyAction | null = null;
  let start = 0;
  let placements: DragonSpritePlacement[] = [];
  let opacity = 0;
  let alive = true;
  const clear = () => {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
  };
  const cancel = () => { action = null; placements = []; opacity = 0; clear(); };
  return {
    get active() { return action !== null; },
    get action() { return action; },
    get opacity() { return opacity; },
    play(next, now) {
      if (!alive || !Number.isFinite(now) || !assets.manifest[next]) return false;
      const spec = assets.manifest[next]!;
      const needed = 'layers' in spec && spec.layers?.length ? spec.layers.map(layer => layer.frame)
        : 'frames' in spec ? spec.frames : 'frame' in spec && spec.frame ? [spec.frame] : [];
      if (!needed.length || needed.some(frame => !assets.sprites.has(frame))) return false;
      const probe = sampleDragonChoreography(assets, next, .2, { viewWidth: 360, viewHeight: 520,
        layout: { left: 30, top: 20, width: 300, height: 450 } });
      if (!probe.placements.length) return false;
      action = next; start = now; placements = []; opacity = 0;
      return true;
    },
    draw(state) {
      if (!alive || !action) return false;
      const sample = sampleDragonChoreography(assets, action, state.now - start, state);
      clear();
      if (sample.done) { cancel(); return false; }
      placements = sample.placements;
      opacity = sample.alpha;
      context.setTransform(canvas.width / state.viewWidth, 0, 0, canvas.height / state.viewHeight, 0, 0);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      for (const placed of placements) {
        const sprite = assets.sprites.get(placed.frame)!;
        context.save();
        context.globalAlpha = placed.alpha;
        if (placed.clip) {
          context.beginPath();
          placed.clip.forEach(([x, y], index) => { if (index === 0) context.moveTo(x, y); else context.lineTo(x, y); });
          context.closePath();
          context.clip();
        }
        const pivotX = placed.width * placed.pivot[0];
        const pivotY = placed.height * placed.pivot[1];
        context.translate(placed.x + pivotX, placed.y + pivotY);
        context.rotate(placed.rotation);
        context.drawImage(sprite.source, -pivotX, -pivotY, placed.width, placed.height);
        context.restore();
      }
      return true;
    },
    hitTest(x, y) { return alive && hitDragonChoreography(assets, placements, x, y); },
    cancel,
    dispose() { cancel(); alive = false; },
  };
}
