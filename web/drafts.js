"use strict";

const el = (id) => document.getElementById(id);
const names = {
  HEART_001: "双手比心", ARMS_CROSSED_001: "优雅抱臂", WALK_001: "优雅行走",
  JUMP_LAND_001: "起跳与落地", DANCE_001: "优雅舞蹈", WINGS_001: "展翼与收翼",
};
let currentDraft;
let timeline = [];

function mediaURL(draft, type) {
  return "/drafts/media/" + encodeURIComponent(draft.id) + "/" + type;
}

function showFrame(frameIndex) {
  const index = Math.min(timeline.length - 1, Math.max(0, frameIndex));
  const item = timeline[index];
  if (!item) return;
  el("draftScrub").value = index;
  el("draftBack").disabled = index === 0;
  el("draftNext").disabled = index === timeline.length - 1;
  const kind = item.source_kind === "identity_reference" ? "原姿参考"
    : item.drawing ? "独立画" : item.has_png ? "保持上一张" : "尚无画";
  el("draftFrameInfo").textContent = [
    item.frame_id, item.phase, kind, item.displayed_frame_id !== item.frame_id ? item.displayed_frame_id : null,
  ].filter(Boolean).join(" · ");
  const image = el("draftFrame");
  const link = el("draftFrameLink");
  image.hidden = link.hidden = !item.has_png;
  if (item.has_png) {
    const url = "/drafts/frame/" + encodeURIComponent(currentDraft.id) + "/" + index;
    image.src = link.href = url;
    image.alt = item.displayed_frame_id || "试片帧";
  } else {
    image.removeAttribute("src");
    link.removeAttribute("href");
  }
}

async function selectDraft(draft, control) {
  currentDraft = draft;
  timeline = [];
  el("draftFrames").hidden = true;
  for (const item of el("draftActions").children) item.removeAttribute("aria-current");
  control.setAttribute("aria-current", "true");
  el("draftActionName").textContent = names[draft.action_id] || draft.action_id;
  const properties = [];
  if (draft.fps !== null) properties.push(draft.fps + " FPS");
  if (draft.exposure_count !== null) properties.push(draft.exposure_count + " 个曝光");
  if (draft.unique_rgba_frames !== null) properties.push(draft.unique_rgba_frames + " 张独立透明 PNG");
  el("draftMeta").textContent = properties.join(" · ");
  el("draftVideo").src = mediaURL(draft, "video");
  el("draftSheet").src = mediaURL(draft, "contact");
  el("draftSheetLink").href = mediaURL(draft, "contact");
  el("draftManifest").href = mediaURL(draft, "manifest");
  el("draftContent").hidden = false;
  if (!draft.has_timeline) return;
  const response = await fetch("/api/drafts/" + encodeURIComponent(draft.id));
  if (!response.ok) throw new Error("逐帧数据状态 " + response.status);
  const data = await response.json();
  if (currentDraft !== draft) return;
  timeline = data.timeline;
  el("draftScrub").max = timeline.length - 1;
  showFrame(0);
  el("draftFrames").hidden = false;
}

async function loadDrafts() {
  const response = await fetch("/api/drafts");
  if (!response.ok) throw new Error("状态 " + response.status);
  const {drafts} = await response.json();
  if (!drafts.length) {
    el("draftSummary").textContent = "离线试片等待导出";
    return;
  }
  el("draftSummary").textContent = drafts.length + " 段可审试片";
  for (const draft of drafts) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "action-link";
    button.textContent = names[draft.action_id] || draft.action_id;
    if (draft.version) {
      const label = document.createElement("small");
      label.textContent = draft.version.startsWith("builtin-round-")
        ? "内置生图 · 第 " + draft.version.slice("builtin-round-".length) + " 批"
        : draft.version;
      button.append(label);
    }
    button.addEventListener("click", () => {
      selectDraft(draft, button).catch((error) => {
        if (currentDraft === draft) el("draftMeta").textContent = error.message;
      });
    });
    el("draftActions").append(button);
  }
  await selectDraft(drafts[0], el("draftActions").firstElementChild);
}

function stepFrame(index) {
  const video = el("draftVideo");
  video.pause();
  showFrame(index);
  if (video.readyState > 0 && currentDraft.fps) {
    video.currentTime = selectedIndex() / currentDraft.fps;
  }
}

const selectedIndex = () => Number(el("draftScrub").value);
el("draftScrub").addEventListener("input", () => stepFrame(selectedIndex()));
el("draftBack").addEventListener("click", () => stepFrame(selectedIndex() - 1));
el("draftNext").addEventListener("click", () => stepFrame(selectedIndex() + 1));
el("draftBackground").addEventListener("change", (event) => {
  el("draftFrameStage").dataset.bg = event.target.value;
});

loadDrafts().catch((error) => {
  el("draftSummary").textContent = "无法读取试片 · " + error.message;
});
