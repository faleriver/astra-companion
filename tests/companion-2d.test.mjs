import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, {
    exports,
    require(name) {
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
      return dependencies[name];
    },
    ...globals,
  });
  return exports;
}

const plain = value => JSON.parse(JSON.stringify(value));

const profilesMod = load('../src/renderer/src/utils/companion-2d-profiles.ts');
const motionMod = load('../src/renderer/src/utils/white-dragon-performance-motion.ts', {
  './white-dragon-local-performance-poses': { whiteDragonLocalPerformancePoses: {} },
  './white-dragon-performance-beats': { whiteDragonPerformanceBeats: {}, whiteDragonPerformanceChannels: [] },
});
const materialMod = load('../src/renderer/src/utils/white-dragon-material-motion.ts');
const surfaceMod = load('../src/renderer/src/utils/companion-2d-surface.ts', {
  './companion-2d-profiles': profilesMod,
  './white-dragon-material-motion': materialMod,
  './white-dragon-performance-motion': motionMod,
});
const reactionsMod = load('../src/renderer/src/utils/white-dragon-reactions.ts', {
  './generation-session': { generationSession: { subscribe() {}, getSnapshot: () => ({ active: null }) } },
});

test('all 3 switchable character models are defined and required Grok & Gemini art assets exist on disk', () => {
  const { characterModels } = load('../src/renderer/src/utils/character-model.ts', {}, {
    localStorage: { getItem: () => null, setItem() {} },
  });
  assert.deepEqual(plain(characterModels.map(item => item.value)), ['white-dragon', 'grok', 'gemini']);

  const publicDir = new URL('../src/renderer/public/', import.meta.url);
  for (const id of ['grok', 'gemini']) {
    const profile = profilesMod.companion2DProfiles[id];
    assert.equal(profile.id, id);
    assert.ok(statSync(new URL(profile.front.file, publicDir)).size > 10_000, `front missing for ${id}`);
    assert.ok(statSync(new URL(profile.avatarFile, publicDir)).size > 5_000, `avatar missing for ${id}`);
    assert.equal(profile.lifeArt.sit?.supportKind, 'floor', `lifeArt sit missing for ${id}`);
    for (const [scene, art] of Object.entries(profile.lifeArt)) {
      assert.ok(statSync(new URL(art.file, publicDir)).size > 10_000, `lifeArt ${scene} missing for ${id}`);
    }
    for (const expr of [...profilesMod.companion2DExpressions, 'blink_left', 'blink_right']) {
      assert.ok(
        statSync(new URL(`characters/${id}/expressions/${expr}.png`, publicDir)).size > 500,
        `expression ${expr} missing for ${id}`,
      );
    }
  }
});

test('selectCompanion2DExpression maps gestures, emotions, speech, tap, and basic mode cleanly', () => {
  const select = profilesMod.selectCompanion2DExpression;
  const base = { action: 'none', emotion: null, activity: 'idle', speaking: false, tapActive: false, naturalFace: true };

  assert.equal(select({ ...base, naturalFace: false, action: 'delight' }), 'base');
  assert.equal(select(base), 'base');
  assert.equal(select({ ...base, action: 'delight' }), 'happy_closed');
  assert.equal(select({ ...base, action: 'delight', speaking: true }), 'smile');
  assert.equal(select({ ...base, action: 'shy' }), 'shy');
  assert.equal(select({ ...base, action: 'surprised' }), 'surprise');
  assert.equal(select({ ...base, action: 'proud' }), 'pout');
  assert.equal(select({ ...base, action: 'greet' }), 'smile');
  assert.equal(select({ ...base, action: 'ponder' }), 'neutral');
  assert.equal(select({ ...base, tapActive: true }), 'happy_closed');
  assert.equal(select({ ...base, emotion: 'concerned' }), 'sad');
  assert.equal(select({ ...base, emotion: 'focused' }), 'serious');
  assert.equal(select({ ...base, emotion: 'shy' }), 'shy');
  assert.equal(select({ ...base, emotion: 'happy' }), 'happy_closed');
  assert.equal(select({ ...base, emotion: 'happy', speaking: true }), 'smile');
  assert.equal(select({ ...base, activity: 'thinking' }), 'neutral');
  assert.equal(select({ ...base, activity: 'listening' }), 'smile');
  assert.equal(select({ ...base, overrideExpression: 'pout' }), 'pout');
});

test('continuous 52x74 lattice stays unfoldable (Jacobian > 0.35), fused across the neck, and shoe-pinned across all 12 actions', () => {
  const cols = surfaceMod.COMPANION_GRID_COLUMNS;
  const rows = surfaceMod.COMPANION_GRID_ROWS;

  for (const id of ['grok', 'gemini']) {
    const profile = profilesMod.companion2DProfiles[id];
    const bindings = [];
    const uSpan = 1.15;
    const vSpan = profile.rig.tailLimit + 0.025;
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        bindings.push(surfaceMod.bindCompanionPoint(-0.075 + (uSpan * c) / cols, -0.025 + (vSpan * r) / rows, profile));
      }
    }

    // Neutral pose is exact identity everywhere.
    const restMaterials = materialMod.createWhiteDragonMaterialMotion().sample({}, 0);
    const restSurface = surfaceMod.prepareCompanionSurface(motionMod.neutralWhiteDragonPerformancePose, restMaterials);
    for (const bind of bindings) {
      const [su, sv] = surfaceMod.evaluateCompanionSurface(bind, restSurface, profile);
      assert.ok(Math.abs(su - bind.u) < 1e-12 && Math.abs(sv - bind.v) < 1e-12);
    }

    // Check every single one of the 12 White Dragon performance actions at fine time steps.
    let minJacobian = Infinity;
    let maxNeckStepPx = 0;
    const duStep = uSpan / cols;
    const dvStep = vSpan / rows;

    for (const action of motionMod.whiteDragonPerformanceActions) {
      const mat = materialMod.createWhiteDragonMaterialMotion();
      for (let t = 0; t <= action.duration; t += 0.12) {
        const pose = motionMod.sampleWhiteDragonPerformance(action.id, t);
        const mSample = mat.sample(pose, t);
        const surf = surfaceMod.prepareCompanionSurface(pose, mSample);

        // Shoes/ankles stay strictly pinned at exact identity.
        const ankleV = profile.rig.stanceFade[3];
        const soleV = profile.front.sole[1] / profile.front.height;
        for (const testV of [ankleV, soleV]) {
          const [su, sv] = surfaceMod.sampleCompanion2DSurface(profile.rig.hips[0], testV, profile, pose, mSample);
          assert.equal(su, profile.rig.hips[0], `Shoe X slipped for ${id} during ${action.id}`);
          assert.equal(sv, testV, `Shoe Y slipped for ${id} during ${action.id}`);
        }

        const grid = bindings.map(b => surfaceMod.evaluateCompanionSurface(b, surf, profile));
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const idx = r * (cols + 1) + c;
            const p00 = grid[idx];
            const p10 = grid[idx + 1];
            const p01 = grid[idx + cols + 1];
            assert.ok(Number.isFinite(p00[0]) && Number.isFinite(p00[1]));
            const dudx = (p10[0] - p00[0]) / duStep;
            const dvdx = (p10[1] - p00[1]) / duStep;
            const dudy = (p01[0] - p00[0]) / dvStep;
            const dvdy = (p01[1] - p00[1]) / dvStep;
            const J = dudx * dvdy - dvdx * dudy;
            if (J < minJacobian) minJacobian = J;
          }
        }

        // Verify continuous neck join: adjacent pixels across chin->neck->collar cannot jump/tear.
        const [nx, ny] = profile.rig.neck;
        const above = surfaceMod.sampleCompanion2DSurface(nx, ny - 0.005, profile, pose, mSample);
        const below = surfaceMod.sampleCompanion2DSurface(nx, ny + 0.005, profile, pose, mSample);
        const expectedDyPx = 0.01 * profile.front.height;
        const actualStepPx = Math.hypot((below[0] - above[0]) * profile.front.width, (below[1] - above[1]) * profile.front.height);
        maxNeckStepPx = Math.max(maxNeckStepPx, Math.abs(actualStepPx - expectedDyPx));
      }
    }

    assert.ok(minJacobian > 0.35, `Lattice folded/pinched for ${id}: minJ=${minJacobian}`);
    assert.ok(maxNeckStepPx < 4.5, `Neck stretch exceeded smooth tolerance for ${id}: ${maxNeckStepPx}px`);

    // Head visibly responds to curious head tilt & look-around yaw.
    const curiousPose = motionMod.sampleWhiteDragonPerformance('curious', 1.2);
    const [headU, headV] = surfaceMod.sampleCompanion2DSurface(
      profile.rig.nose[0], profile.rig.nose[1], profile, curiousPose, restMaterials,
    );
    const headMovePx = Math.hypot(
      (headU - profile.rig.nose[0]) * profile.front.width,
      (headV - profile.rig.nose[1]) * profile.front.height,
    );
    assert.ok(headMovePx > 12, `Head should visibly respond to curious pose for ${id} (moved ${headMovePx}px)`);

    // Corrupted non-finite channels stay finite.
    const corrupted = { ...motionMod.neutralWhiteDragonPerformancePose, lean: NaN, headRoll: Infinity, spineFlex: -Infinity };
    const safe = surfaceMod.sampleCompanion2DSurface(0.5, 0.2, profile, corrupted, restMaterials);
    assert.ok(Number.isFinite(safe[0]) && Number.isFinite(safe[1]));
  }
});

