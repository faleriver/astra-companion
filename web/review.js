"use strict";

const el = (id) => document.getElementById(id);
const stage = el("stage");
const sourceCanvas = el("source");
const artboards = el("artboards");
const actionNames = {
  HEART_001: "双手比心", ARMS_CROSSED_001: "优雅抱臂", WALK_001: "优雅行走",
  JUMP_LAND_001: "起跳与落地", DANCE_001: "优雅舞蹈", WINGS_001: "展翼与收翼",
};
const states = {PASS: "通过", REWORK: "返修", REJECT: "拒收", UNKNOWN: "待审核", REQUEUE: "已送入返修队列"};
const queueStates = {
  held: "等待母版确认", waiting: "等待前后关键画", queued: "已排队", processing: "生成中",
  generated: "已生成", approved: "已批准", cancelled: "已取消", failed: "生成失败",
  uncertain: "需核对生成结果", rework: "返修待提交", rejected: "已拒收",
};
const reviewLabels = {
  face_identity: "脸型、眼距、眼形和虹膜", hair: "发型与发束", horns: "龙角及头饰",
  body_proportions: "头身和身体比例", fingers: "手指与接触", shoulders_and_arms: "肩部与上臂结构",
  armpits: "腋下连续性", elbows: "肘部与前臂", legs_and_feet: "腿脚与承重",
  costume: "礼服纹饰、遮挡及配饰", wings_and_tail: "翼根、双翼和龙尾",
  coordinates: "画布、锚点和落地位置", temporal_continuity: "相邻帧及正常速度播放",
};
const issues = {
  canvas_dimensions: "画布尺寸不符", animated_png: "文件包含多张 PNG 动画帧",
  hash_mismatch: "文件哈希不符", hash_missing: "缺少生成记录中的哈希",
  requires_rgba: "图像模式需要为 RGBA", alpha_missing_or_no_opaque_foreground: "透明背景或不透明前景不足",
  foreground_near_or_crosses_canvas_edge: "人物像素靠近画布边缘", foreground_coverage: "前景面积超出检测范围",
  png_unreadable: "PNG 无法解码", output_missing_or_invalid_path: "生成文件缺失",
  repeated_foreground_pixels: "存在重复、平移或镜像的角色像素",
  silhouette_center_jump: "轮廓中心变化较大", silhouette_height_jump: "轮廓高度变化较大",
  silhouette_width_jump: "轮廓宽度变化较大", near_duplicate_or_rescale: "相邻轮廓高度近似，请检查是否只是缩放",
};
const session = {
  overview: null, action: null, index: 0, detail: null, detailsRequest: 0,
  exactImage: null, historyImage: null, sourceImage: null, historyLabel: "", pin: null,
  historyQuality: null, cropInfo: new Map(), timer: null, thumbCache: new Map(), loading: 0,
};
let feedbackTimer;
let submitting = false;

function node(tag, value) {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = value;
  return element;
}

async function api(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "读取失败");
  return data;
}

function feedback(message) {
  clearTimeout(feedbackTimer);
  el("feedback").textContent = message;
  el("feedback").hidden = false;
  feedbackTimer = setTimeout(() => { el("feedback").hidden = true; }, 5500);
}

function activeFrame() {
  return session.action?.frames[session.index];
}

function frameURL(frame, scope) {
  return "/media/" + scope + "/" + encodeURIComponent(frame.frame_id) + "/" + frame.output_hash;
}

