import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name];
  }, console, ...globals });
  return exports;
}

const react = {
  useRef: (value) => ({ current: value }), useCallback: (fn) => fn,
  useEffect() {}, useState: (value) => [value, () => {}],
};

function interaction(mode = 'pet', appearance) {
  const moved = [], opened = [], taps = [], matrixWrites = [], reactions = [], gaze = [];
  let hit = true, visible = true, opacity = 1;
  const matrix = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  const core = {
    getDrawableCount: () => 1, getDrawableDynamicFlagIsVisible: () => visible, getDrawableOpacity: () => opacity,
    getDrawableVertices: () => new Float32Array([-.95,-.95, .95,-.95, .95,.95, -.95,.95]),
    getDrawableVertexIndices: () => new Uint16Array([0,1,2, 0,2,3]),
  };
  const model = {
    anyhitTest: () => hit ? 'body' : null, isHitOnModel: () => hit,
    getModel: () => core, getRenderer: () => ({getMvpMatrix:() => ({getArray:() => matrix})}), getOpacity:() => .6,
    startTapMotion: (...args) => taps.push(args),
    reactToCompanionTap: () => reactions.push('nod'),
    setCompanionPointer: (...args) => gaze.push(args), clearCompanionPointer: () => gaze.push('released'),
    _modelMatrix: { getArray: () => Array(16).fill(0), setMatrix: (value) => matrixWrites.push(value) },
  };
  const canvas = { width: 640, height: 920, clientWidth: 320,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 460 }), getContext() {throw new Error('Click must not read a GPU framebuffer');} };
  const view = { _deviceToScreen: { transformX: (x) => x, transformY: (y) => y } };
  const hook = load('../src/renderer/src/hooks/canvas/use-live2d-model.ts', {
    react, '@/context/mode-context': { useMode: () => ({ mode }) },
    '../../../WebSDK/src/lappdefine': { updateModelConfig() {} },
    '../../../WebSDK/src/lappdelegate': { LAppDelegate: { getInstance: () => ({ getView: () => view }) } },
    '@cubismsdksamples/main': { initializeLive2D() {} },
  }, {
    window: {
      getLAppAdapter: () => ({ getModel: () => model }),
      // Deliberately no raw ipcRenderer: this is the real narrow preload shape.
      electron: { process: { platform: 'linux' } },
      astra: { movePet: (delta) => moved.push({ ...delta }), setPetChatOpen: (value) => opened.push(value) },
    },
    document: { getElementById: () => canvas },
    setTimeout: () => 1, clearTimeout() {},
  }).useLive2DModel({ modelInfo: { pointerInteractive: true, tapMotions: { body: 'fixture' } }, canvasRef: { current: canvas }, appearance });
  const event = (x = 20, y = 20, button = 0) => ({ clientX: x, clientY: y, screenX: x + 1000, screenY: y + 500, button });
  return { ...hook.handlers, moved, opened, taps, matrixWrites, reactions, gaze, event,
    miss: () => {hit = false;visible = false;}, missSdk:() => {hit = false;}, transparent:() => {opacity = 0;} };
}

test('a model click opens pet chat once without moving the model or requiring raw IPC', () => {
  const h = interaction();
  h.onMouseMove(h.event()); // The previous hover path crashed on the narrow preload.
  h.onMouseDown(h.event()); h.onMouseUp(h.event(22, 21)); h.onMouseUp(h.event(22, 21));
  assert.deepEqual(h.opened, [true]); assert.deepEqual(h.moved, []); assert.deepEqual(h.matrixWrites, []);
  assert.deepEqual(h.reactions, ['nod']);
});

test('transparent canvas space and right-click never open chat', () => {
  const h = interaction(); h.miss();
  h.onMouseDown(h.event()); h.onMouseUp(h.event());
  assert.deepEqual(h.opened, []);
  const right = interaction(); right.onMouseDown(right.event(20, 20, 2)); right.onMouseUp(right.event(20, 20, 2));
  assert.deepEqual(right.opened, []);
});

