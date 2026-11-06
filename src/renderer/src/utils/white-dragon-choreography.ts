import { makeDragonTurnMesh, unwarpDragonTurn, drawDragonTurnMesh, disposeDragonTurnMeshes, type DragonTurnMesh } from './white-dragon-turn-mesh';
import type { DragonLayout } from './white-dragon-rig';
import { createDragonLimbMesh, poseDragonLimbMesh, normalizedDragonLimbMesh, solveDragonLimb, whiteDragonStraightLegRig,
  whiteDragonLeftArmRig, whiteDragonRightArmRig, type DragonLimbMesh } from './white-dragon-articulation';
import { sampleDragonWalkTravel, sampleDragonGroundedGait } from './white-dragon-gait';
import { sampleDragonArmPose, dragonSleeveAttachment } from './white-dragon-arm-poses';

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
  /** Phase-locked planted step, rather than a swinging rigid leg. */
  gait?: 'near' | 'far';
  limb?: 'near-leg' | 'far-leg' | 'left-arm' | 'right-arm';
  sleeve?: 'left' | 'right';
}

export interface DragonLayerKeyframe {
  /** Seconds since the special action started. Values add to the layer's base transform. */
  time: number;
  offset?: Point;
  rotation?: number;
  alpha?: number;
  scale?: number;
  /** Discrete artwork handoff: never expose two incompatible sets of hands. */
  step?: boolean;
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
  /** Native window owns travel; the rendered feet stay local to that window. */
  walk?: { elapsed: number; duration: number; direction: 'left' | 'right'; distance?: number };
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
  flipX?: boolean;
  mesh?: DragonTurnMesh;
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
const articulatedMeshes = new WeakMap<DragonChoreographyAssets, Map<DragonPoseLayer, DragonLimbMesh>>();
function limbMesh(assets: DragonChoreographyAssets, layer: DragonPoseLayer): DragonLimbMesh {
  let cache = articulatedMeshes.get(assets);
  if (!cache) { cache = new Map(); articulatedMeshes.set(assets, cache); }
  let mesh = cache.get(layer);
  if (!mesh) {
    const sprite = assets.sprites.get(layer.frame)!;
    const rig = layer.limb === 'left-arm' ? whiteDragonLeftArmRig : layer.limb === 'right-arm' ? whiteDragonRightArmRig : whiteDragonStraightLegRig;
    mesh = createDragonLimbMesh(sprite.width, sprite.height, rig);
    cache.set(layer, mesh);
  }
  return mesh;
}

function sampleLayer(layer: DragonPoseLayer, age: number): { offset: Point; rotation: number; alpha: number; scale: number } {
  const frames = layer.keyframes;
  if (!frames?.length) return { offset: [0, 0], rotation: 0, alpha: 1, scale: 1 };
  const after = frames.findIndex(frame => frame.time > age);
  const from = frames[after <= 0 ? (after < 0 ? frames.length - 1 : 0) : after - 1];
  const to = frames[after < 0 ? frames.length - 1 : after];
  const progress = to.step ? 0 : smooth(to.time > from.time ? (age - from.time) / (to.time - from.time) : 0);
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

/** Independent views are discrete drawings, not compatible morph targets.
 * Crossfading them creates double eyes, hands and wings. Keep a single clean
 * silhouette while the continuous weight shift carries the turn. */
function sequenceFrames(frames: readonly string[], position: number): { frame: string; alpha: number }[] {
  if (!frames.length) return [];
  const index = Math.min(frames.length - 1, Math.max(0, Math.round(position)));
  return [{ frame: frames[index], alpha: 1 }];
}

/** Grounded gait: support occupies 62% of a cycle; the other foot lifts only
 * during the shorter return stroke. Two opposite phases never lift together. */
export function dragonWalkGait(cycle: number): { stride: number; lift: number } {
  const phase = ((cycle / (Math.PI * 2)) % 1 + 1) % 1;
  if (phase < .62) return { stride: 1 - 2 * smooth(phase / .62), lift: 0 };
  const recovery = (phase - .62) / .38;
  return { stride: -1 + 2 * smooth(recovery), lift: Math.sin(recovery * Math.PI) ** 2 };
}

export function sampleDragonChoreography(assets: DragonChoreographyAssets, action: DragonChoreographyAction,
  age: number, draw: Omit<DragonChoreographyDraw, 'now'>): DragonChoreographySample {
  const { layout, viewWidth, viewHeight } = draw;
  if (!finite(age, viewWidth, viewHeight, layout.left, layout.top, layout.width, layout.height)
    || age < 0 || viewWidth <= 0 || viewHeight <= 0 || layout.width <= 0 || layout.height <= 0
    || !assets.manifest[action]) return { placements: [], alpha: 0, done: true };
  const externalWalk = action === 'walk' && draw.walk && finite(draw.walk.elapsed, draw.walk.duration)
    && draw.walk.elapsed >= 0 && draw.walk.duration > 0 ? draw.walk : undefined;
  if (externalWalk) age = externalWalk.elapsed;
  const end = externalWalk?.duration ?? duration(assets, action);
  if (age >= end) return { placements: [], alpha: 0, done: true };
  // The original portrait has different limb positions. Alpha crossfades at
  // entry/exit produced multi-arm frames; hand off an opaque registered pose.
  const alpha = 1;
  const phase = age / end;
  const placements: DragonSpritePlacement[] = [];
  let x = 0;
  let y = 0;
  let rotation = 0;
  let frameSequence: { frame: string; alpha: number }[] = [];
  let layers: readonly DragonPoseLayer[] | undefined;
  let cycle = age * 1.7 * Math.PI * 2;
  let motionWeight = 1;
  const strideLength = layout.height * .20;
  const walking = action === 'walk' ? sampleDragonWalkTravel(age, end,
    externalWalk?.distance ?? Math.max(.01, end - .7) * 75) : null;
  let turnMesh: DragonTurnMesh | undefined;
  if (action === 'turn') {
    const frames = assets.manifest.turn!.frames;
    // A compact pivot replaces the slow five-fps slideshow. The held rear
    // view and the returning glance remain clear, without spectral blending.
    const progression = phase < .34 ? smooth((phase - .09) / .25)
      : phase < .59 ? 1 : 1 - smooth((phase - .59) / .31);
    const position = progression * (frames.length - 1);
    const fromIndex = Math.floor(position), toIndex = Math.min(frames.length - 1, fromIndex + 1);
    const mix = position - fromIndex, sourceIsTo = mix >= .5;
    const from = assets.sprites.get(frames[fromIndex]), to = assets.sprites.get(frames[toIndex]);
    frameSequence = [{ frame: frames[sourceIsTo ? toIndex : fromIndex], alpha: 1 }];
    if (from && to) turnMesh = makeDragonTurnMesh(from, frames[fromIndex], to, frames[toIndex], mix, sourceIsTo);
    const weightShift = Math.sin(phase * Math.PI) ** 2;
    rotation = Math.sin(phase * Math.PI * 2) * .010 * weightShift;
    x = Math.sin(phase * Math.PI * 2) * layout.height * .007 * weightShift;
    y = -weightShift * Math.min(2.5, layout.height * .005);
  } else if (action === 'walk') {
    const walk = assets.manifest.walk!;
    const pace = Number.isFinite(walk.stepsPerSecond) ? clamp(walk.stepsPerSecond!, .5, 3) : 1.4;
    cycle = walking!.distance / strideLength * Math.PI * 2;
    const frames = walk.frames;
    const stridePosition = (age * pace * frames.length / 2) % frames.length;
    const cycleFrames = frames.length ? [...frames, frames[0]] : [];
    frameSequence = sequenceFrames(cycleFrames, stridePosition);
    layers = walk.layers;
    const sideRoom = Math.max(0, Math.min(layout.left, viewWidth - layout.left - layout.width) - 5);
    const travel = Math.min(sideRoom, Math.max(0, Math.min(28, walk.travelPx ?? 18)));
    motionWeight = smooth(age / .65) * smooth((end - age) / .65);
    // Roaming is translated by the native window. Do not superimpose another
    // short left/right excursion which would make her slide backwards.
    x = externalWalk ? 0 : -travel * Math.sin(phase * Math.PI);
    // Slightly flex the supporting knee. A fully extended painted leg cannot
    // reach a forward/back ankle target without lengthening or foot sliding.
    y = layout.height * (.014 - .002 * Math.cos(cycle * 2)) * motionWeight;
    // Braking can finish between steps. Keep only the knee bend needed by the
    // remaining ankle offset, instead of forcing the pelvis up to full leg
    // extension while a foot is still planted ahead/behind. This also handles
    // short near-edge strolls whose acceleration and braking overlap.
    const legRig = whiteDragonStraightLegRig;
    const reach = Math.hypot(legRig.joint[0] - legRig.root[0], legRig.joint[1] - legRig.root[1])
      + Math.hypot(legRig.end[0] - legRig.joint[0], legRig.end[1] - legRig.joint[1]) - .05;
    for (const layer of layers ?? []) {
      if (layer.limb !== 'near-leg' && layer.limb !== 'far-leg') continue;
      const sprite = assets.sprites.get(layer.frame);
      if (!sprite) continue;
      const scale = layer.size[0] * layout.height / sprite.width;
      const foot = sampleDragonGroundedGait({ distance: walking!.distance, strideLength,
        phaseOffset: layer.limb === 'near-leg' ? .31 : .81,
        liftHeight: layout.height * .028, liftScale: walking!.activity });
      const dx = legRig.end[0] - legRig.root[0] - foot.x / scale;
      const verticalReach = Math.sqrt(Math.max(0, reach * reach - dx * dx));
      const neededDip = foot.y + scale * (legRig.end[1] - legRig.root[1] - verticalReach);
      y = Math.max(y, neededDip);
    }
    rotation = 0;
  } else {
    const arms = assets.manifest.armsfold!;
    frameSequence = arms.frame ? [{ frame: arms.frame, alpha: 1 }] : [];
    layers = arms.layers;
    rotation = Math.sin(phase * Math.PI) ** 2 * -.012;
    x = Math.sin(phase * Math.PI) ** 2 * layout.height * .005;
    y = -(Math.sin(phase * Math.PI) ** 2) * Math.min(2, layout.height * .004);
    cycle = age * 1.3;
  }
  if (layers?.length) {
    for (const layer of layers) {
      if (!assets.sprites.has(layer.frame)) continue;
      const layerPhase = cycle + (layer.phase ?? 0);
      const keyframe = sampleLayer(layer, age);
      let sleeveRotation = 0;
      if (action === 'armsfold' && layer.sleeve) {
        const rig = layer.sleeve === 'left' ? whiteDragonLeftArmRig : whiteDragonRightArmRig;
        const pose = sampleDragonArmPose(layer.sleeve, age, end);
        const solved = solveDragonLimb(rig, pose)!;
        const cloth = dragonSleeveAttachment(layer.sleeve, solved, age, pose.weight);
        keyframe.offset = [(cloth.anchor[0] - rig.root[0]) * .42 / 752,
          (cloth.anchor[1] - rig.root[1]) * .42 / 752];
        sleeveRotation = cloth.rotation;
      }
      const articulatedLeg = action === 'walk' && (layer.limb === 'near-leg' || layer.limb === 'far-leg');
      const gait = action === 'walk' && layer.gait && !articulatedLeg ? dragonWalkGait(layerPhase) : null;
      const swing = articulatedLeg ? 0 : (gait?.stride ?? Math.sin(layerPhase)) * (layer.swing ?? 0) * motionWeight;
      const pivot = layer.pivot ?? [.5, .5];
      const baseWidth = layer.size[0] * layout.height;
      const baseHeight = layer.size[1] * layout.height;
      const anchorX = (layer.at[0] + keyframe.offset[0]) * layout.height + baseWidth * pivot[0]
        + Math.sin(layerPhase) * (layer.sway ?? 0) * layout.height * motionWeight;
      const anchorY = (layer.at[1] + keyframe.offset[1]) * layout.height + baseHeight * pivot[1]
        + Math.sin(layerPhase) * (layer.bob ?? 0) * layout.height * motionWeight
        - (gait?.lift ?? 0) * layout.height * .010 * motionWeight;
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
      let jointMesh: DragonTurnMesh | undefined;
      if (articulatedLeg && walking) {
        const mesh = limbMesh(assets, layer);
        const scale = width / mesh.width;
        const foot = sampleDragonGroundedGait({ distance: walking.distance, strideLength,
          phaseOffset: layer.limb === 'near-leg' ? .31 : .81,
          liftHeight: layout.height * .028, liftScale: walking.activity });
        // The left-authored character faces -X. Cancel pelvis bob in the ankle
        // target, so the planted shoe remains at its world-space ground point.
        poseDragonLimbMesh(mesh, { target: [mesh.rig.end[0] - foot.x / scale,
          mesh.rig.end[1] + (foot.y - y) / scale], bend: 1,
          endRotation: foot.supporting ? 0 : -.10 * Math.sin(Math.PI * (foot.phase - .62) / .38) ** 2 * walking.activity });
        jointMesh = normalizedDragonLimbMesh(mesh);
      } else if (action === 'armsfold' && (layer.limb === 'left-arm' || layer.limb === 'right-arm')) {
        const mesh = limbMesh(assets, layer);
        poseDragonLimbMesh(mesh, sampleDragonArmPose(layer.limb === 'left-arm' ? 'left' : 'right', age, end));
        jointMesh = normalizedDragonLimbMesh(mesh);
      }
      placements.push({ frame: layer.frame,
        x: layout.left + layout.width / 2 + x + globalX - pivot[0] * width,
        y: layout.top + layout.height + y + globalY - pivot[1] * height,
        width, height, pivot, clip, mesh: jointMesh,
        rotation: (layer.rotation ?? 0) + rotation + keyframe.rotation + swing + sleeveRotation, alpha: alpha * keyframe.alpha });
    }
  } else for (const entry of frameSequence) {
    const placed = placeSprite(assets, entry.frame, layout, x, y, rotation, alpha * entry.alpha);
    if (placed) { if (turnMesh) placed.mesh = turnMesh; placements.push(placed); }
  }
  if (externalWalk?.direction === 'right') {
    const center = layout.left + layout.width / 2;
    for (const placed of placements) {
      placed.x = center * 2 - placed.x - placed.width;
      placed.pivot = [1 - placed.pivot[0], placed.pivot[1]];
      placed.rotation = -placed.rotation;
      placed.flipX = true;
      if (placed.clip) placed.clip = placed.clip.map(([px, py]) => [center * 2 - px, py] as Point);
    }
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
    const normalizedX = (localX * cos + localY * sin + pivotX) / placed.width;
    const normalizedY = (-localX * sin + localY * cos + pivotY) / placed.height;
    const textureX = placed.flipX ? 1 - normalizedX : normalizedX;
    const uv = placed.mesh ? unwarpDragonTurn(placed.mesh, textureX, normalizedY) : [textureX, normalizedY];
    if (!uv) continue;
    const pixelX = Math.floor(uv[0] * sprite.width);
    const pixelY = Math.floor(uv[1] * sprite.height);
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
        if (placed.flipX) context.scale(-1, 1);
        if (placed.mesh) drawDragonTurnMesh(context, sprite.source, placed.mesh, placed.width, placed.height, placed.flipX ? placed.width - pivotX : pivotX, pivotY);
        else context.drawImage(sprite.source, placed.flipX ? pivotX - placed.width : -pivotX, -pivotY, placed.width, placed.height);
        context.restore();
      }
      return true;
    },
    hitTest(x, y) { return alive && hitDragonChoreography(assets, placements, x, y); },
    cancel,
    dispose() { cancel(); disposeDragonTurnMeshes(context); alive = false; },
  };
}
