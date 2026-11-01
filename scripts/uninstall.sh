#!/usr/bin/env bash
set -euo pipefail
task_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
python3 "$task_root/scripts/ac1.py" stop
python3 "$task_root/scripts/install-launcher.py" --uninstall
printf '%s\n' 'See docs/ROLLBACK.md for their locations. No NVIDIA, Python, GNOME or proxy settings were changed by this uninstall.'
