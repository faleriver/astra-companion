# AC1 — Astra Companion

Implementation started 2026-11-01, Asia/Shanghai. User authorized installation and
local implementation. NVIDIA/system Python/proxy/desktop configuration retained.

## Current companion experience — web sources, conversation Thinking and automatic memory

2026-11-05: the desktop can search DuckDuckGo from a dedicated panel or an explicit
chat request. Search sends only the public query for that turn; the answer is
based on actual returned snippets and includes the sources. Deep mode applies to
subsequent text and voice requests in the same conversation. A new conversation
starts in normal mode. Layout preferences and reading position also work across
the workspace and pet transitions.

This installation enables automatic memory capture and the close companion style
at the user's request. Automatic capture is limited to eligible user statements
in new desktop conversations, with a notification and undo after a real save.
The saved library still supports correction, deletion and manual review. Private
file reading and inactive administrator guidance are available through structured
tools; file writes and commands still require per-action confirmation.

See [COMPANION_FEATURES.md](docs/COMPANION_FEATURES.md) for use, runtime evidence,
and feature controls.

## Application experience — shared workspace and confirmed navigation

2026-11-05: unified normal-window workspace and pet chat, runtime conversation
sidebar/search, readable headings/lists/code with explicit copy feedback, starter
cards that only fill drafts, command search, categorized settings and contextual
connection recovery. Create/load ACKs are bound to real history IDs and request
nonces; uncertain navigation blocks text and audio, preserving the draft.

Full engineering regression: 610 passed; final desktop after four additional
presentation cases: 196 passed. Types, Electron/Web builds, 9 live history
protocol cases, native recovery and exact denied approval checks passed.

The original entry, Gemma, CPU speech, Live2D, memory consent and per-action
approvals remain. Runtime chat history still clears on backend restart; no silent
chat persistence or memory enabling was added. Model instruction-following and
technical accuracy are not newly accepted. See [APP_EXPERIENCE.md](docs/APP_EXPERIENCE.md)
for actual results and retained failed samples.

## Current character — desktop gestures, light appearance and Unicode emoji

2026-11-03: retained mao_pro with four local gesture sequences and a desktop
feather menu. Visible collapsed natural-idle pets occasionally look around;
focus/quiet/off/reduced-motion, activity and interaction suppress or defer it.
Light facial presets preserve explicit emotions and WAV lips. A tested extra
canvas filter produced an edge artifact and was removed from the final build.

Unicode transport already worked in the original first answer; the increment
clarifies the presentation prompt and uses grapheme-preserving color emoji text
rendering. A real native input/send/reply visibly rendered a yellow sparkle.
576 regressions, types, Electron/Web builds and actual menu/alpha/drag checks pass.
Existing voice, consent and per-action confirmation remain; physical audio and
model technical accuracy are not newly accepted. See [CHARACTER_BEHAVIOR.md](docs/CHARACTER_BEHAVIOR.md).

## Current presentation — compact chat and smooth character motion

2026-11-02: refined dark chat presentation, SVG controls, clearer message hierarchy,
responsive composer height, dark thin scrollbars and small-window fallback.
Natural/quiet/off visual modes replace stacked large Idle/breath animation with
bounded smooth poses. Local-canvas gaze returns to centre, a click nods and opens
chat, and dragging/transparent clicks remain separate. Reduced motion and work
focus reduce movement. Original blink/expression/physics/real WAV lip path remains.

549 regressions pass (137 desktop, 15 new motion/gesture cases), typechecks and
Electron/Web builds pass. Real owned-window input/alpha/drag checks and three
rendered character frames pass within their documented software scope. Settings,
model identity and per-action confirmation are preserved. No new physical audio
or model-quality acceptance is claimed. See [VISUAL_MOTION.md](docs/VISUAL_MOTION.md).

## Current product controls — memory, permissions and settings

2026-11-02: unified Settings & Activity, saved/pending memory views, search,
readable sources, advanced metadata, native approval cards and true receipts.
Per-chat use/proposal preferences are enforced by the backend and authoritative
ACKs; a pending/failed policy blocks text/audio submission. Policy changes stop
the old turn and clear old model context while retaining visible chat. Reconnect
reapplies in-RAM preferences; explicit new chats reset them, without changing
global consent. Settings drafts survive tab/close in RAM. Offline/unknown states
do not masquerade as success or disabled authority.