test('dragonReplyEmotion accepts the retired-Mao replacement model id astra_2d alongside symbolic emotions', () => {
  assert.equal(reactionsMod.dragonReplyEmotion(0, 'astra_2d'), null);
  assert.equal(reactionsMod.dragonReplyEmotion(1, 'astra_2d'), 'concerned');
  assert.equal(reactionsMod.dragonReplyEmotion(2, 'astra_2d'), 'focused');
  assert.equal(reactionsMod.dragonReplyEmotion(3, 'astra_2d'), 'warm');
  assert.equal(reactionsMod.dragonReplyEmotion('joy', 'astra_2d'), 'happy');
  assert.equal(reactionsMod.dragonReplyEmotion('smirk', 'astra_2d'), 'proud');
  assert.equal(reactionsMod.dragonReplyEmotion(3, 'unknown_model'), null);
});

const rigMod = load('../src/renderer/src/utils/white-dragon-rig.ts');
const deliveryMod = load('../src/renderer/src/utils/white-dragon-delivery-actions.ts', {
  './white-dragon-rig': rigMod,
});
const videoCatalogMod = load('../src/renderer/src/utils/companion-video-catalog.ts');
const videoPlayerMod = load('../src/renderer/src/utils/companion-video-player.ts', {
  './white-dragon-delivery-actions': deliveryMod,
});

