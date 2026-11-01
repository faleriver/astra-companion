# Q9 incremental model recovery

This recovery is deliberately different from the older G12 full source rollback.
It returns the **model configuration to the pre-Q9 Gemma deployment while keeping
the G12/Q9 engineering fixes**. It never calls `g12-rollback.py --apply`, Git
restore/reset/clean, reinstalls dependencies, rebuilds the desktop, modifies swap,
changes the driver/proxy, deletes weights or restores a database backup.

Gemma's previous Java/Go technical acceptance failed. Recovery does not change
that fact. The result explicitly reports `G12_G3_FAILED_NOT_RETESTED`; it does not
claim either Gemma technical quality or the Q9 upgrade passed.

## Actual final status

Q9 failed acceptance. Root really executed the incremental restore after the
fixtures below, with `ok:true`; the current profile/lock match the protected
Gemma snapshots byte for byte, full YAML semantics and user state are unchanged,
and the original GNOME entry is ready. Source fixes remain; Core/database were
not restored. See `q9-incremental-restore-result.json`, `q9-final-state.json` and
`Q9_DEPLOY_REPORT.md`. This is no longer a dry-run-only delivery.

## Protected checkpoint and manifest

The fixed checkpoint is `.runtime/q9/checkpoint`. It binds the pre-Q9 root commit
`c215da46a372ca7ca6042f97bc6c6f088b9f5102`, backend
`7fc94fade0f90df5145b5cfe2d88f07f69ec8dc7`, desktop
`a63c749286a3640781397522704faf3ceb3888bd`, the unchanged user-local Ollama binary,
and original configuration snapshots. Source bundles remain safety evidence and
are never applied by this script. The SQLite backup is never opened or restored.

After the complete Qwen candidate profile/lock/conf have been put into their
formal locations, before candidate inference, Root can seal the expected hashes:

```bash
python3 scripts/q9-rollback.py --prepare-manifest \
  --output .runtime/q9/checkpoint/rollback-manifest.json
python3 scripts/q9-rollback.py --dry-run \
  --output .runtime/q9/recovery-dry-run.json
```

Preparation refuses to seal while Gemma is still selected, or if the selected
Qwen tag/digest and lock/conf disagree. It requires the complete 64-character
candidate digest, fixed loopback endpoints, 4096 context, one resident model,
single generation concurrency, cloud disabled and `think:false`. The JSON manifest
binds exact checkpoint.json and baseline snapshot hashes, whole current candidate
profile/lock hashes, current Ollama-field projection, and the unchanged runner hash.
Re-seal deliberately after any reviewed candidate parameter adjustment; existing
evidence files are never overwritten automatically.

Only these three destinations can be restored; arbitrary manifest paths are not
accepted:

- `config/local-model.json`: exact pre-Q9 Gemma profile bytes, including its old
  compatible rollback metadata. Current Q9 code must continue accepting it.
- `docs/model-lock.json`: exact pre-Q9 Gemma full digest and metadata.
- `upstream/Open-LLM-VTuber/conf.yaml`: only the provider plus Ollama `base_url`,
  `model`, `temperature`, `keep_alive` and `unload_at_exit` scalars.

The YAML merge uses the existing backend Python/ruamel dependency, retains comments
with round-trip parsing, and verifies all unrelated YAML values have the same
semantic hash. User edits outside the six owned fields, such as CPU speech speed,
are preserved. A change to a model-owned field or profile/lock byte hash refuses
before any service stop. This script never sends config text to a cloud service;
the local YAML subprocess receives it through stdin, not command arguments/logs.

## Apply only when Q9 actually fails

```bash
python3 scripts/q9-rollback.py --apply \
  --output .runtime/q9/recovery-result.json
```

The apply path was first tested in isolated fixtures. It was then actually run
because Q9 failed the required technical and reminder checks, not as an artificial
rollback demonstration. The root report links the real restore result. The
current Gemma configuration needs no repeat apply.

Before any side effect, it validates all bindings, retained Gemma tag/digest,
current resident model and process ownership, then rechecks the full file state.
An unrelated resident model or external listener/service is preserved and blocks
the operation. If Ollama is down, only existing content-addressed/legacy local
manifest and blob metadata are checked; no model is loaded to inspect it.

