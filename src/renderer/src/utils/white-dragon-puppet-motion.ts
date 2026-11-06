import { solveDragonLimb, type DragonJointPoint } from './white-dragon-articulation';
import { dragonWalkSupportFraction, sampleDragonGroundedGait, sampleDragonWalkTravel } from './white-dragon-gait';
import { sampleDragonEffect, type DragonEffectCue } from './white-dragon-rig';

export type DragonPuppetPoint = DragonJointPoint;
export type DragonPuppetMatrix = readonly [number, number, number, number, number, number];
export type DragonPuppetSide = 'left' | 'right';
export const dragonPuppetBoneNames = [
  'pelvis', 'spine', 'chest', 'neck', 'head', 'leftClavicle', 'rightClavicle',
  'leftUpperArm', 'leftForearm', 'leftHand', 'rightUpperArm', 'rightForearm', 'rightHand',
  'leftThigh', 'leftCalf', 'leftFoot', 'rightThigh', 'rightCalf', 'rightFoot',
  'leftHair0', 'leftHair1', 'leftHair2', 'leftHair3',
  'rightHair0', 'rightHair1', 'rightHair2', 'rightHair3',
  'backHair0', 'backHair1', 'backHair2', 'backHair3',
  'skirtFront0', 'skirtFront1', 'skirtFront2', 'skirtFront3',
  'skirtBack0', 'skirtBack1', 'skirtBack2', 'skirtBack3',
  'skirtLeft0', 'skirtLeft1', 'skirtLeft2', 'skirtLeft3',
  'skirtRight0', 'skirtRight1', 'skirtRight2', 'skirtRight3',
  'leftSleeve0', 'leftSleeve1', 'leftSleeve2',
  'rightSleeve0', 'rightSleeve1', 'rightSleeve2',
  'tail0', 'tail1', 'tail2', 'tail3', 'tail4',
  'wingL0', 'wingL1', 'wingL2', 'wingR0', 'wingR1', 'wingR2',
] as const;
export type DragonPuppetBoneName = typeof dragonPuppetBoneNames[number];
export interface DragonPuppetRestBone {
  parent: DragonPuppetBoneName | null;
  start: DragonPuppetPoint;
  end: DragonPuppetPoint;
  length: number;
}
export interface DragonPuppetBoneTransform {
  start: DragonPuppetPoint;
  end: DragonPuppetPoint;
  /** Rotation relative to this bone's authored rest direction, in radians. */
  rotation: number;
  length: number;
  /** Rigid source-canvas → character-local transform. No implicit scaling. */
  matrix: DragonPuppetMatrix;
}
export interface DragonPuppetWalk {
  elapsed: number;
  duration: number;
  /** TOTAL route distance in canonical 903×1379 source pixels, not CSS pixels. */
  distance: number;
  direction: -1 | 1;
}
export interface DragonPuppetFrame {
  elapsed: number;
  dt?: number;
  cue?: DragonEffectCue | null;
  cueAge?: number;
  walk?: DragonPuppetWalk | null;
  pointer?: { x: number; y: number };
  /** Real playback RMS only; gestures never synthesize speaking. */
  mouth?: number;
  intensity?: number;
  reducedMotion?: boolean;
}
export interface DragonPuppetFootState {
  ankle: DragonPuppetPoint;
  heel: DragonPuppetPoint;
  toe: DragonPuppetPoint;
  supporting: boolean;
  phase: number;
  /** Source pixels including the reported native route offset; diagnostic only. */
  worldHeel: DragonPuppetPoint;
}
export interface DragonPuppetPose {
  bones: Record<DragonPuppetBoneName, DragonPuppetBoneTransform>;
  feet: Record<DragonPuppetSide, DragonPuppetFootState>;
  face: { mouth: number; gazeX: number; gazeY: number; yaw: number; pitch: number; blush: number; leftLid: number; rightLid: number };
  travel: { distance: number; direction: -1 | 1; speed: number; activity: number; active: boolean };
}

