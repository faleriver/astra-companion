# AC1 desktop and Web client

The desktop is a tracked fork of Open-LLM-VTuber-Web v1.2.1, upstream commit
`7a2e214c3f266c294541127520dab7fce46787e7`. The local package is independently
named `astra-companion`; version 1.2.1 records its upstream baseline. This is a
personal local deployment, not an upstream release.

The current default is the transparent corner pet with expandable shared chat;
see [PET_MODE.md](PET_MODE.md) for current behavior, Ubuntu startup compatibility
and final native acceptance. Original AC1 implementation details below are the
historical baseline where they describe the former experimental pet view.

## Running and building

Start the AC1 Core, backend and Ollama using the project launcher described in
README. To open the already-built desktop from source:

```bash
cd /home/s/Projects/astra-companion
python3 scripts/ac1.py start desktop
```

The desktop needs the same user's `$XDG_RUNTIME_DIR/astra-companion` credentials
as the running Core/backend. The Linux client installer does not bundle the
separate Core, model, ASR/TTS weights or backend. No login autostart is enabled.

```bash
cd /home/s/Projects/astra-companion/apps/desktop
npm ci
npm run typecheck
npm test
npm run build
npm run build:web
npm run build:linux
node scripts/verify-live-connection.mjs
```

`build:web` writes `apps/desktop/dist/web`; backend serves this independent build,
not the original `frontend` submodule. Browser WS and resources use the page's
same origin and bootstrap cookie. Web provides conversation/Live2D/manual voice;
its banner explicitly directs permissions/todos/memory to the desktop client.
The native desktop keeps its backend destination fixed to `127.0.0.1:12393`.

Builds assert that exact runtime paths exist, including
`libs/live2dcubismcore.js` (222,574 bytes), VAD worklet/model and ONNX wasm/mjs.
This catches the static-copy v4 path-preservation change that initially misplaced
assets despite a successful bundle build. The plugin now explicitly flattens all
these destinations. Existing assets are checked after every desktop/Web build.

Linux artifacts are in `release/1.2.1/`; `SHA256SUMS` records final file hashes.
`tests/evidence/package-validation.json` verifies the two artifacts and 12 critical
files inside their shared `app.asar`, including runtime assets and licenses. The manually captured PCM worklet is additionally checked at its exact packaged path.
No package was installed with sudo by the desktop implementation task. electron-builder reuses the already-installed pinned Electron dist to avoid network redownloads.

## Features and permission boundaries

The right-hand **Astra 助手** panel provides:

- Core/backend status; local CPU/RAM/GPU queries; focus controls; manual voice.
- A native project-directory chooser with read-only grant/revoke, service and app
  allowlists. No arbitrary file path or command is accepted from renderer IPC.
- Todos, edit/complete/delete, dated reminders and persisted reminder outcomes.
- Memory enable/disable, proposal preview/accept/reject, correction/deletion and
  local JSON export through a native save dialog.
- Java/Go/408/C reference-bank five-question practice, deterministic marking and
  persisted result/incorrect-answer review. This is labeled reference-bank
  material, not claimed to be fresh model generation or authoritative exam data.
- Pending approvals, canonical parameters, expiry and audit history. A positive
  choice re-reads the Core request/hash and requires a separate native dialog;
  cancel/default is denial. Renderer/model text cannot answer that dialog.

Core is accessed only by Electron main over its Unix socket with `ui.token`.
Backend authorization is injected by main only for its owned window and exact
loopback destination. Tokens never enter the preload API, model or renderer.
Every privileged IPC also validates the top frame and owned webContents.

BrowserWindow uses `sandbox=true`, `contextIsolation=true`, `nodeIntegration=false`
and web security. The old generic `ipcRenderer.invoke/send`, desktopCapturer,
unconditional media permission and legacy window/tray implementation were removed.
Only named `window.astra` methods and inert animation compatibility methods are
exposed. Remote network destinations, popups, webviews, navigation and file loads
outside the compiled renderer assets are blocked. Chat is rendered as plain text;
the upstream default HTML-message rendering and avatar outerHTML interpolation
were removed. The local SDK needs CSP `unsafe-eval`; untrusted text is never eval'd.

Microphone starts off on every launch, never persists a recording-on preference,
and cannot be enabled by backend `start-mic` messages. It requires a visible click
plus native desktop consent (or browser confirmation and browser media permission).
The primary path is manual recording: click start, speak, then click finish/send; 60 seconds ends and sends automatically. Disconnection/unmount/cancel releases tracks and discards audio without sending. This path does not initialize VAD/ONNX. A local AudioWorklet captures mono PCM with a ScriptProcessor fallback; final audio is resampled to 16 kHz only after capture stops.
Camera and screen capture have no UI entry and are denied by main. Voice output
also starts silent; an explicit local toggle controls playback and can immediately
mute active audio without losing queued text. Stopping generation broadcasts to
all playback hook instances; cancelled audio tasks resolve and release the queue.

Playback uses an empty Audio element: event handlers are attached before a local
Blob source is assigned, play() is called once, and no resetting load() call races
its abort event. Actual playing/rejection/error/abort/stop are reported through
bounded native diagnostics and visible errors. Lip sync consumes decoded WAV
ArrayBuffer data directly, with validated PCM dimensions; it does not fetch a
data URL or loosen CSP. The shared controller releases playback on stop/mute and
resolves its queued task. Queue epochs isolate cancelled work from a new queue.
The visible voice switch confirms a Core write by reading it back; a failed write
never silently claims audio is enabled. The previous speaker/lip failure was reproduced as a real acceptance failure,
then the user confirmed sound and mouth movement both work after this fix.
Native diagnostics recorded enabled=true, ended/OK, lip_ready=true and two
playing events. The user deferred voice-timbre improvement to a later iteration.

