import { sampleWhiteDragonPerformance, sampleWhiteDragonPerformanceEdit, whiteDragonPerformanceActions,
  whiteDragonPerformanceBeats, whiteDragonPerformanceChannels, type WhiteDragonPerformanceAction,
  type WhiteDragonPerformanceEdits, type WhiteDragonPerformancePose } from '../src/renderer/src/utils/white-dragon-performance-motion';

const format = 'astra.pose-edits.v1';
type PoseChannel = (typeof whiteDragonPerformanceChannels)[number];
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing pose editor control: ${id}`);
  return node as T;
}

function option(label: string, value: string): HTMLOptionElement {
  return new Option(label, value);
}

function readEdits(data: unknown): { action: WhiteDragonPerformanceAction; keys: WhiteDragonPerformanceEdits } {
  if (!isObject(data) || data.format !== format || !Array.isArray(data.keys)) throw new Error('请选择工作台导出的姿态文件。');
  const action = whiteDragonPerformanceActions.find(item => item.id === data.action)?.id;
  if (!action) throw new Error('这个姿态文件引用了无法识别的动作。');
  const times = whiteDragonPerformanceBeats[action].map(beat => beat.seconds);
  if (data.keys.length > times.length) throw new Error('姿态数量超过这个动作的关键帧数。');
  const seen = new Set<number>();
  const keys = data.keys.map((key: unknown) => {
    if (!isObject(key) || typeof key.seconds !== 'number' || !times.includes(key.seconds) || seen.has(key.seconds)
      || !isObject(key.offsets)) throw new Error('姿态时间或参数格式有误。');
    seen.add(key.seconds);
    const offsets: Partial<WhiteDragonPerformancePose> = {};
    for (const [id, value] of Object.entries(key.offsets)) {
      const channel = whiteDragonPerformanceChannels.find(item => item.id === id);
      if (!channel || typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 2) {
        throw new Error('姿态文件包含超出范围的参数。');
      }
      offsets[channel.id] = value;
    }
    return { seconds: key.seconds, offsets };
  });
  return { action, keys };
}

export function createWhiteDragonPoseInspector(seek: (seconds: number) => void,
  chooseAction: (id: WhiteDragonPerformanceAction) => void) {
  const section = element<HTMLDetailsElement>('pose-inspector');
  const fieldset = element<HTMLFieldSetElement>('pose-editor');
  const beats = element<HTMLSelectElement>('pose-beat');
  const groups = element<HTMLSelectElement>('pose-group');
  const intent = element('pose-intent');
  const inputs = element('pose-channels');
  const status = element('pose-status');
  const exportButton = element<HTMLButtonElement>('pose-export');
  const resetButton = element<HTMLButtonElement>('pose-reset');
  const fileInput = element<HTMLInputElement>('pose-file');
  const curveTitle = element('pose-curve-title');
  const curveOriginal = document.getElementById('pose-curve-original')!;
  const curvePreview = document.getElementById('pose-curve-preview')!;
  const curveKey = document.getElementById('pose-curve-key')!;
  const edits = new Map<WhiteDragonPerformanceAction, WhiteDragonPerformanceEdits>();
  let action: WhiteDragonPerformanceAction | null = null;
  let trace: PoseChannel | undefined;
  let ready = false;
  let revision = 0;
  for (const name of new Set(whiteDragonPerformanceChannels.map(channel => channel.group))) groups.add(option(name, name));

  function updateButtons(keys: WhiteDragonPerformanceEdits, seconds?: number): void {
    exportButton.disabled = !keys.length;
    resetButton.disabled = !keys.some(edit => edit.seconds === seconds);
  }

  function drawCurve(): void {
    const id = action, channel = trace;
    const clip = whiteDragonPerformanceActions.find(item => item.id === id);
    const key = id && whiteDragonPerformanceBeats[id][Number(beats.value)];
    if (!id || !channel || !clip || !key) {
      curveTitle.textContent = '';
      for (const path of [curveOriginal, curvePreview, curveKey]) path.setAttribute('d', '');
      return;
    }
    const keys = edits.get(id) ?? [];
    const path = (sample: (seconds: number) => Readonly<WhiteDragonPerformancePose>) =>
      Array.from({ length: 41 }, (_, i) => {
        const value = sample(clip.duration * i / 40)[channel.id];
        const y = 50 - 44 * (value - channel.min) / (channel.max - channel.min);
        return `${i ? 'L' : 'M'}${4 + 312 * i / 40} ${y.toFixed(2)}`;
      }).join(' ');
    const x = 4 + 312 * key.seconds / clip.duration;
    curveTitle.textContent = `${channel.label}曲线 · 紫色为当前预览，虚线为原曲线`;
    curveKey.setAttribute('d', `M${x} 3V53`);
    curveOriginal.setAttribute('d', path(seconds => sampleWhiteDragonPerformance(id, seconds)));
    curvePreview.setAttribute('d', path(seconds => sampleWhiteDragonPerformanceEdit(id, seconds, keys)));
  }

  function render(): void {
    const id = action;
    const key = id && whiteDragonPerformanceBeats[id][Number(beats.value)];
    fieldset.disabled = !ready || !key;
    inputs.replaceChildren();
    intent.textContent = key ? key.intent : '';
    const keys = id ? edits.get(id) ?? [] : [];
    updateButtons(keys, key ? key.seconds : undefined);
    if (!key || !id) { drawCurve(); return; }
    const authored = sampleWhiteDragonPerformance(id, key.seconds);
    const channels = whiteDragonPerformanceChannels.filter(channel => channel.group === groups.value);
    if (!trace || !channels.includes(trace)) trace = channels[0];
    for (const channel of channels) {
      const input = document.createElement('input');
      input.type = 'number';
      input.step = '.01';
      input.min = String(channel.min);
      input.max = String(channel.max);
      const clamp = (value: number) => Math.min(channel.max, Math.max(channel.min, value));
      const current = (currentKeys: WhiteDragonPerformanceEdits) => clamp(authored[channel.id]
        + (currentKeys.find(edit => edit.seconds === key.seconds)?.offsets[channel.id] ?? 0));
      input.value = current(keys).toFixed(3);
      const label = document.createElement('label');
      label.append(channel.label, input);
      inputs.append(label);
      input.addEventListener('focus', () => { trace = channel; drawCurve(); });
      input.addEventListener('change', () => {
        if (action !== id) return;
        const latest = edits.get(id) ?? [];
        if (!Number.isFinite(input.valueAsNumber)) {
          input.value = current(latest).toFixed(3);
          return;
        }
        const value = clamp(input.valueAsNumber);
        const offsets = { ...latest.find(edit => edit.seconds === key.seconds)?.offsets };
        const delta = value - authored[channel.id];
        if (Math.abs(delta) < .0005) delete offsets[channel.id];
        else offsets[channel.id] = delta;
        const next = latest.filter(edit => edit.seconds !== key.seconds);
        if (Object.keys(offsets).length) next.push({ seconds: key.seconds, offsets });
        edits.set(id, next);
        revision++;
        input.value = current(next).toFixed(3);
        updateButtons(next, key.seconds);
        status.textContent = '预览已更新。可以导出这套修改。';
        drawCurve();
        seek(key.seconds);
      });
    }
    drawCurve();
  }

  function seekBeat(): void {
    const key = action && whiteDragonPerformanceBeats[action][Number(beats.value)];
    if (key) seek(key.seconds);
  }

  beats.addEventListener('change', () => { seekBeat(); render(); });
  groups.addEventListener('change', render);
  section.addEventListener('toggle', () => { if (section.open && ready) { seekBeat(); render(); } });
  resetButton.addEventListener('click', () => {
    if (!action) return;
    const key = whiteDragonPerformanceBeats[action][Number(beats.value)];
    if (!key) return;
    edits.set(action, (edits.get(action) ?? []).filter(edit => edit.seconds !== key.seconds));
    revision++;
    status.textContent = '此姿态已还原。';
    seekBeat();
    render();
  });
  exportButton.addEventListener('click', () => {
    if (!action) return;
    const keys = edits.get(action);
    if (!keys?.length) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify({ format, action, keys }, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `astra-${action}-poses.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  element('pose-import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      if (file.size > 65536) throw new Error('姿态文件太大。');
      const restored = readEdits(JSON.parse(await file.text()));
      edits.set(restored.action, restored.keys);
      revision++;
      chooseAction(restored.action);
      if (restored.keys[0]) {
        const index = whiteDragonPerformanceBeats[restored.action].findIndex(beat => beat.seconds === restored.keys[0].seconds);
        beats.value = String(index);
      }
      status.textContent = '已载入保存的姿态。';
      seekBeat();
      render();
    } catch (error) {
      status.textContent = error instanceof SyntaxError ? '无法读取这个 JSON 文件。'
        : error instanceof Error ? error.message : '无法载入姿态文件。';
    }
  });

  return {
    get revision() { return revision; },
    setAction(id: WhiteDragonPerformanceAction | null): void {
      if (id === action) return;
      action = id;
      status.textContent = '';
      const keys = id ? whiteDragonPerformanceBeats[id] : [];
      beats.replaceChildren(...keys.map((key, index) => option(
        `${key.seconds.toFixed(2)} 秒 · ${key.kind === 'key' ? '关键' : '过渡'} · ${key.label}`, String(index),
      )));
      render();
    },
    setReady(value: boolean): void { ready = value; render(); },
    sample(id: WhiteDragonPerformanceAction, seconds: number) {
      const keys = edits.get(id);
      return keys?.length ? sampleWhiteDragonPerformanceEdit(id, seconds, keys) : sampleWhiteDragonPerformance(id, seconds);
    },
  };
}
