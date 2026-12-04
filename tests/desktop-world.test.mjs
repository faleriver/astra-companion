import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/main/desktop-world.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports, require: () => ({ execFile() { throw Error('No native probe in unit tests'); } }),
  process, Buffer, Uint8Array, setInterval, clearInterval });
const { createDesktopWorld, validateDesktopHitMap, hitTestDesktopMap, filterDesktopSurfaces,
  desktopWindowLedges, desktopWindowOcclusions, probeX11DesktopWindows, supportsGlobalPointerPolling } = exports;
const plain = value => JSON.parse(JSON.stringify(value));
const rect = (x, y, width, height) => ({ x, y, width, height });
const hitMap = (sequence = 1) => ({ sequence, viewport: { width: 360, height: 520 },
  mask: { width: 3, height: 2, data: [0, 255, 0, 0, 0, 0], bounds: rect(30, 40, 300, 400) },
  rects: [rect(100, 470, 150, 40)] });
function fixture(extra = {}) {
  let now = 100, point = { x: 110, y: 220 }, bounds = rect(100, 200, 360, 520), dead = false;
  const ignore = [];
  const window = { isDestroyed: () => dead, getBounds: () => bounds, getContentBounds: () => bounds,
    getNativeWindowHandle: () => { const buffer = Buffer.alloc(4); buffer.writeUInt32LE(42); return buffer; },
    setIgnoreMouseEvents: (...args) => ignore.push(args) };
  const screen = { getCursorScreenPoint: () => point, getAllDisplays: () => [{ scaleFactor: 1 }],
    getDisplayMatching: () => ({ workArea: rect(0, 0, 1920, 1080) }) };
  const world = createDesktopWorld({ window, screen, now: () => now, autoStart: false,
    platform: 'linux', env: { DISPLAY: ':0', XDG_SESSION_TYPE: 'x11' }, ...extra });
  return { world, ignore, point: next => { point = next; }, time: next => { now = next; },
    bounds: next => { bounds = next; }, kill: () => { dead = true; }, screen };
}
const surface = (id, stack, bounds = rect(50, 300, 600, 400), extra = {}) => ({ id, stack, ...bounds,
  mapped: true, minimized: false, fullscreen: false, kind: 'normal', ...extra });

test('low-resolution alpha maps use client coordinates and leave transparent gaps pass-through', () => {
  const map = validateDesktopHitMap(hitMap());
  assert.equal(hitTestDesktopMap(map, { x: 180, y: 90 }), true);
  assert.equal(hitTestDesktopMap(map, { x: 80, y: 90 }), false);
  assert.equal(hitTestDesktopMap(map, { x: 180, y: 350 }), false);
  assert.equal(hitTestDesktopMap(map, { x: 330, y: 90 }), false, 'right edge is exclusive');
  assert.equal(hitTestDesktopMap(map, { x: 150, y: 490 }), true, 'toolbar remains interactive outside the body');
  const payload = hitMap(); const copy = validateDesktopHitMap(payload);
  payload.mask.data[1] = 0;
  assert.equal(hitTestDesktopMap(copy, { x: 180, y: 90 }), true, 'caller cannot mutate a retained map');
});

test('main global pointer polling restores body/control input after Linux forwarding stops', () => {
  const h = fixture(); h.world.updateHitMap(hitMap());
  assert.equal(h.world.snapshot().clickThrough, true);
  h.point({ x: 280, y: 290 }); h.world.poll();
  assert.equal(h.world.snapshot().clickThrough, false);
  h.point({ x: 180, y: 290 }); h.world.poll();
  assert.equal(h.world.snapshot().clickThrough, true);
  h.point({ x: 250, y: 690 }); h.world.poll();
  assert.equal(h.world.snapshot().clickThrough, false);
  assert.ok(h.ignore.every(([, options]) => options.forward === true));
});

