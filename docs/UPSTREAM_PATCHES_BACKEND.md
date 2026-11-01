# AC1 backend provenance and patches

Base: Open-LLM-VTuber **v1.2.1**, commit
`3afa41014b4548a0842e9ee2f576f4b164b48886`, cloned recursively.
Bundled Web build gitlink: `06a659b114fff788cf0daaa86e484576db4975bf`.
Original backend license and Live2D model license files remain intact.
The independently edited Electron frontend is documented by the desktop owner.

## Runtime

Use the project launcher, or from the backend directory:

```sh
AC1_ASR_ENABLED=1 AC1_TTS_ENABLED=1 uv run --no-sync --python 3.12 run_server.py
```

Python: uv-managed CPython 3.12.15. `uv sync --python 3.12` installs the
committed lock. The only changed platform dependency selection is **CPU PyTorch
2.6.0+cpu** through an explicit official CPU wheel index. Ollama owns GPU inference;
this Python environment must not be presented as a verified Blackwell CUDA stack.
No system Python, NVIDIA driver, GNOME or global proxy changes were made.

`conf.yaml` is an ignored local configuration; its reviewable source is
`config_templates/conf.AC1.local.yaml`. `mcp_servers.json` is the ignored active
MCP configuration, with a reviewable `mcp_servers.ac1.json` copy. Current config
paths are generated, not portable source. Both source templates use explicit
`${AC1_ROOT}`, `${AC1_MODEL_DIR}`, `${UV_BIN}` and `${XDG_RUNTIME_DIR}` placeholders.
Run `.venv/bin/python generate_ac1_config.py --root <installation-root>` after uv
sync. It derives XDG/uv paths locally, writes 0600 files, rejects symlinks, and
refuses to replace different existing configs unless `--force` is explicitly used.
The server never silently regenerates/overwrites local configuration.

## Changes and purpose

- `run_server.py`: removes online upgrade/config synchronization, implicit git
  subprocesses, log-file sinks, content-bearing console formatting and verbose
  traceback locals. Logs contain module/function/line event metadata only.
  Backend initialization and ASGI use one event loop. Startup and normal shutdown
  clean only the upstream audio cache. No raw microphone recording is saved.
- `ac1_runtime.py`: enforces 127.0.0.1:12393 and the fixed local Ollama provider,
  disallows external translation, backend VAD, upstream proxy mode and other MCP
  servers. Optional CPU SenseVoice/Piper startup checks local model files before
  invoking upstream engines; missing or broken assets degrade to text with status.
  Neither speech adapter downloads models at startup. Defaults remain disabled
  unless the launcher explicitly sets the two voice flags.
- `server.py` serves the independently rebuilt `apps/desktop/dist/web` (or explicit
  `AC1_WEB_ROOT`), never the old frontend submodule. Missing builds show a safe
  static setup notice; `web_ready` reports the actual state.
- `server.py` / `routes.py`: HTTP **including static assets** and WS are authenticated
  before dispatch. Up to four authenticated UI WS connections are admitted, with independent agent
  context per connection and only one active generation across all of them. `/health` and `/ac1/status`
  require authentication. The auxiliary upstream TTS WS endpoint is removed;
  `/asr` accepts bounded mono PCM16/16kHz WAV and fails clearly if unavailable.
  ASGI bounds HTTP bodies before multipart parsing/spooling.
- `websocket_handler.py`: never sends upstream's `start-mic` on connect/reconnect.
  Disables group chat, proactive speech, images and dynamic alternate config loading.
  Rejects overlapping generations across all UI connections and limits text/audio
  buffers. Web and Electron may remain connected together without a 1013 retry loop. Disconnect waits
  for generation cancellation and closes the session context.
- `chat_history_manager.py`: replaces JSON transcript persistence with a bounded
  process-memory history (20 sessions, 100 messages/session). History browsing works
  for this running process; all chat history disappears after backend restart.
  Core's consent-based long-term preferences are a separate store.
