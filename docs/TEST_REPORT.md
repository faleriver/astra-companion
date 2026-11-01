# AC1 validation report

Target machine: Ubuntu 26.04.1 / GNOME 50.1 / Wayland / RTX 5060 Laptop 8GB.
Tests use synthetic fixtures. No user's private source, conversations or credentials
are uploaded to an external provider.

## Verified automated results

| Area | Result and evidence |
|---|---|
| GPU driver | Native sm_120 CUDA kernel + 262144 float results checked successfully |
| Core policy/persistence/MCP | 42 passed, 0 failed/skipped; real temporary UDS and MCP stdio included |
| Process/installation ownership | 13 passed, 0 failed/skipped; stubborn children, orphan recovery, foreign PID groups, edited/foreign files protected |
| Backend security/behavior | 18 passed, 0 failed/skipped; auth/Origin/Host/body limits/config/privacy/context budgets |
| Electron boundary | 9 passed; sender/subframe rejection, parameter-bound native approval, narrow IPC, sandbox, restricted media/network |
| WebSocket client | 6 passed; state subscription, stale sockets, retry, blocked URL, error visibility |
| Manual PCM recorder | 2 passed; cross-block accumulation and short final worklet block flush |
| Playback/WAV/settings regressions | 9 additional passed; ordered media events, reject/abort/cancel/queue isolation, in-memory WAV parsing and visible setting acknowledgement |
| Backend live connections | 10 actual authenticated WS rounds plus unauthorized Origin denial; no automatic microphone startup |
| Multiple windows | Two concurrent authenticated clients and heartbeats passed; one global model generation remains enforced |
| Offline speech engines | CPU Piper synthesis → real PCM waveform → CPU SenseVoice Chinese transcription passed |
| WebSocket speech | Real synthesized 16k PCM → chunked WS → ASR → LLM → two valid WAV responses → playback acknowledgement passed |
| Local model | Explicit Instruct-2507 Q4_K_M alias, normal final Chinese answers, no thinking output; full GPU residency ~2.9GB, 4096 context |
| Model tool use | Real `system_snapshot` called and RTX 5060/8GB answered correctly |
| Project read | Synthetic Java source read by actual model tool, correct `PriceService.java:5` evidence, grant revoked in finally |
| Memory use | Temporary Core consented Go preference affected actual model answer; disabling removed context |
| Frontend assets/build | Type checks, Web/Electron production builds and exact runtime asset validation passed |

Commands and results are recorded in `docs/UPSTREAM_PATCHES_BACKEND.md`,
`docs/CORE_API.md`, `docs/DESKTOP.md`, `tests/backend_model_results.json` and
`docs/model-smoke.json`. `scripts/test.sh` runs local regressions; `--live` also
runs the actual backend/speech/model integration scripts against running services.

## Actual GUI / human acceptance

- User confirmed the native Electron window displayed the Live2D character and
  Astra assistant button.
- User confirmed native keyboard text conversation worked.
- Actual Chrome page displayed the animated sample character, authenticated local
  connection and Chinese controls; camera/screen interfaces were absent.
- User found the initial microphone/VAD path failed. It was replaced with a manual
  AudioWorklet/ScriptProcessor recorder, independent of VAD/WASM. The user then
  explicitly confirmed successful physical microphone recognition and reply.
  Native diagnostics recorded `SENT`, 16000Hz, and `recording:false` after completion.
- Initial user report of no sound/mouth motion was fixed with an explicit Core-
  confirmed switch, ordered media event registration, surfaced errors and direct
  WAV buffer lip parsing. The user then explicitly confirmed audible speech and
  mouth motion both work, and deferred voice-quality tuning to later.
- Native diagnostics corroborated `enabled:true`, successful `playing`/`ended`,
  `lip_ready:true`, and no active recording after sending. These diagnostics are
  separate from the user's direct physical confirmation.
- Physical microphone recording cannot be inferred from synthetic TTS/ASR tests.
- Attempted frame-rate verification was inconclusive: a stale/background rAF
  sample remained. Target 15/30fps is not reported as measured success.

## Known non-blocking scope limits

The stable delivery target is a normal window. Global always-on-top, placement,
transparent/click-through Wayland overlay and GNOME extensions are not enabled.
Study uses explicitly labeled basic reference questions and deterministic grading,
not an adaptive model-generated curriculum. Local 4B answers/ASR may be incorrect.
Piper Huayan model-card dataset licensing is unknown; assets are local evaluation
downloads and not bundled or represented as cleared for commercial publication.

One upstream Starlette TestClient deprecation warning occurs in test transport;
it does not change results or the production Unix-socket HTTP client.

Source recovery was additionally tested from pristine v1.2.1 checkouts: applying
both exported patches produced trees identical to the actual committed sources
(`source-reproducibility.json`). Fresh configuration with a different path/spaces
rendered correctly, and a user-edited MCP file was preserved without partial writes
(`config-reproducibility.json`). Linux packages contain the validated runtime
assets and license notices; their separate installer GUI/FUSE execution was not
used as proof of the already-running native checkout.

Final root regression run (`scripts/test.sh`): **99 passed, 0 failed, 0 skipped**
(55 Core/launcher pytest cases, 18 backend unittest cases, 26 desktop Node cases),
exit 0. Application/main/preload type checks passed. This count excludes additional
live speech/model integrations; those have separate real-service evidence above.
