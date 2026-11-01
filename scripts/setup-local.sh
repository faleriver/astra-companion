#!/usr/bin/env bash
set -euo pipefail
task_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
for task_tool in git uv node npm ffmpeg zstd; do
    command -v "$task_tool" >/dev/null || { echo "Missing prerequisite: $task_tool" >&2; exit 1; }
done
uv python install 3.12
python3 "$task_root/scripts/prepare-sources.py"
uv sync --frozen --python 3.12 --project "$task_root/services/core"
uv sync --frozen --python 3.12 --project "$task_root/upstream/Open-LLM-VTuber"
python3 "$task_root/scripts/configure-local.py"
python3 "$task_root/scripts/install-ollama.py"
python3 "$task_root/scripts/fetch-voice-models.py"
python3 "$task_root/scripts/detect-download-proxy.py"
python3 "$task_root/scripts/ac1.py" start ollama --no-gui
OLLAMA_HOST=127.0.0.1:11434 "$HOME/.local/opt/ollama-ac1/bin/ollama" pull qwen3:4b-instruct-2507-q4_K_M
python3 "$task_root/scripts/prepare-model.py"
(cd "$task_root/apps/desktop" && npm ci && npm run typecheck && npm run build)
python3 "$task_root/scripts/install-launcher.py"
echo 'Setup complete. Start with scripts/launch.sh or the Astra Companion application entry.'
