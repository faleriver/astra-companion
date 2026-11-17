"use strict";

const el = (id) => document.getElementById(id);
const names = {
  HEART_001: "双手比心", ARMS_CROSSED_001: "优雅抱臂", WALK_001: "优雅行走",
  JUMP_LAND_001: "起跳与落地", DANCE_001: "优雅舞蹈", WINGS_001: "展翼与收翼",
};

function mediaURL(draft, type) {
  return "/drafts/media/" + encodeURIComponent(draft.id) + "/" + type;
}

function selectDraft(draft, control) {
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
    button.addEventListener("click", () => selectDraft(draft, button));
    el("draftActions").append(button);
  }
  selectDraft(drafts[0], el("draftActions").firstElementChild);
}

loadDrafts().catch((error) => {
  el("draftSummary").textContent = "无法读取试片 · " + error.message;
});