test('alternate pet appearance owns visible hit and tap without changing the shared window drag', () => {
  const events = [];
  const appearance = {
    hitTest: (x, y) => x >= 100 && y >= 100,
    point: (x, y) => events.push(['point', x, y]),
    leave: () => events.push(['leave']),
    interact: (active) => events.push(['interact', active]),
    tap: () => events.push(['tap']),
  };
  const h = interaction('pet', appearance);
  h.onMouseDown(h.event()); h.onMouseUp(h.event());
  assert.deepEqual(h.opened, []); // The hidden legacy model would have accepted this location.
  h.miss();
  h.onMouseMove(h.event(120, 120));
  h.onMouseDown(h.event(120, 120)); h.onMouseUp(h.event(120, 120));
  assert.deepEqual(h.opened, [true]); assert.deepEqual(h.reactions, []);
  assert.equal(events.filter(([type]) => type === 'point').length, 1);
  assert.equal(events.filter(([type]) => type === 'tap').length, 1);
  h.onMouseDown(h.event(120, 120)); h.onMouseMove({ ...h.event(128, 125), buttons: 1 });
  h.onMouseUp(h.event(128, 125)); h.onMouseLeave();
  assert.deepEqual(h.moved, [{ dx: 8, dy: 5 }]); assert.deepEqual(h.opened, [true]);
  assert.deepEqual(events.slice(-3), [['interact', false], ['leave'], ['interact', false]]);
});

test('a visible pet triangle still opens chat during model fade when old SDK hit tests miss', () => {
  const h = interaction(); h.missSdk();
  h.onMouseDown(h.event(160, 240)); h.onMouseUp(h.event(160, 240));
  assert.deepEqual(h.opened, [true]);
  assert.deepEqual(h.moved, []); // The context throws if any GPU readback is attempted.
});

test('SDK bounding-box hits cannot open the transparent gaps around the rendered pet', () => {
  const h = interaction(); h.transparent();
  h.onMouseDown(h.event(40, 240)); h.onMouseUp(h.event(40, 240));
  assert.deepEqual(h.opened, []);
});

test('pet drag uses screen deltas after its threshold and never opens chat even after returning', () => {
  const h = interaction(); h.onMouseDown(h.event());
  h.onMouseMove(h.event(22, 21)); assert.deepEqual(h.moved, []);
  h.onMouseMove(h.event(30, 25)); h.onMouseMove(h.event(35, 28)); h.onMouseMove(h.event()); h.onMouseUp(h.event());
  assert.deepEqual(h.moved, [{ dx: 10, dy: 5 }, { dx: 5, dy: 3 }, { dx: -15, dy: -8 }]);
  assert.deepEqual(h.opened, []); assert.deepEqual(h.matrixWrites, []);
  assert.deepEqual(h.reactions, []);
});

test('passive hover follows local canvas coordinates and leaving releases gaze without moving the pet', () => {
  const h=interaction();h.onMouseMove(h.event(240,115));
  assert.deepEqual(h.gaze,[[.5,.5]]);assert.deepEqual(h.moved,[]);assert.deepEqual(h.opened,[]);
  h.onMouseLeave();assert.equal(h.gaze.at(-1),'released');
});

test('a transparent-space click never produces a character acknowledgement', () => {
  const h=interaction();h.miss();h.onMouseDown(h.event());h.onMouseUp(h.event());
  assert.deepEqual(h.reactions,[]);assert.deepEqual(h.opened,[]);
});

test('focus-related leave preserves a normal click; leaving a real drag cancels it', () => {
  const click = interaction(); click.onMouseDown(click.event()); click.onMouseLeave(); click.onMouseUp(click.event());
  assert.deepEqual(click.opened, [true]);
  const drag = interaction(); drag.onMouseDown(drag.event()); drag.onMouseMove(drag.event(30,30)); drag.onMouseLeave(); drag.onMouseUp(drag.event());
  assert.deepEqual(drag.opened, []);
  const moved = interaction(); moved.onMouseDown(moved.event()); moved.onMouseUp(moved.event(80,80));
  assert.deepEqual(moved.opened, []);
});

test('a passive focus move cannot swallow an undragged model click or move the pet', () => {
  const h = interaction(); h.onMouseDown(h.event());
  h.onMouseMove({...h.event(9,35),buttons:0});h.onMouseMove({...h.event(50,50),buttons:0});h.onMouseUp(h.event());
  assert.deepEqual(h.opened, [true]);assert.deepEqual(h.moved, []);
});

