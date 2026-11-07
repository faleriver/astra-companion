import {
  sampleWhiteDragonPerformance,
  whiteDragonPerformanceActions,
} from '../src/renderer/src/utils/white-dragon-performance-motion';
import { createWhiteDragonPerformanceRenderer } from '../src/renderer/src/utils/white-dragon-performance-renderer';
import { createStaticDragon } from '../src/renderer/src/utils/white-dragon-fallback';
import { sampleWhiteDragonDialogue, whiteDragonDialogueDuration,
  whiteDragonDialogueFirstPointAt, whiteDragonDialogueSecondPointAt } from './dialogue';

type Action = (typeof whiteDragonPerformanceActions)[number];
type Phase = 'loading' | 'idle' | 'playing' | 'paused' | 'error';

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing performance lab control: ${id}`);
  return node as T;
}

const root = element('performance-lab');
const canvas = element<HTMLCanvasElement>('character');
const baselineCanvas = element<HTMLCanvasElement>('original-character');
const surfaces = [root, canvas, baselineCanvas];
const timeline = element<HTMLInputElement>('timeline');
const output = element<HTMLOutputElement>('time');
const transport = element<HTMLFieldSetElement>('transport');
const playButton = element<HTMLButtonElement>('play');
const pauseButton = element<HTMLButtonElement>('pause');
const compareButton = element<HTMLButtonElement>('compare');
const actionTitle = element('selected-action');
const actionDetail = element('selected-detail');
const clipDuration = element('clip-duration');
const actionList = element('actions');
const viewLabel = element('view-label');
const status = element('status');
const dialogueControls = element<HTMLFieldSetElement>('dialogue-controls');
const dialogueVariant = element<HTMLSelectElement>('dialogue-variant');
const dialogueInterrupt = element<HTMLInputElement>('dialogue-interrupt');
const dialoguePlay = element<HTMLButtonElement>('dialogue-play');
const interruptNow = element<HTMLButtonElement>('dialogue-interrupt-now');
const dialogueCaption = element('dialogue-caption');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let action: Action = whiteDragonPerformanceActions[0];
let renderer: Awaited<ReturnType<typeof createWhiteDragonPerformanceRenderer>> | null = null;
let baselineRenderer: ReturnType<typeof createStaticDragon> | null = null;
let phase: Phase = 'loading';
let time = 0;
let original = false;
let dialogue = false;
let liveInterruption: number | undefined;
let frameRequest = 0;
const actionButtons = new Map<Action['id'], HTMLButtonElement>();

const duration = () => dialogue ? whiteDragonDialogueDuration : action.duration;
const variant = () => dialogueVariant.value === 'baseline' ? 'baseline' : 'performance';
const clipName = () => dialogue ? '对话预演' : action.label;

function stopFrame(): void {
  cancelAnimationFrame(frameRequest);
  frameRequest = 0;
}

function setPhase(next: Phase, message: string): void {
  phase = next;
  status.textContent = message;
  for (const surface of surfaces) surface.dataset.phase = next;
  playButton.disabled = next === 'playing';
  pauseButton.disabled = next !== 'playing';
  if (next !== 'playing') interruptNow.disabled = true;
}

function fail(error: unknown): void {
  stopFrame();
  setPhase('error', '预览载入或绘制失败，请刷新页面重试。');
  root.setAttribute('aria-busy', 'false');
  for (const surface of surfaces) surface.dataset.ready = 'false';
  transport.disabled = true;
  dialogueControls.disabled = true;
  for (const button of actionButtons.values()) button.disabled = true;
  console.error('Astra performance lab', error);
}

function paint(): boolean {
  if (!renderer) return false;
  const view = original ? 'original' : 'frame';
  const end = duration();
  const showOriginal = original || time === 0 || time === end;
  const scene = dialogue ? sampleWhiteDragonDialogue(variant(), time, liveInterruption ?? dialogueInterrupt.checked) : undefined;
  const baseline = dialogue && variant() === 'baseline';
  try {
    if (baseline) {
      baselineRenderer?.draw(showOriginal || !scene?.original ? undefined : { ...scene.original, mouth: 0 });
    } else {
      renderer.draw(showOriginal ? undefined : scene ? scene.performance : sampleWhiteDragonPerformance(action.id, time), 0, time);
      if (canvas.hasAttribute('data-measure-animation')) {
        canvas.dataset.animationCosts = JSON.stringify(renderer.frameCosts);
      }
    }
  } catch (error) {
    fail(error);
    return false;
  }
  timeline.value = String(time);
  const seconds = `${time.toFixed(2)} / ${end.toFixed(2)} 秒`;
  output.value = seconds;
  timeline.setAttribute('aria-valuetext', seconds);
  compareButton.setAttribute('aria-pressed', String(original));
  compareButton.textContent = original ? '返回动作帧' : '对照原画';
  viewLabel.textContent = original ? '原画对照' : '动作帧';
  dialogueCaption.hidden = !scene?.caption;
  if (dialogueCaption.textContent !== (scene?.caption ?? '')) dialogueCaption.textContent = scene?.caption ?? '';
  interruptNow.disabled = phase !== 'playing' || !dialogue || liveInterruption !== undefined || dialogueInterrupt.checked
    || time < whiteDragonDialogueFirstPointAt || time >= whiteDragonDialogueSecondPointAt;
  for (const surface of surfaces) {
    surface.dataset.actionId = dialogue ? 'dialogue' : action.id;
    surface.dataset.time = time.toFixed(3);
    surface.dataset.view = view;
    surface.dataset.renderer = baseline ? 'baseline' : 'performance';
    surface.dataset.dialogueState = scene?.state ?? '';
    surface.dataset.interrupted = String(scene?.interrupted ?? false);
    surface.dataset.secondAccent = String(scene?.secondAccent ?? false);
  }
  return true;
}

function updateSelection(): void {
  actionTitle.textContent = dialogue ? `对话预演 · ${variant() === 'baseline' ? '原版动作' : '实验室动作'}` : action.label;
  actionDetail.textContent = dialogue ? '观察开始回应、解释和被打断后的动作。' : action.detail;
  clipDuration.textContent = `${duration().toFixed(2)} 秒`;
  timeline.max = String(duration());
  dialoguePlay.setAttribute('aria-pressed', String(dialogue));
  for (const [id, button] of actionButtons) button.setAttribute('aria-pressed', String(!dialogue && id === action.id));
}

function playable(): boolean {
  return renderer !== null && phase !== 'error' && phase !== 'loading';
}

function start(replay = false): void {
  if (!playable()) return;
  stopFrame();
  original = false;
  const end = duration();
  if (replay || time === 0 || time >= end) { time = 0; liveInterruption = undefined; }
  setPhase('playing', `正在播放 · ${clipName()}`);
  if (!paint()) return;
  const origin = performance.now();
  const from = time;
  function tick(now: number): void {
    frameRequest = 0;
    if (phase !== 'playing') return;
    time = Math.min(end, from + Math.max(0, now - origin) / 1000);
    if (time === end) setPhase('idle', '播放完成，已回到原站姿。');
    if (paint() && phase === 'playing') frameRequest = requestAnimationFrame(tick);
  }
  frameRequest = requestAnimationFrame(tick);
}

function pause(message = '已暂停，可拖动时间轴逐帧查看。'): void {
  if (phase !== 'playing') return;
  stopFrame();
  setPhase('paused', message);
}

function seek(seconds: number): void {
  if (!playable() || !Number.isFinite(seconds)) return;
  stopFrame();
  original = false;
  const end = duration();
  time = Math.min(end, Math.max(0, seconds));
  if (time === 0 || time === end) setPhase('idle', '已回到原站姿。');
  else setPhase('paused', '已定格，可继续播放或对照原画。');
  paint();
}

function choose(next?: Action): void {
  if (!playable()) return;
  stopFrame();
  original = false;
  time = 0;
  dialogue = next === undefined;
  liveInterruption = undefined;
  if (next) action = next;
  updateSelection();
  if (reducedMotion.matches) {
    setPhase('paused', '减少动态效果已开启。可定格查看，也可手动播放。');
    paint();
  } else start();
}

function compare(): void {
  if (!playable()) return;
  stopFrame();
  original = !original;
  setPhase('paused', original ? '正在对照原画。再次点击返回当前动作帧。' : '已返回刚才的动作帧。');
  paint();
}

function moveOneFrame(event: KeyboardEvent): void {
  if (!playable() || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  seek(time + (event.key === 'ArrowLeft' ? -1 : 1) / 60);
}

for (const item of whiteDragonPerformanceActions) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'action';
  button.dataset.gesture = item.id;
  button.disabled = true;
  const title = document.createElement('span');
  title.className = 'action-title';
  title.textContent = item.label;
  const detail = document.createElement('span');
  detail.className = 'action-detail';
  detail.textContent = item.detail;
  button.append(title, detail);
  button.addEventListener('click', () => choose(item));
  actionButtons.set(item.id, button);
  actionList.append(button);
}
element('action-count').textContent = `${whiteDragonPerformanceActions.length} 种反应`;
updateSelection();

playButton.addEventListener('click', () => start());
pauseButton.addEventListener('click', () => pause());
element('replay').addEventListener('click', () => start(true));
element('reset').addEventListener('click', () => seek(0));
compareButton.addEventListener('click', compare);
dialoguePlay.addEventListener('click', () => choose());
interruptNow.addEventListener('click', () => {
  if (interruptNow.disabled) return;
  liveInterruption = time;
  status.textContent = '已打断，正在转入倾听。';
  paint();
});
for (const setting of [dialogueVariant, dialogueInterrupt]) setting.addEventListener('change', () => {
  if (!playable() || !dialogue) return;
  if (setting === dialogueInterrupt) liveInterruption = undefined;
  pause('已暂停，现用所选版本显示同一时刻。');
  updateSelection();
  paint();
});
timeline.addEventListener('input', () => seek(timeline.valueAsNumber));
timeline.addEventListener('keydown', moveOneFrame);
canvas.addEventListener('keydown', event => {
  if (event.key !== ' ') { moveOneFrame(event); return; }
  if (!playable() || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  if (event.repeat) return;
  if (phase === 'playing') pause();
  else start();
});
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) pause('减少动态效果已开启，播放已暂停。');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause('页面已隐藏，播放已暂停。');
});

async function load(): Promise<void> {
  const image = new Image();
  image.src = new URL('../src/renderer/public/characters/white-dragon.png', import.meta.url).href;
  await image.decode();
  renderer = await createWhiteDragonPerformanceRenderer(canvas, image);
  baselineRenderer = createStaticDragon(baselineCanvas, image);
  const resize = () => {
    if (phase === 'error') return;
    try {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      renderer?.resize(dpr);
      baselineRenderer?.resize(true, dpr);
      paint();
    } catch (error) { fail(error); }
  };
  resize();
  if (phase === 'error') return;
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  window.addEventListener('resize', resize);
  setPhase('idle', reducedMotion.matches ? '减少动态效果已开启，选择动作后可手动播放。' : '请选择一个动作，或点击播放。');
  root.setAttribute('aria-busy', 'false');
  transport.disabled = false;
  dialogueControls.disabled = false;
  for (const button of actionButtons.values()) button.disabled = false;
  for (const surface of surfaces) surface.dataset.ready = 'true';
}

void load().catch(fail);
