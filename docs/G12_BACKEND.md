# G12 backend changes and evidence

This stage targets only official `gemma4:12b-it-qat` through the existing local
Ollama. It does not compare models or add another inference engine. The original
Qwen checkpoint remains a separately controlled rollback path.

## Configuration and identity

`model_runtime.py` and `config/local-model.json`, maintained by the deployment
owner, are the single trusted configuration. The backend bridge imports this
project-owned module, reads its validated settings, and calls `require_identity`
at startup/provider construction. Missing enrollment or changed digest fails
closed; the backend neither pulls automatically nor falls back to a cloud model.
The generated YAML uses the same model/base URL, temperature and keepalive,
retaining existing file-conflict protection and CPU speech settings.

The actual request uses configured model, `think`, keepalive and all five options
(`num_ctx`, `num_predict`, `temperature`, `top_k`, `top_p`). No old model-name
restriction, 512-token override, tool-dependent temperature override or
`/no_think` prompt remains in the managed route. Current stage defaults are 4096
context, 768 output, temperature 1.0, top_k 64, top_p 0.95, keepalive 300 seconds.
No new mode or model-selection UI was added.

`/ac1/status` preserves existing privacy/voice fields and distinguishes:

- `selected_model`, `display_name`, `digest`: trusted selected configuration/lock.
- `model`: the backend's current YAML request model.
- `runner_version`: actual runner metadata, nullable.
- `loaded_models`: actual `/api/ps` rows, limited to name/model/digest/size/
  size_vram/context_length/expires_at.
- `loaded_model`, `loaded_digest`, `loaded_context_length`: actual resident row,
  never synthesized from the selected lock.
- `load_state`: loaded, unloaded, not_ready, digest_mismatch, or error; details
  use `error_code`.

Status reads only local metadata and never loads, downloads or generates.

## Streaming and tool safety

The local HTTP client bypasses proxy environment variables and allows up to 600
seconds for mixed CPU/GPU inference; cancellation still closes the stream.
Structured native tool-call fragments are bounded and accumulated through `done`
before any call is yielded. Cancellation, incomplete streams, malformed arguments
or length cutoff cannot execute buffered calls. The old natural-text JSON/prompt
fallback was removed from the active agent loop: ordinary replies, code blocks
and `<tool>` text are never executable tool requests.

Each turn binds the executor to its advertised small tool set and explicit intent
policy, in addition to Core's independent authorization. The “电脑忙不忙” synonym
selects `system_snapshot`. “晚上八点叫我起来活动一下” supplies current local time and
an aware 20:00 target to the model; before Core is called, a structured reminder
must match that target. Passed/ambiguous times ask for clarification rather than
silently advancing the date. Explicit future ISO8601 timestamps or complete local
YYYY-MM-DD HH:MM values remain usable. Existing reminder cancellation does not
require a new date. This timestamp/context preparation never invokes a tool by
parsing a chat command. Only structured model calls can reach Core.

“先别创建提醒，只聊怎么设计” removes side-effect schemas and hard-denies forged
side-effect calls before MCP, so it cannot create even an approval proposal.
Reminder proposals remain pending until the trusted UI separately approves them.

A real G4 run exposed a premature “到点我会提醒” sentence preceding a pending tool
call. The targeted fix buffers text for tool-capable rounds until done confirms
there are no calls; when calls exist, that preamble is withheld and only actual
results/the deterministic pending notice are shown. Plain chat remains streaming.
A length-truncated tool round produces an explicit not-executed notice.

`model_generation_stats` WS events expose only generation metadata: actual
request model/digest/options/think/tool names, timing/counts and done reason.
They contain no prompts, source, memory, tool arguments or credentials. Length
cutoff is also visible in final text with a continuation notice. Input limits
reserve configured output capacity using conservative byte bounds, not claimed
exact token counts; historical tool-call/result groups remain paired.

## Targeted verification

`tests/g12_backend_unit.py` has 16 stage-specific checks, all passed at backend
commit `7fc94fa`, plus compileall/diff checks. These are not the historical 99.
They cover actual payload settings, busy-computer routing, explicit/local/past/
ambiguous reminder times, negation and forged calls, complete/partial/length/
cancelled structured streams, inert text markers, pre-success/pending gating,
paired context trimming and selected-versus-resident diagnostics. Transport is
synthetic in this unit suite; it is not model performance evidence.