test('a released mouse cancels an existing drag and cannot keep moving or open chat', () => {
  const h = interaction(); h.onMouseDown(h.event());h.onMouseMove({...h.event(30,30),buttons:1});
  h.onMouseMove({...h.event(40,40),buttons:0});h.onMouseMove({...h.event(50,50),buttons:0});h.onMouseUp(h.event());
  assert.deepEqual(h.moved, [{dx:10,dy:10}]);
  assert.deepEqual(h.opened, []);
});

test('ordinary window model taps retain their existing motion and do not open pet chat', () => {
  const h = interaction('window'); h.onMouseDown(h.event()); h.onMouseUp(h.event());
  assert.equal(h.taps.length, 1); assert.equal(h.taps[0][0], 'body');
  assert.deepEqual(h.opened, []); assert.deepEqual(h.moved, []);
});

test('expanded window dimensions cannot stretch the fixed pet canvas', () => {
  let resized = 0;
  const window = { innerWidth: 1100, innerHeight: 700, devicePixelRatio: 2 };
  const hook = load('../src/renderer/src/hooks/canvas/use-live2d-resize.ts', {
    react,
    '../../../WebSDK/src/lappdelegate': { LAppDelegate: { getInstance: () => ({ onResize: () => resized++ }) } },
    '../../../WebSDK/src/lapplive2dmanager': { LAppLive2DManager: { getInstance: () => ({ getModel() {} }) } },
  }, { window, requestAnimationFrame: () => 1, cancelAnimationFrame() {} }).useLive2DResize({
    containerRef: { current: { getBoundingClientRect: () => ({ width: 320, height: 460 }) } }, modelInfo: {},
  });
  const canvas = { width: 0, height: 0, style: {} }; hook.canvasRef.current = canvas;
  hook.handleResize(); assert.equal(canvas.width, 640); assert.equal(canvas.height, 920);
  window.innerWidth = 1500; window.innerHeight = 1000; hook.handleResize();
  assert.equal(canvas.width, 640); assert.equal(canvas.height, 920); assert.equal(resized, 2);
});

test('each rendered frame clears color to zero alpha so desktop pixels and previous poses do not remain', () => {
  const frames = [], pixels = new Set(), colors = [], clearMasks = []; let pose = 0, now = 100;
  const gl = {
    COLOR_BUFFER_BIT: 0x4000, DEPTH_BUFFER_BIT: 0x100, DEPTH_TEST: 0xb71, LEQUAL: 0x203, BLEND: 0xbe2,
    SRC_ALPHA: 0x302, ONE_MINUS_SRC_ALPHA: 0x303,
    clearColor: (...value) => colors.push(value), clearDepth() {}, enable() {}, depthFunc() {}, blendFunc() {}, isContextLost: () => false,
    clear(mask) { clearMasks.push(mask); if (mask & this.COLOR_BUFFER_BIT) pixels.clear(); },
  };
  const { LAppDelegate } = load('../src/renderer/WebSDK/src/lappdelegate.ts', {
    '@framework/live2dcubismframework': { Option: class {}, CubismFramework: {} },
    './lappdefine': { ENABLE_LIMITED_FRAME_RATE: false },
    './lapplive2dmanager': { LAppLive2DManager: {} }, './lapppal': { LAppPal: { updateTime() {} } },
    './lapptexturemanager': { LAppTextureManager: class {} },
    './lappview': { LAppView: class { render() { pixels.add(++pose); } } }, './lappglmanager': { gl },
  }, { window: { addEventListener() {} }, performance: { now: () => now }, requestAnimationFrame: (callback) => frames.push(callback) });
  const delegate = LAppDelegate.getInstance();
  delegate.run(); delegate.run();
  assert.equal(frames.length, 1);
  frames.shift()(); assert.deepEqual([...pixels], [1]);
  now = 200; frames.shift()(); assert.deepEqual([...pixels], [2]);
  assert.deepEqual(colors, [[0, 0, 0, 0], [0, 0, 0, 0]]);
  assert.deepEqual(clearMasks, [0x4100, 0x4100]);
});