test('chat panel rects, main menus and drag leases keep input until they close', () => {
  const h = fixture(); const map = hitMap(); map.rects.push(rect(0, 0, 120, 520));
  h.world.updateHitMap(map); assert.equal(h.world.snapshot().clickThrough, false);
  h.point({ x: 450, y: 450 }); h.world.poll(); assert.equal(h.world.snapshot().clickThrough, true);
  h.world.holdInput('menu', true); assert.equal(h.world.snapshot().clickThrough, false);
  h.world.holdInput('menu', false); assert.equal(h.world.snapshot().clickThrough, true);
  h.world.updateHitMap({ ...map, sequence: 2, dragging: true });
  h.point({ x: -50, y: -50 }); h.world.poll(); assert.equal(h.world.snapshot().clickThrough, false);
  h.time(2700); h.world.poll(); assert.equal(h.world.snapshot().clickThrough, true, 'abandoned renderer drag expires');
});

test('invalid, duplicate, stale and resized hit maps cannot strand input or reuse old geometry', () => {
  const h = fixture(); h.world.updateHitMap(hitMap());
  assert.equal(h.world.updateHitMap(hitMap(0)), false);
  assert.equal(h.world.updateHitMap({ ...hitMap(2), viewport: { width: Infinity, height: 520 } }), false);
  assert.equal(h.world.updateHitMap({ ...hitMap(2), mask: { ...hitMap().mask, data: [256] } }), false);
  assert.equal(h.world.snapshot().hitMapSequence, 1);
  h.time(3200); h.world.poll(); assert.equal(h.world.snapshot().clickThrough, false, 'stale body falls back to interactive');
  h.time(3300); h.world.updateHitMap(hitMap(2));
  h.bounds(rect(100, 200, 700, 520)); h.world.poll(); assert.equal(h.world.snapshot().clickThrough, false);
  h.world.resetHitMap(); assert.equal(h.world.updateHitMap(hitMap(0)), true, 'renderer navigation permits a fresh sequence');
  h.world.setEnabled(false); h.point({ x: -900, y: -900 }); h.world.poll();
  assert.equal(h.world.snapshot().clickThrough, false, 'normal window mode keeps native input');
});

test('a lost main lock expires and disposing always restores ordinary mouse handling', () => {
  const h = fixture(); h.world.updateHitMap(hitMap()); h.world.holdInput('drag', true, 1000);
  h.time(1200); h.world.poll(); assert.equal(h.world.snapshot().clickThrough, true);
  h.world.dispose(); assert.equal(h.ignore.at(-1)[0], false);
  assert.equal(h.world.updateHitMap(hitMap(3)), false);
});

test('surface filtering excludes own XID aliases, docks, inactive desktops and minimized windows', () => {
  const result = filterDesktopSurfaces([surface('0x2a', 3), surface('80', 8), surface('70', 7), surface('70', 1),
    surface('71', 4, undefined, { kind: 'dock' }), surface('72', 5, undefined, { minimized: true }),
    surface('73', 6, undefined, { onCurrentDesktop: false }), surface('74', 9, rect(0, 0, -1, 300))], ['42']);
  assert.deepEqual(plain(result.map(window => [window.id, window.stack])), [['70', 7], ['80', 8]]);
});

test('window ledges respect front-to-back geometry, work-area bounds and fullscreen covers', () => {
  const area = rect(0, 0, 1000, 800);
  const back = surface('1', 1, rect(-100, 300, 900, 400));
  const front = surface('2', 2, rect(200, 200, 300, 300));
  const ledges = desktopWindowLedges([back, front], area);
  assert.deepEqual(plain(ledges.filter(edge => edge.windowId === '1').map(edge => [edge.x, edge.width])), [[0, 200], [500, 300]]);
  const fullscreen = surface('3', 3, rect(0, 0, 1000, 800), { fullscreen: true });
  assert.equal(desktopWindowLedges([back, front, fullscreen], area).length, 0);
});