The sequence stops only owned desktop/backend, rechecks Ollama ownership, normally
unloads resident Qwen with an empty native chat request and `keep_alive:0`, then
stops owned Ollama so its environment can use the restored Gemma profile. **Core
keeps running**. No authorization, memory, reminders, todos, voice enablement or
other SQLite setting is reset. Q9 config is privately saved before restoration.

It then restores the two JSON snapshots and merges only the six YAML fields,
verifies them, and calls the existing current launcher. It does not roll back any
source file or depend on old 4B code. Final checks require Gemma's locked identity,
only Gemma or no resident model, local-only backend identity and normal readiness.
It does not generate a Gemma answer or treat recovery as a model benchmark.
If restoration/readiness fails, the result reports failure; it does not start or
declare a mixed configuration successful. Saved Q9 config remains in the private
`.runtime/q9/recovery-saved/` directory for inspection. A separate runtime upgrade
requires separately reviewed recovery; a changed runner hash is never silently
downgraded by this model-only script.

## Reuse the G12 resource observer

During the required Q9 calls, reuse the existing read-only observer:

```bash
python3 scripts/g12-monitor.py --duration 180 --interval 1 --ollama-ps \
  --output docs/q9-resource-samples.jsonl --summary docs/q9-resource-summary.json
```

It creates no inference or background keepalive requests. Exit 2/stop_requested
requires Root's owned lifecycle/rollback action; the observer itself kills nothing.
The existing OOM, sustained MemAvailable below 512 MiB for about 10 seconds, and
swap-plus-observed-interaction-lag guards remain. Old occupied swap is not the
same as current swapping: use pswpin/out deltas. Start observation before candidate
load, keep the normal desktop workload, and end it after the existing small Q9
checks; this is neither a long stress test nor another model ranking exercise.
Watch-PID CPU values cover only their individual entry/supervisor process, not
the recursive backend/renderer/model-runner tree. Use system CPU, device VRAM
and actual `/api/ps` allocation for aggregate interpretation.

## Read-only baseline inventory

Observed 2026-11-01 **18:10:59 Asia/Shanghai** before Qwen activation; not a permanent
budget or a new benchmark:

| Field | Observed |
|---|---|
| Selected/only resident model | `gemma4:12b-it-qat` |
| Full digest | `38044be4f923e5a55264ed7df4eaac2676651a905f735197c504045140c02bd3` |
| User-local Ollama | `0.40.13` |
| Context / keep_alive | `4096` / `300` seconds |
| MemAvailable | `7,094,392 KiB`, approximately 6.77 GiB |
| SwapTotal / SwapFree | `4,194,300 KiB` / `5,348 KiB`; historical occupation, not a new swap-rate measurement |
| NVIDIA VRAM | `8151 MiB` total, `6770 MiB` used, `936 MiB` free; device includes the desktop |
| Filesystem space available | `315.38 GiB` |
| `/api/ps` Gemma size / size_vram | `4,557,866,268` / `4,376,819,137` bytes as reported, not process RSS |

Inventory used only `/api/version`, `/api/tags`, `/api/ps`, fixed `nvidia-smi`,
`/proc/meminfo` and filesystem metadata. It did not open user SQLite, perform
inference, change a setting, unload a model or restart a process. The task still
requires normally unloading Gemma before Qwen inference, not co-residency.

## Fixture verification

```bash
uv run --no-sync --project services/core pytest -q tests/q9_rollback_test.py
```

The fixtures cover exact JSON restoration, semantic preservation of CPU speech,
persona and tool-gate settings, untouched engineering and synthetic user SQLite,
owned shutdown/unload/restart order, no Core stop or Git/G12 full rollback command,
and refusal before mutation on edited model fields, checkpoint/runtime drift,
external services/listeners, missing Gemma, unrelated residency or symlink files.
These results do not substitute for the actual Qwen technical/voice/resource checks.

Current scoped result: **13 passed, 0 failed, 0 skipped**, exit 0, 1.81 seconds.
At that preparation stage only fixture configs/data had been restored. A separate real metadata-only check
confirmed the unchanged runner hash, retained Gemma offline manifest/blobs and
unchanged unrelated YAML values; it performed no inference/restart and wrote no
manifest. Root subsequently sealed the actual candidate-bound manifest and performed the
real failed-candidate restore described above.
