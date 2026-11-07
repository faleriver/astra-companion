import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

export const astraCubismDirectory = 'astra-cubism';
export const astraCubismManifest = 'asset-manifest.json';
export const astraOriginalSha256 = '3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28';
const modelFile = 'Astra.model3.json';
const coreVersion = '5.0.0';
const roles = ['headYaw', 'headPitch', 'headRoll', 'gazeX', 'gazeY', 'leftEyeOpen', 'rightEyeOpen', 'mouthOpen'];
const actions = ['greet', 'nod', 'curious', 'look-around', 'wink', 'shy', 'delight', 'proud', 'listen', 'ponder',
  'warm', 'surprised', 'explain-hold', 'explain-accent', 'tail-idle', 'tail-happy', 'tail-excited', 'wing-open', 'wing-close'];
const defaultCore = fileURLToPath(new URL('../src/renderer/WebSDK/Core/live2dcubismcore.js', import.meta.url));
const isRecord = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const identifier = value => typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(value);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function requireAstra(test, detail) {
  if (!test) throw new Error(`Astra Cubism package rejected: ${detail}`);
}

function fileIn(root, relative) {
  requireAstra(typeof relative === 'string' && relative.length <= 180
    && relative.split('/').every(part => /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part)), 'unsafe file reference');
  let path = root;
  const components = relative.split('/');
  for (const [index, part] of components.entries()) {
    path = join(path, part);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    requireAstra(stat && !stat.isSymbolicLink() && (index < components.length - 1 ? stat.isDirectory() : stat.isFile()),
      `missing or linked file ${relative}`);
    requireAstra(stat.size <= 48 * 1024 * 1024, `oversize file ${relative}`);
  }
  return path;
}

async function validateMoc(corePath, bytes, parameters, motionCurves) {
  const context = { console: { log() {}, warn() {}, error() {} }, Buffer, atob, setTimeout, clearTimeout, TextDecoder,
    TextEncoder, process, require: createRequire(import.meta.url), __dirname: dirname(corePath) };
  runInNewContext(readFileSync(corePath, 'utf8'), context, { filename: corePath });
  const core = context.Live2DCubismCore;
  let version;
  for (let attempt = 0; attempt < 25 && version === undefined; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 10));
    try { version = core.Version.csmGetVersion(); } catch { /* Wait for the vendored Core to initialize. */ }
  }
  requireAstra(Number.isInteger(version) && [version >>> 24, version >>> 16 & 255, version & 65535].join('.') === coreVersion,
    `unexpected installed Core version, expected ${coreVersion}`);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  let moc, model;
  try {
    // The 5.0 API uses an instance method for its native integrity check.
    moc = core.Moc.fromArrayBuffer(buffer);
    requireAstra(moc && moc.hasMocConsistency(buffer) === 1, 'Core rejected the MOC data');
    const actual = core.Version.csmGetMocVersion(moc, buffer);
    requireAstra(actual > 0 && actual <= core.Version.csmGetLatestMocVersion(), 'unsupported MOC version');
    model = core.Model.fromMoc(moc);
    requireAstra(model && model.drawables.count > 0, 'MOC does not create a drawable model');
    const live = model.parameters;
    for (const [role, id] of Object.entries(parameters)) {
      const index = live.ids.indexOf(id);
      requireAstra(index >= 0, `parameter ${role} (${id}) does not exist in MOC`);
      const min = live.minimumValues[index], max = live.maximumValues[index], rest = live.defaultValues[index];
      requireAstra([min, max, rest].every(Number.isFinite) && min < max && rest >= min && rest <= max,
        `parameter ${id} has an invalid range or default`);
      if (roles.includes(role)) {
        const closed = role === 'leftEyeOpen' || role === 'rightEyeOpen';
        requireAstra(closed ? rest > min : role === 'mouthOpen' ? rest < max : rest > min && rest < max,
          `parameter ${id} does not support the full ${role} range`);
      }
    }
    for (const id of motionCurves) requireAstra(live.ids.includes(id), `motion references absent parameter ${id}`);
    model.update();
  } finally {
    model?.release();
    moc?._release();
  }
}

