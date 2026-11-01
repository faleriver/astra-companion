# Configuration and local endpoints

Core settings, grants and data are actually stored in its local SQLite database,
not in an unused illustrative YAML file. Change ordinary settings through the
desktop assistant panel. Cloud settings are rejected in this version.

Backend `conf.yaml` and `mcp_servers.json` are generated from the tracked templates
by `upstream/Open-LLM-VTuber/generate_ac1_config.py`. It derives the real checkout,
uv executable, XDG runtime/data locations and model asset paths. It refuses to
overwrite differing existing configuration unless the operator explicitly chooses
`--force`; source setup does not silently replace personal changes.
On a fresh install with no `conf.yaml`, `scripts/configure-local.py` may replace
only the checksum-identified MCP seed shipped by the reviewed source patch. This
removes build-machine paths without treating an existing user's file as a seed.

| Service | Local address |
|---|---|
| Core | `$XDG_RUNTIME_DIR/astra-companion/core.sock` (0600) |
| Backend | `127.0.0.1:12393`, authenticated HTTP/WebSocket |
| Ollama | `127.0.0.1:11434`, cloud disabled |

`scripts/ac1.py` sets context=4096, one loaded model, one generation, CPU speech
threads and process-only local proxy bypass. An existing Clash HTTP proxy can be
used for Ollama downloads via checkout `.runtime/download-proxy.json`; the global
Clash/DNS settings remain untouched. TLS certificate validation is retained.

The stable alias `astra-qwen3:4b` is prepared from an exact explicit Instruct tag;
do not replace it with the broad `qwen3:4b` tag, which resolved to a thinking-only
variant during deployment. `scripts/prepare-model.py` checks the manifest digest.

For browser mode, the running backend issues a single-use code in
`$XDG_RUNTIME_DIR/astra-companion/bootstrap.code`. Open the same host:
`http://127.0.0.1:12393/ac1/bootstrap?code=<that-code>` to establish an HttpOnly,
SameSite session. Do not share that code. Backend restart invalidates the browser
session; native desktop authentication is automatically injected by trusted main.
