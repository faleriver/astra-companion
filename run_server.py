"""AC1 hardened launcher for the pinned Open-LLM-VTuber v1 backend."""
import argparse
import os
import sys
from pathlib import Path

os.umask(0o077)
os.chdir(Path(__file__).resolve().parent)
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ["NO_PROXY"] = os.environ["no_proxy"] = "localhost,127.0.0.1,::1"

from loguru import logger


def init_logger(console_log_level="INFO"):
    logger.remove()
    # Deliberately omit all interpolated messages, locals and tracebacks: upstream
    # content-bearing logs must not persist chat, tool arguments, prompts or keys.
    logger.add(sys.stderr, level=console_log_level,
               format="{time:YYYY-MM-DD HH:mm:ss} | {level} | {name}:{function}:{line}",
               backtrace=False, diagnose=False)


def run(console_log_level="INFO"):
    init_logger(console_log_level)
    import uvicorn
    from src.open_llm_vtuber.config_manager import read_yaml, validate_config
    from src.open_llm_vtuber.ac1_runtime import enforce_local_config
    from src.open_llm_vtuber.server import WebSocketServer
    config = validate_config(read_yaml("conf.yaml"))
    enforce_local_config(config)
    WebSocketServer.clean_cache()
    server = WebSocketServer(config)
    # MCP stdio contexts and ASGI requests must share the same event loop.
    server.app.add_event_handler("startup", server.initialize)
    async def shutdown():
        await server.default_context_cache.close()
        server.clean_cache()
    server.app.add_event_handler("shutdown", shutdown)
    uvicorn.run(server.app, host="127.0.0.1", port=12393, access_log=False,
                log_level="warning", proxy_headers=False, ws_max_size=2 * 1024 * 1024,
                ws_max_queue=4, limit_concurrency=32)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="AC1 local authenticated backend")
    parser.add_argument("--verbose", action="store_true", help="Event metadata only; content is never logged")
    args = parser.parse_args()
    run("DEBUG" if args.verbose else "INFO")
