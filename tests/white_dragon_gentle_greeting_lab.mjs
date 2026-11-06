export const labHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Astra Motion Lab</title>
  <link rel="stylesheet" href="/lab.css">
  <script src="/init"></script>
  <script type="module" src="/lab-scene"></script>
</head>
<body>
  <main>
    <header>
      <h1>Astra Motion Lab</h1>
      <p>白龙轻轻招呼 · 开发预览</p>
    </header>
    <div class="workspace">
      <div class="stage" id="stage">
        <canvas id="character" aria-label="原画动作预览"></canvas>
        <canvas id="overlay" aria-hidden="true"></canvas>
      </div>
      <div class="controls">
        <fieldset id="playback" disabled>
          <legend>动作时间轴</legend>
          <div class="row">
            <button id="play" type="button">播放</button>
            <button id="pause" type="button">暂停</button>
            <button id="reset" type="button">重置</button>
          </div>
          <label class="timeline" for="timeline">
            <span>播放位置</span><output id="time" for="timeline">0.000 s</output>
            <input id="timeline" type="range" min="0" value="0" step="any">
          </label>
          <div class="row">
            <button id="previous-frame" type="button">上一帧</button>
            <button id="next-frame" type="button">下一帧</button>
            <button id="screenshot" type="button">保存 PNG</button>
          </div>
        </fieldset>
        <fieldset id="presets" disabled>
          <legend>关键姿态</legend>
          <div class="presets">
            <button type="button" data-seconds="0">0.00 s · 原画待机</button>
            <button type="button" data-seconds="0.25">0.25 s · 视线移动</button>
            <button type="button" data-seconds="0.60">0.60 s · 动作预备</button>
            <button type="button" data-seconds="1.00">1.00 s · 手臂到位</button>
            <button type="button" data-seconds="1.35">1.35 s · 手掌挥动</button>
            <button type="button" data-seconds="2.65">2.65 s · 收势</button>
          </div>
        </fieldset>
        <fieldset id="debug-controls" disabled>
          <legend>调试叠层</legend>
          <div class="debug-controls">
            <label><input id="overlay-bones" type="checkbox"><i class="bones"></i>骨骼</label>
            <label><input id="overlay-ik" type="checkbox"><i class="ik"></i>手臂 IK 目标</label>
            <label><input id="overlay-elbow" type="checkbox"><i class="elbow"></i>肘部方向</label>
            <label><input id="overlay-gaze" type="checkbox"><i class="gaze"></i>视线目标</label>
            <label><input id="overlay-cuff" type="checkbox"><i class="cuff"></i>袖口锚点</label>
            <label><input id="secondary" type="checkbox" checked>次级运动</label>
          </div>
        </fieldset>
        <p id="status" role="status">正在载入预览…</p>
      </div>
    </div>
  </main>
