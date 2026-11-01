# AC1 runtime architecture

```mermaid
flowchart LR
  UI[Sandboxed Electron renderer] -->|named IPC| MAIN[Trusted Electron main]
  MAIN -->|UI role / Unix socket| CORE[Astra Core]
  UI -->|authenticated loopback WebSocket| VT[Patched Open-LLM-VTuber v1]
  VT -->|local native API| OLLAMA[Ollama / pinned 4B Instruct]
  VT --> ASR[CPU SenseVoice ASR]
  VT --> TTS[CPU Piper TTS]
  VT -->|MCP stdio| TOOLS[Astra Safe Tools]
  TOOLS -->|tools role / Unix socket| CORE
  CORE --> SQL[SQLite / consent / approvals / tasks]
  CORE --> RO[Granted read-only roots / bounded system queries]
```

The renderer never receives a Core or backend credential. Main injects the backend
credential only into its own fixed loopback requests and exposes named Core IPC
methods. The separately authenticated browser mode supports conversation only.

Core is the sole owner of grants, approval transitions and application data. MCP
tools cannot grant roots or approve requests. Backend uses the tool role to obtain
only currently authorized project IDs/listings and accepted memories; it never
loads the UI's full private state into model context.

Backend and desktop have separate pinned upstream repositories; original frontend
submodule is preserved for provenance while the rebuilt AC1 Web client is mounted
from `apps/desktop/dist/web`. Exact source/patch digests are in `upstream-lock.json`.

Normal text/audio flows retain only session history in memory. Manual microphone
audio stays in renderer memory until explicit finish, is resampled to 16k mono and
sent in bounded blocks. Cancel/close/disconnect discards it without uploading.
Generated speech is transient, and text chat remains available when voice fails.
