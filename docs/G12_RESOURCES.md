# G12 resource guard and Core contracts

This is a read-only observer for the single selected Gemma upgrade, not a model
comparison or a stress generator. It never starts, stops, unloads or kills a model
or process, and never changes swap, drivers, proxy settings or SQLite data.

## Root/supervisor integration

Start immediately before loading the selected new model, keep it running during
the already-required small end-to-end checks, and stop when those checks finish:

```bash
python3 scripts/g12-monitor.py --duration 180 --interval 1 --ollama-ps \
  --output docs/g12-resource-samples.jsonl --summary docs/g12-resource-summary.json
```

Only existing explicit process identities may be added, e.g. `--watch-pid
desktop:12345 --watch-pid backend:12346`. Do not reuse sample PIDs. At most eight
labels are accepted. A PID is matched against its initial kernel start time;
replacement or disappearance is an alert, not evidence to kill the replacement.

Stdout and optional report files contain JSON. `type=sample` provides MemAvailable,
initial/current swap totals, pswpin/pswpout page counters and interval deltas,
system CPU/load, explicit process CPU/RSS/elapsed time, and NVIDIA device VRAM/use.
`--ollama-ps` adds only GET `http://127.0.0.1:11434/api/ps`, without environment
proxies. No generate/chat/load/unload request is made. Residency fields include
size and size_vram to document actual CPU/GPU allocation. NVIDIA VRAM totals
include the desktop and other apps; they are not attributed entirely to the model.
No command lines, environment variables, credentials, chat or microphone data
are read. Default sampling is 60 seconds; interval is 1 or 2 seconds, max 600 seconds.
Reports are created exclusively and existing evidence is never overwritten.

### Interpreting this run's four watched PIDs

The real G12 observation labels are `ollama`, `core`, `backend`, and `desktop`.
They identify the explicitly selected entry/supervisor processes, not recursive
process trees: Core/backend are `uv` processes, desktop is the Electron entry/main
wrapper, and Ollama's server PID is not necessarily its model inference runner.
Their CPU/RSS values and elapsed times describe **only those individual PIDs**.
Near-zero `uv` CPU cannot be reported as near-zero backend/inference CPU, and the
desktop entry does not account for all renderer/GPU child processes.

Use system `cpu_percent`/load and NVIDIA whole-device measurements for the run's
aggregate resource picture, plus `/api/ps` residency, `size` and `size_vram` for
Ollama's reported model allocation. Those allocation fields are not a direct
measurement of backend RSS, and device VRAM still includes the normal desktop.
The four PID checks primarily establish that the expected processes remain alive;
they are not per-service CPU benchmarks or evidence of exclusive model ownership.

Exit **2** plus `type=alert,stop_requested=true` requires the supervisor to cancel
the current G12 check and use the existing ownership-checked model unload/rollback
path. The monitor itself does not perform that side effect. Trigger conditions:

- System-wide `oom_kill` counter increases. The victim/cause is not inferred.
- MemAvailable is below 512 MiB continuously for at least 10 seconds. Recovery to
  512 MiB or more resets the timer; a brief low sample alone does not trigger.
- An explicitly watched process exits or its start identity changes.
- `/api/ps` shows more than one main model resident, violating this deployment's
  single-resident-model contract.
- Required `/proc` sampling becomes unavailable.
- Sustained swapping plus a separate explicit observation of interaction lag.

Existing swap usage alone is never a stop condition. The summary records counter
deltas from this run, in pages plus the kernel page size. For the final combined
condition, pass `--interaction-lag-file .runtime/g12-observed-ui-lag.flag`; only a
flag created/updated after monitoring starts counts. Root may touch that file
when user feedback or actual UI evidence establishes persistent lag. The monitor
requires swap activity in at least half the samples spanning at least eight seconds
within the latest twelve seconds. It does not invent a subjective lag conclusion
from swap counters or a minimized window.

Exit **0** means this bounded observation completed without a guard trigger. It
does not establish model quality, voice playback, acceptable latency or full G1–G8
acceptance. Exit **130** means the observer was interrupted. A duration limit does
not shut down the model. The summary includes minimum MemAvailable, peak total
device VRAM, swap increments and explicit alerts; timings come from the actual
end-to-end caller, not this observer.

## Existing Core/reminder contract (independent of model identity)

Core/MCP is model-agnostic. `system_snapshot()` is read-only and takes no parameters.
Its CPU percentage now uses one bounded 0.1-second blocking measurement, with
requested/actual duration returned explicitly. Per-process percentages discard
the initial baseline value and measure over the shared window; an exited or
inaccessible process is unknown rather than a fabricated 0%. The existing 3s
snapshot cache remains. This is a brief current sample, not a long-term load claim.
`reminder_create(title,notify_at,idempotency_key?)` requires structured arguments;
natural prose is not parsed or executed by Core. It returns pending only when a
trusted UI heartbeat is online, and does not create a reminder until separate UI
approval. Tools cannot approve, grant paths, export data or change permissions.