async function loadedImage(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

function frameLabel(frame) {
  const time = (frame.index / session.action.fps).toFixed(3);
  return "F" + String(frame.index).padStart(3, "0") + " · " + time + " 秒 · " + frame.phase;
}

function appendDetails(parent, title, content) {
  const block = node("details");
  block.append(node("summary", title), content);
  parent.append(block);
}

function checklist(groups) {
  const fieldset = el("reviewChecks");
  fieldset.replaceChildren(node("legend", "确认检查项"));
  for (const [group, items] of Object.entries(groups)) {
    const list = node("div");
    for (const item of items) {
      const label = node("label");
      const input = node("input");
      input.type = "checkbox";
      input.value = item;
      label.append(input, reviewLabels[item] || item);
      list.append(label);
    }
    appendDetails(fieldset, group, list);
  }
}

function draw(canvas, image, reference = false) {
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!image) {
    session.cropInfo.delete(canvas);
    return;
  }
  const region = el("region").value;
  const zoom = Number(el("zoom").value);
  const quality = session.historyQuality || session.detail?.quality;
  const regions = reference ? session.overview?.source_crop_regions : quality?.checks?.crop_regions;
  const recordedSize = reference ? session.overview?.source_size : quality?.checks?.size;
  const box = !session.timer && region && regions?.[region]
    ? regions[region] : [0, 0, ...(recordedSize || [image.width, image.height])];
  const scaleX = image.width / (recordedSize?.[0] || image.width);
  const scaleY = image.height / (recordedSize?.[1] || image.height);
  const regionWidth = (box[2] - box[0]) * scaleX;
  const regionHeight = (box[3] - box[1]) * scaleY;
  const magnification = session.timer ? 1 : zoom;
  const width = regionWidth / magnification;
  const height = regionHeight / magnification;
  const pin = !reference && !session.timer ? session.pin : null;
  const centerX = pin ? pin[0] * image.width : (box[0] + box[2]) * scaleX / 2;
  const centerY = pin ? pin[1] * image.height : (box[1] + box[3]) * scaleY / 2;
  const x = Math.max(0, Math.min(image.width - width, centerX - width / 2));
  const y = Math.max(0, Math.min(image.height - height, centerY - height / 2));
  const fit = Math.min(canvas.width / width, canvas.height / height);
  const destW = width * fit;
  const destH = height * fit;
  const destX = (canvas.width - destW) / 2;
  const destY = (canvas.height - destH) / 2;
  context.drawImage(image, x, y, width, height, destX, destY, destW, destH);
  session.cropInfo.set(canvas, {x, y, width, height, destX, destY, destW, destH, image});
}

function renderStage() {
  const frame = activeFrame();
  if (!frame) return;
  const visibleImage = session.historyImage || session.exactImage;
  draw(stage, visibleImage);
  if (!el("reference").hidden) draw(sourceCanvas, session.sourceImage, true);
  if (session.historyLabel) {
    el("stageStatus").textContent = session.historyLabel;
  } else if (!frame.available) {
    el("stageStatus").textContent = queueStates[frame.queue_state] || "未生成";
  } else {
    el("stageStatus").textContent = visibleImage ? frame.frame_id : "正在读取原始 PNG";
  }
}

function highlightFrame() {
  const frame = activeFrame();
  if (!frame) return;
  el("frameLabel").textContent = frameLabel(frame);
  el("stage").setAttribute("aria-label", frame.frame_id + " 预览");
  const timeline = el("timeline");
  timeline.querySelector('[aria-current="true"]')?.removeAttribute("aria-current");
  timeline.children[session.index]?.setAttribute("aria-current", "true");
}

function renderNavigation() {
  const nav = el("actions");
  nav.replaceChildren();
  for (const action of session.overview.actions) {
    const button = node("button", actionNames[action.action_id] || action.action_id);
    button.className = "action-link";
    button.setAttribute("aria-current", String(action === session.action));
    const loaded = action.frames.filter((frame) => frame.available).length;
    button.append(node("small", loaded + "/" + action.frames.length));
    button.addEventListener("click", () => selectAction(action));
    nav.append(button);
  }
  const active = session.action;
  if (!active) return;
  el("actionName").textContent = actionNames[active.action_id] || active.action_id;
  el("timeline").replaceChildren(...active.frames.map((frame, index) => {
    const button = node("button", String(frame.index).padStart(3, "0"));
    button.type = "button";
    button.dataset.state = frame.visual_status;
    button.dataset.available = frame.available;
    button.dataset.frame = index;
    button.title = frame.frame_id + " · " + (queueStates[frame.queue_state] || frame.queue_state);
    button.addEventListener("click", () => selectFrame(index));
    return button;
  }));
  highlightFrame();
}

function selectAction(action) {
  stop(false);
  session.action = action;
  session.index = 0;
  renderNavigation();
  selectFrame(0);
}

function setStageAvailability(frame) {
  el("frameState").dataset.state = frame?.visual_status || "UNKNOWN";
  el("frameState").textContent = frame
    ? (states[frame.visual_status] || frame.visual_status) + " · " + (queueStates[frame.queue_state] || frame.queue_state)
    : "未选择";
}