const length = (a: DragonPuppetPoint, b: DragonPuppetPoint) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const rest = {} as Record<DragonPuppetBoneName, DragonPuppetRestBone>;
function restBone(name: DragonPuppetBoneName, parent: DragonPuppetBoneName | null,
  start: DragonPuppetPoint, end: DragonPuppetPoint): void {
  rest[name] = { parent, start, end, length: length(start, end) };
}
restBone('pelvis', null, [414, 550], [414, 520]);
restBone('spine', 'pelvis', [414, 550], [423, 455]);
restBone('chest', 'spine', [423, 455], [432, 365]);
restBone('neck', 'chest', [432, 365], [438, 258]);
restBone('head', 'neck', [438, 258], [423, 210]);
restBone('leftClavicle', 'chest', [432, 365], [350, 330]);
restBone('rightClavicle', 'chest', [432, 365], [515, 330]);
restBone('leftUpperArm', 'leftClavicle', [350, 330], [315, 475]);
restBone('leftForearm', 'leftUpperArm', [315, 475], [337, 625]);
restBone('leftHand', 'leftForearm', [337, 625], [365, 696]);
// Put the right elbow on the same anatomical bend side used during folding.
// Crossing that line at runtime would flip the joint even with smooth targets.
restBone('rightUpperArm', 'rightClavicle', [515, 330], [590, 480]);
restBone('rightForearm', 'rightUpperArm', [590, 480], [611, 625]);
restBone('rightHand', 'rightForearm', [611, 625], [647, 696]);
restBone('leftThigh', 'pelvis', [385, 560], [349, 892]);
restBone('leftCalf', 'leftThigh', [349, 892], [365, 1220]);
restBone('leftFoot', 'leftCalf', [365, 1220], [288, 1360]);
restBone('rightThigh', 'pelvis', [445, 560], [480, 892]);
restBone('rightCalf', 'rightThigh', [480, 892], [458, 1220]);
restBone('rightFoot', 'rightCalf', [458, 1220], [535, 1360]);
function restChain(prefix: string, parent: DragonPuppetBoneName, points: readonly DragonPuppetPoint[]): void {
  for (let index = 0; index < points.length - 1; index++) {
    const name = `${prefix}${index}` as DragonPuppetBoneName;
    restBone(name, index ? `${prefix}${index - 1}` as DragonPuppetBoneName : parent, points[index], points[index + 1]);
  }
}
restChain('leftHair', 'head', [[333, 147], [287, 286], [272, 445], [245, 604], [212, 742]]);
restChain('rightHair', 'head', [[525, 141], [575, 280], [608, 438], [641, 593], [674, 737]]);
restChain('backHair', 'head', [[443, 186], [454, 366], [475, 552], [488, 736], [497, 890]]);
restChain('skirtFront', 'pelvis', [[414, 553], [410, 749], [405, 950], [400, 1151], [404, 1348]]);
restChain('skirtBack', 'pelvis', [[455, 554], [493, 748], [551, 941], [615, 1135], [687, 1338]]);
restChain('skirtLeft', 'pelvis', [[366, 556], [301, 746], [232, 936], [162, 1129], [91, 1325]]);
restChain('skirtRight', 'pelvis', [[476, 552], [541, 743], [613, 934], [690, 1124], [780, 1322]]);
restChain('leftSleeve', 'leftUpperArm', [[329, 421], [260, 594], [202, 779], [149, 952]]);
restChain('rightSleeve', 'rightUpperArm', [[539, 418], [603, 591], [668, 774], [725, 951]]);
restChain('tail', 'pelvis', [[566, 623], [707, 685], [780, 813], [760, 958], [648, 1067], [531, 1065]]);
restChain('wingL', 'chest', [[314, 425], [198, 501], [116, 622], [60, 713]]);
restChain('wingR', 'chest', [[548, 423], [668, 491], [768, 607], [830, 711]]);

/** Canonical coordinates for the transparent, layered original-face character. */
export const whiteDragonPuppetRest = {
  width: 903, height: 1379, groundY: 1360,
  heels: { left: [365, 1360] as DragonPuppetPoint, right: [458, 1360] as DragonPuppetPoint },
  bones: rest as Readonly<Record<DragonPuppetBoneName, DragonPuppetRestBone>>,
} as const;
export const whiteDragonPuppetRestBones = whiteDragonPuppetRest.bones;

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const finite = (value: number | undefined, fallback = 0) => Number.isFinite(value) ? value! : fallback;
const mix = (from: number, to: number, weight: number) => from + (to - from) * weight;
const ease = (value: number) => { const x = clamp(value); return x ** 3 * (10 + x * (-15 + 6 * x)); };
const rotate = (point: DragonPuppetPoint, angle: number): DragonPuppetPoint =>
  [point[0] * Math.cos(angle) - point[1] * Math.sin(angle), point[0] * Math.sin(angle) + point[1] * Math.cos(angle)];
