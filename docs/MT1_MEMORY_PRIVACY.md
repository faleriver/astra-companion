# MT1 Core memory and privacy

MT1 extends the existing SQLite `entities` records (`memories` and
`memory_proposals`); it does not create a second memory service. Production Core
reads `mt1_runtime.load_mt1()` on demand. Both feature flags `enabled` and
`memory_enabled` must be true, and the independent SQLite user setting
`enable_memory` must also be true, before proposing or recalling memory. The
feature configuration never changes that user setting. Missing or invalid
feature configuration fails closed. Existing AC1 permission approvals, grants,
tools, todos and reminders retain their original enforcement.

## Storage and migration

Core migration 2 adds metadata to the existing JSON records, a private
`memory_revision` key and `memory_tombstones(id,version,removed_at)`. Formal rows
have `version`, `status`, `source_kind`, `source_ref`, `source_status`, `scope`,
`topic_tags`, `accepted_at`, optional `expires_at`, versioned `dependency_ids` and
`allow_cloud:false`. All bodies still use the existing bounded entities table.
Tombstones contain no body or old value. The UI sees current records only.

Before the first migration, SQLite's backup API creates a consistent private
0600 `core.pre-mt1-v1-<unique>.sqlite3`, including committed WAL data. The changes
and migration marker are one transaction. An error rolls that transaction back
and stops enhanced startup; Core never copies a backup over the original.
Existing v1 formal records are recognized as legacy UI-confirmed records,
preserving their actual `consent_at` as `accepted_at` and assigning version 1.
Existing sensitive formal records remain inspectable with
`status:blocked_sensitive`, but are excluded from recall. Sensitive old pending
candidates are removed. Restart is idempotent and creates no duplicate backup.

If the feature is disabled before startup, a v1 database skips migration 2 and
can still start using the original management interfaces. An already migrated
database retains its schema and data when the feature is disabled. Management,
export and deletion remain available, while backend bundles and MCP full-table
memory listing stay empty. Recovery never resets `enable_memory`, SQLite,
project grants, todos, voice settings or other user state.

## Three independent roles

Core listens only on the private Unix socket. All three tokens are generated
per Core start, stored as 0600 files in the existing 0700 runtime directory, and
removed on orderly exit. Electron main retains `ui.token`; the model's MCP
process uses `tools.token`; only the trusted backend memory client reads
`memory.token`. A token for one role is rejected at every other role's routes.
Old `create_app(core,ui_token,tools_token)` callers do not implicitly create a
backend role. Browser Origin requests are rejected.

The backend role can retrieve bounded bundles/revision, register source tickets,
submit draft candidates and cancel its tickets. It cannot accept candidates,
edit settings, grant project roots, resolve approvals or call model tools. The
model can propose an untrusted candidate through the existing MCP tool, but its
claimed source string is discarded. Its result does not include private
conflicting memory bodies. It cannot call backend source routes or accept any
candidate. `memory_list` has no full-table fallback in configured MT1 operation.
Manual UI candidates have Core-generated source metadata; deprecated `source`
input is ignored by the MT1 implementation, and arbitrary `source_ref`, consent,
status and authorization fields fail schema validation.

## Consent, editing and source provenance

Manual candidate creation needs no LLM. The user previews the exact candidate,
scope, tags, expiry, source and potential conflicts. Preview acceptance requires
`proposal_id`, `expected_version` and the Core `content_hash`; the hash includes
content and security-relevant metadata. Editing creates a new version/hash.
Previews expire after five minutes. Old hashes, concurrent versions, replayed or
expired acceptance fail. Only the UI role can accept; model text is never consent.
Native main additionally compares the latest preview before forwarding and
confirms formal corrections with an old/new dialog.

For a selected chat message or range, the trusted backend owns a transcript
ledger of server message IDs and roles. The renderer supplies selected IDs, not
arbitrary source bodies or verified flags. Backend validates ownership, rejects
explicit secrets and reasoning content before summary generation, and binds
IDs/range hash to a five-minute one-use Core source ticket. A selected user
message must be exactly one `user_statement` and its draft body must match the
registered SHA256. Source-bound scope cannot be widened by editing the preview.
An explicitly edited user-message candidate is labeled
`selected_user_statement_user_edited`; its original range binding remains visible.

Summary tickets include selected server IDs and any recalled memory ID/version
dependencies. The backend serially generates a no-tools, non-thinking summary
and submits it as a pending candidate. Core fixes `source_kind:chat_summary` and
`source_status:user_reviewed_summary_not_verified_fact`. A model sentence saying
“completed” never turns into a verified fact. An asserted `verified_tool_result`
requires an actual executed Core approval receipt; current backend summaries
conservatively use only user statements and unverified assistant finals.
Neither the raw selected conversation nor hidden thinking is copied into the
source ticket; Core stores only draft content and source metadata.