test('occlusion hints never fully hide the character or its head under fullscreen or combined windows', () => {
  const character = rect(100, 100, 200, 500);
  const full = surface('1', 1, rect(0, 0, 1000, 800), { fullscreen: true });
  assert.equal(desktopWindowOcclusions(character, [full]).length, 0);
  assert.equal(desktopWindowOcclusions(character, [surface('2', 2, rect(80, 80, 300, 700))]).length, 0);
  const parts = desktopWindowOcclusions(character, [surface('3', 3, rect(0, 100, 220, 700)), surface('4', 4, rect(220, 100, 300, 700))]);
  assert.ok(parts.length > 0 && parts.every(part => part.y >= 200));
  assert.equal(desktopWindowOcclusions(character, [surface('5', 1, rect(100, 400, 200, 300))], 2).length, 0);
});

test('native probes convert physical pixels into DIP and expose only actual capability', async () => {
  const probeWindows = async () => ({ available: true, backend: 'xwayland', coverage: 'xwayland-only',
    reason: 'NATIVE_WAYLAND_WINDOWS_NOT_EXPOSED', windows: [surface('42', 1), surface('99', 2, rect(200, 600, 800, 400))] });
  const h = fixture({ probeWindows, nativeToDipRect: r => ({ x: r.x / 2, y: r.y / 2, width: r.width / 2, height: r.height / 2 }) });
  await h.world.refreshSurfaces(); const state = h.world.snapshot();
  assert.equal(state.capabilities.coverage, 'xwayland-only');
  assert.equal(state.surfaces.length, 1);
  assert.deepEqual(plain(state.surfaces[0].bounds), rect(100, 300, 400, 200));
  assert.deepEqual(plain(state.petBounds), rect(100, 200, 360, 520));
  h.time(7000); assert.equal(h.world.snapshot().surfaces.length, 0, 'old window geometry cannot remain actionable');
  const unmapped = fixture({ probeWindows }); unmapped.screen.getAllDisplays = () => [{ scaleFactor: 2 }];
  await unmapped.world.refreshSurfaces();
  assert.equal(unmapped.world.snapshot().capabilities.reason, 'NATIVE_TO_DIP_MAPPING_UNAVAILABLE');
  const failed = fixture({ probeWindows, nativeToDipRect: () => { throw Error('unsupported on backend'); } });
  await failed.world.refreshSurfaces();
  assert.equal(failed.world.snapshot().capabilities.available, false);
  assert.equal(failed.world.snapshot().capabilities.reason, 'NATIVE_TO_DIP_MAPPING_FAILED');
});

test('native Wayland without DISPLAY is explicitly unavailable and does not spawn a probe', async () => {
  const result = await probeX11DesktopWindows('/unused.py', 'linux', { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' });
  assert.equal(result.available, false); assert.equal(result.coverage, 'none');
  assert.equal(result.reason, 'WAYLAND_WINDOW_GEOMETRY_UNAVAILABLE');
});

test('Wayland and XWayland disable click-through polling so closing chat never strands input', () => {
  assert.equal(supportsGlobalPointerPolling('linux', { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }), false);
  assert.equal(supportsGlobalPointerPolling('linux', { WAYLAND_DISPLAY: 'wayland-0' }), false);
  assert.equal(supportsGlobalPointerPolling('linux', { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' }), true);
  assert.equal(supportsGlobalPointerPolling('linux', {}), false);
  assert.equal(supportsGlobalPointerPolling('win32', {}), true);
  const h = fixture({ platform: 'linux', env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' } });
  // Simulate clicking the chat close button: cursor remains outside the collapsed pet window.
  h.point({ x: 40, y: 240 });
  h.world.updateHitMap(hitMap());
  h.world.poll();
  assert.equal(h.world.snapshot().passThrough, false);
  assert.equal(h.world.snapshot().clickThrough, false);
  assert.equal(h.world.snapshot().inputReason, 'pointer-untracked');
  // Even hovering a transparent pixel inside bounds must keep ordinary mouse input.
  h.point({ x: 110, y: 220 });
  h.world.poll();
  assert.equal(h.world.snapshot().clickThrough, false);
  assert.ok(h.ignore.every(([ignored]) => ignored === false), 'must never enable click-through without global pointer');
});