const subtract = (a: DragonPuppetPoint, b: DragonPuppetPoint): DragonPuppetPoint => [a[0] - b[0], a[1] - b[1]];
const add = (a: DragonPuppetPoint, b: DragonPuppetPoint): DragonPuppetPoint => [a[0] + b[0], a[1] + b[1]];
export function transformDragonPuppetPoint(matrix: DragonPuppetMatrix, point: DragonPuppetPoint): DragonPuppetPoint {
  return [matrix[0] * point[0] + matrix[2] * point[1] + matrix[4],
    matrix[1] * point[0] + matrix[3] * point[1] + matrix[5]];
}
function boneTransform(name: DragonPuppetBoneName, start: DragonPuppetPoint, rotation: number): DragonPuppetBoneTransform {
  const source = rest[name], c = Math.cos(rotation), s = Math.sin(rotation);
  return { start, end: add(start, rotate(subtract(source.end, source.start), rotation)), rotation, length: source.length,
    matrix: [c, s, -s, c, start[0] - c * source.start[0] + s * source.start[1],
      start[1] - s * source.start[0] - c * source.start[1]] };
}
interface Spring { value: number; velocity: number }
interface FootTarget { point: DragonPuppetPoint; rotation: number; supporting: boolean; phase: number; shinFollow?: number }
interface FootTransition { target: FootTarget; velocity: DragonPuppetPoint; delay: number }
interface StopTransition { age: number; feet: Record<DragonPuppetSide, FootTransition> }
interface WalkEntry { distance: number; phase: number; offset: DragonPuppetPoint; rotation: number }
const sides = ['left', 'right'] as const;
const footName = (side: DragonPuppetSide) => `${side}Foot` as const;
const neutralFoot = (side: DragonPuppetSide): FootTarget =>
  ({ point: rest[footName(side)].start, rotation: 0, supporting: true, phase: side === 'left' ? .31 : .81 });
const footCopy = (target: FootTarget): FootTarget => ({ ...target, point: [...target.point] });
function shoeAnkleCeiling(side: DragonPuppetSide, rotation: number): number {
  const { start, end } = rest[footName(side)];
  const heelY = rotate(subtract(whiteDragonPuppetRest.heels[side], start), rotation)[1];
  const toeY = rotate(subtract(end, start), rotation)[1];
  return whiteDragonPuppetRest.groundY - Math.max(heelY, toeY);
}

function limitSwingShoeRotation(side: DragonPuppetSide, ankleY: number, base: number, desired: number): number {
  if (ankleY <= shoeAnkleCeiling(side, desired)) return desired;
  // The baseline angle already cleared the floor. Keep the longest safe part
  // of the swing rotation without lifting the solved ankle or moving a stance.
  let safe = 0, blocked = 1;
  for (let step = 0; step < 20; step++) {
    const next = (safe + blocked) / 2;
    if (ankleY <= shoeAnkleCeiling(side, mix(base, desired, next))) safe = next;
    else blocked = next;
  }
  return mix(base, desired, safe);
}

const validWalk = (walk: DragonPuppetWalk | null | undefined): walk is DragonPuppetWalk =>
  !!walk && [walk.elapsed, walk.duration, walk.distance].every(Number.isFinite)
  && walk.elapsed >= 0 && walk.duration > 0 && walk.distance > 0 && (walk.direction === 1 || walk.direction === -1);

/** One instance per character. Call reset before replaying or seeking a preview. */
export class DragonPuppetMotion {
  private channels = new Map<string, Spring>();
  private lastElapsed: number | null = null;
  private lastWalk: DragonPuppetWalk | null = null;
  private lastFeet: Record<DragonPuppetSide, FootTarget> = { left: neutralFoot('left'), right: neutralFoot('right') };
  private footVelocity: Record<DragonPuppetSide, DragonPuppetPoint> = { left: [0, 0], right: [0, 0] };
  private entry: Record<DragonPuppetSide, WalkEntry> | null = null;
  private stop: StopTransition | null = null;
  private travel: DragonPuppetPose['travel'] = { distance: 0, direction: 1, speed: 0, activity: 0, active: false };

