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
