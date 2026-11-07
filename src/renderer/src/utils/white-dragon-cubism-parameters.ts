import type { ICubismModelSetting } from '@framework/icubismmodelsetting';
import type { CubismModel } from '@framework/model/cubismmodel';
import type { AstraCubismParameter, AstraCubismPackage } from './astra-cubism-types';

type Parameter = { index: number; min: number; max: number; rest: number };
const axes = ['headYaw', 'headPitch', 'headRoll', 'gazeX', 'gazeY'] as const;
const eyes = ['leftEyeOpen', 'rightEyeOpen'] as const;
const required = [...axes, ...eyes, 'mouthOpen'] as const;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function bindWhiteDragonCubismParameters(model: CubismModel, setting: ICubismModelSetting,
  manifest: AstraCubismPackage) {
  // CubismModel#getParameterIndex can allocate a compatibility slot for an
  // unknown ID. Enumerating actual MOC parameters avoids binding that slot.
  const actual = new Map<string, Parameter>();
  for (let index = 0; index < model.getParameterCount(); index++) {
    const id = model.getParameterId(index).getString().s;
    const min = model.getParameterMinimumValue(index), max = model.getParameterMaximumValue(index);
    const rest = model.getParameterDefaultValue(index);
    if (!id || actual.has(id) || ![min, max, rest].every(Number.isFinite) || min > rest || rest > max) {
      throw new Error(`ASTRA_CUBISM_INVALID_PARAMETER:${id}`);
    }
    actual.set(id, { index, min, max, rest });
  }
  const controls = new Map<AstraCubismParameter, Parameter>();
  const used = new Set<number>();
  for (const role of required) {
    const id = manifest.parameters[role], binding = actual.get(id);
    if (!binding || used.has(binding.index)) throw new Error(`ASTRA_CUBISM_MISSING_PARAMETER:${role}:${id}`);
    if ((role === 'mouthOpen' ? binding.rest === binding.max
      : role === 'leftEyeOpen' || role === 'rightEyeOpen' ? binding.rest === binding.min
        : binding.rest === binding.min || binding.rest === binding.max)) {
      throw new Error(`ASTRA_CUBISM_PARAMETER_RANGE:${role}:${id}`);
    }
    controls.set(role, binding);
    used.add(binding.index);
  }
  for (const [role, id] of Object.entries(manifest.parameters)) {
    if (!actual.has(id)) throw new Error(`ASTRA_CUBISM_MISSING_PARAMETER:${role}:${id}`);
  }
  const eyeGroup = new Set(Array.from({ length: setting.getEyeBlinkParameterCount() }, (_, i) => setting.getEyeBlinkParameterId(i).getString().s));
  const lipGroup = new Set(Array.from({ length: setting.getLipSyncParameterCount() }, (_, i) => setting.getLipSyncParameterId(i).getString().s));
  if (!eyes.every(role => eyeGroup.has(manifest.parameters[role])) || !lipGroup.has(manifest.parameters.mouthOpen)) {
    throw new Error('ASTRA_CUBISM_EFFECT_GROUP_MISMATCH');
  }
  const read = (parameter: Parameter) => model.getParameterValueByIndex(parameter.index);
  const write = (parameter: Parameter, value: number) => model.setParameterValueByIndex(parameter.index, clamp(value, parameter.min, parameter.max));
  const get = (role: AstraCubismParameter) => controls.get(role)!;
  return {
    capture: () => Array.from(actual.values(), parameter => read(parameter)),
    recover(from: readonly number[], amount: number): void {
      const unit = clamp(amount, 0, 1);
      for (const parameter of actual.values()) write(parameter, from[parameter.index] * (1 - unit) + parameter.rest * unit);
    },
    attention(role: (typeof axes)[number], value: number): void {
      const parameter = get(role);
      const unit = clamp(value, -1, 1);
      const span = unit < 0 ? parameter.rest - parameter.min : parameter.max - parameter.rest;
      if (unit) write(parameter, read(parameter) + unit * span);
    },
    blink(amount: number): void {
      if (amount <= 0) return;
      const unit = clamp(amount, 0, 1);
      for (const role of eyes) {
        const parameter = get(role);
        write(parameter, Math.min(read(parameter), parameter.rest - (parameter.rest - parameter.min) * unit));
      }
    },
    mouth(amount: number): void {
      const parameter = get('mouthOpen');
      write(parameter, parameter.rest + (parameter.max - parameter.rest) * clamp(amount, 0, 1));
    },
  };
}