  reset(): void {
    this.channels.clear(); this.lastElapsed = null; this.lastWalk = null; this.entry = null; this.stop = null;
    this.lastFeet = { left: neutralFoot('left'), right: neutralFoot('right') };
    this.footVelocity = { left: [0, 0], right: [0, 0] };
    this.travel = { distance: 0, direction: 1, speed: 0, activity: 0, active: false };
  }

  /** Closed-form critically damped response. Velocity survives cue changes. */
  private spring(key: string, target: number, dt: number, rate = 12): number {
    let state = this.channels.get(key);
    if (!state) { state = { value: 0, velocity: 0 }; this.channels.set(key, state); }
    const difference = state.value - target, carry = state.velocity + rate * difference;
    const decay = Math.exp(-rate * dt);
    state.value = target + (difference + carry * dt) * decay;
    state.velocity = (state.velocity - rate * carry * dt) * decay;
    return state.value;
  }

  private walkingFeet(walk: DragonPuppetWalk): Record<DragonPuppetSide, FootTarget> {
    const travel = sampleDragonWalkTravel(walk.elapsed, walk.duration, walk.distance);
    const stride = whiteDragonPuppetRest.height * .20;
    const newRoute = !this.lastWalk || this.lastWalk.direction !== walk.direction
      || this.lastWalk.duration !== walk.duration || this.lastWalk.distance !== walk.distance
      || walk.elapsed < this.lastWalk.elapsed;
    const feet = {} as Record<DragonPuppetSide, FootTarget>;
    const entry = {} as Record<DragonPuppetSide, WalkEntry>;
    const support = dragonWalkSupportFraction;
    for (const side of sides) {
      const gait = sampleDragonGroundedGait({ distance: travel.distance, strideLength: stride,
        phaseOffset: side === 'left' ? .31 : .81, liftHeight: 37, liftScale: travel.activity });
      const recovery = clamp((gait.phase - support) / (1 - support));
      let shinFollow = ease(recovery / .18) * ease((1 - recovery) / .18) * travel.activity;
      let rotation = 0;
      const origin = rest[footName(side)].start;
      let point: DragonPuppetPoint = [origin[0] + walk.direction * gait.x, origin[1] + gait.y];
      let supporting = gait.supporting;
      if (newRoute) {
        entry[side] = { distance: travel.distance, phase: gait.phase,
          offset: subtract(this.lastFeet[side].point, point), rotation: this.lastFeet[side].rotation };
      }
      const transition = newRoute ? entry[side] : this.entry?.[side];
      if (transition) {
        // A foot which is already planted keeps its entry offset through that
        // stance; only its next airborne recovery is allowed to recenter it.
        const hold = transition.phase <= support ? (support - transition.phase) * stride : 0;
        const recoveryDistance = (transition.phase <= support ? 1 - support : 1 - transition.phase) * stride;
        const weight = 1 - ease((travel.distance - transition.distance - hold) / Math.max(1, recoveryDistance));
        point = add(point, [transition.offset[0] * weight, transition.offset[1] * weight]);
        rotation = transition.rotation * weight;
        shinFollow *= 1 - weight;
        if (Math.abs(transition.offset[1] * weight) > .01 || Math.abs(transition.rotation * weight) > .0001) supporting = false;
      }
      feet[side] = { point, rotation, supporting, phase: gait.phase, shinFollow };
    }
    if (newRoute) this.entry = entry;
    this.lastWalk = { ...walk }; this.stop = null;
    this.travel = { distance: travel.distance, direction: walk.direction, speed: travel.speed,
      activity: travel.activity, active: !travel.done };
    // Deliberately do not filter stance positions: that would skate.
    return feet;
  }