Canceling a source ticket also removes its already submitted pending proposal,
covering cancellation after Core accepted the draft request but before the
backend delivered its candidate to UI. It never deletes a formal record that UI
independently accepted. A revision change invalidates all in-flight tickets and
pending backend/model candidates. Candidate rejection removes its body.

## Bounded recall and scope

Retrieval uses NFKC normalization, Latin/code identifiers, Chinese bigrams and a
small documented concept map (Go/goroutine/协程/通道; Java/JVM/Spring/Redisson;
408/考研/操作系统/数据结构/计组; learning style and common explanation words).
It filters unrelated records, language-specific Go/Java conflicts, unaccepted,
expired, sensitive-blocked or stale-dependency entries. It returns at most one
generic learning-style preference and four related records, with up to 160
characters per body. No embedding model or private project scan is used.

Personal records are eligible for relevant queries. Topic records require the
matching session/topic ID or an explicit topic match in the query. Project
records require the exact project scope in backend's authorized `project_ids`
and a still-valid Core directory grant, checked by safe directory descriptors
against the original device/inode. Unknown or revoked requested project roots
are rejected. Project/topic-derived summaries must retain the same restricted
scope and cannot be widened to personal or another project/topic. Revocation or
replacement of a granted directory removes recall
eligibility and advances the revision.

Bundles contain IDs, versions, type, short body, source kind/status, scope,
reason, truncation marker and revision. Full source references are kept in UI
management rather than copied as unbudgeted model input. Ordinary budget is
0–384 estimated tokens, with up to 512 only when the root runtime marks 8K as
qualified; summary uses zero. The estimate counts returned item metadata and is
explicitly labeled an estimate, not an authoritative tokenizer. Backend still
enforces the full prompt budget and observes actual runtime token counts.

## Revision, deletion and limits

Accept, formal correction, deletion, expiry, user disable, feature transition and
project revocation advance the persistent global revision. Correction increments
the same memory ID's version and erases the old body from current entities.
Dependent summaries/candidates are recursively removed on correction/deletion,
so derived old claims cannot remain retrievable. Existing source/version gates
reject stale results. Restart preserves accepted state and revision; no history
scanner recreates deleted records.

Backend captures revision before each turn, checks it every 0.25 seconds and
before tool, final-message and TTS submissions, cancels stale generation and
clears native history. The Core lock serializes each request, but the old MCP
protocol does not carry a backend-only expected revision. There is consequently
a narrow check-to-tool-start scheduling interval; already created approval
requests retain the original explicit UI approval requirements and cannot
auto-execute. This is not a claim that externally started operations can be
undone by deleting memory.

Audit rows contain registered action names, opaque IDs, decisions and stable
error codes, never memory bodies, source selections, tokens or raw exceptions.
Explicit passwords, API keys (including fine-grained GitHub PATs), PEM private
keys, cookies, OTPs, thinking tags and permission-changing
instructions are rejected in new candidate bodies and tags. These lightweight
patterns are conservative guards, not a complete secret detector. All recall is
local; `allow_cloud` is always false and existing cloud enabling remains refused.

Deletion means removal from active records and recall, with metadata-only
tombstones. It does not promise forensic erasure from SQLite free pages/WAL,
existing backups, previously exported files, visible chat messages or already
heard audio. Migration backups are private but retain the old data until the
user separately manages them. Threats from another malicious process running as
the same Linux UID are outside the existing token/file boundary.

## Verification

`tests/mt1_memory_test.py` exercises synthetic isolated databases only: role
isolation, no implicit consent, exact source/hash/version gates, cancellation
race, Chinese relevance/budget, scope revocation, correction/dependencies,
expiry/rejection/replacement, delete/restart, no-content audit, consistent v1
backup/idempotency, injected migration failure and feature-off recovery.
`tests/mt1_backend_core.py` additionally starts an isolated real Unix-socket Core
and verifies backend client/new-agent/restart/correction/disable/delete flows.
`tests/mt1_memory_flags.py` combines temporary independent feature configuration,
a real isolated Core Unix socket, and intercepted native HTTP payloads: memory
feature-off still permits deep thinking without memory; Thinking feature-off
still injects accepted memory into an ordinary non-thinking request. Both keep
the fixture's user consent and accepted rows unchanged, and send no model request.
The original 44 Core tests remain required. These fixtures do not migrate or
enable real user memory, start a model, or constitute manual GUI acceptance.