function lastSyncedEvent() {
  const hash = session.detail?.job.output_hash;
  return session.detail?.events.find((event) => event.output_hash === hash && event.sync_state === "SYNCED");
}

function renderInspector(detail) {
  const tech = el("technical");
  const history = el("history");
  const form = el("reviewForm");
  setStageAvailability(activeFrame());
  tech.replaceChildren();
  history.replaceChildren();
  form.hidden = true;
  if (!detail) return;
  const {job, quality, events} = detail;
  const canvas = quality.checks.size || [];
  const technicalLabel = quality.runtime_status === "PASS" ? "Q5 技术检查通过"
    : quality.runtime_status === "REWORK" ? "Q5 发现待处理问题" : "Q5 等待生成文件";
  tech.append(node("p", technicalLabel));
  if (canvas.length) {
    tech.append(node("p", canvas.join(" × ") + " · " + (quality.alpha_verified ? "Alpha 已核验" : "Alpha 待处理")));
  }
  if (quality.source_identity_issues.length) {
    tech.append(node("p", "身份原画检查异常，请核对原始文件和哈希。"));
  }
  const warnings = [
    ...(quality.checks.issues || []).map((issue) => issues[issue] || issue),
    ...quality.duplicate_frames.map((duplicate) => duplicate.frame_id + " · " + duplicate.kind),
    ...quality.neighbor_warnings.map((warning) => warning.neighbor + " · " + (issues[warning.signal] || warning.signal)),
  ];
  if (warnings.length) {
    const list = node("ul");
    list.append(...warnings.map((warning) => node("li", warning)));
    appendDetails(tech, "检测记录 (" + warnings.length + ")", list);
  }
  const similarities = Object.entries(quality.similarity_crop_mae);
  if (similarities.length) {
    const list = node("ul");
    list.append(...similarities.map(([region, score]) => {
      const label = Array.from(el("region").options).find((option) => option.value === region)?.text || region;
      return node("li", label + " · 像素平均差 " + score.toFixed(2) + "/255");
    }));
    appendDetails(tech, "原画区域辅助比对", list);
  }
  if (job.design_pose) {
    appendDetails(tech, "计划姿态坐标", node("pre", JSON.stringify({pose: job.design_pose, foot_contacts: job.foot_contacts}, null, 2)));
  }
  if (job.prompt) appendDetails(tech, "生成提示", node("p", job.prompt));
  const latest = lastSyncedEvent();
  if (job.output_hash && ["generated", "approved", "rework"].includes(job.state)) {
    form.hidden = false;
    el("pass").disabled = job.state === "rework" || quality.runtime_status !== "PASS" || quality.source_identity_issues.length > 0;
    el("rework").disabled = job.state === "rework";
    el("reject").disabled = job.state === "rework";
    el("requeue").hidden = latest?.decision !== "REWORK" || job.state !== "rework";
    el("defect").value = latest?.note || "";
    for (const input of el("reviewChecks").querySelectorAll("input")) {
      input.checked = latest?.checks.includes(input.value) || false;
    }
  }
  if (events.length) history.append(node("h3", "版本记录"));
  for (const event of events) {
    const eventElement = node("article");
    eventElement.className = "event";
    const status = event.sync_state === "SYNCED" ? "" : " · " + event.sync_state;
    eventElement.append(node("strong", (states[event.decision] || event.decision) + status));
    if (event.note) eventElement.append(node("p", event.note));
    if (event.sync_error) eventElement.append(node("p", event.sync_error));
    eventElement.append(node("p", new Date(event.recorded_at).toLocaleString("zh-CN")));
    const open = node("button", "查看版本 " + event.output_hash.slice(0, 8));
    open.type = "button";
    open.addEventListener("click", async () => {
      const requested = session.detailsRequest;
      try {
        const image = await loadedImage(frameURL(event, "history"));
        if (requested !== session.detailsRequest) return;
        session.historyImage = image;
        session.historyQuality = event.quality;
        session.historyLabel = "历史版本 " + event.output_hash.slice(0, 12) + " · " + (states[event.decision] || event.decision);
        renderStage();
        const current = node("button", "回到当前版本");
        current.type = "button";
        current.addEventListener("click", () => {
          session.historyImage = null;
          session.historyQuality = null;
          session.historyLabel = "";
          current.remove();
          renderStage();
        });
        eventElement.append(current);
      } catch { feedback("历史文件无法读取"); }
    });
    eventElement.append(open);
    history.append(eventElement);
  }
}

