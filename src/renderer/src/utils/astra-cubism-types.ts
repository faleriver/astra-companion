export type AstraCubismMotion = Readonly<{ group: string; index: number }>;

export type AstraCubismParameter = 'headYaw' | 'headPitch' | 'headRoll' | 'gazeX' | 'gazeY'
  | 'leftEyeOpen' | 'rightEyeOpen' | 'mouthOpen';

/** Emitted only after the local build validates the packaged SDK export. */
export interface AstraCubismPackage {
  schemaVersion: 1;
  originalSha256: string;
  coreVersion: '5.0.0';
  model: 'Astra.model3.json';
  releaseReady: true;
  files: Readonly<Record<string, string>>;
  parameters: Readonly<Record<AstraCubismParameter, string> & Record<string, string>>;
  motions: Readonly<Record<string, AstraCubismMotion>>;
}