- `ollama_llm.py`: retains the upstream agent/provider class contract but uses
  Ollama's native streaming API with `think:false`, `num_ctx:4096`, `num_predict:512`,
  one admitted conversation, 10-minute keepalive and proxy-independent loopback.
  Relevant tool schemas are selected by explicit request categories; request and
  tool-result sizes are bounded. Historical messages are trimmed as whole turns.
  Byte limits are conservative safeguards, not claims of exact tokenizer counts.
- `basic_memory_agent.py`: bounds in-memory prompt history and each agent tool loop
  to five model rounds. Each turn retrieves only accepted/enabled memories through
  the read-only MCP interface, injects at most 1800 UTF-8 bytes as reference data,
  and clears old model context when accepted memory changes or is disabled. Pending
  R2 tool results terminate that turn with a deterministic “not executed” message,
  preventing repeated approval requests or a generated false success claim.
  Code questions receive bounded reference metadata from `project_roots` and an
  observed root-directory listing for the unique/label-matched authorized root. No
  absolute project path is injected; actual source reading remains a model tool
  request. This avoids making a small local model invent filesystem conventions
  or ask the user to copy opaque IDs. Permission decisions remain in Astra Core.
- `tool_adapter.py`: preserves full JSON Schema, including nested/nullable fields,
  instead of flattening schemas into incorrect string parameters.
- `tool_executor.py`: preserves Core denial as a tool error and labels pending
  approvals explicitly as actions not executed.
- `mcp_client.py`: each actual tool execution opens/closes its stdio context in the
  same async task, preventing AnyIO cancel-scope leaks between generation tasks.
- `tts_manager.py` / `conversation_utils.py`: text-only output emits normal silent
  display payloads; disabled ASR returns an explicit text-input fallback. Native TTS
  generation is serialized, cancelled worker outputs are reaped and removed.

## Authentication contract

Runtime directory `$XDG_RUNTIME_DIR/astra-companion` is 0700. The backend creates
`backend.token` as 0600; it is never printed or sent to renderer/model/tool results.
Desktop main injects `Authorization: Bearer <token>` and
`Origin: http://astra.localhost` only for its trusted window and fixed backend.
Trusted Web origins are `http://127.0.0.1:12393` and `http://localhost:12393`.
An untrusted Origin is denied even with a correct credential. Native clients with
Bearer credentials may omit Origin. Host and loopback client address are checked.

For the ordinary browser baseline, read `bootstrap.code` locally and navigate to
`http://127.0.0.1:12393/ac1/bootstrap?code=<one-time-code>`. The code expires after
one hour and is consumed once, replacing it with an 8-hour HttpOnly/SameSite=Strict
cookie and redirecting away from the URL. Access logging is disabled and responses
set `Referrer-Policy: no-referrer` / `Cache-Control: no-store`. Unsafe cookie-auth
requests require a trusted Origin; cookie-auth WS also requires Origin. Restarting
the backend invalidates its browser session and creates a new bootstrap code.

This protects browser/renderer and model trust boundaries. It is not isolation
from arbitrary malicious processes already running under the same Unix UID.

## Validation and remaining limits

- `uv sync --python 3.12`: exit 0; 99 packages installed, CPU torch confirmed.
- `python -m compileall -q src run_server.py`: exit 0.
- `upstream/Open-LLM-VTuber/.venv/bin/python tests/backend_test.py` from the
  AC1 root: 18/18 security/behavior regressions passed at this point.
- Actual process: authenticated health 200, unauthenticated health 401, hostile
  Origin 403; authenticated WS connects, heartbeat responds, config switching denied.
- Actual CPU SenseVoice + Piper initialized. Chinese TTS produced a 178732-byte
  synthetic WAV and removed it. Synthetic TTS→ASR returned the intended sentence
  except “你好” was recognized as “一号”; ASR is fallible and needs text correction.
- Actual backend → stdio MCP → Core `system_snapshot` returned `ok:true` with
  live hardware fields; this establishes tool transport, not model tool selection.