async function loadDetails() {
  const frame = activeFrame();
  const request = ++session.detailsRequest;
  session.detail = null;
  session.historyImage = null;
  session.historyQuality = null;
  session.historyLabel = "";
  session.exactImage = null;
  session.pin = null;
  highlightFrame();
  renderStage();
  renderInspector(null);
  if (!frame) return;
  if (frame.available) {
    loadedImage(frameURL(frame, "frame")).then((image) => {
      if (request !== session.detailsRequest) return;
      session.exactImage = image;
      renderStage();
    }).catch(() => {
      if (request === session.detailsRequest) el("stageStatus").textContent = "文件无法解码";
    });
  }
  try {
    const detail = await api("/api/frame/" + encodeURIComponent(frame.frame_id));
    if (request !== session.detailsRequest) return;
    session.detail = detail;
    renderInspector(detail);
    if (session.exactImage) renderStage();
  } catch (error) { feedback(error.message); }
}

function selectFrame(index) {
  if (!session.action) return;
  stop(false);
  session.index = Math.max(0, Math.min(session.action.frames.length - 1, index));
  el("playStats").textContent = "";
  void loadDetails();
}

async function refresh() {
  stop(false);
  const overview = await api("/api/overview");
  const actionId = session.action?.action_id;
  session.overview = overview;
  el("masters").hidden = !overview.has_master_review;
  session.action = overview.actions.find((action) => action.action_id === actionId) || overview.actions[0];
  session.index = Math.min(session.index, Math.max(0, (session.action?.frames.length || 1) - 1));
  const frames = overview.actions.flatMap((action) => action.frames);
  el("batchSummary").textContent = frames.filter((frame) => frame.available).length + "/" + overview.frame_count
    + " 帧已生成 · " + frames.filter((frame) => frame.visual_status === "PASS").length + " 帧已审核通过";
  checklist(overview.review_groups);
  renderNavigation();
  await loadDetails();
}

function requestPreview(frame) {
  if (!frame.available) return null;
  const key = frame.output_hash;
  if (session.thumbCache.has(key)) return session.thumbCache.get(key).image;
  if (session.loading >= 6) return null;
  const item = {image: null};
  session.thumbCache.set(key, item);
  session.loading++;
  loadedImage(frameURL(frame, "preview")).then((image) => { item.image = image; })
    .catch(() => { item.failed = true; })
    .finally(() => { session.loading--; });
  return null;
}

function prefetch(index) {
  const frames = session.action.frames;
  const desired = new Set();
  for (let offset = -2; offset < 17; offset++) {
    let position = index + offset;
    if (position >= frames.length && el("loop").checked) position %= frames.length;
    const frame = frames[position];
    if (!frame) continue;
    desired.add(frame.output_hash);
    requestPreview(frame);
  }
  for (const [key, item] of session.thumbCache) {
    if (!desired.has(key) && (item.image || item.failed)) session.thumbCache.delete(key);
  }
}

function stop(load = true) {
  if (!session.timer) return;
  cancelAnimationFrame(session.timer.request);
  session.timer = null;
  el("play").textContent = "播放 24 FPS";
  if (load) void loadDetails();
}

