#!/usr/bin/env bash
set -euo pipefail
export OLLAMA_HOST=127.0.0.1:11434
export OLLAMA_MODELS="${XDG_DATA_HOME:-$HOME/.local/share}/astra-companion/ollama"
exec "$HOME/.local/opt/ollama-ac1/bin/ollama" "$@"
