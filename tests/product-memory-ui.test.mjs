import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(
    readFileSync(new URL(file, import.meta.url), "utf8"),
    {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  ).outputText;
  vm.runInNewContext(code, {
    exports,
    require(name) {
      if (name in dependencies) return dependencies[name];
      throw new Error("Unexpected dependency: " + name);
    },
    ...globals,
  });
  return exports;
}

const jsx = {
  jsx: (type, props) => ({ type, props }),
  jsxs: (type, props) => ({ type, props }),
  Fragment: "fragment",
};

function collect(tree, predicate, result = []) {
  if (Array.isArray(tree)) {
    for (const item of tree) collect(item, predicate, result);
    return result;
  }
  if (!tree || typeof tree !== "object") return result;
  if (predicate(tree)) result.push(tree);
  collect(tree.props?.children, predicate, result);
  return result;
}

function textOf(tree) {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (Array.isArray(tree)) return tree.map(textOf).join("");
  if (!tree || typeof tree !== "object") return "";
  return textOf(tree.props?.children);
}

test("legacy manual memory panel and footer memory clutter files are completely removed", () => {
  for (const rel of [
    "../src/renderer/src/components/astra/memory-panel.tsx",
    "../src/renderer/src/components/astra/memory-panel.css",
    "../src/renderer/src/components/astra/memory-presenter.ts",
    "../src/renderer/src/components/footer/memory-references.tsx",
    "../src/renderer/src/utils/auto-memory-notification.ts",
  ]) {
    assert.equal(existsSync(new URL(rel, import.meta.url)), false, `${rel} should be deleted`);
  }
  const footerSrc = readFileSync(new URL("../src/renderer/src/components/footer/footer.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(footerSrc, /composer-memory|MemoryReferences|astra-open-memory/);
  const controlsSrc = readFileSync(new URL("../src/renderer/src/components/footer/session-controls.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(controlsSrc, /本聊天的记忆|记忆待确认|管理.*已保存记忆/);
});

test("character settings cleanly display auto dialogue style summary, single toggle, and reset action", async () => {
  const navigation = load("../src/renderer/src/components/astra/settings-navigation.ts");
  const updates = [];
  let resetCalls = 0;
  let stateIndex = 0;
  const mockState = {
    projects: [],
    todos: [],
    reminders: [],
    memories: [{ id: "m1", content: "用户偏好吃辣" }],
    memory_proposals: [],
    approvals: [],
    settings: { enable_memory: true, auto_memory_enabled: true, companion_style: "close", voice_enabled: false },
    study_sessions: [],
    audit: [],
    services: [],
    apps: [],
    focus: "rest",
    dialogue_style: { summary: "偏好轻松直接、技术问题先看结论再看例子" },
  };
  const states = [
    true,        // open
    "角色",      // tab
    true,        // checkedConnection
    true,        // hasState
    mockState,   // state
    true,        // connected
  ];
  const { default: AstraPanel } = load(
    "../src/renderer/src/components/astra/astra-panel.tsx",
    {
      react: {
        lazy: () => () => null,
        Suspense: "suspense",
        useState(initial) {
          const i = stateIndex++;
          return [i < states.length ? states[i] : initial, () => {}];
        },
        useRef: (v) => ({ current: v }),
        useEffect() {},
        useCallback: (fn) => fn,
      },
      "react/jsx-runtime": jsx,
      "react-icons/fi": Object.fromEntries(
        ["FiArrowLeft", "FiX", "FiSliders", "FiUser", "FiShield", "FiCheckSquare", "FiBook", "FiClock", "FiRefreshCw", "FiCheckCircle", "FiGlobe", "FiImage"].map((k) => [k, "svg"]),
      ),
      "@/context/vad-context": { useVAD: () => ({ micOn: false }) },
      "@/context/mode-context": { useMode: () => ({ mode: "window", setMode() {}, setChatOpen() {} }) },
      "@/services/websocket-service": { wsService: { getCurrentState: () => "OPEN" } },
      "./model-status": { default: () => null },
      "@/utils/voice-output": { setVoiceOutputEnabled() {} },
      "@/utils/generation-session": { generationSession: { revisionChanged: () => false } },
      "./host-access-panel": { default: () => null },
      "./approval-panel": { default: () => null },
      "@/utils/companion-status": { companionStatus: { update() {} } },
      "./character-motion-settings": { default: () => null },
      "./character-appearance-settings": { default: () => null },
      "./settings-navigation": navigation,
      "../search/web-search-panel": { default: () => null },
      "./astra-panel.css": {},
      "@/product.css": {},
      "./settings-workspace.css": {},
    },
    {
      window: {
        astra: {
          state: async () => ({ ok: true, data: mockState }),
          updateSettings: async (p) => { updates.push(p); return { ok: true, data: p }; },
          resetAutoMemory: async () => { resetCalls += 1; return { ok: true, data: { cleared: true } }; },
        },
      },
    },
  );

  const tree = AstraPanel();
  const fullText = textOf(tree);
  assert.match(fullText, /自动对话风格与记忆/);
  assert.match(fullText, /偏好轻松直接、技术问题先看结论再看例子/);
  assert.match(fullText, /已自动沉淀 1 条长期记忆/);

  const autoCheckbox = collect(tree, (n) => n.type === "input" && n.props?.type === "checkbox")[0];
  assert.equal(autoCheckbox.props.checked, true);
  autoCheckbox.props.onChange({ target: { checked: false }, nativeEvent: { isTrusted: true } });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(JSON.parse(JSON.stringify(updates)), [{ enable_memory: false, auto_memory_enabled: false }]);

  const resetBtn = collect(tree, (n) => n.type === "button" && textOf(n) === "重置风格与记忆")[0];
  assert.ok(resetBtn);
  resetBtn.props.onClick({ isTrusted: true });
  await new Promise((r) => setImmediate(r));
  assert.equal(resetCalls, 1);
});