534 regressions, 7 authenticated live backend protocol checks, typechecks and
Electron/Web builds pass. Actual own-window captures verify settings, memory,
access scope and a pending command card. The synthetic command was denied, never
executed. Global memory remains off, full-host access/per-action approvals and
Gemma/CPU speech/Live2D remain. No new model-quality or physical audio acceptance
claim; installation packages are not rebuilt. See [PRODUCT_UX.md](docs/PRODUCT_UX.md).

## Current desktop pet — transparent corner character, shared chat accepted

2026-11-02: original desktop entry defaults to a 320x460 transparent corner pet.
Character click expands chat in the same session; drag moves the window; menu
offers corners, pinning, normal-window fallback and exit. Native voice, CPU ASR/TTS,
Thinking, memory and per-action permission mechanisms are retained. Pending host
operations auto-expand the approval panel and remain unexecuted until approved.

Final 491 regressions pass with no failures/skips (94 desktop, 5 compatibility).
Actual alpha/X11/drag checks pass. User confirmed native click, text, audible
voice and mouth motion; real audio diagnostics agree. The first failed user
check is retained as a reason for the later startup and interaction fixes.
An exact-executable AppArmor userns profile permits the normal Ubuntu entry to
start Chromium's sandbox; global restrictions and GNOME Wayland are retained.
See [PET_MODE.md](docs/PET_MODE.md) for evidence and controls. Temporary capture
diagnostics are disabled for final normal use. Existing model accuracy limits
remain, and historical binary packages were not rebuilt in this increment.

## Current host access — full paths and root, per-action confirmation

2026-11-02: user explicitly authorized full host/root access and selected native
confirmation for every file write and command. The independent root-owned helper
is installed and administrator sessions follow the current Core lifetime; a
reboot requires reopening the session in native permissions. GUI,
model, speech and Core remain UID1000; host tools can explicitly request UID0.
Model tools cannot start the root session or approve themselves. Existing scoped
project tools, memory consent, Thinking, speech and expression fixes are retained.

Final regression: 458 passed, no failures/skips; typechecks pass. Five isolated
real-root checks passed. Production proposals remain unexecuted until confirmed;
the live Gemma root-read path passed after one targeted routing repair, with the
original failed sample retained. Original desktop entry and Live2D first frame
are ready. Administrator access ends with Core and can be reopened or closed in
the native permissions page. See [HOST_ACCESS.md](docs/HOST_ACCESS.md) for actual
evidence, commands, lifecycle and limitations; model technical accuracy is still
not fully accepted.

## MT1 current state — Gemma retained, memory and Thinking implemented

The model and full digest remain the restored Gemma profile. MT1 adds versioned
consent previews, bounded relevant memory bundles, scoped dependencies, revision
invalidation, selected-range unverified summary candidates and true per-turn
normal/deep native thinking. User memory is not enabled automatically; production
entities remain empty. No historical G12/Q9 rollback is run.

The first-answer technical ledger retains eight attempts: Java still does not
fully pass its fixed rubric, one deep answer times out, and all four exact Go
functions pass offline boundaries while one explanation remains incomplete.
No quality retries or answer injection into memory/persona are used.
Final functional, resources, source versions, regression counts, original desktop
entry, playback and feature-only recovery evidence are in MT1_DEPLOY_REPORT.

## Q9 historical state — candidate FAILED, actual incremental restoration complete

2026-11-01: qwen3.5:9b-q4_K_M full digest
56671c2ab9385f9cfcb404638e32cd62d88e3501d44822208363c010179a3c90
was tested with exactly six fixed default first answers. Both Java originals and
its variant fail; both Go original functions pass8/8 boundaries, with explanation
errors separately recorded; Go variant does not compile. One independent think
true diagnostic exhausted768 tokens with no final answer. No quality retries.

Qwen snapshot retrieval/cancel/CPU speech/Web playback worked; its no-call reminder
falsely claimed a pending proposal and the required proposal check failed. Core
never executed a reminder. The independent no-call-success guard is retained.

