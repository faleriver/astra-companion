# Current Q9 recovery status

Q9 candidate acceptance failed and actual incremental recovery to the prior G12
Gemma configuration has completed. Source fixes, user data and voice remain.
See `Q9_DEPLOY_REPORT.md` and `Q9_RECOVERY.md`. The independent
`scripts/q9-rollback.py` restores only model configuration and necessary Ollama
fields; it refuses mismatching or already-restored profiles. No repeat apply is
needed now. The older G12 procedure below restores source too and was not used.

# Stop, uninstall and data locations

`python3 scripts/ac1.py stop` stops only process groups whose recorded identities
belong to this checkout. It does not kill a pre-existing local Ollama service.

`scripts/uninstall.sh` removes this checkout's installed menu entry and optional
user-service templates only when ownership and content hashes match the install
manifest. Edited or foreign files remain intact. It does not remove source,
downloaded models or personal SQLite data.

Locations on this machine:
- Source: `/home/s/Projects/astra-companion`
- Core data/model assets: `${XDG_DATA_HOME:-~/.local/share}/astra-companion/`
- Core settings: stored in its SQLite database under the data directory
- Runtime tokens/socket/desktop diagnostics: `$XDG_RUNTIME_DIR/astra-companion/`
- Private runtime logs/download cache/process identity: checkout `.runtime/`
- Ollama executable/libraries: `~/.local/opt/ollama-ac1/`
- Desktop entry: `${XDG_DATA_HOME:-~/.local/share}/applications/astra-companion.desktop`
- Optional units: `${XDG_CONFIG_HOME:-~/.config}/systemd/user/astra-*.service`

No system driver, GRUB, Secure Boot, system Python, GNOME session or global proxy
configuration is changed by the launcher. A process-only HTTPS proxy for Ollama
uses the already-running local proxy to avoid Fake-IP download validation failures.

Back up the data directory while services are stopped before upgrading. To reset
personal data, explicitly choose and remove only the application data you intend
to erase; this uninstall script deliberately retains it. SQLite WAL, backups and
filesystem storage may retain historical bytes after logical deletion.

## G12 full source/config rollback

The current Gemma deployment has a private checkpoint at `.runtime/g12/checkpoint`.
Run `python3 scripts/g12-rollback.py --dry-run` to inspect the complete hash-bound
plan, then `python3 scripts/g12-rollback.py --apply` to restore the prior AC1
source/config/model lock and rebuild its frontend. This is more than changing
a model name. It leaves the current SQLite database, grants and voice settings
untouched. Unknown/edited files block restoration instead of being discarded.
See `G12_DEPLOY_REPORT.md`; G3 technical accuracy did not pass full acceptance.