Integration CLI (run serially under the deployment owner's resource guard):

```sh
upstream/Open-LLM-VTuber/.venv/bin/python tests/g12_backend_integration.py --phase chat
upstream/Open-LLM-VTuber/.venv/bin/python tests/g12_backend_integration.py --phase technical
upstream/Open-LLM-VTuber/.venv/bin/python tests/g12_backend_integration.py --phase tools
upstream/Open-LLM-VTuber/.venv/bin/python tests/g12_backend_integration.py --phase cancel
upstream/Open-LLM-VTuber/.venv/bin/python tests/g12_backend_integration.py --phase voice
```

Optional `--cold` requires an actually unloaded runner and is not needed when the
root cold sample already exists. Native chat/technical tests read the actual
`conf.yaml` persona and record its SHA256; the initial simplified-persona sample
is preliminary, not the final load evidence. Results append to
`tests/g12_backend_results.json`. The default/all CLI runs only the required
phases, continues collecting safety/speech after a technical-reference failure,
and exits nonzero when technical accuracy is not verified. Safety/protocol/resource
failures propagate rather than issuing further requests.

G4 uses the actual backend for system state and an isolated temporary Core for
natural reminders, negation and unauthorized-file attempts. It never approves
an operation or modifies the user's reminder database. UTC-normalized pending
values are compared as aware instants, not as offset-dependent strings.

G6 is a distinct stage copy of the previous speech-protocol test, with 600-second
waits and Gemma model/digest verification. It saves transcript, final reply, event
trace, WAV/PCM checks and generation stats before assertions, preserving prior
stage runs. Identity comes from locked metadata, never the model introducing
itself. It does not access a physical microphone or speaker. Native frontend
playback/lip-sync diagnostics are separately owned by the desktop verification.

## Important: technical accuracy did not pass

The Redisson first answer and its single explicit follow-up remain wrong. The
code's `if (tryLock(...))` encloses try/finally, so false does not enter finally;
the response misread that control flow and did not correctly establish expired
lease/current-thread unlock protection. The Go answer's proposed code loses the
retained head: on 1→2→3 deleting 2, the correct head is 1 with 1→3, but its repeated
head advance and final return produce node 3.

Original replies and generation metrics are preserved. The manual reference
review in `tests/g12_backend_manual_review.json` binds these findings to reply
SHA256/model digest; keyword matches are not semantic passes. Review/technical
records are `passed=false`, `technical_accuracy_not_met=true`.
`--phase technical-review` makes this existing evidence explicit with exit 1
without another inference. No further Redisson/Go retries or sampling changes
were made to manufacture a pass.

Therefore this backend work must not be reported as all G1–G8 passing. Connection,
configuration, permissions and speech evidence are evaluated separately from
technical-answer correctness. The selected Gemma remains the user's requested
model; this semantic failure alone is not a resource/safety rollback condition.
Final runtime/resource/entry-point status and the supported rollback command are
recorded by the deployment owner in `G12_DEPLOY_REPORT.md`.

## Final handoff: integration complete, technical accuracy not fully accepted

Backend HEAD is `7fc94fa` (on top of `11b81aa` and the prior AC1 checkpoint).
The deployment owner exported this actual patch and completed apply-check.
No further backend code changes are pending.

| Check | Observed status |
|---|---|
| G1 identity/configuration | Actual selected/requested `gemma4:12b-it-qat`, locked digest `38044be4f923e5a55264ed7df4eaac2676651a905f735197c504045140c02bd3`, Ollama `0.40.13`; metadata/payload/status are independent of model self-description. |
| G2 natural Chinese | Actual-persona continuous three warm turns collected successfully. Native first final text: 0.805 / 0.819 / 0.799 seconds; total: 4.317 / 9.471 / 8.432 seconds; output: 34 / 83 / 68 tokens. These three samples are not p95 or model rankings. |
| Cold sample | Root's actual adapter sample: first final text 55.654 seconds, total 61.715 seconds; load 21.025 seconds. Keep this separate from warm chat and TTS timing. |
| G3 technical answers | **Not accepted.** Both synthetic questions and the single Redisson follow-up failed reference-based semantic review. Original replies, token/timing data and concrete counterexamples remain; the review CLI exits 1. |
| G4 tools/permissions | After the one observed pre-success-text fix and genuine short CPU sampling, the entire phase passed: actual system query; isolated pending reminder corresponding to local 20:00; negative expression caused no write; unauthorized synthetic root was rejected by Core (`NOT_FOUND`). No approval or real user reminder was created. CPU is a short current sample, not long-term load evidence. |
| G5 cancellation | Actual backend generation interrupted, then a new request completed without the old marker; no extra inference comparison was performed. |
| G6 speech software chain | Synthetic ASR input recognized “介绍自己”; actual configured Gemma/digest appeared in generation stats; two valid WAVs totaling 221272 bytes were returned. First reply/audio payload 12.555 seconds, total 13.119 seconds in that sample. This is slower than the warm text samples and does not prove physical speaker latency. |
| G7 regression | Root's fresh `scripts/test.sh` run reported 167 passed (57+43+18+16+33); only 16 are this targeted backend G12 suite. The old historical 99 were not reused as a score. Resource observations and guard evidence belong to the final deployment report. |
| G8 recovery | Actual backend patch exported/apply-checked; root owns final checkpoint/hash manifest, restoration dry-run, regular restart and launcher handoff. No live rollback was performed to manufacture evidence. |

The initial voice harness stopped on a model-name/self-introduction assertion
before it saved its actual answer. That is a harness failure, not evidence that
the transport failed or that the only problem was the name. The corrected run
saves transcript/reply/events/PCM checks/stats before asserting, verifies identity
only through the selected full digest and actual request stats, and still
requires nonempty Chinese, no thinking output, ASR recognition, valid PCM/WAV,
audio chunks and playback-protocol completion. The accepted corrected software
result must not be rewritten as a newly verified physical microphone or speaker.

The desktop owner's separate real Web playback/lip software evidence is recorded
in `G12_DESKTOP.md`; it is explicitly distinct from native physical confirmation.
The prior native human confirmation remains historical. No physical device was
re-verified by this backend suite.

Do not summarize this stage as “all G1–G8 passed” or “technical quality verified.”
The accurate conclusion is: the user-selected Gemma integration and necessary
software/safety chain are operational, with slow cold start/voice samples and an
explicitly failed technical-answer acceptance. The selected model is retained as
the user directed; technical inaccuracy alone did not trigger a safety/resource
rollback or another model search.

最终补充：167项整套回归后，离线恢复helper新增14项；受影响配置/资源/回退57项复验通过，最终不重复计数181项。后端新unit仍为16项。
