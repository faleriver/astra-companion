import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";

const require = createRequire(import.meta.url);
function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  vm.runInNewContext(code, {
    exports,
    require(name) {
      if (name in dependencies) return dependencies[name];
      if (name === "react" || name === "react/jsx-runtime")
        return require(name);
      throw new Error(`Unexpected import ${name}`);
    },
    ...globals,
  });
  return exports;
}
const p = load("../src/renderer/src/components/astra/memory-presenter.ts");
const hash = "a".repeat(64);
const row = {
  id: "memory-1",
  type: "preference",
  content: "先举例，再解释原理。",
  version: 2,
  content_hash: hash,
  source_kind: "user_message",
  source_status: "selected_user_statement_candidate",
  scope: { kind: "personal" },
  topic_tags: ["Go", "学习"],
  expires_at: null,
};
const copy = (value) => JSON.parse(JSON.stringify(value));

test("friendly source labels do not promote model proposals or unknown origin to a verified fact", () => {
  assert.equal(p.memorySourceLabel(row), "来自你的发言");
  assert.equal(
    p.memorySourceLabel({ source_kind: "model_proposal" }),
    "Astra 的建议",
  );
  assert.equal(
    p.memorySourceLabel({ source_kind: "anything-unrecognized" }),
    "来源未完整记录",
  );
  assert.equal(p.memoryKindLabel({ type: "summary" }), "摘要");
});

test("search uses actual contents, human labels, tags and authorized project labels", () => {
  assert.equal(p.memoryMatchesQuery(row, "  go  "), true);
  assert.equal(p.memoryMatchesQuery(row, "你的发言"), true);
  assert.equal(p.memoryMatchesQuery(row, "不存在"), false);
  const project = { ...row, scope: { kind: "project", id: "p1" } };
  assert.equal(
    p.memoryScopeLabel(project, [{ id: "p1", label: "计费服务" }]),
    "项目：计费服务",
  );
  assert.equal(
    p.memoryMatchesQuery(project, "计费", [{ id: "p1", label: "计费服务" }]),
    true,
  );
  assert.equal(p.memoryScopeLabel(project, []), "项目：指定项目");
});

test("candidate preview binds the current version and exact hash, including missing or malformed bindings", () => {
  const edit = { draft: p.draftFromMemory(row), version: 2, hash };
  assert.deepEqual(copy(p.proposalPreviewState(row, edit)), {
    hasBinding: true,
    stale: false,
    changed: false,
  });
  assert.equal(
    p.proposalPreviewState({ ...row, version: 3 }, edit).stale,
    true,
  );
  assert.equal(
    p.proposalPreviewState({ ...row, content_hash: "b".repeat(64) }, edit)
      .stale,
    true,
  );
  for (const changed of [
    { ...row, version: 0 },
    { ...row, version: "2" },
    { ...row, content_hash: "bad" },
  ])
    assert.equal(p.proposalPreviewState(changed).hasBinding, false);
  const modified = {
    ...edit,
    draft: { ...edit.draft, content: "现在先讲原理" },
  };
  assert.equal(p.proposalPreviewState(row, modified).changed, true);
});

test("draft normalization preserves explicit scope, replacement-independent fields and timezone-bound expiration", () => {
  const draft = {
    content: "  内容  ",
    kind: "topic",
    scopeId: " Go ",
    tags: "后端， 学习",
    expires: "2026-12-01T20:00:00+08:00",
  };
  assert.deepEqual(copy(p.memoryFields(draft)), {
    content: "内容",
    scope: { kind: "topic", id: "Go" },
    topic_tags: ["后端", "学习"],
    expires_at: "2026-12-01T12:00:00.000Z",
  });
  assert.deepEqual(
    copy(p.memoryFields({ ...p.blankMemoryDraft(), content: "偏好" })),
    {
      content: "偏好",
      scope: { kind: "personal" },
      topic_tags: [],
      expires_at: null,
    },
  );
  assert.throws(() => p.memoryFields({ ...draft, scopeId: " " }), /主题/);
  assert.throws(
    () => p.memoryFields({ ...draft, tags: Array(9).fill("标签").join(",") }),
    /8/,
  );
  assert.throws(
    () => p.memoryFields({ ...draft, expires: "2026-12-01T20:00:00" }),
    /时区/,
  );
});

