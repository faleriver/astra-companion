# G12 desktop delta

The G12 task package was read as the current deployment specification. The desktop
change is deliberately limited to the existing read-only backend status display.
The source entry remains the project `scripts/launch.sh`; no installer rebuild,
service restart or model download was performed by this subtask. One later,
explicitly serialized browser greeting was authorized for the G6 software check.

## Source changes

- Existing `window.astra.backendStatus()` and main's authenticated loopback
  `GET /ac1/status` are reused without changing IPC or credentials.
- The Astra overview replaces raw backend JSON with a small model status card.
- `selected_model` is shown separately from the actual backend request `model`.
  `display_name` is supplied by the backend; no 4B or 12B identity is hardcoded.
- The selected/locked `digest` is kept separate from each actual `/api/ps`
  `loaded_models` entry. Full 64-character digests are preserved with wrapping;
  a short library ID is not presented as a complete digest.
- `runner_version`, `load_state`, `error_code` and each loaded model's
  `context_length` are displayed. Missing data is marked unreported; unload,
  missing preparation and digest mismatch are never shown as successful load.
- Flat `loaded_model/loaded_digest/loaded_context_length` fields remain compatible
  when the backend does not yet provide the `loaded_models` array.
- Local ASR/TTS availability remains visible. Model switching, prompts, assets,
  timbre, microphone/PCM, WAV playback/lip sync and permission behavior are unchanged.

For the separately authorized G6 browser software check, existing playback reports
also publish six passive attributes on the HTML root: audio stage/code/enabled,
lip-ready and playing/ended counts. Values are limited to enum/boolean/count
metadata; no text, WAV bytes, SDK objects, credentials or command interface is
exposed. Reports still originate from the actual AudioPlaybackController events,
and `lip-ready` means the existing in-memory WAV parser accepted the buffer when
the HTML audio element actually entered `playing`.

Backend contract coordinated with its owner:

```text
model, selected_model, display_name, digest, runner_version,
loaded_models[{name, model, digest, size, size_vram, context_length, expires_at}],
loaded_model, loaded_digest, loaded_context_length,
load_state = loaded | unloaded | not_ready | digest_mismatch | error,
error_code, plus existing privacy/voice fields
```

Status reads only inspect local metadata and must not trigger inference/loading.
The frontend does not contact Ollama directly, select a fallback or change config.
If the deployment is rolled back, the displayed identity follows the backend's
actual response instead of continuing to claim Gemma.

## This run's checks

- `npm run typecheck`: passed.
- `npm test`: 33 passed, 0 failed/skipped (26 existing regressions plus 5 new model
  status tests). The new cases cover full digest separation, unloaded state,
  truthful fallback/unknown identity, malformed/mismatch metadata and distinct
  configured/requested/resident identities, plus two passive audio diagnostic
  tests for playing/end/lip state and the metadata-only enum whitelist.
- `npm run build`: passed; 6 required runtime assets verified.
- `npm run build:web`: passed; 6 required runtime assets verified.
- No `build:linux`, installation, benchmark or old-model request was run.

These are source/state-display and regression results, not new model performance
results. Actual Gemma identity, digest, residency, cancellation and ASR→Gemma→TTS
software-chain checks belong to the controlled maintenance cutover and root G12
report. Prior physical microphone/speaker/lip-sync confirmation remains historical;
this subtask does not claim fresh human hardware validation.

## Serialized G6 browser software playback

After the root owner's maintenance switch and explicit no-concurrent-inference
go, Chrome opened the current one-time local bootstrap entry. The served index,
renderer JS, Cubism Core and local PCM worklet were byte-equal to this project's
`apps/desktop/dist/web` output, not the upstream frontend submodule. The current
post-diagnostics JS is `assets/main-BjwLvwv5.js`. Live2D rendered on its visible
canvas and WebSocket showed connected.

Web's local voice switch was explicitly enabled for this test (it is independent
of native Core's persistent voice setting). Exactly one short Chinese greeting
was submitted through the real textarea. The response returned, the UI became
idle, and the passive root attributes recorded `stage=ended`, `code=OK`,
`enabled=true`, `playing-count=2`, `ended-count=2`, `lip-ready=true`.
These counts originate from real HTMLAudioElement events; lip-ready records the
existing model's WAV-buffer acceptance when actual playback began. No synthetic
playback acknowledgements, model-control endpoint or extra inference was used.

Evidence: `.runtime/g12/g6-web-playback.json` and
`.runtime/g12/g6-web-playback.png` (metadata/screenshot, no credentials).
This is a **Chrome Web software-chain check** using the same playback/lip code,
not a new native-window physical microphone/speaker/visual-motion confirmation.
Existing native human confirmation belongs to the earlier AC1 run; final native
source loading/restart remains with the root owner.

For a minimal post-cutover check, consume the authenticated `/ac1/status` already
used by the UI and compare selected/requested/digest/residency to the model lock.
The existing `desktop.status.json` readiness/first-frame, microphone and audio
playing/ended/lip_ready diagnostics can support software verification. No extra
inference or second model should be started merely to validate this status card.

## Restore/setup script follow-up

At the root owner's explicit request, only `scripts/setup-local.sh` and
`scripts/package-local.sh` were additionally changed:

- Setup reuses the same existing user-level Ollama binary; installation is only
  attempted when that binary is absent/non-executable, never as a second service.
- The selected model is read through trusted `model_runtime.load_runtime`.
  A locally present pinned tag must pass `require_identity` before reuse; setup
  does not pull over it. Only a missing target tag is pulled through the existing
  `scripts/ollama.sh` wrapper, followed by `prepare-model.py --enroll`, which does
  not overwrite an existing different digest, then protected configuration.
- A missing rollback alias fails explicitly rather than downloading another model.
- The source archive includes root `model_runtime.py` as well as config/patches.

Both shell scripts passed `bash -n`. Isolated synthetic orchestration checks
verified present-model reuse, missing-model pull→enroll→configure ordering,
present digest-mismatch refusal, and `model_runtime.py` in the archive. Prerequisite
installation, model API, pull and configuration actions were stubbed in temporary
fixtures; no live setup, install, download or service restart was run for this test.
The root owner retains commit/export ownership of these two shared scripts.