Q9 incremental recovery really ran, restoring the original Gemma profile/lock and
Ollama fields while retaining engineering/source fixes and user data. No full G12
rollback was run. Original GNOME entry starts restored Gemma; its previous G3
failure remains. Current keep_alive is the restored300 seconds, not an unverified
30-minute product promise. Final229 engineering regressions pass with no skips;
this does not turn model-quality failures into acceptance. See Q9_DEPLOY_REPORT.

## G12 baseline — historical integration / full acceptance NOT MET

2026-11-01: default `gemma4:12b-it-qat`, full digest
`38044be4f923e5a55264ed7df4eaac2676651a905f735197c504045140c02bd3`.
The original GNOME entry starts all four owned services and the Live2D first frame.
G1/G2/G4/G5/G6/G7/G8 pass within their documented software scope; G3 Java/Go
technical accuracy fails, including the one Redisson clarification. Original
answers and manual counterexamples are retained; no all-green acceptance claim.
Final unique regression: 181 passed, no failures/skips; typechecks pass.
The full suite passed167, then14 offline-recovery cases were added and the
affected57-case configuration/resource/recovery group passed again. CPU ASR/TTS,
voice settings, grants, memory settings and user database remain intact.
GPU/CPU mixed inference: initially 27/49, finally 25/49 layers on GPU.
Real-persona hot first text about 0.8s; initial cold first text 55.654s.
See `docs/G12_DEPLOY_REPORT.md` for full evidence, limitations and one-command
source/config/runtime rollback. No old model was loaded for comparison.

## Original AC1 stage results — historical baseline

| Phase | Status | Evidence |
|---|---|---|
| P0 environment / baseline | DONE | Exact upstream v1.2.1, isolated Python 3.12, pinned Instruct-2507 Q4 model, live GPU chat |
| P1 window / Live2D / voice | DONE | User confirmed native character, text, physical microphone, audible reply and mouth motion after fixes |
| P2 policy / approvals / MCP | DONE | Separate role tokens, safe paths, hash/nonce approvals, 42 Core regressions and actual MCP transport |
| P3 read-only programming | DONE | Actual model read synthetic Java and cited PriceService.java:5; temporary grant revoked |
| P4 system assistant | DONE | Real GPU snapshot answered via model; service/app allowlists tested with fixtures; no real user allowlist added |
| P5 study / tasks / reminders | DONE | SQLite reference quizzes, tasks/reminders/focus; function/restart tests passed; no adaptive model-generated curriculum |
| P6 consented memory | DONE | Actual model honored accepted Go preference in isolated Core; disable removed context; real memory stays off |
| P7 desktop / packaging | DONE (window delivery) | Native visual/audio USER_CONFIRMED; AppImage/deb built and contents validated; unsupported overlay capabilities remain false |

Private roots, cloud data transfer, and login autostart are disabled by default.
The task package is retained in `task-package/`; runtime changes follow the reviewed
implementation contract in `docs/IMPLEMENTATION_CONTRACT.md`.

## Actual acceptance and open findings

- Automated regression snapshot: 99 passed, 0 failed, 0 skipped; type checks pass
  (55 Core/launcher + 18 backend + 26 desktop, including playback regressions).
- Actual model chat, GPU tool, authorized fixture read, consented-memory answer and
  synthetic WS speech round-trip passed. See `tests/backend_*_results.json`.
- Native user confirmed Live2D/assistant button, text chat and physical microphone.
- Initial no-sound/no-mouth failure was fixed with a visible, Core-confirmed voice
  switch, ordered media events, explicit playback diagnostics and in-memory WAV
  lip parsing. The user then confirmed both sound and mouth movement work. Voice
  quality tuning was explicitly deferred by the user. Native diagnostics showed
  enabled=true, playing/ended success and lip_ready=true; recording stopped after send.
- Work/rest mode propagation observed, stable target frame rates unverified. Early
  failed/mixed sampling evidence is retained, not relabeled as passing.
- Global Wayland placement/always-on-top/transparency/click-through are not promised;
  ordinary window remains the stable delivery. No GNOME extension installed.
- User data/grants audit: empty project/app/service lists and memory disabled;
  voice output is now explicitly enabled by the user's test. Tests use fixtures
  and isolated instances. No autostart enabled and no driver/global-proxy changes.