  private restingFeet(dt: number): Record<DragonPuppetSide, FootTarget> {
    if (this.lastWalk) {
      const first: DragonPuppetSide = this.lastFeet.left.supporting ? 'right' : 'left';
      this.stop = { age: 0, feet: {
        left: { target: footCopy(this.lastFeet.left), velocity: this.lastFeet.left.supporting ? [0, 0] : this.footVelocity.left,
          delay: first === 'left' ? 0 : .66 },
        right: { target: footCopy(this.lastFeet.right), velocity: this.lastFeet.right.supporting ? [0, 0] : this.footVelocity.right,
          delay: first === 'right' ? 0 : .66 },
      } };
      this.lastWalk = null; this.entry = null;
    } else if (this.stop) this.stop.age += dt;
    this.travel = { ...this.travel, speed: 0, activity: 0, active: false };
    if (!this.stop) return { left: neutralFoot('left'), right: neutralFoot('right') };
    const feet = {} as Record<DragonPuppetSide, FootTarget>;
    for (const side of sides) {
      const transition = this.stop.feet[side], age = this.stop.age - transition.delay, duration = .60;
      const target = transition.target, neutral = neutralFoot(side);
      if (age <= 0) { feet[side] = footCopy(target); continue; }
      if (age >= duration) { feet[side] = neutral; continue; }
      const phase = age / duration, a = 2 * phase ** 3 - 3 * phase ** 2 + 1, b = phase ** 3 - 2 * phase ** 2 + phase;
      const x = target.point[0] * a + neutral.point[0] * (1 - a) + clamp(transition.velocity[0], -300, 300) * duration * b;
      const y = target.point[1] * a + neutral.point[1] * (1 - a) + clamp(transition.velocity[1], -150, 150) * duration * b;
      const needsStep = length(target.point, neutral.point) > .1;
      feet[side] = { point: [x, Math.min(neutral.point[1], y) - (needsStep ? 24 * Math.sin(phase * Math.PI) ** 4 : 0)],
        rotation: target.rotation * (1 - ease(phase)), supporting: !needsStep, phase: target.phase };
    }
    if (this.stop.age >= 1.26) this.stop = null;
    return feet;
  }

