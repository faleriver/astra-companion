# Configuration and local endpoints

Core settings, grants and data are actually stored in its local SQLite database,
not in an unused illustrative YAML file. Change ordinary settings through the
desktop assistant panel. Cloud settings are rejected in this version.

The desktop defaults to a transparent corner pet with expandable chat. Linux
passes `--ozone-platform=x11` only to this Electron process. Ubuntu's exact-path
AppArmor userns compatibility profile is installed separately through
`scripts/install-desktop-compat.py --apply`; no global sysctl is disabled.
See [PET_MODE.md](PET_MODE.md) for controls, normal-window fallback and removal.

Full-host access is separately controlled by `config/host-access.json`, currently
`enabled:true`, `approval_mode:"per_action"` under explicit user authorization.
Writes and commands always require individual native confirmation. The root
helper is installed by `python3 scripts/install-admin.py --apply`; enabling an
administrator session is separate and lasts only for the current Core process.
Use the native permissions page to enable/close it and cancel commands. See
[HOST_ACCESS.md](HOST_ACCESS.md) for installation, verification and disable steps.

Backend `conf.yaml` and `mcp_servers.json` are generated from the tracked templates
by `upstream/Open-LLM-VTuber/generate_ac1_config.py`. It derives the real checkout,
uv executable, XDG runtime/data locations and model asset paths. It refuses to
overwrite differing existing configuration unless the operator explicitly chooses
`--force`; source setup does not silently replace personal changes.
On a fresh install with no `conf.yaml`, `scripts/configure-local.py` may replace
only the checksum-identified MCP seed shipped by the reviewed source patch. This
removes build-machine paths without treating an existing user's file as a seed.

| Service | Local address |
|---|---|
| Core | `$XDG_RUNTIME_DIR/astra-companion/core.sock` (0600) |
| Backend | `127.0.0.1:12393`, authenticated HTTP/WebSocket |
| Ollama | `127.0.0.1:11434`, cloud disabled |

`scripts/ac1.py` sets context=4096, one loaded model, one generation, CPU speech
threads and process-only local proxy bypass. An existing Clash HTTP proxy can be
used for Ollama downloads via checkout `.runtime/download-proxy.json`; the global
Clash/DNS settings remain untouched. TLS certificate validation is retained.

`config/local-model.json` locks the current `gemma4:12b-it-qat` model and full
digest. `scripts/prepare-model.py` checks its identity. Existing Qwen weights are
retained as historical recovery files, never selected or loaded by MT1.

`config/mt1.json` separately defines trusted per-turn allocations and feature
flags. It does not duplicate model identity or grant memory consent. Normal is
`think:false`, 4096 context, 768 output; deep is `think:true`, 4096 context,
2048 output; selected-range summaries use `think:false`, 512 output, no tools or
memory. Deep resets to normal after one submission. Client messages supply only
the mode enum and request ID, never arbitrary Ollama options. Native requests
also disable silent truncation and context shift.

The `memory_enabled` feature flag and SQLite user `enable_memory` must both be
true for recall. Real user memory remains off unless the user enables it in the
desktop panel and explicitly accepts a preview. Configuring the feature does
not adopt any record. Separate backend memory routes use a third private token,
which cannot accept candidates or approvals. See `CORE_API.md`,
`MT1_MEMORY_PRIVACY.md`, `MT1_USAGE.md` and `MT1_RECOVERY.md`.

For browser mode, the running backend issues a single-use code in
`$XDG_RUNTIME_DIR/astra-companion/bootstrap.code`. Open the same host:
`http://127.0.0.1:12393/ac1/bootstrap?code=<that-code>` to establish an HttpOnly,
SameSite session. Do not share that code. Backend restart invalidates the browser
session; native desktop authentication is automatically injected by trusted main.