/** Return null while the editable model has no approved runtime export. */
export async function readAstraCubismPackage(root, corePath = defaultCore) {
  if (!existsSync(root)) return null;
  const rootStat = lstatSync(root);
  requireAstra(rootStat.isDirectory() && !rootStat.isSymbolicLink(), 'invalid package directory');
  const manifest = JSON.parse(readFileSync(fileIn(root, astraCubismManifest), 'utf8'));
  requireAstra(isRecord(manifest) && manifest.schemaVersion === 1 && manifest.originalSha256 === astraOriginalSha256
    && manifest.coreVersion === coreVersion && manifest.model === modelFile, 'wrong schema, original identity or Core version');
  requireAstra(manifest.releaseReady === true, 'package has no completed visual release review');
  requireAstra(isRecord(manifest.files) && Object.keys(manifest.files).length <= 140
    && isRecord(manifest.parameters) && isRecord(manifest.motions), 'invalid manifest tables');
  const ids = Object.values(manifest.parameters);
  requireAstra(roles.every(role => Object.hasOwn(manifest.parameters, role)) && ids.every(identifier)
    && new Set(ids).size === ids.length, 'missing or duplicated semantic parameters');
  const files = new Set();
  function read(relative, extension) {
    requireAstra(typeof relative === 'string' && relative.endsWith(extension)
      && Object.hasOwn(manifest.files, relative) && /^[0-9a-f]{64}$/.test(manifest.files[relative]), `untracked ${extension} file`);
    const bytes = readFileSync(fileIn(root, relative));
    requireAstra(sha256(bytes) === manifest.files[relative], `digest mismatch: ${relative}`);
    files.add(relative);
    return bytes;
  }
  const readJson = (relative, extension) => JSON.parse(read(relative, extension).toString('utf8'));
  const model = readJson(modelFile, '.model3.json');
  const ref = model.FileReferences;
  requireAstra(model.Version === 3 && isRecord(ref) && Array.isArray(ref.Textures) && ref.Textures.length > 0
    && isRecord(ref.Motions) && Array.isArray(ref.Expressions) && ref.Expressions.length > 0, 'incomplete model3 references');
  const moc = read(ref.Moc, '.moc3');
  requireAstra(moc.length > 64 && moc.subarray(0, 4).toString() === 'MOC3', 'invalid MOC header');
  const mouth = manifest.parameters.mouthOpen;
  const pngMagic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const texture of ref.Textures) requireAstra(read(texture, '.png').subarray(0, 8).equals(pngMagic), `invalid texture ${texture}`);
  const physics = readJson(ref.Physics, '.physics3.json');
  requireAstra(physics.Version === 3 && Array.isArray(physics.PhysicsSettings), 'invalid physics export');
  const physicsOutputs = new Set();
  for (const setting of physics.PhysicsSettings) {
    requireAstra(Array.isArray(setting?.Output), 'invalid physics output');
    for (const output of setting.Output) {
      const id = output?.Destination?.Id;
      requireAstra(identifier(id) && id !== mouth, 'invalid or conflicting physics output');
      physicsOutputs.add(id);
    }
  }
  for (const [kind, ext] of [['Pose', '.pose3.json'], ['DisplayInfo', '.cdi3.json'], ['UserData', '.userdata3.json']]) {
    if (ref[kind] !== undefined) readJson(ref[kind], ext);
  }
  const expressions = new Set();
  for (const entry of ref.Expressions) {
    requireAstra(identifier(entry?.Name) && !expressions.has(entry.Name), 'invalid expression name');
    expressions.add(entry.Name);
    const expression = readJson(entry.File, '.exp3.json');
    requireAstra(expression.Type === 'Live2D Expression' && Array.isArray(expression.Parameters), 'invalid expression data');
    requireAstra(expression.Parameters.every(parameter => parameter?.Id !== mouth),
      'an expression cannot own the audio mouth parameter');
  }
  requireAstra(expressions.has('neutral'), 'missing neutral expression');
  const group = name => model.Groups?.find(item => item.Target === 'Parameter' && item.Name === name)?.Ids;
  requireAstra(group('LipSync')?.includes(manifest.parameters.mouthOpen)
    && group('EyeBlink')?.includes(manifest.parameters.leftEyeOpen)
    && group('EyeBlink')?.includes(manifest.parameters.rightEyeOpen), 'LipSync or EyeBlink does not match semantic mapping');
  const parsed = new Map(), motionCurves = new Set(physicsOutputs);
  for (const [name, entries] of Object.entries(ref.Motions)) {
    requireAstra(identifier(name) && Array.isArray(entries), 'invalid motion group');
    for (const entry of entries) {
      requireAstra(isRecord(entry) && entry.Sound === undefined, 'motion must use Astra audio clock');
      const motion = readJson(entry.File, '.motion3.json');
      requireAstra(motion.Version === 3 && Number.isFinite(motion.Meta?.Duration) && motion.Meta.Duration > 0
        && Array.isArray(motion.Curves) && motion.Curves.length > 0, 'empty or invalid motion export');
      for (const curve of motion.Curves) {
        requireAstra(Array.isArray(curve.Segments) && curve.Segments.length >= 2 && curve.Segments.every(Number.isFinite),
          'invalid motion curve');
        if (curve.Target === 'Parameter') {
          requireAstra(curve.Id !== mouth, 'a motion cannot own the audio mouth parameter');
          requireAstra(!physicsOutputs.has(curve.Id), `motion and physics both write ${curve.Id}`);
          motionCurves.add(curve.Id);
        }
      }
      parsed.set(entry.File, motion.Meta.Loop === true);
    }
  }
  const used = new Set();
  requireAstra(actions.every(name => Object.hasOwn(manifest.motions, name)), 'missing required motions');
  for (const name of Object.keys(manifest.motions)) {
    const binding = manifest.motions[name];
    const file = binding && Object.hasOwn(ref.Motions, binding.group) && Number.isSafeInteger(binding.index)
      ? ref.Motions[binding.group][binding.index]?.File : undefined;
    requireAstra(file && parsed.has(file) && !used.has(file), `missing or reused motion for ${name}`);
    if (name === 'explain-hold') requireAstra(parsed.get(file), 'explain-hold must be exported as a loop');
    used.add(file);
  }
  requireAstra(files.size === Object.keys(manifest.files).length, 'manifest lists unreferenced files');
  await validateMoc(corePath, moc, manifest.parameters, motionCurves);
  return manifest;
}
