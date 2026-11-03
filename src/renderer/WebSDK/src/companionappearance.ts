/** Small reversible adjustments to the existing rig, separate from speech. */
export type CharacterAppearanceStyle = 'soft' | 'bright' | 'original';
export interface AppearanceOffsets { cheek: number; eyeSmile: number; mouthCorner: number; }
const styles = new Set(['soft', 'bright', 'original']);
let style: CharacterAppearanceStyle = 'soft';
export const companionAppearanceRuntime = {
  getStyle: (): CharacterAppearanceStyle => style,
  setStyle(value: CharacterAppearanceStyle): void { if (styles.has(value)) style = value; },
};
const offsets: Record<CharacterAppearanceStyle, AppearanceOffsets> = {
  soft: { cheek: .12, eyeSmile: .055, mouthCorner: .14 },
  bright: { cheek: .2, eyeSmile: .11, mouthCorner: .23 },
  original: { cheek: 0, eyeSmile: 0, mouthCorner: 0 },
};
export function appearanceOffsets(value: CharacterAppearanceStyle): AppearanceOffsets {
  return { ...(offsets[value] || offsets.original) };
}

/** This preset was reviewed against mao_pro's authored facial parameters.
 * Do not apply its rig-specific mouth corner to an arbitrary future model.
 * Accept the canonical name, model3 URL, or actual Moc filename from setting.
 */
export function supportsCompanionAppearance(identity: unknown): boolean {
  if (typeof identity !== 'string' || identity.length > 2048) return false;
  const file = identity.split(/[?#]/, 1)[0].replace(/\\/g, '/').split('/').pop();
  return file === 'mao_pro' || file === 'mao_pro.model3.json' || file === 'mao_pro.moc3';
}

interface RigParameterId { getString(): { s: string }; }
interface AppearanceRig {
  getParameterCount(): number;
  getParameterId(index: number): RigParameterId | string;
  addParameterValueByIndex(index: number, value: number, weight?: number): void;
}
const ids = { ParamCheek: 'cheek', ParamEyeLSmile: 'eyeSmile', ParamEyeRSmile: 'eyeSmile', ParamMouthUp: 'mouthCorner' } as const;
const bindings = new WeakMap<object, Map<number, keyof AppearanceOffsets>>();
function availableParameters(model: AppearanceRig): Map<number, keyof AppearanceOffsets> {
  const cached = bindings.get(model); if (cached) return cached;
  const result = new Map<number, keyof AppearanceOffsets>();
  try {
    const count = model.getParameterCount();
    if (!Number.isSafeInteger(count) || count < 0 || count > 4096) return result;
    for (let index = 0; index < count; index += 1) {
      const handle = model.getParameterId(index);
      const name = typeof handle === 'string' ? handle : handle?.getString()?.s;
      if (Object.prototype.hasOwnProperty.call(ids, name)) result.set(index, ids[name as keyof typeof ids]);
    }
    bindings.set(model, result);
  } catch { /* An unsupported rig keeps its original appearance. */ }
  return result;
}

/** Call after saveParameters/eye blink, before expressions/physics/WAV lips.
 * No modified values are saved as a baseline. Explicit emotion owns the face:
 * when active this frame receives zero appearance writes, without a fade delay.
 */
export class CompanionAppearanceController {
  private current: AppearanceOffsets = appearanceOffsets('original');
  apply(model: AppearanceRig, deltaSeconds: number, value: CharacterAppearanceStyle, expressionActive = false, modelIdentity?: string): number {
    if (expressionActive || !supportsCompanionAppearance(modelIdentity)) { this.current = appearanceOffsets('original'); return 0; }
    const dt = Number.isFinite(deltaSeconds) ? Math.max(0, Math.min(.1, deltaSeconds)) : 0;
    const amount = 1 - Math.exp(-dt / .22);
    const target = appearanceOffsets(value);
    for (const key of Object.keys(target) as (keyof AppearanceOffsets)[]) this.current[key] += (target[key] - this.current[key]) * amount;
    if (!model || typeof model.addParameterValueByIndex !== 'function') return 0;
    let applied = 0;
    for (const [index, key] of availableParameters(model)) {
      const offset = this.current[key];
      if (Math.abs(offset) < .000001) continue;
      model.addParameterValueByIndex(index, offset); applied += 1;
    }
    return applied;
  }
}