</body>
</html>`;

export const labCss = `
:root { color-scheme: dark; font: 14px/1.45 system-ui, sans-serif; color: #f0ecfb; background: #151824; }
* { box-sizing: border-box; }
body { margin: 0; }
main { max-width: 860px; padding: 18px; margin: auto; }
header { margin-bottom: 16px; }
h1 { font-size: 24px; letter-spacing: .02em; margin: 0; }
header p, #status { color: #aab5ca; margin: 4px 0 0; }
.workspace { display: flex; align-items: flex-start; flex-wrap: wrap; gap: 20px; }
.stage { position: relative; width: 360px; height: 520px; flex-shrink: 0; background: #242d3e; outline: 1px solid #48536b; }
.stage canvas { display: block; width: 100%; height: 100%; }
#overlay { position: absolute; inset: 0; pointer-events: none; }
.controls { display: grid; gap: 10px; width: min(100%, 390px); }
fieldset { border: 1px solid #48536b; border-radius: 6px; margin: 0; padding: 10px 12px 12px; min-width: 0; }
legend { padding: 0 6px; color: #d4ddf1; }
.row { display: flex; flex-wrap: wrap; gap: 7px; }
.presets, .debug-controls { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; }
button { font: inherit; color: inherit; text-align: left; background: #252e42; border: 1px solid #53617b; border-radius: 4px; padding: 6px 10px; cursor: pointer; }
button:hover:enabled { background: #384562; }
button:disabled { opacity: .45; cursor: default; }
button:focus-visible, input:focus-visible { outline: 2px solid #a8caff; outline-offset: 2px; }
.timeline { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px; margin: 12px 0; }
output { font-variant-numeric: tabular-nums; }
input { accent-color: #a6b8f8; }
input[type='range'] { width: 100%; margin: 0; }
.debug-controls label { display: flex; align-items: center; gap: 5px; }
.debug-controls input { margin: 0 3px 0 0; }
i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.bones { color: #8aeaff; }
.ik { color: #ffd47c; }
.elbow { color: #b9f37a; }
.gaze { color: #f8a4f9; }
.cuff { color: #ff9e98; }
#status[data-error] { color: #ffb3ad; }
`;

export async function labMain(createPreview, config) {
  const { width, height, deviceScale, duration } = config;
  const $ = id => document.getElementById(id);
  const character = $('character');
  const overlay = $('overlay');
  const timeline = $('timeline');
  const controls = ['playback', 'presets', 'debug-controls'].map($);
  const displayRate = 60;
  let preview;
  let currentTime = 0;
  let frameRequest = 0;

  function fail(error) {
    pause();
    const message = error instanceof Error ? error.message : String(error);
    window.qaFailure = message;
    $('status').textContent = '预览出错 · ' + message;
    $('status').setAttribute('data-error', '');
    for (const control of controls) control.disabled = true;
  }

  character.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    fail('WEBGL_CONTEXT_LOST');
  });

  try {
    preview = await createPreview(character);
    const gl = character.getContext('webgl2') || character.getContext('webgl');
    const debugInfo = gl?.getExtension('WEBGL_debug_renderer_info');
    const glRenderer = debugInfo && gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
    if (!/SwiftShader/i.test(glRenderer || '')) throw Error('SwiftShader renderer required, found ' + glRenderer);

    $('stage').style.width = width + 'px';
    $('stage').style.height = height + 'px';
    overlay.width = width * deviceScale;
    overlay.height = height * deviceScale;
    const context = overlay.getContext('2d');
    context.scale(deviceScale, deviceScale);
    context.lineWidth = 1.4;
    timeline.max = duration;

    function line(color, ...points) {
      context.strokeStyle = color;
      context.beginPath();
      context.moveTo(...points[0]);
      for (const point of points.slice(1)) context.lineTo(...point);
      context.stroke();
    }

    function circle(color, point, radius = 3) {
      context.strokeStyle = color;
      context.beginPath();
      context.arc(...point, radius, 0, 2 * Math.PI);
      context.stroke();
    }

    function crosshair(color, [x, y]) {
      line(color, [x - 6, y], [x + 6, y]);
      line(color, [x, y - 6], [x, y + 6]);
    }

    function drawDebug({ head, neck, shoulder, elbow, wrist, wristTarget, gazeTarget, cuff }) {
      context.clearRect(0, 0, width, height);
      const bones = '#8aeaff', ik = '#ffd47c', elbowColor = '#b9f37a';
      if ($('overlay-bones').checked && shoulder && elbow && wrist) {
        line(bones, shoulder, elbow, wrist);
        for (const joint of [shoulder, elbow, wrist]) circle(bones, joint);
      }
      if ($('overlay-bones').checked && head && neck) {
        line(bones, head, neck);
        circle(bones, head);
        circle(bones, neck);
      }
      if ($('overlay-ik').checked && wristTarget) {
        if (wrist) line(ik, wrist, wristTarget);
        crosshair(ik, wristTarget);
      }
      if ($('overlay-elbow').checked && shoulder && elbow && wrist) {
        const [dx, dy] = [wrist[0] - shoulder[0], wrist[1] - shoulder[1]];
        const length = Math.hypot(dx, dy);
        if (length > 0) {
          const normalX = -dy / length;
          const normalY = dx / length;
          const side = Math.sign((elbow[0] - shoulder[0]) * normalX + (elbow[1] - shoulder[1]) * normalY);
          const tip = [elbow[0] + normalX * side * 17, elbow[1] + normalY * side * 17];
          const base = [elbow[0] + normalX * side * 11, elbow[1] + normalY * side * 11];
          line(elbowColor, elbow, tip);
          line(elbowColor, [base[0] - normalY * 4, base[1] + normalX * 4], tip,
            [base[0] + normalY * 4, base[1] - normalX * 4]);
        }
      }
      if ($('overlay-gaze').checked && gazeTarget) crosshair('#f8a4f9', gazeTarget);
      if ($('overlay-cuff').checked && cuff) circle('#ff9e98', cuff, 5);
    }

    function draw() {
      if (window.qaFailure) throw Error(window.qaFailure);
      const state = preview.draw(currentTime, { width, height, deviceScale, secondary: $('secondary').checked });
      drawDebug(state.debug || {});
      timeline.value = currentTime;
      $('time').textContent = currentTime.toFixed(3) + ' s / ' + duration.toFixed(2) + ' s';
      return state;
    }

    function seek(seconds) {
      if (!Number.isFinite(seconds)) throw Error('Invalid preview time');
      pause();
      currentTime = Math.max(0, Math.min(duration, seconds));
      preview.reset();
      preview.start(0);
      return draw();
    }

    function play() {
      if (frameRequest) return;
      if (currentTime >= duration) seek(0);
      const startTime = currentTime;
      let firstFrameAt;
      const tick = now => {
        frameRequest = 0;
        firstFrameAt ??= now;
        currentTime = Math.max(currentTime, Math.min(duration, startTime + (now - firstFrameAt) / 1000));
        try {
          draw();
        } catch (error) {
          fail(error);
          return;
        }
        if (currentTime < duration) frameRequest = requestAnimationFrame(tick);
      };
      frameRequest = requestAnimationFrame(tick);
    }

    function step(frames) {
      return seek(currentTime + frames / displayRate);
    }

    function screenshot() {
      draw();
      const capture = document.createElement('canvas');
      capture.width = overlay.width;
      capture.height = overlay.height;
      const output = capture.getContext('2d');
      output.fillStyle = getComputedStyle($('stage')).backgroundColor;
      output.fillRect(0, 0, capture.width, capture.height);
      output.drawImage(character, 0, 0);
      output.drawImage(overlay, 0, 0);
      return capture.toDataURL('image/png');
    }

    function dispose() {
      pause();
      preview?.dispose();
      preview = undefined;
    }

    const on = (element, event, action) => element.addEventListener(event, e => {
      try {
        action(e);
      } catch (error) {
        fail(error);
      }
    });
    on($('play'), 'click', play);
    on($('pause'), 'click', pause);
    on($('reset'), 'click', () => seek(0));
    on(timeline, 'input', () => seek(timeline.valueAsNumber));
    on($('previous-frame'), 'click', () => step(-1));
    on($('next-frame'), 'click', () => step(1));
    on($('screenshot'), 'click', () => {
      const link = document.createElement('a');
      link.href = screenshot();
      link.download = 'astra-greeting-' + currentTime.toFixed(3) + 's.png';
      link.click();
    });
    for (const button of $('presets').querySelectorAll('[data-seconds]')) {
      on(button, 'click', () => seek(Number(button.dataset.seconds)));
    }
    for (const checkbox of $('debug-controls').querySelectorAll('input')) on(checkbox, 'change', draw);
    seek(0);
    for (const control of controls) control.disabled = false;
    $('status').textContent = width + ' × ' + height + ' CSS px · DPR ' + deviceScale + ' · 单帧 1/' + displayRate + ' s';
    window.addEventListener('pagehide', dispose, { once: true });
    window.qa = { play, pause, reset: () => seek(0), seek, step, screenshot, dispose, glRenderer,
      get time() { return currentTime; } };
  } catch (error) {
    fail(error);
  }

  function pause() {
    cancelAnimationFrame(frameRequest);
    frameRequest = 0;
  }
}
