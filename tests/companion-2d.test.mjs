import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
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

test('universal video catalog exposes clips for all 3 models, verifies bundled White Dragon .webm files, and filters emotions', () => {
  const publicDir = new URL('../src/renderer/public/', import.meta.url);
  assert.equal(videoCatalogMod.companionVideoCatalog['white-dragon'].length, 9);
  assert.equal(videoCatalogMod.companionVideoCatalog.grok.length, 6);
  assert.equal(videoCatalogMod.companionVideoCatalog.gemini.length, 6);

  const bundled = videoCatalogMod.companionVideoCatalog['white-dragon'].filter(clip => clip.bundled);
  assert.deepEqual(plain(bundled.map(clip => clip.id)), ['heart', 'bow', 'dance', 'wings', 'point', 'curious']);
  for (const clip of bundled) {
    const assetRel = (clip.fallbackFile ?? clip.file).replace(/^\.\//, '');
    assert.ok(statSync(new URL(assetRel, publicDir)).size > 100_000, `bundled video missing: ${assetRel}`);
  }

  assert.equal(videoCatalogMod.findCompanionVideoClip('grok', 'heart')?.file, './characters/grok/videos/action_heart.webm');
  assert.equal(videoCatalogMod.findEmotionVideoClip('white-dragon', 'happy', true)?.id, 'heart');
  assert.equal(videoCatalogMod.findEmotionVideoClip('white-dragon', 'proud', true)?.id, 'dance');
  assert.equal(videoCatalogMod.findEmotionVideoClip('white-dragon', 'curious', true)?.id, 'curious');
  // Unbundled slots stay silent for auto-triggers until the clip is placed & marked bundled.
  assert.equal(videoCatalogMod.findEmotionVideoClip('white-dragon', 'shy', true), undefined);
  assert.equal(videoCatalogMod.findEmotionVideoClip('white-dragon', 'shy', false)?.id, 'shy');
  assert.equal(videoCatalogMod.findEmotionVideoClip('grok', 'happy', true), undefined);
  assert.equal(videoCatalogMod.findEmotionVideoClip('grok', 'happy', false)?.id, 'heart');
  assert.equal(videoCatalogMod.findEmotionVideoClip('gemini', 'shy', false)?.id, 'shy');
});

test('fitCompanionVideoBox anchors mixed 2:3, 9:16 standing, 9:16 bow, and 4:3 seated clips accurately', () => {
  const viewW = 360;
  const viewH = 520;

  // 1) Legacy 2:3 White Dragon clip pins exact shoe sole onto rest sole without shifting or resizing.
  const wdAnchor = videoCatalogMod.companionRestAnchors['white-dragon'];
  const wdRest = deliveryMod.fitWhiteDragonDesktopRest(viewW, viewH, wdAnchor.width, wdAnchor.height, true);
  const wdAnchorX = wdRest.left + (wdAnchor.sole[0] / wdAnchor.width) * wdRest.width;
  const wdAnchorY = wdRest.top + (wdAnchor.sole[1] / wdAnchor.height) * wdRest.height;
  const wdHeart = videoCatalogMod.findCompanionVideoClip('white-dragon', 'heart');
  const legacyBox = videoPlayerMod.fitCompanionVideoBox(viewW, viewH, true, wdAnchor, {
    ...wdHeart.fallbackGeometry,
    supportKind: 'feet',
  });
  assert.ok(legacyBox);
  const legacyScale = legacyBox.width / wdHeart.fallbackGeometry.refWidth;
  assert.ok(Math.abs((legacyBox.left + wdHeart.fallbackGeometry.sole[0] * legacyScale) - wdAnchorX) < 1e-6);
  assert.ok(Math.abs((legacyBox.top + wdHeart.fallbackGeometry.sole[1] * legacyScale) - wdAnchorY) < 1e-6);
  assert.ok(Math.abs((legacyBox.width / legacyBox.height) - (2 / 3)) < 1e-6);

  // 2) 9:16 Grok standing plate aligns full visible standing height (NOT shrunk by transparent sky/floor padding).
  const grokAnchor = videoCatalogMod.companionRestAnchors.grok;
  const grokRest = deliveryMod.fitWhiteDragonDesktopRest(viewW, viewH, grokAnchor.width, grokAnchor.height, true);
  const grokRestCharH = (grokAnchor.standingHeight / grokAnchor.height) * grokRest.height;
  const grokAnchorX = grokRest.left + (grokAnchor.sole[0] / grokAnchor.width) * grokRest.width;
  const grokAnchorY = grokRest.top + (grokAnchor.sole[1] / grokAnchor.height) * grokRest.height;
  const grokHeart = videoCatalogMod.findCompanionVideoClip('grok', 'heart');
  const standBox = videoPlayerMod.fitCompanionVideoBox(viewW, viewH, true, grokAnchor, grokHeart);
  assert.ok(standBox);
  const standScale = standBox.width / 1080;
  assert.ok(Math.abs((standBox.left + grokHeart.sole[0] * standScale) - grokAnchorX) < 1e-6);
  assert.ok(Math.abs((standBox.top + grokHeart.sole[1] * standScale) - grokAnchorY) < 1e-6);
  const renderedStandH = (grokHeart.bounds[3] - grokHeart.bounds[1]) * standScale;
  assert.ok(Math.abs(renderedStandH - grokRestCharH) < 1.5, `9:16 standing shrunk: ${renderedStandH} vs ${grokRestCharH}`);
  // The full 1080x1920 container naturally overflows viewport vertically because of transparent margins above/below.
  assert.ok(standBox.height > viewH * 1.05);

  // 3) 9:16 Grok bow clip uses refStandingHeight=1240 so bowing never zooms up +3%.
  const grokBow = videoCatalogMod.findCompanionVideoClip('grok', 'bow');
  const bowBox = videoPlayerMod.fitCompanionVideoBox(viewW, viewH, true, grokAnchor, grokBow);
  assert.ok(bowBox);
  const bowScale = bowBox.width / 1080;
  assert.ok(Math.abs(bowScale - standScale) < 1e-3, `Bow zoomed unexpectedly: ${bowScale} vs ${standScale}`);

  // 4) 4:3 Gemini seated floor loop preserves 4:3 aspect ratio, rests on floor line, and stays inside viewport width.
  const gemAnchor = videoCatalogMod.companionRestAnchors.gemini;
  const gemRest = deliveryMod.fitWhiteDragonDesktopRest(viewW, viewH, gemAnchor.width, gemAnchor.height, true);
  const gemFloorY = gemRest.top + (gemAnchor.sole[1] / gemAnchor.height) * gemRest.height;
  const gemSit = videoCatalogMod.findCompanionVideoClip('gemini', 'sit-loop');
  const sitBox = videoPlayerMod.fitCompanionVideoBox(viewW, viewH, true, gemAnchor, gemSit);
  assert.ok(sitBox);
  assert.ok(Math.abs((sitBox.width / sitBox.height) - (4 / 3)) < 1e-6);
  const sitScale = sitBox.width / 1440;
  assert.ok(Math.abs((sitBox.top + gemSit.sole[1] * sitScale) - gemFloorY) < 1e-6);
  assert.ok(sitBox.left + gemSit.bounds[0] * sitScale >= 3.5);
  assert.ok(sitBox.left + gemSit.bounds[2] * sitScale <= viewW - 3.5);
});

test('companion-2d-renderer defaults to Scheme 1 hybridStaticBody mode', () => {
  const source = readFileSync(
    new URL('../src/renderer/src/utils/companion-2d-renderer.ts', import.meta.url),
    'utf8',
  );
  assert.match(source, /const hybridStaticBody = options\.hybridStaticBody \?\? true;/);
  assert.match(source, /warpBackend\s*=\s*.*'hybrid-static'/);
  const wdSource = readFileSync(
    new URL('../src/renderer/src/components/canvas/white-dragon-original.tsx', import.meta.url),
    'utf8',
  );
  assert.match(wdSource, /dampHybridWhiteDragonPose/);
  assert.match(wdSource, /bodyMode.*'hybrid-static'/);
});
