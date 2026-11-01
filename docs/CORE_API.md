# Astra Core API

HTTP over Unix socket, Bearer UI token from `ui.token`. Poll `/api/state` every 3s;
15s without a UI poll expires pending approvals. UI tokens stay in Electron main.
All operations return `{ok,data,error_code,request_id}`. `/health` is unauthenticated.
Tools use a separate token and `/api/tool`; their role cannot use any UI endpoint.

`GET /api/state` data contains `projects`, `todos`, `reminders`, `memories`,
`memory_proposals`, `approvals`, `settings`, `study_sessions`, `audit`, `services`,
`apps`, `focus`. All collections are arrays. Entity IDs are string `id` fields.
Project objects have `id,path,label`; approvals have `id,action,params,params_hash,
expires_at,status` (no nonce). Settings include `enable_memory:false`,
`cloud_enabled:false`, `allow_project_content_to_cloud:false`, `voice_enabled:false`.
Cloud enabling is rejected in V1. Focus is a string: `work`, `rest`, or `off`.

POST `/api/action` body: `{action,params}`. Parameters below reject extra fields.
Optional fields are marked `?`. Dates must be ISO8601 with a UTC offset or Z.

| action | params |
|---|---|
| system.snapshot | `{}` limited CPU/RAM/disk/GPU/process names; 3s cached |
| service.status | `{service_id:string}` user-service allowlist |
| service.logs | `{service_id:string,lines?:1..100}` redacted, bounded user-service journal |
| app.launch | `{app_id:string}` always creates a pending second-click approval, even for UI |
| project.grant | `{path:string,label?:string}` (main uses native directory chooser) |
| project.revoke | `{root_id:string}` |
| settings.update | `{enable_memory?:bool,voice_enabled?:bool,cloud_enabled?:false,allow_project_content_to_cloud?:false}` |
| todo.create | `{title:string,due_at?:string,idempotency_key?:string}` |
| todo.update | `{todo_id:string,title?:string,due_at?:string}` |
| todo.complete / todo.delete | `{todo_id:string}` |
| reminder.create | `{title:string,notify_at:string,idempotency_key?:string}` |
| reminder.cancel | `{reminder_id:string}` |
| focus.set | `{mode:'work'|'rest'|'off'}` |
| memory.propose | `{type:'preference'|'summary',content:string,source?:string}` |
| memory.accept | `{proposal_id:string}` |
| memory.reject | `{proposal_id:string}` permanently removes the candidate |
| memory.update | `{memory_id:string,content:string}` |
| memory.delete | `{memory_id:string}` |
| memory.export | `{}` returns `{format:'astra-memory-v1',memories:[...]}`; main handles saveDialog and writes chosen destination |
| approval.resolve | `{request_id:string,approve:boolean,params_hash?:string}` |
| service.allow | `{service_id:string,enabled?:bool}` e.g. `ollama.service` |
| app.allow | `{app_id:string,enabled?:bool}` e.g. `org.gnome.Calculator.desktop` |
| study.create | `{topic:'Java'|'Go'|'408'|'C',difficulty?:'basic'|'intermediate'|'advanced',count?:1..5}` |
| study.submit | `{session_id:string,answers:string[]}` |

Todo rows have `id,title,due_at,status,created_at`; reminders have
`id,title,notify_at,status,created_at,notified_at` (`pending/fired/missed/cancelled`).
Memory rows have `id,type,content,source,created_at,updated_at,allow_cloud:false`;
proposals add `status:pending/accepted/rejected` and cannot be used as memory.
Study rows have `id,topic,difficulty,source,questions,answers,result,created_at`.
Questions have `question,reference_answer,explanation,concept,pitfall,bonus`;
result is `{score,total,items:[{index,correct,answer,reference_answer,explanation}]}`.
The current implementation exclusively uses `local_reference_bank`: 5 hand-authored
basic questions per topic. It does not call a model or claim adaptive advanced
question generation. Difficulty is recorded and `source_note` explains the limit.
Answers are strict A/B/C/D choices, with explanations, pitfalls and extension points.
Submitted results persist, including incorrect items for review.

Errors use stable codes, including `INVALID_PARAMS`, `FORBIDDEN`, `NOT_FOUND`,
`NO_UI`, `EXPIRED`, `ALREADY_RESOLVED`, `MEMORY_DISABLED`, `PATH_DENIED`,
`LIMIT_EXCEEDED`, `BINARY_FILE`, `COMMAND_FAILED`. Error data never includes secrets.

## Running and checking

```bash
uv sync --python 3.12 --project services/core
uv run --no-sync --project services/core python -m astra_core.server
uv run --no-sync --project services/core python -m astra_core.mcp_server
uv run --no-sync --project services/core pytest -q tests/core_security.py tests/core_functions.py tests/core_integration.py
```

