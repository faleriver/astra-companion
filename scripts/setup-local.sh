#!/usr/bin/env bash
set -euo pipefail
task_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
for task_tool in git uv node npm ffmpeg zstd; do
    command -v "$task_tool" >/dev/null || { echo "Missing prerequisite: $task_tool" >&2; exit 1; }
done
# A checkout/archive may inherit a group-writable umask. Secure only this
# user-owned regular configuration before the strict runtime reader opens it.
python3 - "$task_root/config/local-model.json" "$task_root/config/mt1.json" "$task_root/config/host-access.json" <<'PY_PERMISSIONS'
import os, stat, sys
for path in sys.argv[1:]:
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
    try:
        info=os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid():
            raise SystemExit('Local controlled config must be a user-owned regular file')
        os.fchmod(fd,0o600)
    finally:os.close(fd)
PY_PERMISSIONS
uv python install 3.12
python3 "$task_root/scripts/prepare-sources.py"
uv sync --frozen --python 3.12 --project "$task_root/services/core"
uv sync --frozen --python 3.12 --project "$task_root/upstream/Open-LLM-VTuber"
# Reuse the existing project-owned user installation, including a reviewed upgrade.
# Do not start or install a second/global Ollama.
if [[ ! -x "$HOME/.local/opt/ollama-ac1/bin/ollama" ]]; then
    python3 "$task_root/scripts/install-ollama.py"
fi
[[ -x "$HOME/.local/opt/ollama-ac1/bin/ollama" ]] || { echo 'Project Ollama is not executable' >&2; exit 1; }
python3 "$task_root/scripts/fetch-voice-models.py"
python3 "$task_root/scripts/detect-download-proxy.py"
python3 "$task_root/scripts/ac1.py" start ollama --no-gui
# Resolve the selected model from the same trusted config used by launcher/backend.
# Assignment preserves Python failures; process-substitution would hide its exit code.
task_model_state="$(python3 - "$task_root" <<'PY_MODEL'
from pathlib import Path
import sys
sys.path.insert(0, sys.argv[1])
from model_runtime import TARGET, PREVIOUS, load_runtime, api_request, require_identity
cfg = load_runtime(Path(sys.argv[1]))
tags = api_request('/api/tags').get('models', [])
present = any(row.get('name') == cfg['model'] for row in tags)
if present and cfg['digest'] is not None:
    require_identity(cfg)  # Never pull over a present pinned tag or silently repin it.
if not present and cfg['model'] not in (TARGET, PREVIOUS):
    raise SystemExit('Historical local alias is absent; restore its existing backup rather than downloading another model')
print(cfg['model'])
print('present' if present else 'missing')
PY_MODEL
)"
task_model="${task_model_state%%$'\n'*}"
task_model_presence="${task_model_state#*$'\n'}"
if [[ "$task_model_presence" == 'missing' ]]; then
    bash "$task_root/scripts/ollama.sh" pull "$task_model"
fi
# Existing digest is verified, not overwritten; a new install explicitly enrolls once.
python3 "$task_root/scripts/prepare-model.py" --enroll
# Retain the existing non-overwriting renderer for user YAML/MCP configuration.
python3 "$task_root/scripts/configure-local.py"
(cd "$task_root/apps/desktop" && npm ci && npm run typecheck && npm run build)
python3 "$task_root/scripts/install-launcher.py"
echo 'Setup complete. Start with scripts/launch.sh or the Astra Companion application entry.'
