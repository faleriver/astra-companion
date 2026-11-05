#!/usr/bin/env bash
set -euo pipefail
task_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$task_root"
uv run --no-sync --project services/core pytest -q tests/core_security.py tests/core_functions.py tests/core_integration.py tests/launcher_security.py
uv run --no-sync --project services/core pytest -q tests/g12_model_config_test.py tests/g12_resources_test.py
uv run --no-sync --project services/core pytest -q tests/q9_model_config_test.py tests/q9_rollback_test.py
uv run --no-sync --project services/core pytest -q tests/mt1_runtime_test.py tests/mt1_recovery_test.py tests/mt1_memory_test.py tests/mt1_monitor_test.py
uv run --no-sync --project services/core pytest -q tests/host_access_core_test.py
uv run --no-sync --project services/core pytest -q tests/auto_memory_core_test.py tests/web_search_core_test.py
services/core/.venv/bin/python tests/host_broker_test.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/backend_test.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/g12_backend_unit.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/q9_backend_unit.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/mt1_backend_unit.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/mt1_backend_state.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/mt1_backend_core.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/mt1_backend_projection.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/mt1_memory_flags.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/emotion_backend_test.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/host_backend_test.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/product_memory_backend_test.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/product_app_backend_test.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/auto_memory_backend_test.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/web_search_backend_test.py
upstream/Open-LLM-VTuber/.venv/bin/python tests/companion_style_backend_test.py
python3 tests/q9_technical_test.py
python3 tests/pet_compat_test.py
(cd apps/desktop && npm run typecheck && npm test)
if [[ "${1:-}" == '--live' ]]; then
    upstream/Open-LLM-VTuber/.venv/bin/python tests/q9_backend_integration.py --phase all
fi
