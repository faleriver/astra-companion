#!/usr/bin/env bash
set -euo pipefail
task_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
python3 "$task_root/scripts/ac1.py" stop desktop
python3 "$task_root/scripts/ac1.py" start --no-gui
cd "$task_root/apps/desktop"
exec npm run dev
