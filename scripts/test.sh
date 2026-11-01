#!/usr/bin/env bash
set -euo pipefail
task_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$task_root"
uv run --no-sync --project services/core pytest -q tests/core_security.py tests/core_functions.py tests/core_integration.py tests/launcher_security.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/backend_test.py
(cd apps/desktop && npm run typecheck && npm test)
if [[ "${1:-}" == '--live' ]]; then
    upstream/Open-LLM-VTuber/.venv/bin/python tests/backend_integration.py
    upstream/Open-LLM-VTuber/.venv/bin/python tests/backend_memory_integration.py
    upstream/Open-LLM-VTuber/.venv/bin/python tests/backend_model_integration.py
    upstream/Open-LLM-VTuber/.venv/bin/python tests/backend_voice_ws_integration.py
fi
