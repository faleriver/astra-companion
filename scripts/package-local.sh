#!/usr/bin/env bash
set -euo pipefail
task_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$task_root"
python3 scripts/export-patches.py
mkdir -p dist
tar --create --gzip --file dist/Astra-Companion-AC1-source.tar.gz \
    --exclude='*/.venv' --exclude='*/__pycache__' --exclude='*/.pytest_cache' \
    --exclude='*/.git' --exclude='*.pyc' \
    README.md TASK_STATUS.md .gitignore model_runtime.py mt1_runtime.py host_runtime.py config docs patches scripts services tests task-package
(cd dist && sha256sum Astra-Companion-AC1-source.tar.gz) > dist/SHA256SUMS.txt
for task_package in apps/desktop/release/1.2.1/Astra-Companion-*.deb apps/desktop/release/1.2.1/Astra-Companion-*.AppImage; do
    if [[ -f "$task_package" ]]; then
        cp -- "$task_package" dist/
        (cd dist && sha256sum "$(basename -- "$task_package")") >> dist/SHA256SUMS.txt
    fi
done
printf '%s\n' 'Local deliverables written to dist/. Source archive excludes credentials, runtime state and model weights.'
