# Upstream changes

- Backend details and actual tests: `UPSTREAM_PATCHES_BACKEND.md`.
- Desktop details, safety, build and licenses: `DESKTOP.md`.
- Exact original/local commits and patch checksums: `upstream-lock.json`.
- Reproducible deltas: `patches/backend.patch`, `patches/desktop.patch`.

Use `scripts/export-patches.py` only after committing each upstream working tree.
`scripts/prepare-sources.py` restores exact original tags and applies the deltas,
refusing conflicting existing edits. Original source history and the frontend
build submodule remain available. No patches modify the system NVIDIA driver.
