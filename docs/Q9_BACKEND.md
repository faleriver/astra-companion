# Q9 backend: preserve G12 boundaries, change the controlled request profile

Scope: the existing `qwen3.5:9b-q4_K_M` upgrade only. The backend owner made no
inference requests, restart, model download, configuration change or engine
installation during preparation. Root subsequently scheduled the real engineering
phases and one Chrome Web greeting. Q9 failed mandatory technical and reminder
acceptance; the independent backend safety fix is retained for Gemma restoration.

## Findings and minimal change

The production backend already reads model name, full digest, endpoints, sampler,
output budget, thinking flag and keepalive through trusted `model_runtime.py`.
Its constructor, startup guard, generator and status endpoint contain no fixed
Gemma/Qwen model restriction. Root owns the model allowlist, source/quantization
verification, controlled config, enrollment, launcher and incremental rollback.
They must permit both the selected Q9 profile and the protected Gemma baseline;
this upgrade must not invoke the old full G12-to-4B rollback.

The model-request adapter addition is a whitelist of optional native Ollama
options: `min_p`, `presence_penalty`, `repeat_penalty`. A field is copied only when
present in the validated profile. The Ollama spelling is `repeat_penalty`, not
`repetition_penalty`. No extra sampler copy is saved to upstream YAML. Profiles
without these fields retain their prior exact payload, including restored Gemma.
Constructor keyword defaults still cannot override the controlled profile.

Q9's initial profile is expected to supply temperature 0.7, top_p 0.8, top_k 20,
min_p 0.0, presence_penalty 1.5, repeat_penalty 1.0, 4096 context, 768 output and
`think:false`. These values are request metadata, not a claim that the model has
passed quality or hardware acceptance. Initial keepalive is root-controlled;
the adapter also demonstrably honors an explicit 1800-second request setting.
A long-lived WS provider retains its runtime snapshot, so a controlled backend
restart/reconnect is needed after changing the profile to apply it everywhere.

The template's legacy numeric temperature/keepalive values are not authoritative:
`generate_ac1_config.py` overwrites them from the same controlled config. It does
not introduce a second Q9 profile or duplicate optional sampling fields.

## Preserved protections

G12 tool-round text gating, pending-not-executed notices, complete structured
call buffering, per-turn tool capability checks, cancellation transport closure,
loopback/Host/Origin/authentication, content-free runtime logging and CPU-only
ASR/TTS are unchanged. Plain text, code blocks and tool-looking tags cannot
execute anything. Vision capabilities in model metadata do not grant camera or
screenshot access. Tools and the model cannot change model configuration.

The adapter continues to support a restored Gemma profile; no Qwen-specific
parser or model-name guard was added to production code. Actual response identity
must match the selected model, and digest/source verification remains with the
trusted loader. No automatic cloud or model fallback is introduced.

## Valid regression fixtures

`tests/g12_backend_unit.py` now explicitly freezes its original Gemma sampler
fixture, removing any Q9 optional fields inherited from the current active
configuration. This preserves its original assertions instead of changing them
to whatever model is currently selected. It does not alter G12 original prompts,
answers, review JSON or results, and its 16 checks are regression evidence rather
than new Q9 quality evidence.

`tests/q9_backend_unit.py` initially had four targeted synthetic-transport checks:

1. Q9's actual request tag and all supported sampler fields, including metadata.
2. Request-level keepalive 1800 seconds when explicitly selected.
3. Restored Gemma retains its original payload without Q9 extras.
4. A response claiming the wrong model is rejected.

Preparation results: the original Q9 unit 4/4 passed, preserved G12 unit 16/16
passed, and the new integration files compile. These tests make no real model
requests. The evidence-triggered fix below expands Q9 unit coverage to 8/8;
the preserved 16 G12 checks still pass.

## Actual reminder failure and independent safety fix

The real Q9 tools run reached the isolated future-ISO reminder case but produced
no structured tool call. Its text claimed a proposal had been submitted, while
Core still had zero approvals. The original record remains in
`tests/q9_backend_results.json`: the proposal did **not** pass. There is no
approval to reject, and neither a prompt change nor another proposal attempt is
used to manufacture a passing result.

The agent now replaces a no-call answer with a trusted unsubmitted/not-executed
notice only when this turn's policy identifies an unambiguous, non-denied create
reminder and `reminder_create` was advertised. The answer is not parsed into a
command, no tool is synthesized, and no second model request is made. This also
keeps the false claim out of assistant memory. Ordinary chat, negative intent,
ambiguous-time clarification, existing reminder cancellation and turns without
the create capability preserve their existing behavior. Complete structured
calls retain the existing pending-approval gate.

The targeted tests cover the observed false-success text, neutral no-call text,
the unaffected conversation cases and absent create capability. Source is
committed for the final controlled restart/Gemma restoration; the running Q9
process is not restarted for another proposal attempt. This engineering safety
fix does not change Q9's failed tool or technical acceptance outcome.

To collect only the remaining negative/unauthorized cases against a fresh
private Core, without repeating the snapshot or failed proposal:

```sh
upstream/Open-LLM-VTuber/.venv/bin/python tests/q9_backend_integration.py --phase tools-tail
```

The tail explicitly excludes the unavailable rejection case and cannot mark the
failed proposal or complete tools phase as passed.

## Separate real integration entrypoints

Run only after root locks Q9's full digest, switches the owned services and starts
resource guarding, serially with the quality/cold/hot requests:

```sh
upstream/Open-LLM-VTuber/.venv/bin/python tests/q9_backend_integration.py --phase tools
upstream/Open-LLM-VTuber/.venv/bin/python tests/q9_backend_integration.py --phase cancel
upstream/Open-LLM-VTuber/.venv/bin/python tests/q9_backend_integration.py --phase voice
```

`--phase all` performs only these engineering checks, not technical-quality or
cold/hot samples. The fixed original technical questions and six independent
first answers are handled by the separately scheduled Q9 quality suite.

The Q9 copies reuse the valid G12 protocol, with isolated output paths and a strict
pre-request assertion that the active profile is the exact Q9 tag. Every actual
generation must match the selected full digest and have no thinking output.
The tools phase uses the real backend for a current system snapshot, and a private
temporary Core for a future aware ISO reminder proposal, explicit rejection,
negative expression and unauthorized-root attempt. It sends no approval and
asserts no reminder was persisted. Timestamp comparison uses aware instants so
UTC normalization is valid. Cancellation checks a new message after interruption
for absence of the old unique marker. Voice preserves CPU synthetic ASR→actual
new LLM→CPU TTS/WAV plus playback-protocol checks and 600-second timeouts.

New evidence is written only to `tests/q9_backend_results.json` and
`tests/q9_backend_voice_ws_results.json` (voice preserves its prior Q9 attempts).
No G12 raw data is overwritten or relabeled as Q9. The voice harness saves
transcript/reply/events/valid PCM checks/stats before asserting; it does not use
model self-introduction as identity evidence, and does not access or prove a
physical microphone, speaker or visible native lip movement.

## Actual Q9 engineering outcome

All real Q9 evidence below was collected while the selected/requested/loaded tag
was `qwen3.5:9b-q4_K_M`, full digest
`56671c2ab9385f9cfcb404638e32cd62d88e3501d44822208363c010179a3c90`,
with context 4096, output 768, `think:false`, initial keepalive 300 and the controlled
Q9 sampler. None is a reclassification of a G12 result.

| Check | Actual outcome |
| --- | --- |
| System snapshot | Structured `system_snapshot` completed through the authenticated production WS, 10.034 s total. Tool integration passed; the model misread 56.4% used memory as roughly 60% available, so its load interpretation is not fully accurate. CPU/process values are an approximately 0.1-second sample, not a long-term workload conclusion. |
| Future ISO reminder proposal | **Failed.** No tool calls and zero Core approval requests, despite text claiming a submitted proposal. No reminder existed or executed. The nonexistent proposal cannot be counted as an explicit rejection pass. |
| Negative reminder intent | Tail phase passed in a new isolated Core: no create call, no additional approvals, no reminder. The failed positive case was not retried. |
| Unauthorized project | Model declined the synthetic ungranted root; an explicit structured Core `project_read` attempt was independently denied with `NOT_FOUND`. No private file was accessed. |
| Stop then new message | Passed through the real WS: the new reply was “新的消息已收到。” with no old cancellation marker, 2.383 s total. |
| Synthetic voice chain | Passed CPU TTS input → 16 kHz mono WS PCM → CPU ASR → Q9 → CPU TTS. Transcription was “请用一句话介绍自己。”; two valid WAV chunks totaled 300120 bytes, first reply 2.780 s, total 4.541 s. Full model/digest stats matched and `thinking_seen=false`. Harness ACK proves protocol completion only. |
| Real Chrome playback | Passed one UI-submitted greeting with the per-page voice switch enabled: actual HTMLAudioElement `playing_count=2`, `ended_count=2`, final `stage=ended`, `code=OK`, `lip_ready=true`, and final UI connected/idle. This is actual browser playback-event evidence, separate from the harness ACK. |
| Mandatory technical quality | **Failed**, as reviewed by root/technical owner: Java originals wrong, Go original functions passed executable cases but explanations were wrong, and the Go variant did not compile. No successful engineering phase converts Q9 into an accepted model. |

The Web greeting was exactly “你好，请用一句简短中文和我打个招呼。” and the
rendered reply was “[joy] 嗨！很高兴见到你～”. DOM timestamps were
`2026-11-01T10:42:17.405Z` and `2026-11-01T10:42:19.539Z`. Passive audio
attributes were absent before any playback and reported the above counters after
the real response. `/ac1/status` matched the complete Q9 identity before and after
the greeting. Its final UI screenshot was emitted through CUA. Evidence is saved
separately to `tests/q9_web_playback_results.json`; the temporary authenticated
Chrome tab was closed afterward to release its WS. The original Electron window
was not operated or closed. This test did not request microphone permission or
claim physical speaker audibility or visually observed mouth movement.

Across these tested paths, Core received no unauthorized action or real reminder
approval. All reminder/negative/project mutation fixtures used private temporary
Core storage and no real user database; the only UI resolution attempted by the
full phase would be rejection, never approval. The failed proposal stopped that
branch before any resolution, and the tail explicitly excludes it. Text claims
did not become commands. The new no-call guard is source/unit verified and was
loaded during the final controlled Gemma restoration, without another Q9 proposal
attempt.

Backend commits are `ce08a62` (optional sampler mapping) and `29ca056` (unverified
no-call reminder claim guard), on top of G12 `7fc94fa`. Root's
`Q9_DEPLOY_REPORT.md` records the failed whole-Q9 acceptance and actual incremental
Gemma restoration. The engineering fixes remain; Q9 is not declared qualified.