function play() {
  if (session.timer) {
    stop();
    return;
  }
  const action = session.action;
  if (!action) return;
  if (session.index === action.frames.length - 1) session.index = 0;
  const timer = {startIndex: session.index, start: null, request: null, presented: 0};
  session.timer = timer;
  session.detailsRequest++;
  session.historyImage = null;
  session.historyQuality = null;
  session.historyLabel = "";
  session.detail = null;
  renderInspector(null);
  el("play").textContent = "暂停";
  prefetch(session.index);
  let lastDisplayed = null;
  function tick(now) {
    if (session.timer !== timer) return;
    timer.start ??= now;
    const elapsed = now - timer.start;
    const position = timer.startIndex + Math.floor(elapsed * action.fps / 1000);
    const outside = position >= action.frames.length;
    if (outside && !el("loop").checked) {
      session.index = action.frames.length - 1;
      stop();
      return;
    }
    const index = position % action.frames.length;
    session.index = index;
    const frame = action.frames[index];
    prefetch(index);
    const image = requestPreview(frame);
    const renderKey = position + ":" + Boolean(image);
    if (renderKey !== lastDisplayed) {
      lastDisplayed = renderKey;
      draw(stage, image);
      highlightFrame();
      if (image) {
        timer.presented++;
        el("stageStatus").textContent = frame.frame_id;
      } else {
        el("stageStatus").textContent = frame.available ? "未赶上这一帧的显示时刻" : "该帧尚未生成";
      }
      if (elapsed >= 1000) {
        el("playStats").textContent = "目标 " + action.fps + " FPS · 已绘制 " + (timer.presented * 1000 / elapsed).toFixed(1) + " 帧/秒";
      }
    }
    timer.request = requestAnimationFrame(tick);
  }
  timer.request = requestAnimationFrame(tick);
}

async function submit(decision) {
  if (submitting) return;
  const detail = session.detail;
  if (!detail?.job.output_hash) return;
  const payload = {
    frame_id: detail.job.frame_id, output_hash: detail.job.output_hash,
    last_event_id: lastSyncedEvent()?.id || null, decision, note: el("defect").value,
    checks: Array.from(el("reviewChecks").querySelectorAll("input:checked"), (input) => input.value),
  };
  submitting = true;
  try {
    await api(decision === "REQUEUE" ? "/api/requeue" : "/api/review", {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(payload),
    });
    await refresh();
    feedback("审核已记录为" + states[decision]);
  } catch (error) { feedback(error.message); }
  finally { submitting = false; }
}

el("refresh").addEventListener("click", () => refresh().catch((error) => feedback(error.message)));
el("play").addEventListener("click", play);
el("prev").addEventListener("click", () => selectFrame(session.index - 1));
el("next").addEventListener("click", () => selectFrame(session.index + 1));
el("background").addEventListener("change", (event) => { artboards.dataset.bg = event.target.value; });
el("toggleReference").addEventListener("click", async (event) => {
  const reference = el("reference");
  const control = event.currentTarget;
  reference.hidden = !reference.hidden;
  control.setAttribute("aria-pressed", String(!reference.hidden));
  if (!reference.hidden && !session.sourceImage) {
    try { session.sourceImage = await loadedImage("/media/source"); }
    catch { feedback("身份原画无法读取"); }
  }
  if (!reference.hidden) draw(sourceCanvas, session.sourceImage, true);
});
el("region").addEventListener("change", () => { session.pin = null; if (!session.timer) renderStage(); });
el("zoom").addEventListener("input", (event) => {
  el("zoomValue").textContent = Number(event.target.value).toFixed(1) + "×";
  if (!session.timer) renderStage();
});
stage.addEventListener("click", (event) => {
  const sample = session.cropInfo.get(stage);
  if (session.timer || !sample) return;
  const rect = stage.getBoundingClientRect();
  const fit = Math.min(rect.width / stage.width, rect.height / stage.height);
  const x = (event.clientX - rect.left - (rect.width - stage.width * fit) / 2) / fit;
  const y = (event.clientY - rect.top - (rect.height - stage.height * fit) / 2) / fit;
  const dx = (x - sample.destX) / sample.destW;
  const dy = (y - sample.destY) / sample.destH;
  if (dx < 0 || dy < 0 || dx > 1 || dy > 1) return;
  session.pin = [(sample.x + sample.width * dx) / sample.image.width,
    (sample.y + sample.height * dy) / sample.image.height];
  if (Number(el("zoom").value) < 2) {
    el("zoom").value = "2";
    el("zoomValue").textContent = "2×";
  }
  renderStage();
});
for (const [id, decision] of Object.entries({pass: "PASS", rework: "REWORK", reject: "REJECT", requeue: "REQUEUE"})) {
  el(id).addEventListener("click", () => submit(decision));
}
document.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      event.target.closest("input, textarea, select, button, a, summary")) return;
  if (event.code === "Space") {
    event.preventDefault();
    play();
  } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    selectFrame(session.index + (event.key === "ArrowRight" ? 1 : -1));
  }
});

refresh().catch((error) => feedback(error.message));