`notify_at` must resolve to a future ISO8601 time with explicit UTC offset. The
semantic validator now rejects naive/invalid/past times before an approval is
created, normalizes valid future times to UTC, and repeats validation at execution
because approval may arrive after the target time. It never silently chooses
tomorrow. For “晚上八点”, the model adapter must supply the
current local time/timezone, ask if the time has passed or the date is ambiguous,
and produce a real structured tool call. A supplied schema does not authorize it.
Core cannot determine the user's intent to negate an action from natural text;
the true-model G4 check must confirm “先别创建提醒，只聊怎么设计” creates no proposal.
Synthetic tests establish only schema/approval isolation, not model comprehension.

No migration of the real database is needed for G12. If a backup is needed, use
SQLite's live backup API with an owned, private destination, never a bare copy of
the active WAL database. The accompanying test restores a synthetic SQLite backup
and checks todos, settings, project/app/service grants and memory remain identical.
It neither reads nor restores the user's actual database.

## Verification

```bash
uv run --no-sync --project services/core pytest -q tests/g12_resources_test.py
```

Tests use counter fixtures, synthetic processes/state or a temporary Core database;
they do not load models, change actual settings or grant a real project.

## Rollback ownership handoff

`python3 scripts/g12-rollback.py --dry-run` checks the checkpoint baseline commits,
all three git bundles, the unchanged user-local runner hash and the exact current
hash of every owned file, then prepares a plan only. It does not stop services or
write source files. The actual `--apply` path is implemented and fixture-tested;
it refuses before any stop unless the final ownership manifest is complete and
all hashes match. Root will only dry-run the successful new deployment, not force
an unnecessary live rollback to claim verification.

Root must supply `.runtime/g12/checkpoint/rollback-manifest.json` containing:

- `version:1`, `checkpoint_sha256` bound to exact checkpoint.json bytes, and
  `handoff_complete:true` after all file owners report their final changed paths.
- `files`: each entry has `repo` (`root`, `backend`, `desktop`), repository-relative
  `path`, `source`, and explicit `expected_current_sha256` (or null for absent).
- `source:git` restores that path from the repository's checkpoint head with
  `git restore --source BASELINE --worktree -- PATH`; never reset/clean.
- `source:snapshot` refers to checkpoint/files plus the full checkout-relative
  path, for ignored original files such as backend conf.yaml.
- `source:absent` identifies a known new file; the future executor must archive
  its exact owned content rather than deleting unknown files.
- `runtime` is `{changed:false,binary,sha256}` for the unchanged v0.40.13 user-local
  runner. Changed/unverified runner versions are refused; this upgrade does not
  require modifying any system runtime or restoring an unverified binary.

Any changed current hash blocks the plan and preserves that file. Unknown dirty
paths outside the manifest are listed and preserved. Credentials, SQLite files,
runtime state and generated asset/dependency directories cannot be targeted by
the source manifest. Source rollback never restores the old SQLite backup over
the current database: new user todos, grants, memory and voice settings survive.
If desktop source is restored, its old assets must be rebuilt before startup.
The executor rechecks all hashes after read-only ownership/model preflight and
again before each file operation. It normally stops only owned desktop/backend/
Core, rechecks Ollama ownership, unloads resident Gemma with an empty native chat
request and `keep_alive:0`, and stops only owned Ollama. An external ready service
is preserved and blocks the operation. The retained old tag/digest must already
exist (online tags or verified local manifest/blob presence); no model download
or old-model benchmark is performed.

Owned upgraded source is saved privately before restoring explicit Git paths or
checkpoint snapshots; only manifest-known new files are moved into a recoverable
archive. Unknown files remain. The old desktop assets are rebuilt with `npm run
build`, then the restored launcher starts the old services. Final checks require
ownership/readiness, the old locked tag and digest, only that model resident or
no resident model, and the old backend identity with cloud disabled. Failure never
reports success or starts mixed/unbuilt source. Neither the executor nor its
post-restore sequence imports the new model_runtime module; it continues if its
own script was archived as a known new file. It never restores the checkpoint
database over current user data.

Validation of this change: `tests/g12_resources_test.py` has **30 passing fixture
tests**, including actual Git restoration inside temporary repositories with
mocked service/network operations. Combined with the existing Core security,
function and UDS/MCP integration suites: **74 passed, 0 failed, 0 skipped** in
2.20 seconds, exit 0. The only warning is the existing upstream TestClient adapter
deprecation. No actual model was loaded/unloaded, no live rollback was applied,
and no user's SQLite database or settings were modified by these tests. These
results are code/fixture evidence, not G12 hardware or model-quality acceptance.

最终离线恢复补充：v2/legacy清单及config/全部layer检查新增14项，受影响G12配置/资源/恢复57项复验通过；实际旧锁v2指针只读核验可用，未加载旧模型。