test('the actual SDK GL context keeps alpha without retaining GPU buffers for geometric hit testing', () => {
  let options;
  const canvas = { getContext(name, value) { assert.equal(name, 'webgl2'); options = value; return {}; } };
  const { LAppGlManager } = load('../src/renderer/WebSDK/src/lappglmanager.ts', {}, {
    document: { getElementById: () => canvas }, window: {},
  });
  LAppGlManager.getInstance();
  assert.equal(options.alpha, true); assert.notEqual(options.preserveDrawingBuffer, true);
});


function geometry(matrix, {opacity=1,visible=true,globalOpacity=.5,rect={left:0,top:0,width:320,height:460}}={}) {
  const core = {
    getDrawableCount:() => 1, getDrawableDynamicFlagIsVisible:() => visible, getDrawableOpacity:() => opacity,
    getDrawableVertices:() => new Float32Array([0,0, 1,0, 0,1]),getDrawableVertexIndices:() => new Uint16Array([0,1,2]),
  };
  const model={getModel:() => core,getOpacity:() => globalOpacity,getRenderer:() => ({getMvpMatrix:() => ({getArray:() => matrix})})};
  const canvas={width:640,height:920,getBoundingClientRect:() => rect,getContext(){throw new Error('No GPU readback');}};
  const {hitPetModelTriangles}=load('../src/renderer/src/hooks/canvas/use-live2d-model.ts',{
    react,'@/context/mode-context':{},'../../../WebSDK/src/lappdefine':{},'../../../WebSDK/src/lappdelegate':{},'@cubismsdksamples/main':{},
  },{window:{}});
  return (x,y) => hitPetModelTriangles(canvas,model,x,y);
}
const identity=[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];

test('triangle interiors hit but bounding-box empty corners and transparent canvas corners do not',() => {
  const hit=geometry(identity);
  assert.equal(hit(192,184),true); // Model(.2,.2), inside triangle.
  assert.equal(hit(288,46),false); // Model(.8,.8), inside its rectangle but outside triangle.
  assert.equal(hit(0,0),false);assert.equal(hit(-1,0),false);assert.equal(hit(320,460),false);
});

test('the final MVP handles portrait aspect, scale, translation and rotation rather than screen-only coordinates',() => {
  const scale=geometry([.5,0,0,0, 0,.25,0,0, 0,0,1,0, -.2,.1,0,1]);
  assert.equal(scale(144,195.5),true); // Model(.2,.2) projected to NDC(-.1,.15).
  assert.equal(scale(192,161),false); // Model(.8,.8), outside triangle despite screen bounding box.
  const rotated=geometry([0,.5,0,0, -.25,0,0,0, 0,0,1,0, .3,-.2,0,1]);
  assert.equal(rotated(200,253),true);assert.equal(rotated(176,184),false);
});

test('planar perspective and a CSS-offset high-DPI canvas map to the same rendered triangles',() => {
  const perspective=geometry([1,0,0,.25, 0,1,0,-.1, 0,0,1,0, 0,0,0,1]);
  assert.equal(perspective(191.37254901960785,162.35294117647058),true);
  const shifted=geometry(identity,{rect:{left:100,top:80,width:320,height:460}});
  assert.equal(shifted(292,264),true);assert.equal(shifted(388,126),false);
});

test('partially faded visible triangles remain clickable; invisible, zero-opacity and singular geometry are rejected',() => {
  assert.equal(geometry(identity,{globalOpacity:.25})(192,184),true);
  assert.equal(geometry(identity,{globalOpacity:0})(192,184),false);
  assert.equal(geometry(identity,{opacity:0})(192,184),false);
  assert.equal(geometry(identity,{visible:false})(192,184),false);
  assert.equal(geometry(Array(16).fill(0))(192,184),false);
});

test('the Live2D wrapper has one mouse gesture path rather than duplicate pointer and mouse presses',() => {
  const source=readFileSync(new URL('../src/renderer/src/components/canvas/live2d.tsx',import.meta.url),'utf8');
  assert.equal(source.includes('onPointerDown='),false);assert.ok(source.includes('{...handlers}'));
});