Core creates 0700 XDG data/runtime directories, 0600 SQLite and token files, and
0600 `core.sock`. Tokens rotate on every start and are removed on graceful exit.
SQLite uses WAL, schema_migrations v1, bounded entity/audit storage and transactions.
Upgrades beyond v1 must first back up the database and migrate explicitly; this
release performs no destructive schema migration or automatic cloud backup.

`POST /api/tool` uses tools.token with `{name,arguments}`. Registered tools are
`system_snapshot`, `project_roots`, `project_list`, `project_read`, `project_search`, `service_status`,
`service_logs`, `app_launch`, `todo_list`, `todo_create`, `todo_complete`, `todo_delete`,
`reminder_create`, `reminder_cancel`, `focus_set`, `memory_propose`, `memory_list`,
`memory_delete`, `study_quiz`, `study_submit`. Tool mutations return pending approval;
memory proposals only create candidates. No tool can grant, accept memory, export,
configure permissions or resolve approval. Model text never acts as approval.
`project_roots {}` returns only `{roots:[{root_id,label}]}` for existing grants;
it does not grant access, scan files or expose real absolute paths. Start a project
conversation by calling it to discover the root_id required by other project tools.

Project access walks directory file descriptors using O_NOFOLLOW at every component,
checks the granted root device/inode on every request, refuses non-regular files,
symlinks and multiply-linked files, and applies sensitive-name exclusions. No
check-then-reopen pathname sequence is used. Read files ≤1MiB, returned snippets
≤6000 characters/300 lines; searches inspect ≤5MiB/2000 entries/2 seconds/16 levels
and return ≤100 matches within roughly 6000 characters. All content is untrusted
data and labeled `cloud_allowed:false`. Listing does not follow symlinks.

App grants freeze the resolved desktop-file content hash and parsed executable argv.
Approval shows the executable and argv. Both are checked against the current
allowlist before a frozen argv is launched without shell or additional model args;
interpreters, `env`, `sudo` and `pkexec` launchers are refused. `%u/%U/%f/%F` are
removed because this tool accepts no URLs/files. DBus-only/custom desktop-field
features are not supported. Results distinguish an observed live process from
successful short exit or failed exit; they do not claim a window is visually ready.
Service queries are user-scope only, fixed argv, ≤5s, bounded output and redaction.

Approvals expire after 90s, after UI polling disconnects for 15s, or at restart.
Nonce consumption and parameters are checked transactionally. An external launch
is durably marked executing before starting: a crash leaves `unknown`, never an
automatic retry. Internal SQLite mutations and executed status commit together.
At most 20 pending approvals, 200 retained terminal approvals and 1000 audit rows;
each entity collection is capped at 200 and returns LIMIT_EXCEEDED on a new row.

Reminder timestamps require an explicit UTC offset; UTC is persisted, avoiding
ambiguous daylight-saving local times. On restart overdue pending reminders become
missed. During operation >60s overdue becomes missed (e.g. resume from sleep).
Notifications claim fired durably before delivery, so an uncertain result is not
replayed; failed/missed/in-app-only status stays visible. Focus `off` suppresses
desktop notifications while retaining in-app reminders. Shutdown/offline delivery
is deliberately at-most-once, not a promise of guaranteed delivery.

Memory is off by default. Enabling it permits candidates only; accepting in trusted
UI records consent and removes the candidate copy. Rejecting removes the candidate.
Disabling hides memories from tools and clears candidates, while UI can inspect,
edit, delete or export accepted data. JSON export is returned only to main for a
native save dialog, never written to an arbitrary model-supplied path. SQLite/WAL
and external backups are not encryption or secure erasure; deletion removes data
from application retrieval and does not promise forensic erasure of old disk blocks.

The role tokens separate application components and untrusted model instructions.
They do not sandbox an arbitrary malicious process already running as the same
Unix user: that process could read either token and local files. Do not interpret
UDS file modes as OS isolation against same-user code execution. The renderer must
remain sandboxed and must never receive either token.

## Verification evidence (2026-11-01)

`pytest -q tests/core_security.py tests/core_functions.py tests/core_integration.py`:
**42 passed, 0 failed, 0 skipped**, exit 0, 1.78s. One upstream Starlette/TestClient
deprecation warning concerns its httpx test adapter; it does not affect the UDS
production client or test results.

Coverage includes real isolated UDS service startup and MCP stdio negotiation,
tool request → UI approval → persisted result; disjoint UI/tools roles; secret-free
validation failures; input/output/time bounds; empty grants; traversal/sensitive
names; symlinks/FIFO/binary/hardlinks; concurrent symlink replacement; changed root
identity; revoked authorization; injected README text; replaced desktop mapping;
approval hash tampering, concurrency/replay, offline expiry and uncertain restart
recovery; memory preview/accept/disable/delete/export; deterministic grading for all
four topics and restart persistence; todo idempotency/edit/complete/delete; reminder
cancel/focus/sleep/restart/failure at-most-once behavior; synthetic storage failure
rollback/recovery; and a Java fixture bug returned with correct source line 4.
These are test results for the specified cases, not a proof against every attack.
