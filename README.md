<div align="center">

# Astra Companion

**Local-first Linux desktop AI assistant with a zero-trust security core, consented versioned memory, offline speech pipeline, and reproducible upstream patching.**

**English** | [简体中文](./README.zh-CN.md)

[![Core CI](https://github.com/faleriver/astra-companion/actions/workflows/core-ci.yml/badge.svg?branch=main)](https://github.com/faleriver/astra-companion/actions/workflows/core-ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB.svg)](./services/core)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20Stdio-000000.svg)](./services/core/src/astra_core/mcp_server.py)
[![Local LLM](https://img.shields.io/badge/Inference-Ollama%20Local-111827.svg)](./config/local-model.json)

</div>

---

## Overview

**Astra Companion** is a privacy-first, self-hosted desktop AI runtime built for Ubuntu (Wayland / XWayland). Built atop a pinned, patch-reproducible [Open-LLM-VTuber v1.2.1](https://github.com/Open-LLM-VTuber/Open-LLM-VTuber) base, it introduces an independent Python **Security Core** (`services/core`) that isolates model execution, tool permissions, file-system access, long-term memory, and optional host administration behind strict OS-level and role-based boundaries.

All LLM inference, speech recognition (ASR), speech synthesis (TTS), and local retrieval run on-device — no cloud model API keys, no silent telemetry, and no unapproved tool side effects.

---

## Architecture

```mermaid
flowchart LR
  UI["Sandboxed Electron Renderer<br/>(no Node, no credentials)"] -->|Named IPC| MAIN["Trusted Electron Main"]
  MAIN -->|Bearer ui.token<br/>0600 Unix Socket| CORE["Astra Security Core<br/>(FastAPI + SQLite)"]
  UI -->|Authenticated Loopback WS| VT["Patched Open-LLM-VTuber v1.2.1"]
  VT -->|Native Local API| OLLAMA["Ollama<br/>(Digest-Locked Gemma 4 12B QAT)"]
  VT --> ASR["CPU SenseVoiceSmall INT8 ASR"]
  VT --> TTS["CPU Piper TTS"]
  VT -->|Bearer memory.token<br/>0600 Unix Socket| CORE
  VT -->|MCP stdio| MCP["Astra Safe Tools Server"]
  MCP -->|Bearer tools.token<br/>0600 Unix Socket| CORE
  CORE --> DB["SQLite<br/>(Consents, Approvals, Memory, Audit)"]
  CORE --> FS["Granted Read-Only Roots<br/>(dirfd Safe Traversal)"]
  CORE -.->|Optional Per-Action Approved| ADMIN["Isolated Stdlib Admin Broker"]
  CORE -->|Loopback HTTP| SEARX["Local SearXNG"]
```

---

## Key Engineering Highlights

### 1. Three-Role Credential & Trust Isolation
- **Disjoint Token Roles over Unix Domain Socket (`0700` dir / `0600` socket & token files):**
  - `ui.token` (Electron main process only): grants project roots, updates settings, resolves approvals, manages memory consent.
  - `tools.token` (MCP tool process only): restricted to `/api/tool`; cannot self-grant directories, approve actions, or read private UI state.
  - `memory.token` (trusted backend memory client only): scoped exclusively to bounded memory recall endpoints.
- Neither the sandboxed Electron renderer nor model prompts ever receive Core or backend credentials.

### 2. Safe File-System Sandbox & Parameter-Bound Approval State Machine
- **Read-Only Project Grants:** Project access starts empty. Directories are granted via native OS directory picker as opaque `root_id`s and read via safe `dirfd`-relative traversal that rejects symlinks, hardlinks, special files, sensitive filenames, binary payloads, and oversized files.
- **Human-in-the-Loop Approvals:** Model-initiated side effects (application launches, writes, commands, mutations) create parameter-bound (`params_hash`), single-use pending approvals that automatically expire if the trusted UI heartbeat (`3 s` poll, `15 s` expiry) drops.
- **Isolated Optional Host Administration:** Privileged actions route through a separate, root-owned, Python stdlib-only executor (`scripts/astra-admin-broker.py`) with no `NOPASSWD` sudoers rules and zero credentials stored in config or exposed to the LLM.

### 3. Consented Versioned Memory & Deterministic Budget Governance
- **Optimistic Concurrency & Citation Invalidation:** Memories follow an explicit preview → edit → consent lifecycle verified by `(proposal_id, expected_version, content_hash)`. Editing, deleting, or disabling a memory increments `memory_revision` and invalidates stale citations immediately.
- **Server-Side Generation Profiles (`config/mt1.json`):** Per-turn Normal (`think=false`, `768` max output tokens) and Deep (`think=true`, `2048` max output tokens) modes, plus tool-free summary profiles (`512` tokens), are enforced strictly by server config rather than prompt text or untrusted client options. Reasoning tokens stay in transient RAM during active tool turns and are never persisted or spoken.

### 4. Digest-Locked Local Stack & Reproducible Provenance
- **Model Integrity Lock (`config/local-model.json`):** Verifies the exact Ollama model digest at startup and refuses to run silently on mismatched weights.
- **Offline Speech & Loopback Web Search:** Runs SenseVoiceSmall INT8 (ASR) and Piper (TTS) locally on CPU, with optional bounded web verification via a local loopback SearXNG container (`config/searxng/`).
- **Traceable Patching (`docs/upstream-lock.json`):** Upstream backend and desktop sources are pinned to exact commits/tags with SHA-256 verified patches in `patches/`.

### 5. Honest Empirical Evaluation
- Engineering test suites verify protocol invariants, security boundaries, token-budget calibration, and state transitions.
- Real-world model evaluations (`docs/MT1_DEPLOY_REPORT.md`, `docs/G12_DEPLOY_REPORT.md`, `docs/Q9_DEPLOY_REPORT.md`) explicitly preserve negative results — including technical-coding failures and 4K context latency limits — rather than overclaiming capabilities.

---

## Security Boundary Summary

| Surface | Default State | Enforcement Mechanism |
|---|---|---|
| Project Tree / File Read / Search | **Denied** (empty allowlist) | Native directory picker → `root_id`, `dirfd` traversal, symlink/binary/size guards |
| Application Launch / Service Logs | **Denied** | Explicit desktop-ID / user-unit allowlist, fixed argv, per-action confirmation |
| Host Write & Shell Execution | **Opt-in / Per-Action Confirmed** | Independent channel, `params_hash` single-use approval, isolated stdlib admin broker |
| Cloud LLM / Online TTS / Screen Capture | **Disabled** | Disabled in code; Electron display/video permissions denied; local-only inference |
| Microphone Input | **Off by default** | Explicit manual recording trigger; in-memory 16 kHz mono buffer discarded on cancel/disconnect |
| Long-Term Memory | **Consented & Revocable** | Versioned optimistic locking, exportable JSON, per-chat recall/save toggles |

---

## Quick Start

### Prerequisites
- Ubuntu Linux (22.04 / 24.04), `git`, `uv` (Python 3.12), Node.js 24+, `npm`, `ffmpeg`, `zstd`
- Local Ollama runtime (for live LLM inference) and optional Docker (for local loopback SearXNG)

### Run Core Security & Policy Test Suite (No GPU / Ollama Required)

```bash
git clone https://github.com/faleriver/astra-companion.git
cd astra-companion

uv sync --project services/core
uv run --project services/core pytest -q \
  tests/core_functions.py \
  tests/core_integration.py \
  tests/mt1_runtime_test.py \
  tests/mt1_recovery_test.py \
  tests/mt1_memory_test.py \
  tests/mt1_monitor_test.py \
  tests/host_access_core_test.py \
  tests/auto_memory_core_test.py \
  tests/web_search_core_test.py
```

### Full Local Runtime Setup & Launch

```bash
# Reconstruct pinned upstream sources, apply verified patches, and fetch local voice/LLM assets
./scripts/setup-local.sh

# Launch local runtime (Core + Backend + Desktop client)
./scripts/launch.sh
python3 scripts/ac1.py status

# Stop all services cleanly
./scripts/stop.sh
```

> For local SearXNG web search, copy `config/searxng/settings.example.yml` to `config/searxng/settings.yml`, replace `CHANGE_ME` with `openssl rand -hex 32`, and run `docker compose -f config/searxng/docker-compose.yml up -d`.

---

## Repository Structure

```text
astra-companion/
├── services/core/              # Standalone Python 3.12 Security Core (FastAPI, SQLite, MCP stdio)
│   └── src/astra_core/         # core.py, security.py, memory.py, host_access.py, web_search.py, mcp_server.py
├── config/                     # Digest-locked model config, MT1 budget profiles, SearXNG compose template
├── scripts/                    # Reproducible setup, patch export, launcher, rollback, and admin broker
├── patches/                    # SHA-256 locked patches against Open-LLM-VTuber v1.2.1 backend & desktop
├── tests/                      # Security, approval, memory versioning, host-access, and backend test suites
└── docs/                       # Architecture, security model, Core API spec, and empirical eval reports
```

---

## Key Documentation

- [Runtime Architecture](docs/ARCHITECTURE.md) — Process boundaries, IPC, and Unix socket topology
- [Security Model](docs/SECURITY_MODEL.md) — Trust boundaries, threat model, and explicit non-goals
- [Permission Matrix](docs/PERMISSION_MATRIX.md) — Capability defaults and enforcement rules
- [Core API Specification](docs/CORE_API.md) — Unix socket JSON endpoints, token scopes, and schemas
- [Host Access Design](docs/HOST_ACCESS.md) — Isolated root broker architecture and safety controls
- [Memory & Privacy Design](docs/MT1_MEMORY_PRIVACY.md) — Consented memory lifecycle and version invalidation
- [Empirical Evaluation Report](docs/MT1_DEPLOY_REPORT.md) — Token calibration, latency, and honest limits
- [Third-Party Notices](docs/THIRD_PARTY_NOTICES.md) — Upstream provenance and asset licensing boundaries

---

## License & Third-Party Notices

Original Astra Core, scripts, and project code in this repository are released under the [MIT License](./LICENSE), matching the upstream [Open-LLM-VTuber](https://github.com/Open-LLM-VTuber/Open-LLM-VTuber) MIT license.

Third-party models, Live2D Cubism SDK components, and voice assets remain subject to their respective upstream terms. See [docs/THIRD_PARTY_NOTICES.md](docs/THIRD_PARTY_NOTICES.md) before redistributing or using bundled/external assets commercially.
