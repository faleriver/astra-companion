# AC1 local changes · 2026-11-01

- Created an isolated project, pinned upstream v1.2.1 and Python 3.12 environments.
- Installed a SHA256-verified user-local Ollama runtime and CPU speech assets.
- Rejected a broad model tag that resolved to Thinking-2507; pinned explicit 4B
  Instruct-2507 and tested actual GPU Chinese answers and tool calls.
- Added Core policy, grants, approvals, audit, read-only project/system tools,
  tasks/reminders, basic reference quizzes and consented memory.
- Replaced permissive Electron boundaries with sandboxed renderer/narrow IPC,
  loopback authentication, local-only network defaults and text-only chat rendering.
- Added native assistant panels, ordinary window fallback and recoverable compact
  presentation without claiming unsupported Wayland overlay capabilities.
- Fixed runtime asset paths exposed by real browser testing, multi-window WS
  connection limits, and old VAD-gated microphone failure with manual PCM recording.
- Added owned process-group supervision, non-overwriting menu/unit installation,
  opt-in-only startup templates and reversible uninstall behavior.
- Speaker/lip-sync acceptance exposed an actual playback issue. Fixed visible voice
  setting acknowledgement, media abort ordering, queue cancellation and direct WAV
  buffer lip parsing; user then confirmed both sound and mouth movement. Voice
  quality tuning is deferred per the user's request.
