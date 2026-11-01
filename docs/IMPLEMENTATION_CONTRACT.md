# AC1 implementation contract

The user authorized implementation on 2026-11-01. Preserve NVIDIA, system Python,
GNOME session and proxy settings. No private project is granted by this authorization.
Use synthetic fixtures. Cloud LLM/TTS, automatic startup and unrestricted shell remain off.

## Shared boundaries

- Backend: `upstream/Open-LLM-VTuber`, v1.2.1, Python 3.12, loopback port 12393.
- Desktop: `apps/desktop`, upstream frontend v1.2.1, a supported Electron release.
- Ollama: user-local install, loopback 11434, qwen3:4b, one loaded model/one request.
- Core: `services/core`, independent Python 3.12 package, SQLite/XDG state.
- Core transport: HTTP over Unix socket `$XDG_RUNTIME_DIR/astra-companion/core.sock`.
- Core creates `ui.token` and `tools.token` in that directory (0700/0600), with separate
  method ACLs. Tokens never enter renderer, model prompts, tools outputs or logs.
- Desktop main reads `ui.token`. Renderer only gets narrow `window.astra` methods.
- Core `GET /health`, UI-authenticated `GET /api/state`, `POST /api/action` with
  `{action, params}` and structured `{ok, data, error_code}` responses.
- UI action names: `project.grant`, `project.revoke`, `settings.update`, `todo.create`,
  `todo.update`, `todo.complete`, `todo.delete`, `reminder.create`, `reminder.cancel`,
  `focus.set`, `memory.propose`, `memory.accept`, `memory.update`, `memory.delete`,
  `memory.export`, `approval.resolve`, `service.allow`, `app.allow`, `study.create`,
  `study.submit`. Define documented schemas in core. Direct UI clicks are explicit
  user operations; tool-initiated R2 operations require separate approval.
- UI state has `projects`, `todos`, `reminders`, `memories`, `memory_proposals`,
  `approvals`, `settings`, `study_sessions`, `audit`, `services`, `apps`, `focus`.
- Core MCP: `uv run --project services/core python -m astra_core.mcp_server`.
- Tool access uses tools.token, and cannot grant roots, modify permissions, accept
  memory, resolve approvals or export data. Never arbitrary shell.
- Default project/service/app allowlists empty. No real project scanning.
- Backend privacy: no full-chat/audio persistence by default; local LLM and CPU ASR;
  offline TTS only, or disabled with visible status. Voice is optional at startup.
- Tools: `system_snapshot`, `project_list`, `project_read`, `project_search`,
  `service_status`, `service_logs`, `app_launch`, todos/reminders/focus,
  memory proposals/list/deletion, study quiz/submit. Bound every input/output.
- Desktop settings use `ws://127.0.0.1:12393/client-ws`; authentication mechanism
  must be coordinated with backend agent. Restrict Origin and validate local client.

## Ownership

Core agent owns `services/core`, core tests/fixtures and core API documentation.
Backend agent owns `upstream/Open-LLM-VTuber`, upstream patches/config and backend tests.
Desktop agent owns `apps/desktop`, narrow IPC and assistant panels.
Root owns deployment scripts, Ollama, offline voice assets, overall docs and integration.
Communicate contract changes before implementation; don't edit another owner's files.