function renderPanel({
  enabled = false,
  autoEnabled = false,
  feature = true,
  saved = [],
  pending = [],
  chatPreferences = {
    confirmed: true,
    pending: false,
    blocked: false,
    allow_proposals: true,
  },
} = {}) {
  const calls = [];
  const api = new Proxy(
    {},
    {
      get(_target, name) {
        return (...args) => {
          calls.push({ name, args });
          throw new Error("No API is allowed during rendering");
        };
      },
    },
  );
  const component = load(
    "../src/renderer/src/components/astra/memory-panel.tsx",
    {
      "./memory-presenter": p,
      "./memory-panel.css": {},
      "@/hooks/utils/use-generation-session": {
        useGenerationSession: () => ({
          features: { enabled: feature, memory_enabled: feature },
          transcript: [],
          candidate: null,
        }),
      },
      "@/utils/generation-session": {
        generationSession: { isBusy: () => false },
      },
      "@/services/websocket-service": {
        wsService: { getCurrentState: () => "OPEN" },
      },
      "@/context/vad-context": { useVAD: () => ({ micOn: false }) },
      "@/hooks/utils/use-session-memory": {
        useSessionMemory: () => chatPreferences,
      },
    },
    { window: { astra: api } },
  ).default;
  const state = {
    settings: { enable_memory: enabled, auto_memory_enabled: autoEnabled },
    mt1_memory_enabled: feature,
    memories: saved,
    memory_proposals: pending,
    projects: [],
  };
  return {
    html: renderToStaticMarkup(
      React.createElement(component, {
        state,
        busy: false,
        run: () => {
          throw new Error("No action during rendering");
        },
      }),
    ),
    calls,
  };
}

test("disabled memory renders manageable saved records without auto-enabling consent or making API calls", () => {
  const { html, calls } = renderPanel({ saved: [row] });
  assert.equal(calls.length, 0);
  assert.match(html, /已关闭/);
  assert.match(html, /先举例，再解释原理/);
  assert.match(html, /删除/);
  assert.match(html, /导出记忆/);
  assert.match(html, /开启后才能新增或使用记忆/);
  assert.match(html, /role="switch"[^>]*aria-label="使用长期记忆"/);
  assert.doesNotMatch(html, /role="switch"[^>]*checked/);
});

test("automatic memory shows committed consent and remains paused when long-term memory is off", () => {
  const auto = { ...row, source_kind: "auto_user_statement" };
  const disabled = renderPanel({ autoEnabled: true });
  const enabled = renderPanel({ enabled: true, autoEnabled: true, saved: [auto] });
  assert.match(disabled.html, /aria-label="从聊天中自动记住偏好"[^>]*disabled/);
  assert.match(disabled.html, /自动保存已暂停/);
  assert.match(enabled.html, /aria-label="从聊天中自动记住偏好"[^>]*checked/);
  assert.match(enabled.html, /从你的聊天中自动提取/);
  assert.equal(disabled.calls.length + enabled.calls.length, 0);
});

test("pending candidate remains explicitly unsaved with a separate confirmation and raw metadata folded into details", () => {
  const { html, calls } = renderPanel({
    enabled: true,
    pending: [
      { ...row, status: "pending", preview_expires_at: "2099-01-01T00:00:00Z" },
    ],
  });
  assert.equal(calls.length, 0);
  assert.match(html, /确认后才会记住/);
  assert.match(html, /尚未保存/);
  assert.match(html, /确认保存/);
  assert.match(html, /不保存/);
  assert.match(
    html,
    /<details class="memory-details"><summary>查看来源与详细信息<\/summary>/,
  );
  assert.match(html, /<details><summary>技术详情<\/summary>/);
  assert.doesNotMatch(html, /技术详情<\/summary><\/details>/);
});

test("untrusted text stays escaped, summary provenance stays unverified and feature-off consent remains revocable", () => {
  const malicious = {
    ...row,
    type: "summary",
    content: "<img src=x onerror=alert(1)>",
    source_kind: "chat_summary",
  };
  const { html, calls } = renderPanel({
    enabled: true,
    feature: false,
    saved: [malicious],
  });
  assert.equal(calls.length, 0);
  assert.match(html, /暂不可用/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /内容仍需核实/);
  assert.match(html, /role="switch"[^>]*checked/);
  assert.doesNotMatch(html, /aria-label="使用长期记忆"[^>]*disabled/);
});