- `tests/backend_integration.py`: ten actual HTTP/auth/WS reconnect/heartbeat
  cycles passed (0.69–0.82s each), no automatic microphone start; synthetic offline
  TTS→protected HTTP ASR recovered the Chinese fixture and invalid WAV returned 400.
- `tests/backend_memory_integration.py`: real isolated Core + Unix socket + stdio
  verified disabled/proposed memory excluded, accepted memory injected, and disable
  immediately clears the old backend context. No real user memory database changed.
- A synthetic audio loop is not proof of actual microphone consent/device behavior;
  target GNOME GUI and physical audio still require the separate end-to-end check.
- Real local-model/tool-calling validation is recorded in `tests/backend_model_results.json`: Chinese chat, real `system_snapshot`, and a Java fixture `project_read` with `PriceService.java:5` citation passed. Earlier path-guessing/refusal failures and their fix are retained.

## Rollback

Keep user Core databases and shared model assets. Restore the pinned upstream
commit in a separate checkout, or review/revert these named patches individually;
never run a destructive reset over user changes. The original JSON persistence and
cloud configurations are available from the base commit but are intentionally not
exposed by AC1's launcher. Existing Live2D assets, driver and proxy configuration
are unchanged.

## Model variant correction

The mutable upstream `qwen3:4b` tag resolved during this deployment to the
Thinking-2507-only variant, not the original hybrid variant. `think:false`,
`/no_think` and a closed thinking template could not make that weight variant
produce a prompt final answer reliably. AC1 therefore uses the stable local alias
`astra-qwen3:4b` built from the explicitly selected **Qwen3 4B Instruct-2507 Q4_K_M**
variant. The root deployment scripts record the actual base manifest/digest and
Modelfile. This is a model-selection correction, not a claim that filtering
reasoning text fixes a thinking-only model. The alias passed real Chinese WS chat, system tool use and fixture source/citation
validation. Reported first visible response/total times were 1.52/2.04s (chat),
2.53/2.79s (system tool), and 3.71/7.65s (fixture code question), including real
offline audio generation. These small samples are not throughput benchmarks.

Final P6 real-model check: `tests/backend_memory_integration.py --model` used an
isolated temporary Core, accepted a synthetic preference for Go code examples,
and the actual local Instruct model returned `func add(a, b int) int` for a
language-unspecified addition-function question. Disabling memory then removed
the preference from context and cleared prior model context. The real user's
memory database was never modified by this test.

## Synthetic WS speech-protocol integration

`tests/backend_voice_ws_integration.py` passed against the running authenticated
backend and actual local models. It generated “请用一句话介绍自己。” with offline
Piper, removed the temporary WAV, resampled to mono 16kHz normalized float samples,
and sent 29536 samples in eight `mic-audio-data` messages followed by one
`mic-audio-end`. Actual SenseVoice returned the exact sentence; the local Instruct
model returned a Chinese Astra introduction; the backend generated two valid RIFF
WAV chunks totaling 245848 bytes. The test sent `frontend-playback-complete` and
received `conversation-chain-end`. First reply was 1.47s and protocol completion
2.20s in this warm sample; prerecorded input was uploaded without real-time pacing.
These are not physical microphone latency or speaker playback measurements.

The protocol contract is mono **16000 Hz**, normalized float JSON arrays, at most
32000 samples per data message and 60 seconds per recording. `mic-audio-end`
consumes the buffer and starts ASR. The current backend has no separate recording
reset/cancel message: a manual frontend must keep each recording in memory until
normal finish, then transmit chunks plus end; cancel/error/disconnect must discard
client samples and send neither data nor end. This avoids stale partial recordings
being mixed into the next request. Results are saved in
`tests/backend_voice_ws_results.json`. No backend source change was needed.

This test accessed neither a microphone nor speaker and changed no user data.
The actual manual-recording UI still requires user/device verification after the
frontend's independent AudioWorklet recorder replaces the old VAD initialization.