  sample(frame: DragonPuppetFrame): DragonPuppetPose {
    const elapsed = Math.max(0, finite(frame.elapsed, this.lastElapsed ?? 0));
    const elapsedDt = this.lastElapsed === null ? 1 / 60 : Math.max(0, elapsed - this.lastElapsed);
    // A hidden/suspended tab resumes without integrating a huge spring step.
    const dt = clamp(finite(frame.dt, elapsedDt), 0, 1 / 15);
    this.lastElapsed = elapsed;
    const amount = frame.reducedMotion ? 0 : clamp(finite(frame.intensity, 1));
    const cueAge = Math.max(0, finite(frame.cueAge));
    const effect = frame.cue ? sampleDragonEffect(frame.cue, cueAge, amount) : null;
    const channel = (key: string, target: number, rate = 12) => this.spring(key, target, dt, rate);
    const cue = (key: keyof NonNullable<typeof effect>) => effect?.[key] ?? 0;
    const pointerX = clamp(finite(frame.pointer?.x), -1, 1), pointerY = clamp(finite(frame.pointer?.y), -1, 1);
    const walking = validWalk(frame.walk) && frame.walk.elapsed <= frame.walk.duration;
    const targets = walking ? this.walkingFeet(frame.walk!) : this.restingFeet(dt);
    for (const side of sides) {
      // Interruption may change shoe rotation before its settling step finishes.
      // Constrain the complete sole, not only the ankle, against the same floor.
      const target = targets[side];
      target.point = [target.point[0], Math.min(target.point[1], shoeAnkleCeiling(side, target.rotation))];
    }
    const activity = channel('walkActivity', this.travel.activity, 10);
    const cycle = this.travel.distance / (whiteDragonPuppetRest.height * .20) * Math.PI * 2;
    const breath = Math.sin(elapsed * 1.48), drift = Math.sin(elapsed * .53);
    const foldTarget = frame.cue?.choreography === 'armsfold'
      ? ease(cueAge / 1.05) * ease((4.8 - cueAge) / 1.05) * amount : 0;
    const fold = channel('fold', foldTarget, 5);
    const waveTarget = frame.cue?.gesture === 'wave'
      ? ease(cueAge / 1.20) * ease((3.22 - cueAge) / 1.10) * amount : 0;
    const waveReach = channel('waveReach', waveTarget,
      waveTarget < (this.channels.get('waveReach')?.value ?? 0) ? 4 : 10);
    const waveStyle = channel('waveStyle', frame.cue?.gesture === 'wave' ? 1 : 0, 14);
    const turnTarget = frame.cue?.choreography === 'turn'
      ? ease(cueAge / .8) * ease((3.2 - cueAge) / .9) * amount : 0;
    const turn = channel('turn', turnTarget, 9);
    const pelvisX = channel('pelvisX', amount * (3.2 * drift + cue('hipShift') * 14 + Math.sin(cycle) * activity * 4), 11);
    const pelvisY = channel('pelvisY', amount * (breath * .9 + cue('bodyDip') * 12
      + (1 - Math.cos(cycle * 2)) * activity * 1.8), 12);
    const pelvisRoll = channel('pelvisRoll', amount * (drift * .004 - cue('hipShift') * .017
      + Math.sin(cycle) * activity * .009), 11);
    const spineRoll = channel('spineRoll', -pelvisRoll * .47 + amount * cue('bodyLean') * .032 + turn * .018, 10);
    const chestRoll = channel('chestRoll', -pelvisRoll * .26 + amount * (cue('bodyLean') * .019 + breath * .002), 8);
    const neckRoll = channel('neckRoll', -(spineRoll + chestRoll) * .32 + pointerX * .008 * amount, 14);
    const headRoll = channel('headRoll', amount * (cue('angleZ') * Math.PI / 180 * .60 + pointerX * .016 + drift * .004), 17);
    let pelvis: DragonPuppetPoint = [414 + pelvisX, 550 + pelvisY];
    // Preserve exact ankle targets instead of shortening a stride at maximum
    // leg reach. One shared pelvis correction supports both legs consistently.
    let drop = 0;
    for (const side of sides) {
      const thigh = rest[`${side}Thigh`], calf = rest[`${side}Calf`];
      const hip = add(pelvis, rotate(subtract(thigh.start, rest.pelvis.start), pelvisRoll));
      const reach = thigh.length + calf.length - 3;
      const x = hip[0] - targets[side].point[0];
      const vertical = Math.sqrt(Math.max(1, reach * reach - x * x));
      drop = Math.max(drop, targets[side].point[1] - hip[1] - vertical);
    }
    // Never lag *below* the minimum reach correction: that would shorten a
    // planted stride. Its release can lag safely, keeping the torso from popping
    // upward when a settling foot leaves the floor and the constraint disappears.
    const release = channel('reachDrop', drop, 7);
    if (release < drop) {
      const constraint = this.channels.get('reachDrop')!;
      constraint.value = drop;
      constraint.velocity = Math.max(0, constraint.velocity);
    }
    pelvis = [pelvis[0], pelvis[1] + Math.max(drop, release)];
    const bones = {} as Record<DragonPuppetBoneName, DragonPuppetBoneTransform>;
    const put = (name: DragonPuppetBoneName, point: DragonPuppetPoint, rotation: number) =>
      (bones[name] = boneTransform(name, point, rotation));
    const child = (name: DragonPuppetBoneName, parent: DragonPuppetBoneName, relative: number) =>
      put(name, transformDragonPuppetPoint(bones[parent].matrix, rest[name].start), bones[parent].rotation + relative);
    put('pelvis', pelvis, pelvisRoll);
    child('spine', 'pelvis', spineRoll); child('chest', 'spine', chestRoll);
    child('neck', 'chest', neckRoll); child('head', 'neck', headRoll);
    child('leftClavicle', 'chest', channel('leftClavicle', -fold * .025 - cue('leftArm') * .018 * amount, 12));
    child('rightClavicle', 'chest', channel('rightClavicle', fold * .025 + cue('rightArm') * .025 * amount, 12));

    for (const side of sides) {
      const left = side === 'left', sign = left ? 1 : -1;
      const upperName = `${side}UpperArm` as const, forearmName = `${side}Forearm` as const, handName = `${side}Hand` as const;
      const upper = rest[upperName], forearm = rest[forearmName];
      const foldPoint: DragonPuppetPoint = left ? [460, 450] : [385, 430];
      const armAccent = channel(`${side}ArmAccent`, cue(left ? 'leftArm' : 'rightArm') * amount, 13);
      const walkSwing = Math.sin(cycle + (left ? 0 : Math.PI)) * activity * 23 * amount;
      // A relaxed arm swings about its shoulder. Translating its wrist downward
      // by a sine wave would repeatedly demand an unreachable, rigid elbow.
      const relaxedVector = subtract(forearm.end, upper.start);
      const swingOffset = subtract(rotate(relaxedVector, walkSwing * .003), relaxedVector);
      const accent = armAccent * (left ? 1 : 1 - waveStyle);
      const handPoint: DragonPuppetPoint = [mix(forearm.end[0], foldPoint[0], fold)
        + sign * accent * 15 + swingOffset[0] * (1 - fold),
      mix(forearm.end[1], foldPoint[1], fold) - accent * (left ? 100 : 180) + swingOffset[1] * (1 - fold)];
      const target = transformDragonPuppetPoint(bones.chest.matrix, handPoint);
      const shoulder = bones[`${side}Clavicle`].end;
      const solved = solveDragonLimb({ root: upper.start, joint: upper.end, end: forearm.end },
        { root: shoulder, target, bend: left ? 1 : -1 })!;
      let upperRotation = solved.upperRotation, lowerRotation = solved.lowerRotation;
      if (!left && waveReach > 0) {
        const greeting = solveDragonLimb({ root: upper.start, joint: upper.end, end: forearm.end }, {
          root: shoulder, target: transformDragonPuppetPoint(bones.chest.matrix, [700, 300]), bend: 1,
        })!;
        // The raised greeting and resting fold occupy opposite projected elbow
        // bend sides. Blend their actual joint angles through a straight arm,
        // rather than switching the IK branch or dragging a bent elbow over the
        // head. The hand travels outward first; all segment lengths stay fixed.
        // These authored relative angles already share one anatomical branch.
        // Rechoosing a shortest arc each frame flips by 2π when a wave is
        // interrupted by a cross-body fold, producing a sudden wrist teleport.
        const angular = (from: number, to: number) => mix(from, to, waveReach);
        upperRotation = angular(upperRotation, greeting.upperRotation);
        lowerRotation = angular(lowerRotation, greeting.lowerRotation);
      }
      const posedUpper = put(upperName, solved.root, upperRotation);
      const posedForearm = put(forearmName, posedUpper.end, lowerRotation);
      const wrist = channel(`${side}Wrist`, lowerRotation * (left ? .50 : mix(.50, .95, waveReach))
        + sign * fold * .22 + (left ? 0 : cue('rightWrist') * mix(.27, .12, waveReach)) * amount,
      !left && waveReach > .01 ? 6 : 10);
      put(handName, posedForearm.end, wrist);
    }

    const feet = {} as Record<DragonPuppetSide, DragonPuppetFootState>;
    for (const side of sides) {
      const thighName = `${side}Thigh` as const, calfName = `${side}Calf` as const, name = footName(side);
      const thigh = rest[thighName], calf = rest[calfName], target = targets[side];
      const hip = transformDragonPuppetPoint(bones.pelvis.matrix, thigh.start);
      const solve = (point: DragonPuppetPoint) => solveDragonLimb({ root: thigh.start, joint: thigh.end, end: calf.end },
        { root: hip, target: point, bend: side === 'left' ? 1 : -1 })!;
      const follow = walking && !target.supporting ? target.shinFollow ?? 0 : 0;
      let solved = solve(target.point), rotation = target.rotation;
      if (follow) {
        const baseline = shoeAnkleCeiling(side, target.rotation);
        const desired = mix(target.rotation, solved.lowerRotation, follow);
        const toeDip = Math.max(0, baseline - shoeAnkleCeiling(side, desired));
        // A downward-pointing shoe occupies more space under the ankle. Raise
        // only the swinging joint to retain the intended sole clearance, then
        // solve the knee again before deriving the final shoe angle.
        if (toeDip) solved = solve([target.point[0], target.point[1] - toeDip]);
        // Keep at least half the scheduled lift while the toe is still moving.
        const clearance = (baseline - target.point[1]) * .5;
        rotation = limitSwingShoeRotation(side, solved.end[1] + clearance, target.rotation,
          mix(target.rotation, solved.lowerRotation, follow));
      }
      put(thighName, solved.root, solved.upperRotation); put(calfName, solved.joint, solved.lowerRotation);
      put(name, solved.end, rotation);
      const heel = transformDragonPuppetPoint(bones[name].matrix, whiteDragonPuppetRest.heels[side]);
      const toe = bones[name].end;
      feet[side] = { ankle: solved.end, heel, toe, supporting: target.supporting, phase: target.phase,
        worldHeel: [heel[0] + this.travel.distance * this.travel.direction, heel[1]] };
      this.footVelocity[side] = dt > 0 ? [(solved.end[0] - this.lastFeet[side].point[0]) / dt,
        (solved.end[1] - this.lastFeet[side].point[1]) / dt] : [0, 0];
      this.lastFeet[side] = { ...target, point: solved.end, rotation };
    }

    const hipVelocity = this.channels.get('pelvisX')?.velocity ?? 0;
    const headVelocity = this.channels.get('headRoll')?.velocity ?? 0;
    const secondary = (prefix: string, count: number, parent: DragonPuppetBoneName,
      drive: number, rate: number, gravity: number) => {
      let previous = bones[parent];
      for (let index = 0; index < count; index++) {
        const name = `${prefix}${index}` as DragonPuppetBoneName;
        const start = index ? previous.end : transformDragonPuppetPoint(previous.matrix, rest[name].start);
        const target = (index ? previous.rotation * .86 : previous.rotation * gravity) + drive * (1 + index * .10);
        const rotation = channel(name, clamp(target, -.20, .20) * amount, Math.max(3, rate - index * .85));
        previous = put(name, start, rotation);
      }
    };
    // These chains follow the actual preceding joint, with progressively slower
    // damping. They never use a separately animated body image or independent
    // free-running hair/cloth oscillator.
    const hairDrive = clamp(-headVelocity * .042 - hipVelocity * .00045, -.035, .035);
    secondary('leftHair', 4, 'head', hairDrive, 10, .28);
    secondary('rightHair', 4, 'head', hairDrive * .91, 9, .28);
    secondary('backHair', 4, 'head', hairDrive * .75, 8, .20);
    const cloth = clamp(-hipVelocity * .0006 + cue('clothSway') * .014 * amount, -.035, .035);
    secondary('skirtFront', 4, 'pelvis', cloth * .65, 8, .20);
    secondary('skirtBack', 4, 'pelvis', cloth * 1.1, 6.5, .14);
    secondary('skirtLeft', 4, 'pelvis', cloth, 7, .20);
    secondary('skirtRight', 4, 'pelvis', cloth * .88, 7.5, .20);
    secondary('leftSleeve', 3, 'leftUpperArm', cloth * .5, 7.5, .10);
    secondary('rightSleeve', 3, 'rightUpperArm', cloth * .5, 7, .10);
    secondary('tail', 5, 'pelvis', cloth * .65 + cue('tailSway') * .022 * amount, 6, .25);
    secondary('wingL', 3, 'chest', -cue('wingLift') * .028 * amount, 11, .80);
    secondary('wingR', 3, 'chest', cue('wingLift') * .028 * amount, 10, .80);

    return { bones, feet, travel: { ...this.travel }, face: {
      mouth: clamp(finite(frame.mouth)),
      gazeX: channel('gazeX', clamp(pointerX * .60 + cue('eyeX'), -1, 1), 22),
      gazeY: channel('gazeY', clamp(pointerY * .45 + cue('eyeY'), -1, 1), 22),
      yaw: channel('yaw', clamp((pointerX * .07 + cue('angleX') * .018) * amount + turn * .15, -.18, .18), 12),
      pitch: channel('pitch', clamp((pointerY * .04 + cue('angleY') * .015) * amount, -.10, .10), 12),
      blush: channel('blush', cue('blush'), 10),
      leftLid: channel('leftLid', cue('leftLid'), 20), rightLid: channel('rightLid', cue('rightLid'), 20),
    } };
  }
}
export function createDragonPuppetMotion(): DragonPuppetMotion { return new DragonPuppetMotion(); }