The same Unix user remains inside the threat boundary: these controls are not a
security boundary against an already-compromised same-user process.

## Connection reliability

The active WebSocketHandler publishes actual service state. The previously unused
backup Provider was also corrected to avoid a hardcoded CLOSED state. BehaviorSubject
replays current state to late subscribers; duplicate connect attempts reuse a live
socket, and events from a replaced old socket cannot overwrite the new OPEN state.
Capacity/authentication closes have bounded Chinese diagnostic messages.

Backend now allows multiple authenticated clients while retaining one global model
generation. In the earlier single-client backend, the visible Electron window used
the only WS slot and a second Chrome window was correctly closed with 1013; that
explains the earlier generic reconnect status. Restarting backend invalidates old
browser cookies, so re-open Web through the launcher/bootstrap flow if needed.

A real smoke test ran the production frontend WebSocketService against the local
backend: `CLOSED -> CONNECTING -> OPEN`, then received set-model-and-conf,
ac1-status, background/config/history messages. It generated no model output and
closed its own connection. This tests the real service/transport, not browser
cookie UI; Chrome/native interaction evidence belongs in the main test report.

## Focus, window and diagnostics

Ordinary framed window mode is the default. Experimental pet view remains clickable
and has a visible return button; it does not attempt global coordinates, placement,
click-through or always-on-top. Transparency/placement/topmost support is not
claimed on GNOME Wayland. Window close exits the process rather than hiding forever.

Core focus changes reach the desktop by authenticated state polling every 3 seconds.
The actual Live2D render loop is limited to 15 fps in `work`, 30 fps in `rest/off`;
no mode enables unsolicited speech. This reduces rendering frequency, not the
semantic speed of character gestures. Core work/rest both deliver explicitly created one-time reminders due within 60 seconds. Off suppresses desktop notification delivery while keeping in-app fired records. Overdue/sleep-missed reminders are marked missed, not replayed; notifications are not currently coalesced. Historical reminders remain visible in the panel.

Main writes an atomic 0600 runtime `desktop.status.json` every 5 seconds:
`pid`, `renderer_loaded`, `react_mounted`, `ready_to_show`, aggregate `ready`,
`load_failure`, `closed`, `updated_at`, `live2d_first_frame` and `frame_stats`.
Readiness requires the DOM/React/window signals and no load failure. First-frame
reporting only occurs after textures load, drawModel runs and WebGL reports no
error. Frame statistics count actual render-loop iterations every 2 seconds, with
mode, fps, frames, measured_at and interval_ms; mode changes reset the measurement window to avoid mixing pre-change frames. these support real focus-mode performance checks.
These are application diagnostics, not a claim of human visual inspection. Background/minimized windows may pause or throttle requestAnimationFrame. The initial short focus-mode measurements confirmed propagation but did not establish stable 15/30 fps; those failures remain in the main focus evidence reports.
The user separately confirmed seeing the Live2D character and Astra button and working text. The earlier VAD microphone path failed in user testing and has been replaced; manual microphone capture subsequently passed user testing: speech was recognized and an AI reply arrived. Native diagnostics recorded idle/SENT, 16 kHz and 48,128 samples, with audio-only permission. The user subsequently confirmed speaker playback and mouth motion as well. Other
GUI workflows are not declared visually accepted solely from build/test results.

## Validation and remaining limits

- `npm ci` installed the project-local toolchain; all later dependency changes are
  pinned in package-lock. No global npm, driver, system Python or proxy change.
- Strict application/main/preload TypeScript checks passed. The vendored Live2D
  SDK had 580+ upstream strict diagnostics; 36 SDK source files explicitly retain
  non-strict vendor checking via ts-nocheck. AC1 IPC/application code stays strict.
  This is not presented as full static verification of the third-party SDK.
- Nine main/preload policy tests, six connection regressions, two PCM boundary/flush tests and nine playback/WAV/queue regressions passed (26 total).
  They cover frame/sender forgery, arbitrary IPC absence, approval hash/native
  denial, microphone/video policy, network/file boundaries, sandbox, token scopes,
  state replay, duplicate connections, stale close and server close diagnostics.
- Desktop/Web builds and exact asset checks passed. Linux AppImage/deb builds and
  archive/license integrity checks passed. Installer GUI/FUSE behavior still needs
  separate target-machine packaging acceptance; no no-sandbox workaround is used.
- Electron 45.2.1, electron-builder 26.18.0, Vite 8.3.5, electron-vite 6.0.0,
  VAD 0.0.31 and ONNX runtime 1.31.1 replace outdated direct dependencies.
  The recorded full npm audit has zero high/critical issues and 31 moderate
  minimatch/tooling transitive findings. The full report is retained, not hidden
  by production-only filtering. Build-only renderer dependencies are not copied
  as redundant Node modules into the packaged client; their bundled runtime
  assets remain present and validated.

Frontend's original LICENSE, Cubism Core/Framework notices and AC1 third-party
notice are included in the installer. Personal local use does not establish
unrestricted commercial or public distribution rights. Before publishing an
application with arbitrary model import, review Live2D's Expandable Application
publication terms and the frontend commercial-use conditions.