test("chat-level proposal pause blocks only chat-sourced creation and does not revoke global consent or manual library controls", () => {
  const { html, calls } = renderPanel({
    enabled: true,
    saved: [row],
    chatPreferences: {
      confirmed: true,
      pending: false,
      blocked: false,
      allow_proposals: false,
    },
  });
  assert.equal(calls.length, 0);
  assert.match(html, /本聊天已暂停提出记忆候选/);
  assert.match(html, /<button disabled="">预览选中的内容<\/button>/);
  assert.match(html, /role="switch"[^>]*checked/);
  assert.match(html, /更正/);
  assert.match(html, /导出记忆/);
});

const receipt = {
  session_id: "current_chat", request_id: "current_turn", memory_id: row.id,
  version: 1, saved_memory_revision: 6,
};
const committed = {
  ...row, version: 1, status: "accepted", source_kind: "auto_user_statement",
  source_ref: { kind: "auto_user_statement", session_id: receipt.session_id, request_id: receipt.request_id },
};
const { GenerationSession } = load("../src/renderer/src/utils/generation-session.ts");

function notices() {
  const generationSession = new GenerationSession();
  generationSession.begin(receipt.request_id);
  const session = { confirmed: true, pending: false, blocked: false, session_id: receipt.session_id };
  const toasts = [];
  const deletes = [];
  const context = { data: { memory_revision: 6, memories: [committed] }, reads: 0 };
  const api = {
    async state() { context.reads++; return { ok: true, data: await context.data }; },
    async deleteMemory(params) {
      deletes.push(copy(params));
      return { ok: true, data: { id: params.memory_id, deleted: true } };
    },
  };
  const notification = load("../src/renderer/src/utils/auto-memory-notification.ts", {
    "@/components/ui/toaster": { toaster: {
      create: (toast) => toasts.push(toast),
      getVisibleToasts: () => toasts,
      dismiss: (id) => toasts.splice(toasts.findIndex((toast) => toast.id === id), 1),
    } },
    "./generation-session": { generationSession },
    "./history-navigation": { historyNavigation: { getSnapshot: () => ({ blocked: false }) } },
    "./session-memory": { sessionMemoryControls: { getSnapshot: () => session } },
  }, { window: { astra: api } });
  return { ...notification, context, deletes, generationSession, session, toasts };
}

test("automatic save notice comes from the matching persisted row, deduplicates and undoes that exact version", async () => {
  const n = notices();
  await n.notifyAutoMemorySaved({ ...receipt, content: "forged chat content" });
  await n.notifyAutoMemorySaved(receipt);
  assert.equal(n.toasts.length, 1);
  assert.equal(n.toasts[0].description, committed.content);
  assert.equal(n.generationSession.getSnapshot().active.invalidated, false);
  assert.equal(n.generationSession.getSnapshot().memory_revision, null);
  await n.toasts[0].action.onClick();
  assert.deepEqual(n.deletes, [{ memory_id: receipt.memory_id, expected_version: 1 }]);
  assert.equal(n.toasts.at(-1).title, "已撤销这条记忆");
});

test("wrong session, unknown or revoked request, stale Core state and forged source cannot produce a saved notice", async () => {
  const n = notices();
  await n.notifyAutoMemorySaved({ ...receipt, session_id: "other_chat" });
  await n.notifyAutoMemorySaved({ ...receipt, request_id: "unknown_turn" });
  assert.equal(n.context.reads, 0);
  n.context.data = { memory_revision: 5, memories: [committed] };
  await n.notifyAutoMemorySaved(receipt);
  n.context.data = {
    memory_revision: 6,
    memories: [{ ...committed, source_ref: { ...committed.source_ref, request_id: "another_turn" } }],
  };
  await n.notifyAutoMemorySaved(receipt);
  n.context.data = { memory_revision: 6, memories: [committed] };
  n.generationSession.stopRequested();
  await n.notifyAutoMemorySaved(receipt);
  assert.equal(n.context.reads, 2);
  assert.equal(n.toasts.length, 0);
});

test("session change during receipt verification and a corrected record during undo are both rejected", async () => {
  const old = notices();
  let complete;
  old.context.data = new Promise((resolve) => { complete = resolve; });
  const pending = old.notifyAutoMemorySaved(receipt);
  old.dismissAutoMemoryNotices();
  old.session.session_id = "next_chat";
  complete({ memory_revision: 6, memories: [committed] });
  await pending;
  assert.equal(old.toasts.length, 0);

  const current = notices();
  await current.notifyAutoMemorySaved(receipt);
  current.context.data = { memory_revision: 7, memories: [{ ...committed, version: 2 }] };
  await current.toasts[0].action.onClick();
  assert.equal(current.deletes.length, 0);
  assert.match(current.toasts.at(-1).title, /已变化/);
});
