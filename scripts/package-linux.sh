#!/usr/bin/env bash
set -euo pipefail
task_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
(cd "$task_root/apps/desktop" && npm run build:web && npm run build:linux)
exec "$task_root/scripts/package-local.sh"
