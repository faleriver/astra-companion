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
`reminder_create(title,notify_at,idempotency_key?)` requires structured arguments;
natural prose is not parsed or executed by Core. It returns pending only when a
trusted UI heartbeat is online, and does not create a reminder until separate UI
approval. Tools cannot approve, grant paths, export data or change permissions.

`notify_at` must resolve to a future ISO8601 time with explicit UTC offset. The
current execute-time semantic validator rejects naive/invalid/past times rather
than silently choosing tomorrow. For “晚上八点”, the model adapter must supply the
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