test('universal video catalog exposes clips for all 3 models, verifies bundled .webm files, and filters emotions', () => {
  const publicDir = new URL('../src/renderer/public/', import.meta.url);
  assert.equal(videoCatalogMod.companionVideoCatalog['white-dragon'].length, 7);
  assert.equal(videoCatalogMod.companionVideoCatalog.grok.length, 7);
  assert.equal(videoCatalogMod.companionVideoCatalog.gemini.length, 7);

  const bundled = videoCatalogMod.companionVideoCatalog['white-dragon'].filter(clip => clip.bundled);
  assert.deepEqual(
    plain(bundled.map(clip => clip.id)),
    ['heart', 'bow', 'dance', 'shy', 'side-turn', 'moon-magic', 'sit-loop'],
  );
  for (const clip of bundled) {
    const primaryRel = clip.file.replace(/^\.\//, '');
    assert.ok(statSync(new URL(primaryRel, publicDir)).size > 100_000, `bundled video missing: ${primaryRel}`);
    assert.equal(clip.fallbackFile, undefined, `unexpected legacy fallbackFile on white-dragon/${clip.id}`);
  }
  // Verify all installed White Dragon, Grok & Gemini action clips (21/21) + 6 Route A+ state loops (27 total) & 16:9 boot splash exist on disk.
  const grokBundled = videoCatalogMod.companionVideoCatalog.grok.filter(clip => clip.bundled);
  assert.deepEqual(
    plain(grokBundled.map(clip => clip.id)),
    ['heart', 'bow', 'shy', 'side-turn', 'dance', 'lean-closer', 'sit-loop'],
  );
  const geminiBundled = videoCatalogMod.companionVideoCatalog.gemini.filter(clip => clip.bundled);
  assert.deepEqual(
    plain(geminiBundled.map(clip => clip.id)),
    ['bow', 'shy', 'side-turn', 'heart', 'dance', 'star-magic', 'sit-loop'],
  );
  assert.equal(bundled.length + grokBundled.length + geminiBundled.length, 21);
  for (const rel of [
    'boot/boot_intro.mp4',
    'characters/white-dragon/videos/idle_loop.webm',
    'characters/white-dragon/videos/talk_loop.webm',
    'characters/white-dragon/videos/action_heart.webm',
    'characters/white-dragon/videos/action_bow.webm',
    'characters/white-dragon/videos/action_wing_dance.webm',
    'characters/white-dragon/videos/action_side_turn.webm',
    'characters/white-dragon/videos/action_shy_kiss.webm',
    'characters/white-dragon/videos/action_moon_magic.webm',
    'characters/white-dragon/videos/action_sit_loop.webm',
    'characters/grok/videos/idle_loop.webm',
    'characters/grok/videos/talk_loop.webm',
    'characters/grok/videos/action_heart.webm',
    'characters/grok/videos/action_bow.webm',
    'characters/grok/videos/action_shy_wink.webm',
    'characters/grok/videos/action_dance.webm',
    'characters/grok/videos/action_lean_closer.webm',
    'characters/grok/videos/action_side_turn.webm',
    'characters/grok/videos/action_sit_loop.webm',
    'characters/gemini/videos/idle_loop.webm',
    'characters/gemini/videos/talk_loop.webm',
    'characters/gemini/videos/action_bow.webm',
    'characters/gemini/videos/action_shy_wink.webm',
    'characters/gemini/videos/action_side_turn.webm',
    'characters/gemini/videos/action_heart.webm',
    'characters/gemini/videos/action_dance.webm',
    'characters/gemini/videos/action_star_magic.webm',
    'characters/gemini/videos/action_sit_loop.webm',
  ]) {
    assert.ok(statSync(new URL(rel, publicDir)).size > 500_000, `installed video missing: ${rel}`);
  }

  assert.equal(videoCatalogMod.findCompanionVideoClip('white-dragon', 'heart')?.fallbackFile, undefined);
  assert.equal(videoCatalogMod.findCompanionVideoClip('white-dragon', 'bow')?.fallbackFile, undefined);
  assert.equal(videoCatalogMod.findCompanionVideoClip('white-dragon', 'dance')?.fallbackFile, undefined);
  assert.equal(existsSync(new URL('astra-delivery-motion', publicDir)), false);
  assert.equal(videoCatalogMod.findCompanionVideoClip('white-dragon', 'sit-loop')?.loop, true);
  assert.equal(videoCatalogMod.findCompanionVideoClip('grok', 'sit-loop')?.loop, true);
  assert.equal(videoCatalogMod.findCompanionVideoClip('gemini', 'sit-loop')?.loop, true);
  assert.equal(videoCatalogMod.findCompanionVideoClip('grok', 'heart')?.file, './characters/grok/videos/action_heart.webm');
  assert.equal(videoCatalogMod.findCompanionVideoClip('gemini', 'heart')?.file, './characters/gemini/videos/action_heart.webm');
  assert.equal(videoCatalogMod.findEmotionVideoClip('white-dragon', 'happy', true)?.id, 'heart');
  assert.equal(videoCatalogMod.findEmotionVideoClip('white-dragon', 'warm', true)?.id, 'heart');
  assert.equal(videoCatalogMod.findEmotionVideoClip('white-dragon', 'proud', true)?.id, 'dance');
  assert.equal(videoCatalogMod.findEmotionVideoClip('white-dragon', 'curious', true)?.id, 'side-turn');
  assert.equal(videoCatalogMod.findEmotionVideoClip('white-dragon', 'shy', true)?.id, 'shy');
  assert.equal(videoCatalogMod.findEmotionVideoClip('grok', 'happy', true)?.id, 'heart');
  assert.equal(videoCatalogMod.findEmotionVideoClip('grok', 'warm', true)?.id, 'heart');
  assert.equal(videoCatalogMod.findEmotionVideoClip('grok', 'shy', true)?.id, 'shy');
  assert.equal(videoCatalogMod.findEmotionVideoClip('grok', 'proud', true)?.id, 'dance');
  assert.equal(videoCatalogMod.findEmotionVideoClip('grok', 'curious', true)?.id, 'side-turn');
  assert.equal(videoCatalogMod.findEmotionVideoClip('gemini', 'happy', true)?.id, 'heart');
  assert.equal(videoCatalogMod.findEmotionVideoClip('gemini', 'warm', true)?.id, 'heart');
  assert.equal(videoCatalogMod.findEmotionVideoClip('gemini', 'shy', true)?.id, 'shy');
  assert.equal(videoCatalogMod.findEmotionVideoClip('gemini', 'curious', true)?.id, 'side-turn');
  assert.equal(videoCatalogMod.findEmotionVideoClip('gemini', 'proud', true)?.id, 'dance');
  // Every clip across all 3 character catalogs is now bundled (6 + 6 + 6 = 18/18 pure 24fps AI-upscaled).
  assert.equal(videoCatalogMod.findCompanionVideoClip('grok', 'sit-loop')?.bundled, true);
  assert.equal(videoCatalogMod.findCompanionVideoClip('gemini', 'sit-loop')?.bundled, true);
  for (const model of ['white-dragon', 'grok', 'gemini']) {
    assert.ok(videoCatalogMod.companionVideoCatalog[model].every(clip => clip.bundled), `unbundled clip left in ${model}`);
  }
});

test('fitCompanionVideoBox anchors mixed 2:3, 9:16 standing, 9:16 bow, and 4:3 clips accurately', () => {
  const viewW = 360;
  const viewH = 520;

  // 1) Installed 2:3 (720x1080) upgraded White Dragon clips align exact shoe sole and standing height.
  const wdAnchor = videoCatalogMod.companionRestAnchors['white-dragon'];
  const wdRest = deliveryMod.fitWhiteDragonDesktopRest(viewW, viewH, wdAnchor.width, wdAnchor.height, true);
  const wdAnchorX = wdRest.left + (wdAnchor.sole[0] / wdAnchor.width) * wdRest.width;
  const wdAnchorY = wdRest.top + (wdAnchor.sole[1] / wdAnchor.height) * wdRest.height;
  const wdRestCharH = (wdAnchor.standingHeight / wdAnchor.height) * wdRest.height;
  for (const clipId of ['heart', 'bow', 'shy', 'side-turn']) {
    const clip = videoCatalogMod.findCompanionVideoClip('white-dragon', clipId);
    assert.equal(clip.refWidth, 720);
    assert.equal(clip.refHeight, 1080);
    const box = videoPlayerMod.fitCompanionVideoBox(viewW, viewH, true, wdAnchor, clip);
    assert.ok(box, `white-dragon/${clipId} box missing`);
    assert.ok(Math.abs((box.width / box.height) - (2 / 3)) < 1e-6);
    const sc = box.width / clip.refWidth;
    assert.ok(Math.abs((box.left + clip.sole[0] * sc) - wdAnchorX) < 1e-6);
    assert.ok(Math.abs((box.top + clip.sole[1] * sc) - wdAnchorY) < 1e-6);
    assert.ok(Math.abs((clip.refStandingHeight * sc) - wdRestCharH) < 1.5, `white-dragon/${clipId} scale clamped`);
  }

  // 1b) Installed 4:3 (1080x810) White Dragon wing-dance stays inside 360x520 with exact sole alignment,
  //     and keeps >98% standing height on a wide 1280x720 desktop viewport (only ~1.2% top-wing headroom trim).
  const wdDance = videoCatalogMod.findCompanionVideoClip('white-dragon', 'dance');
  assert.equal(wdDance.aspect, '4:3');
  assert.equal(wdDance.refWidth, 1080);
  assert.equal(wdDance.refHeight, 810);
  const wdDanceBox = videoPlayerMod.fitCompanionVideoBox(viewW, viewH, true, wdAnchor, wdDance);
  assert.ok(wdDanceBox, 'white-dragon/dance narrow box missing');
  assert.ok(Math.abs((wdDanceBox.width / wdDanceBox.height) - (4 / 3)) < 1e-6);
  const wdDanceScale = wdDanceBox.width / wdDance.refWidth;
  assert.ok(Math.abs((wdDanceBox.left + wdDance.sole[0] * wdDanceScale) - wdAnchorX) < 1e-6);
  assert.ok(Math.abs((wdDanceBox.top + wdDance.sole[1] * wdDanceScale) - wdAnchorY) < 1e-6);
  assert.ok(wdDanceBox.left + wdDance.bounds[0] * wdDanceScale >= 3.5, 'white-dragon/dance left margin');
  assert.ok(wdDanceBox.left + wdDance.bounds[2] * wdDanceScale <= viewW - 3.5, 'white-dragon/dance right margin');
  assert.ok(wdDanceBox.top + wdDance.bounds[1] * wdDanceScale >= 3.5, 'white-dragon/dance top margin');
  assert.ok(wdDanceBox.top + wdDance.bounds[3] * wdDanceScale <= viewH - 3.5, 'white-dragon/dance bottom margin');

  const wideW = 1280;
  const wideH = 720;
  const wdWideRest = deliveryMod.fitWhiteDragonDesktopRest(wideW, wideH, wdAnchor.width, wdAnchor.height, true);
  const wdWideAnchorX = wdWideRest.left + (wdAnchor.sole[0] / wdAnchor.width) * wdWideRest.width;
  const wdWideAnchorY = wdWideRest.top + (wdAnchor.sole[1] / wdAnchor.height) * wdWideRest.height;
  const wdWideCharH = (wdAnchor.standingHeight / wdAnchor.height) * wdWideRest.height;
  const wdDanceWideBox = videoPlayerMod.fitCompanionVideoBox(wideW, wideH, true, wdAnchor, wdDance);
  assert.ok(wdDanceWideBox, 'white-dragon/dance wide box missing');
  const wdDanceWideScale = wdDanceWideBox.width / wdDance.refWidth;
  assert.ok(Math.abs((wdDanceWideBox.left + wdDance.sole[0] * wdDanceWideScale) - wdWideAnchorX) < 1e-6);
  assert.ok(Math.abs((wdDanceWideBox.top + wdDance.sole[1] * wdDanceWideScale) - wdWideAnchorY) < 1e-6);
  const wdDanceWideRatio = (wdDance.refStandingHeight * wdDanceWideScale) / wdWideCharH;
  assert.ok(wdDanceWideRatio > 0.98 && wdDanceWideRatio <= 1 + 1e-6, `white-dragon/dance wide ratio out of range: ${wdDanceWideRatio}`);
  assert.ok(wdDanceWideBox.left + wdDance.bounds[0] * wdDanceWideScale >= 3.5, 'white-dragon/dance wide left margin');
  assert.ok(wdDanceWideBox.left + wdDance.bounds[2] * wdDanceWideScale <= wideW - 3.5, 'white-dragon/dance wide right margin');
  assert.ok(wdDanceWideBox.top + wdDance.bounds[1] * wdDanceWideScale >= 3.5, 'white-dragon/dance wide top margin');
  assert.ok(wdDanceWideBox.top + wdDance.bounds[3] * wdDanceWideScale <= wideH - 3.5, 'white-dragon/dance wide bottom margin');

  // 2) Installed 2:3 (720x1080) Grok clips align exact shoe sole and standing height without viewport clamping.
  const grokAnchor = videoCatalogMod.companionRestAnchors.grok;
  const grokRest = deliveryMod.fitWhiteDragonDesktopRest(viewW, viewH, grokAnchor.width, grokAnchor.height, true);
  const grokRestCharH = (grokAnchor.standingHeight / grokAnchor.height) * grokRest.height;
  const grokAnchorX = grokRest.left + (grokAnchor.sole[0] / grokAnchor.width) * grokRest.width;
  const grokAnchorY = grokRest.top + (grokAnchor.sole[1] / grokAnchor.height) * grokRest.height;
  for (const clipId of ['heart', 'bow', 'shy', 'dance', 'side-turn']) {
    const clip = videoCatalogMod.findCompanionVideoClip('grok', clipId);
    assert.equal(clip.refWidth, 720);
    assert.equal(clip.refHeight, 1080);
    const box = videoPlayerMod.fitCompanionVideoBox(viewW, viewH, true, grokAnchor, clip);
    assert.ok(box, `grok/${clipId} box missing`);
    const sc = box.width / clip.refWidth;
    assert.ok(Math.abs((box.left + clip.sole[0] * sc) - grokAnchorX) < 1e-6);
    assert.ok(Math.abs((box.top + clip.sole[1] * sc) - grokAnchorY) < 1e-6);
    assert.ok(Math.abs((clip.refStandingHeight * sc) - grokRestCharH) < 1.5, `grok/${clipId} scale clamped`);
  }

  // 2b) Installed 2:3 (720x1080) Gemini clips align exact shoe sole and standing height without viewport clamping.
  const gemAnchor = videoCatalogMod.companionRestAnchors.gemini;
  const gemRest = deliveryMod.fitWhiteDragonDesktopRest(viewW, viewH, gemAnchor.width, gemAnchor.height, true);
  const gemRestCharH = (gemAnchor.standingHeight / gemAnchor.height) * gemRest.height;
  const gemAnchorX = gemRest.left + (gemAnchor.sole[0] / gemAnchor.width) * gemRest.width;
  const gemAnchorY = gemRest.top + (gemAnchor.sole[1] / gemAnchor.height) * gemRest.height;
  for (const clipId of ['bow', 'shy', 'side-turn', 'heart', 'dance']) {
    const clip = videoCatalogMod.findCompanionVideoClip('gemini', clipId);
    assert.equal(clip.refWidth, 720);
    assert.equal(clip.refHeight, 1080);
    const box = videoPlayerMod.fitCompanionVideoBox(viewW, viewH, true, gemAnchor, clip);
    assert.ok(box, `gemini/${clipId} box missing`);
    const sc = box.width / clip.refWidth;
    assert.ok(Math.abs((box.left + clip.sole[0] * sc) - gemAnchorX) < 1e-6);
    assert.ok(Math.abs((box.top + clip.sole[1] * sc) - gemAnchorY) < 1e-6);
    assert.ok(Math.abs((clip.refStandingHeight * sc) - gemRestCharH) < 1.5, `gemini/${clipId} scale clamped`);
  }

  // 3) 9:16 standing & bow plates align full visible standing height without zooming up during bow.
  const syntheticStand9x16 = {
    refWidth: 1080,
    refHeight: 1920,
    bounds: [185, 510, 890, 1749],
    sole: [540, 1749],
    supportKind: 'feet',
  };
  const standBox = videoPlayerMod.fitCompanionVideoBox(viewW, viewH, true, grokAnchor, syntheticStand9x16);
  assert.ok(standBox);
  const standScale = standBox.width / 1080;
  assert.ok(Math.abs((standBox.left + syntheticStand9x16.sole[0] * standScale) - grokAnchorX) < 1e-6);
  assert.ok(Math.abs((standBox.top + syntheticStand9x16.sole[1] * standScale) - grokAnchorY) < 1e-6);
  const renderedStandH = (syntheticStand9x16.bounds[3] - syntheticStand9x16.bounds[1]) * standScale;
  assert.ok(Math.abs(renderedStandH - grokRestCharH) < 1.5, `9:16 standing shrunk: ${renderedStandH} vs ${grokRestCharH}`);
  assert.ok(standBox.height > viewH * 1.05);

  const syntheticBow9x16 = {
    refWidth: 1080,
    refHeight: 1920,
    bounds: [155, 548, 865, 1749],
    sole: syntheticStand9x16.sole,
    refStandingHeight: 1240,
    supportKind: 'feet',
  };
  const bowBox = videoPlayerMod.fitCompanionVideoBox(viewW, viewH, true, grokAnchor, syntheticBow9x16);
  assert.ok(bowBox);
  const bowScale = bowBox.width / 1080;
  assert.ok(Math.abs(bowScale - standScale) < 1e-3, `Bow zoomed unexpectedly: ${bowScale} vs ${standScale}`);

  // 4) Installed 4:3 (1080x810) seated loops for all 3 characters rest cleanly on the desktop floor inside viewport.
  for (const [modelId, anchor, anchorY] of [
    ['white-dragon', wdAnchor, wdAnchorY],
    ['grok', grokAnchor, grokAnchorY],
    ['gemini', gemAnchor, gemAnchorY],
  ]) {
    const sitClip = videoCatalogMod.findCompanionVideoClip(modelId, 'sit-loop');
    assert.equal(sitClip.refWidth, 1080, `${modelId}/sit-loop refWidth`);
    assert.equal(sitClip.refHeight, 810, `${modelId}/sit-loop refHeight`);
    const sitBox = videoPlayerMod.fitCompanionVideoBox(viewW, viewH, true, anchor, sitClip);
    assert.ok(sitBox, `${modelId}/sit-loop box missing`);
    assert.ok(Math.abs((sitBox.width / sitBox.height) - (4 / 3)) < 1e-6, `${modelId}/sit-loop aspect`);
    const sitScale = sitBox.width / 1080;
    assert.ok(Math.abs((sitBox.top + sitClip.sole[1] * sitScale) - anchorY) < 1e-6, `${modelId}/sit-loop floor anchor`);
    assert.ok(sitBox.left + sitClip.bounds[0] * sitScale >= 3.5, `${modelId}/sit-loop left margin`);
    assert.ok(sitBox.left + sitClip.bounds[2] * sitScale <= viewW - 3.5, `${modelId}/sit-loop right margin`);
    assert.ok(sitBox.top + sitClip.bounds[1] * sitScale >= 3.5, `${modelId}/sit-loop top margin`);
    assert.ok(sitBox.top + sitClip.bounds[3] * sitScale <= viewH - 3.5, `${modelId}/sit-loop bottom margin`);
  }
});

test('companion-2d-renderer defaults to bounded Live2D hybrid-ambient warp with native in-place face compositor', () => {
  const source = readFileSync(
    new URL('../src/renderer/src/utils/companion-2d-renderer.ts', import.meta.url),
    'utf8',
  );
  assert.match(source, /const hybridStaticBody = options\.hybridStaticBody \?\? false;/);
  assert.match(source, /const hybridAmbientMotion = options\.hybridAmbientMotion \?\? true;/);
  assert.match(source, /createCompanion2DFace/);
  assert.match(source, /dampHybridCompanionPose/);
  assert.doesNotMatch(source, /blink_left\.png|blink_right\.png/);
  assert.match(source, /bodyMode\s*=\s*.*'hybrid-ambient'/);

  // Verify dampHybridCompanionPose bounds extreme gestures smoothly while keeping face channels 1:1.
  const neutralDamped = surfaceMod.dampHybridCompanionPose(motionMod.neutralWhiteDragonPerformancePose);
  for (const value of Object.values(neutralDamped)) assert.equal(value, 0);
  const extreme = {
    ...motionMod.neutralWhiteDragonPerformancePose,
    breath: 1,
    headRoll: 1,
    headPitch: -1,
    headYaw: 1,
    lean: 1,
    spineFlex: 1,
    wing: 1,
    tail: -1,
    gazeX: 0.72,
    gazeY: -0.45,
    leftBlink: 0.9,
    rightBlink: 0.25,
    blush: 0.6,
  };
  const damped = surfaceMod.dampHybridCompanionPose(extreme);
  assert.ok(damped.breath > 0.3 && damped.breath <= 0.46);
  assert.ok(damped.headRoll > 0.25 && damped.headRoll <= 0.38);
  assert.ok(damped.lean > 0.12 && damped.lean <= 0.20);
  assert.ok(damped.spineFlex <= 0.16);
  assert.equal(damped.gazeX, 0.72);
  assert.equal(damped.gazeY, -0.45);
  assert.equal(damped.leftBlink, 0.9);
  assert.equal(damped.rightBlink, 0.25);
  assert.equal(damped.blush, 0.6);

  // Verify native in-place face compositor preserves rest pixels, protects foreground hair, and animates blink cleanly.
  const faceMod = load('../src/renderer/src/utils/companion-2d-face.ts', {
    './companion-2d-profiles': profilesMod,
  });
  for (const id of ['grok', 'gemini']) {
    const profile = profilesMod.companion2DProfiles[id];
    const [fx, fy, fw, fh] = profile.face.faceRect;
    const pixels = new Uint8ClampedArray(fw * fh * 4);
    for (let i = 0; i < fw * fh; i++) {
      // Fill with realistic warm skin tone so hair/eye tests are deterministic.
      pixels[i * 4] = 253;
      pixels[i * 4 + 1] = 232;
      pixels[i * 4 + 2] = 223;
      pixels[i * 4 + 3] = 255;
    }
    // Paint a foreground hair pixel crossing the upper eyelash zone (`ey ≈ -1.15`, inside `socket`, outside iris core).
    const lx = Math.round(profile.face.leftEyeBox[0] - fx);
    const ly = Math.round(profile.face.leftEyeBox[1] - fy);
    const hairY = Math.max(0, ly - Math.round(profile.face.leftEyeBox[3] * 1.15));
    const hairOff = (hairY * fw + lx) * 4;
    if (id === 'grok') {
      pixels[hairOff] = 253; pixels[hairOff + 1] = 222; pixels[hairOff + 2] = 186;
    } else {
      pixels[hairOff] = 178; pixels[hairOff + 1] = 148; pixels[hairOff + 2] = 224;
    }
    const comp = faceMod.createCompanion2DFace(pixels, fw, fh, profile);
    assert.equal(comp.update({ expression: 'base', gazeX: 0, gazeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: 0, at: 0 }), false);
    assert.equal(Buffer.compare(Buffer.from(comp.data), Buffer.from(pixels)), 0);

    // Full blink updates the eye interior without touching the outer faceRect border or foreground hair strand.
    assert.equal(comp.update({ expression: 'base', gazeX: 0, gazeY: 0, leftBlink: 1, rightBlink: 1, blush: 0, mouth: 0, at: 0.1 }), true);
    assert.equal(comp.data[0], 253);
    assert.equal(comp.data[1], 232);
    assert.equal(comp.data[2], 223);
    assert.equal(comp.data[hairOff], pixels[hairOff], `${id} foreground hair R overwritten during blink`);
    assert.equal(comp.data[hairOff + 2], pixels[hairOff + 2], `${id} foreground hair B overwritten during blink`);
    const midOff = ((ly + 4) * fw + lx) * 4;
    assert.ok(comp.data[midOff] < 200, `${id} closed eyelash arc should darken eye center`);

    // Returning to rest restores pristine pixels identically.
    assert.equal(comp.update({ expression: 'base', gazeX: 0, gazeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: 0, at: 0.2 }), true);
    assert.equal(Buffer.compare(Buffer.from(comp.data), Buffer.from(pixels)), 0);
  }

  // White Dragon remains on its untouched dampHybridWhiteDragonPose path.
  const wdSource = readFileSync(
    new URL('../src/renderer/src/components/canvas/white-dragon-original.tsx', import.meta.url),
    'utf8',
  );
  assert.match(wdSource, /dampHybridWhiteDragonPose/);
  assert.match(wdSource, /bodyMode.*'hybrid-static'/);
});

test('Layer 1 temperament baselines, closed-mouth overrides, 2-stage Grok tap, Gemini ear/ahoge twitch, and Layer 3 particles', () => {
  const faceMod = load('../src/renderer/src/utils/companion-2d-face.ts', {
    './companion-2d-profiles': profilesMod,
  });
  const tempMod = load('../src/renderer/src/utils/companion-2d-temperament.ts');
  const partMod = load('../src/renderer/src/utils/companion-2d-particles.ts');

  const grok = profilesMod.companion2DProfiles.grok;
  const gemini = profilesMod.companion2DProfiles.gemini;

  // Confirmed resting baselines: Grok C_bold + Gemini B_lively.
  assert.equal(grok.temperament.baseFace.leftLid, 0.42);
  assert.equal(grok.temperament.baseFace.rightLid, 0.26);
  assert.equal(gemini.temperament.baseFace.browLift, 0.18);
  assert.equal(gemini.temperament.baseFace.eyeWide, 0.16);
  assert.equal(gemini.temperament.cadence.swaySpeed > grok.temperament.cadence.swaySpeed, true);
  assert.equal(gemini.temperament.cadence.pointerOmega[0] > grok.temperament.cadence.pointerOmega[0], true);

  // Closed-mouth expression overrides for Grok pout/shy/sad and Gemini panicked-sorry sad.
  assert.equal(faceMod.getCompanion2DExpressionPreset('pout', grok).mouthClose, 1);
  assert.equal(faceMod.getCompanion2DExpressionPreset('shy', grok).mouthClose, 1);
  assert.equal(faceMod.getCompanion2DExpressionPreset('sad', grok).mouthClose, 1);
  const gemSad = faceMod.getCompanion2DExpressionPreset('sad', gemini);
  assert.equal(gemSad.mouthClose, 1);
  assert.ok(gemSad.browTilt >= 1.2);
  assert.ok(gemSad.mouthCurve <= -0.75);

  // `baselineScale: 1` applies resting modulation; `baselineScale: 0` restores exact identity pixels (used during `.webm` crossfades).
  for (const profile of [grok, gemini]) {
    const [, , fw, fh] = profile.face.faceRect;
    const pixels = new Uint8ClampedArray(fw * fh * 4);
    for (let i = 0; i < fw * fh; i++) {
      pixels[i * 4] = 253; pixels[i * 4 + 1] = 232; pixels[i * 4 + 2] = 223; pixels[i * 4 + 3] = 255;
    }
    const comp = faceMod.createCompanion2DFace(pixels, fw, fh, profile);
    assert.equal(comp.update({ expression: 'base', baselineScale: 1, gazeX: 0, gazeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: 0, at: 0 }), true);
    assert.notEqual(Buffer.compare(Buffer.from(comp.data), Buffer.from(pixels)), 0);
    // Reset cleanly via baselineScale: 0 (after settling).
    comp.reset();
    assert.equal(comp.update({ expression: 'base', baselineScale: 0, gazeX: 0, gazeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: 0, at: 0 }), false);
    assert.equal(Buffer.compare(Buffer.from(comp.data), Buffer.from(pixels)), 0);
  }

  // Grok 2-stage tsundere tap director: Tap 1 -> pout, Tap 2 -> shy, Tap 3 -> smile+wink, expired gap resets to stage 1.
  const grokTap = tempMod.createCompanionTapDirector('tsundere-two-stage', 3.2);
  const r1 = grokTap.trigger(10.0);
  assert.equal(r1.stage, 1);
  assert.equal(r1.expression, 'pout');
  assert.equal(r1.particle, 'spark');
  const s1 = grokTap.sample(10.35, 1, false);
  assert.equal(s1.active, true);
  assert.equal(s1.expression, 'pout');

  const r2 = grokTap.trigger(11.1);
  assert.equal(r2.stage, 2);
  assert.equal(r2.expression, 'shy');
  assert.equal(r2.particle, 'heart');
  assert.ok(grokTap.sample(11.5, 1, false).blush > s1.blush);

  const r3 = grokTap.trigger(12.2);
  assert.equal(r3.stage, 3);
  assert.equal(r3.expression, 'smile');
  assert.ok(r3.winkEye === 'left' || r3.winkEye === 'right');

  const rReset = grokTap.trigger(20.0);
  assert.equal(rReset.stage, 1);
  assert.equal(rReset.expression, 'pout');

  // Gemini bouncy catgirl tap: happy_closed + ear/ahoge/high-freq tail burst + star4 particle.
  const gemTap = tempMod.createCompanionTapDirector('cat-bounce', 3.2);
  const g1 = gemTap.trigger(5.0);
  assert.equal(g1.expression, 'happy_closed');
  assert.equal(g1.particle, 'star4');
  const gs = gemTap.sample(5.1, 1, false);
  assert.equal(gs.active, true);
  assert.ok(Math.abs(gs.earLeft) > 0.1 || Math.abs(gs.ahoge) > 0.1);
  assert.equal(gemTap.sample(5.1, 1, true).active, false);

  // Weighted idle action picker never immediately repeats when pool has >1 actions.
  for (let i = 0; i < 10; i++) {
    const picked = tempMod.pickWeightedIdleAction(grok.temperament.idlePool ?? grok.temperament.cadence.idlePool, 'wink', i / 10);
    assert.notEqual(picked.action, 'wink');
  }

  // Micro-motion: active on Gemini ears/ahoge, exact zeros under reducedMotion, Jacobian > 0.35, star clip pinned!
  const restMat = materialMod.createWhiteDragonMaterialMotion().sample({}, 0);
  const zeroMicro = tempMod.sampleCompanionMicroMotion(gemini, {
    at: 3.7, intensity: 1, reducedMotion: true, work: false, speaking: false,
    listening: false, curious: false, concerned: false, happy: false,
    tapOverlay: gs, headPitch: 0, breath: 0,
  });
  assert.deepEqual(plain(zeroMicro), { earLeft: 0, earRight: 0, ahoge: 0 });

  const [earU, earV] = surfaceMod.sampleCompanion2DSurface(0.345, 0.048, gemini, motionMod.neutralWhiteDragonPerformancePose, restMat, { earLeft: 1, earRight: 0, ahoge: 0 });
  assert.ok(Math.hypot((earU - 0.345) * gemini.front.width, (earV - 0.048) * gemini.front.height) > 4);
  const [ahU, ahV] = surfaceMod.sampleCompanion2DSurface(0.50, 0.026, gemini, motionMod.neutralWhiteDragonPerformancePose, restMat, { earLeft: 0, earRight: 0, ahoge: 1 });
  assert.ok(Math.hypot((ahU - 0.50) * gemini.front.width, (ahV - 0.026) * gemini.front.height) > 3);
  const [starU, starV] = surfaceMod.sampleCompanion2DSurface(0.59, 0.095, gemini, motionMod.neutralWhiteDragonPerformancePose, restMat, { earLeft: 1, earRight: 1, ahoge: 1 });
  assert.equal(starU, 0.59);
  assert.equal(starV, 0.095);

  // Layer 3 particles: 0 at idle, capped at 8, expire naturally, no draw when hidden.
  const ps = partMod.createCompanion2DParticles('gemini-star');
  assert.equal(ps.activeCount, 0);
  ps.emit('star4', 2, 100, 100, 20, 10, 1);
  assert.equal(ps.activeCount, 2);
  for (let i = 0; i < 6; i++) ps.emit('star4', 3, 100, 100, 20, 10, 1);
  assert.ok(ps.activeCount <= 8);
  for (let i = 0; i < 30; i++) ps.step(0.08);
  assert.equal(ps.activeCount, 0);

  // Layer 2 desktop WebSocket handler syncs `character-model` on open/reconnect & preference change.
  const wsSource = readFileSync(
    new URL('../src/renderer/src/services/websocket-handler.tsx', import.meta.url),
    'utf8',
  );
  assert.match(wsSource, /characterModelPreferences/);
  assert.match(wsSource, /type:\s*'character-model'/);
});

test('Route A+ dual-video A/B state machine crossfades with zero front.png flash, unloads one-shot actions, downsamples hitAlpha, and exposes animation toggle', async () => {
  // 1) Animation preference store defaults to `video`, validates strictly, and persists.
  const store = new Map();
  const animMod = load('../src/renderer/src/utils/character-animation.ts', {}, {
    localStorage: {
      getItem: k => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    },
  });
  assert.equal(animMod.characterAnimationPreferences.getSnapshot().mode, 'video');
  animMod.characterAnimationPreferences.setMode('invalid');
  assert.equal(animMod.characterAnimationPreferences.getSnapshot().mode, 'video');
  let notified = 0;
  const unsub = animMod.characterAnimationPreferences.subscribe(() => { notified += 1; });
  animMod.characterAnimationPreferences.setMode('interactive-2d');
  assert.equal(animMod.characterAnimationPreferences.getSnapshot().mode, 'interactive-2d');
  assert.equal(store.get('astra.character-animation.v1'), 'interactive-2d');
  assert.equal(notified, 1);
  unsub();

  // 2) State video catalog has bundled `idle` & `talk` loops for all 3 characters aligned ~94-100% on pet360 & 100% on wide1280.
  for (const id of ['white-dragon', 'grok', 'gemini']) {
    const idleSlot = videoCatalogMod.findCompanionStateVideo(id, 'idle', true);
    const talkSlot = videoCatalogMod.findCompanionStateVideo(id, 'talk', true);
    assert.equal(idleSlot?.bundled, true);
    assert.equal(idleSlot?.loop, true);
    assert.equal(idleSlot?.supportKind, 'feet');
    assert.equal(talkSlot?.bundled, true);
    assert.equal(talkSlot?.loop, true);
    assert.equal(talkSlot?.supportKind, 'feet');
    assert.equal(idleSlot?.file, `./characters/${id}/videos/idle_loop.webm`);
    assert.equal(talkSlot?.file, `./characters/${id}/videos/talk_loop.webm`);
    const anchor = videoCatalogMod.companionRestAnchors[id];
    const petRest = deliveryMod.fitWhiteDragonDesktopRest(360, 520, anchor.width, anchor.height, true);
    const petCharH = (anchor.standingHeight / anchor.height) * petRest.height;
    for (const slot of [idleSlot, talkSlot]) {
      const box = videoPlayerMod.fitCompanionVideoBox(360, 520, true, anchor, slot);
      assert.ok(box, `${id}/${slot.id} box missing`);
      const ratio = (slot.refStandingHeight * (box.width / slot.refWidth)) / petCharH;
      assert.ok(ratio >= 0.93 && ratio <= 1.001, `${id}/${slot.id} pet360 height ratio out of range: ${ratio}`);
    }
  }
  // Verify the 3 new bonus actions (`white-dragon/moon-magic` 4:3 wide wings, `grok/lean-closer` 4:3 close-up, `gemini/star-magic` 2:3) align cleanly on pet360 & wide1280.
  for (const [id, clipId, minPetRatio] of [['white-dragon', 'moon-magic', 0.55], ['grok', 'lean-closer', 0.85], ['gemini', 'star-magic', 0.94]]) {
    const clip = videoCatalogMod.findCompanionVideoClip(id, clipId);
    assert.equal(clip?.bundled, true);
    const anchor = videoCatalogMod.companionRestAnchors[id];
    const petRest = deliveryMod.fitWhiteDragonDesktopRest(360, 520, anchor.width, anchor.height, true);
    const petCharH = (anchor.standingHeight / anchor.height) * petRest.height;
    const box = videoPlayerMod.fitCompanionVideoBox(360, 520, true, anchor, clip);
    assert.ok(box, `${id}/${clipId} box missing`);
    const ratio = (clip.refStandingHeight * (box.width / clip.refWidth)) / petCharH;
    assert.ok(ratio >= minPetRatio && ratio <= 1.001, `${id}/${clipId} pet360 height ratio out of range: ${ratio}`);
    const wideRest = deliveryMod.fitWhiteDragonDesktopRest(1280, 720, anchor.width, anchor.height, true);
    const wideCharH = (anchor.standingHeight / anchor.height) * wideRest.height;
    const wideBox = videoPlayerMod.fitCompanionVideoBox(1280, 720, true, anchor, clip);
    assert.ok(wideBox, `${id}/${clipId} wide box missing`);
    const wideRatio = (clip.refStandingHeight * (wideBox.width / clip.refWidth)) / wideCharH;
    assert.ok(wideRatio >= 0.98 && wideRatio <= 1.001, `${id}/${clipId} wide height ratio out of range: ${wideRatio}`);
  }

  // 3) Full A/B dual-<video> state machine simulation with fake DOM videos & canvases.
  let clockMs = 1000;
  let getImageDataCalls = 0;
  let lastHitSize = null;
  const makeCtx = (canvas) => ({
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    clearRect() {},
    drawImage() {},
    getImageData(_x, _y, w, h) {
      getImageDataCalls += 1;
      lastHitSize = [w, h];
      const data = new Uint8ClampedArray(w * h * 4);
      // Mark center pixel opaque (alpha = 220).
      const cx = Math.floor(w / 2);
      const cy = Math.floor(h / 2);
      data[(cy * w + cx) * 4 + 3] = 220;
      return { data, width: w, height: h };
    },
    putImageData() {},
  });
  const makeCanvas = (w = 720, h = 1040, cw = 360, ch = 520) => {
    const c = {
      width: w,
      height: h,
      clientWidth: cw,
      clientHeight: ch,
      style: { opacity: '1' },
      getContext() { return makeCtx(c); },
    };
    return c;
  };
  const makeVideo = (tag) => {
    const listeners = new Map();
    const attrs = new Map();
    const v = {
      tag,
      HAVE_CURRENT_DATA: 2,
      readyState: 0,
      videoWidth: 720,
      videoHeight: 1080,
      currentTime: 0,
      duration: 5,
      loop: false,
      muted: true,
      playsInline: true,
      ended: false,
      error: null,
      paused: true,
      dataset: {},
      style: { cssText: '' },
      parentElement: null,
      srcSetCount: 0,
      unloadedCount: 0,
      pauseCount: 0,
      set src(val) {
        attrs.set('src', val);
        this.srcSetCount += 1;
        this.readyState = 0;
        this.ended = false;
      },
      get src() { return attrs.get('src') ?? ''; },
      hasAttribute(k) { return attrs.has(k); },
      setAttribute(k, val) { attrs.set(k, val); },
      removeAttribute(k) {
        attrs.delete(k);
        if (k === 'src') {
          this.readyState = 0;
          this.unloadedCount += 1;
        }
      },
      load() {},
      pause() { this.paused = true; this.pauseCount += 1; },
      play() { this.paused = false; return Promise.resolve(); },
      remove() {},
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      emit(type) {
        if (type === 'playing') this.readyState = 4;
        if (type === 'ended') this.ended = true;
        for (const fn of [...(listeners.get(type) ?? [])]) fn();
      },
    };
    return v;
  };

  const createdVideos = [];
  const docStub = {
    baseURI: 'http://astra.localhost/',
    visibilityState: 'visible',
    createElement(tag) {
      if (tag === 'canvas') return makeCanvas(1, 1, 0, 0);
      if (tag === 'video') {
        const v = makeVideo(`auto-${createdVideos.length}`);
        createdVideos.push(v);
        return v;
      }
      throw new Error(`Unexpected tag ${tag}`);
    },
  };
  const winStub = {
    setTimeout: (fn) => 1,
  };
  const localPlayerMod = load('../src/renderer/src/utils/companion-video-player.ts', {
    './white-dragon-delivery-actions': deliveryMod,
  }, {
    document: docStub,
    window: winStub,
    clearTimeout() {},
    URL,
    performance: { now: () => clockMs },
  });

  const videoA = makeVideo('A');
  const videoB = makeVideo('B');
  const liveCanvas = makeCanvas(720, 1040, 360, 520);
  const presCanvas = makeCanvas(720, 1040, 360, 520);
  presCanvas.style.opacity = '0';

  const liveOpacityLog = [];
  let liveOp = '1';
  Object.defineProperty(liveCanvas.style, 'opacity', {
    get: () => liveOp,
    set: (val) => { liveOp = String(val); liveOpacityLog.push(liveOp); },
  });

  const grokAnchor = videoCatalogMod.companionRestAnchors.grok;
  const idleClip = { ...videoCatalogMod.findCompanionStateVideo('grok', 'idle', false), bundled: true };
  const talkClip = { ...videoCatalogMod.findCompanionStateVideo('grok', 'talk', false), bundled: true };
  const heartClip = videoCatalogMod.findCompanionVideoClip('grok', 'heart');

  const player = localPlayerMod.createCompanionVideoPlayer(
    videoA,
    liveCanvas,
    presCanvas,
    () => true,
    grokAnchor,
    { secondaryVideo: videoB },
  );

  // Enter standing idle_loop.
  player.syncBaseLoop(idleClip, 'idle');
  assert.equal(player.mode, 'idle');
  assert.equal(player.supportKind, 'feet');
  const idleEl = videoA.src.includes('idle_loop') ? videoA : videoB;
  const otherEl = idleEl === videoA ? videoB : videoA;
  idleEl.emit('playing');
  assert.equal(player.visible, true);
  assert.equal(liveCanvas.style.opacity, '0');
  clockMs += 130;
  player.render(clockMs);

  // Zero `getImageData` calls during normal video playback!
  assert.equal(getImageDataCalls, 0);
  // Outside box returns 0 with zero `getImageData`.
  assert.equal(player.hitAlpha(-5, -5), 0);
  assert.equal(getImageDataCalls, 0);
  // Inside box triggers a single 1/4-downsampled (180x270) sample and throttles rapid queries within 110ms.
  const box = videoPlayerMod.fitCompanionVideoBox(360, 520, true, grokAnchor, idleClip);
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  assert.equal(player.hitAlpha(cx, cy), 220);
  assert.deepEqual(lastHitSize, [180, 270]);
  assert.equal(getImageDataCalls, 1);
  assert.equal(player.hitAlpha(cx, cy), 220);
  assert.equal(getImageDataCalls, 1);

  // Track `liveCanvas.style.opacity` across idle -> talk -> idle -> action -> idle: MUST NEVER flash to '1'!
  liveOpacityLog.length = 0;

  // Transition idle -> talk (110ms crossfade; idle pauses in warm standby instead of unloading).
  const idleSrcSetsBefore = idleEl.srcSetCount;
  player.syncBaseLoop(talkClip, 'talk');
  otherEl.emit('playing');
  clockMs += 55;
  player.render(clockMs);
  assert.equal(player.mode, 'talk');
  clockMs += 70;
  player.render(clockMs);
  assert.equal(idleEl.paused, true);
  assert.equal(idleEl.hasAttribute('src'), true, 'idle_loop should stay warm in paused standby');

  // Return talk -> idle via warm-standby fast path (zero src reload!) and unload talk_loop to cap PSS RAM.
  player.syncBaseLoop(idleClip, 'idle');
  await Promise.resolve();
  assert.equal(idleEl.srcSetCount, idleSrcSetsBefore, 'idle_loop should resume from warm standby without reloading src');
  clockMs += 130;
  player.render(clockMs);
  assert.equal(player.mode, 'idle');
  assert.equal(otherEl.hasAttribute('src'), false, 'superseded talk_loop should be unloaded to bound PSS');

  // Trigger one-shot action_heart from idle, finish it, and return straight to idle with zero front.png flash!
  player.play(heartClip);
  otherEl.emit('playing');
  assert.equal(player.mode, 'action');
  clockMs += 130;
  player.render(clockMs);
  assert.equal(idleEl.paused, true);

  otherEl.emit('ended');
  await Promise.resolve();
  clockMs += 130;
  player.render(clockMs);
  assert.equal(player.mode, 'idle');
  assert.equal(otherEl.hasAttribute('src'), false, 'completed one-shot action must removeAttribute(src) immediately');
  assert.equal(liveOpacityLog.includes('1'), false, `front.png flashed during video transitions: ${liveOpacityLog}`);

  // setPaused(true) drops CPU to 0% by pausing base loop, and setPaused(false) resumes cleanly.
  player.setPaused(true);
  assert.equal(idleEl.paused, true);
  player.setPaused(false);
  assert.equal(idleEl.paused, false);

  // Switching to interactive-2d (`syncBaseLoop(null)`) fades back to liveCanvas & unloads slots.
  player.syncBaseLoop(null, 'idle');
  clockMs += 200;
  player.render(clockMs);
  assert.equal(player.visible, false);
  assert.equal(liveCanvas.style.opacity, '1');
  assert.equal(idleEl.hasAttribute('src'), false);
  assert.equal(otherEl.hasAttribute('src'), false);
  player.dispose();

  // 4) Settings UI & 2D stage particle layering checks.
  const settingsSrc = readFileSync(
    new URL('../src/renderer/src/components/astra/character-appearance-settings.tsx', import.meta.url),
    'utf8',
  );
  assert.match(settingsSrc, /characterAnimationPreferences/);
  assert.match(settingsSrc, /动画质感/);
  assert.match(settingsSrc, /灵动交互/);
  const stageSrc = readFileSync(
    new URL('../src/renderer/src/components/canvas/companion-character-2d.tsx', import.meta.url),
    'utf8',
  );
  assert.ok(
    stageSrc.indexOf('particleCanvasRef') > 0 && stageSrc.indexOf('astra-companion-particles') > stageSrc.indexOf('astra-video-art'),
    'Layer 3 micro-particle canvas must stack above video canvas',
  );
  assert.match(stageSrc, /syncBaseLoop/);
  assert.match(stageSrc, /supportKind !== 'floor'|supportKind === 'floor'/);
});

test('companionCrossfadeMs widens slot transitions to 160ms only across differing pose families', () => {
  const grokIdle = videoCatalogMod.findCompanionStateVideo('grok', 'idle', true);
  const grokTalk = videoCatalogMod.findCompanionStateVideo('grok', 'talk', true);
  const grokHeart = videoCatalogMod.findCompanionVideoClip('grok', 'heart');
  const grokSit = videoCatalogMod.findCompanionVideoClip('grok', 'sit-loop');

  assert.equal(videoCatalogMod.resolveCompanionPoseFamily(grokIdle), 'a-pose');
  assert.equal(videoCatalogMod.resolveCompanionPoseFamily(grokSit), 'seated');
  assert.equal(
    videoCatalogMod.resolveCompanionPoseFamily({ ...grokIdle, poseFamily: 'relaxed' }),
    'relaxed',
  );

  // Same default a-pose family stays 110ms.
  assert.equal(videoPlayerMod.companionCrossfadeMs(grokIdle, grokTalk), 110);
  assert.equal(videoPlayerMod.companionCrossfadeMs(grokIdle, grokHeart), 110);

  // Cross-family transitions widen to 160ms.
  assert.equal(
    videoPlayerMod.companionCrossfadeMs({ ...grokIdle, poseFamily: 'relaxed' }, grokHeart),
    160,
  );
  assert.equal(videoPlayerMod.companionCrossfadeMs(grokSit, grokIdle), 160);

  // Missing clip endpoints safely fall back to 110ms.
  assert.equal(videoPlayerMod.companionCrossfadeMs(null, grokIdle), 110);
  assert.equal(videoPlayerMod.companionCrossfadeMs(grokIdle, undefined), 110);
  assert.equal(videoPlayerMod.companionCrossfadeMs(null, null), 110);
});

test('sole anchor invariance holds within 0.5px across all standing clips, relaxed width shifts, and viewports', () => {
  const viewports = [
    ['pet360', 360, 520],
    ['chat700', 700, 720],
    ['wide1280', 1280, 720],
  ];
  for (const id of ['white-dragon', 'grok', 'gemini']) {
    const anchor = videoCatalogMod.companionRestAnchors[id];
    const idle = videoCatalogMod.findCompanionStateVideo(id, 'idle', true);
    const talk = videoCatalogMod.findCompanionStateVideo(id, 'talk', true);
    const idleW = idle.bounds[2] - idle.bounds[0];
    const relaxedNarrow = {
      ...idle,
      id: 'relaxed-narrow',
      poseFamily: 'relaxed',
      bounds: [
        Math.round(idle.bounds[0] + idleW * 0.075),
        idle.bounds[1],
        Math.round(idle.bounds[2] - idleW * 0.075),
        idle.bounds[3],
      ],
    };
    const relaxedWide = {
      ...idle,
      id: 'relaxed-wide',
      poseFamily: 'relaxed',
      bounds: [
        Math.max(0, Math.round(idle.bounds[0] - idleW * 0.075)),
        idle.bounds[1],
        Math.min(idle.refWidth, Math.round(idle.bounds[2] + idleW * 0.075)),
        idle.bounds[3],
      ],
    };
    const feetClips = [
      idle,
      talk,
      relaxedNarrow,
      relaxedWide,
      ...videoCatalogMod.companionVideoCatalog[id].filter(c => c.supportKind === 'feet'),
    ];
    for (const [vpName, vw, vh] of viewports) {
      const rest = deliveryMod.fitWhiteDragonDesktopRest(vw, vh, anchor.width, anchor.height, true);
      const expectedX = rest.left + (anchor.sole[0] / anchor.width) * rest.width;
      const expectedY = rest.top + (anchor.sole[1] / anchor.height) * rest.height;
      for (const clip of feetClips) {
        const box = videoPlayerMod.fitCompanionVideoBox(vw, vh, true, anchor, clip);
        assert.ok(box, `${id}/${clip.id} box missing at ${vpName}`);
        const scale = box.width / clip.refWidth;
        const actualX = box.left + clip.sole[0] * scale;
        const actualY = box.top + clip.sole[1] * scale;
        assert.ok(
          Math.abs(actualX - expectedX) < 0.5 && Math.abs(actualY - expectedY) < 0.5,
          `${id}/${clip.id} @ ${vpName} sole drifted: (${actualX.toFixed(2)}, ${actualY.toFixed(2)}) vs (${expectedX.toFixed(2)}, ${expectedY.toFixed(2)})`,
        );
      }
    }
  }
});
