from __future__ import annotations

import asyncio
import fcntl
import hmac
import importlib.util
import os
import secrets
import socket
import stat
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .core import Core, uid
from .schemas import (Request as ActionRequest, ToolRequest, MemoryBundleRequest,
                      MemorySourceRequest, MemoryDraft, MemoryTicketID, AutoMemorySource, AutoMemorySave, AutoMemoryReflect)
from .security import CoreError, private_dir, write_secret


def runtime_path() -> Path:
    return Path(os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")) / "astra-companion"


def data_path() -> Path:
    return Path(os.environ.get("XDG_DATA_HOME", str(Path.home() / ".local/share"))) / "astra-companion"


def envelope(data=None, error=None):
    return {"ok": error is None, "data": data, "error_code": error, "request_id": uid()}


def create_app(core: Core, ui_token: str, tools_token: str, *, scheduler=True, memory_token=None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app):
        async def loop():
            while True:
                await asyncio.to_thread(core.tick)
                await asyncio.sleep(1)

        def _try_auto_start_admin():
            try:
                status = core.host_access.status()
                if status.get('enabled') and status.get('auto_start_admin') and status.get('root_helper_installed') and not status.get('admin_active'):
                    core.host_access.start()
            except Exception:
                pass  # User may dismiss auth or helper may be unavailable; Core keeps running.

        task = asyncio.create_task(loop()) if scheduler else None
        admin_task = asyncio.create_task(asyncio.to_thread(_try_auto_start_admin)) if scheduler else None
        try:
            yield
        finally:
            for bg in (admin_task, task):
                if bg:
                    bg.cancel()
                    try:
                        await bg
                    except asyncio.CancelledError:
                        pass
            core.close()

    app = FastAPI(title="Astra Core", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)

    @app.middleware("http")
    async def bounds(request: Request, call_next):
        if request.headers.get("origin"):
            return JSONResponse(envelope(error="FORBIDDEN"), status_code=403)
        # Bound all JSON input before pydantic can echo or allocate it.
        chunks, size = [], 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > 262144:
                return JSONResponse(envelope(error="LIMIT_EXCEEDED"), status_code=413)
            chunks.append(chunk)
        request._body = b"".join(chunks)
        return await call_next(request)

    def auth(role):
        def check(request: Request):
            value = request.headers.get("authorization", "")
            expected = {'ui': ui_token, 'tools': tools_token, 'memory': memory_token}[role]
            if not expected or not value.startswith("Bearer ") or not hmac.compare_digest(value[7:], expected):
                raise CoreError("FORBIDDEN")
        return check

    @app.exception_handler(CoreError)
    async def known_error(request, exc):
        return JSONResponse(envelope(error=exc.code), status_code=403 if exc.code == "FORBIDDEN" else 400)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        return JSONResponse(envelope(error="INVALID_PARAMS"), status_code=400)

    @app.exception_handler(Exception)
    async def unknown_error(request, exc):
        # No exception text, request body, path or credentials in the response/log.
        return JSONResponse(envelope(error="INTERNAL_ERROR"), status_code=500)

    @app.get("/health")
    def health():
        return {"ok": True, "service": "astra-core", "version": "0.1.0"}

    @app.get("/api/state", dependencies=[Depends(auth("ui"))])
    def state():
        return envelope(core.state())

    @app.post("/api/action", dependencies=[Depends(auth("ui"))])
    def action(body: ActionRequest):
        return envelope(core.call_ui(body.action, body.params))

    @app.post("/api/tool", dependencies=[Depends(auth("tools"))])
    def tool(body: ToolRequest):
        return envelope(core.call_tool(body.name, body.arguments))

    @app.get('/api/memory/revision', dependencies=[Depends(auth('memory'))])
    def memory_revision():
        return envelope(core.memory_api('revision', {}))

    @app.get('/api/companion/profile', dependencies=[Depends(auth('memory'))])
    def companion_profile():
        return envelope(core.companion_profile())

    @app.post('/api/memory/bundle', dependencies=[Depends(auth('memory'))])
    def memory_bundle(body: MemoryBundleRequest):
        return envelope(core.memory_api('bundle', body.model_dump(exclude_none=True)))

    @app.post('/api/memory/source', dependencies=[Depends(auth('memory'))])
    def memory_source(body: MemorySourceRequest):
        return envelope(core.memory_api('source', body.model_dump(exclude_none=True)))

    @app.post('/api/memory/draft', dependencies=[Depends(auth('memory'))])
    def memory_draft(body: MemoryDraft):
        return envelope(core.memory_api('draft', body.model_dump(exclude_none=True)))

    @app.post('/api/memory/auto/source', dependencies=[Depends(auth('memory'))])
    def auto_memory_source(body: AutoMemorySource):
        return envelope(core.memory_api('auto.source', body.model_dump()))

    @app.post('/api/memory/auto/save', dependencies=[Depends(auth('memory'))])
    def auto_memory_save(body: AutoMemorySave):
        return envelope(core.memory_api('auto.save', body.model_dump()))

    @app.get('/api/memory/auto/context', dependencies=[Depends(auth('memory'))])
    def auto_memory_context():
        return envelope(core.memory_api('auto.context', {}))

    @app.post('/api/memory/auto/reflect', dependencies=[Depends(auth('memory'))])
    def auto_memory_reflect(body: AutoMemoryReflect):
        return envelope(core.memory_api('auto.reflect', body.model_dump(exclude_none=True)))

    @app.post('/api/memory/source/cancel', dependencies=[Depends(auth('memory'))])
    def memory_cancel(body: MemoryTicketID):
        return envelope(core.memory_api('cancel', body.model_dump(exclude_none=True)))

    return app


_mt1_helper = None


def load_memory_flags():
    """Shared trusted config; absent/invalid config fails closed without consent changes."""
    global _mt1_helper
    try:
        if _mt1_helper is None:
            path = Path(__file__).resolve().parents[4] / 'mt1_runtime.py'
            spec = importlib.util.spec_from_file_location('astra_core_mt1_config', path)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            _mt1_helper = module
        return _mt1_helper.load_mt1()
    except Exception: return {}


def main():
    os.umask(0o077)
    runtime = private_dir(runtime_path())
    lock_fd = os.open(runtime / "core.lock", os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise SystemExit("Astra Core is already running") from None
    uds = runtime / "core.sock"
    if uds.exists() or uds.is_symlink():
        info = uds.lstat()
        if not stat.S_ISSOCK(info.st_mode) or info.st_uid != os.getuid():
            raise SystemExit("Unsafe socket path")
        uds.unlink()
    ui_token, tools_token, memory_token = (secrets.token_urlsafe(48) for _ in range(3))
    write_secret(runtime / "ui.token", ui_token)
    write_secret(runtime / "tools.token", tools_token)
    write_secret(runtime / 'memory.token', memory_token)
    core = Core(data_path(), mt1_flags=load_memory_flags)
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    sock.bind(str(uds))
    uds.chmod(0o600)
    try:
        server = uvicorn.Server(uvicorn.Config(create_app(core, ui_token, tools_token, memory_token=memory_token), log_level="warning", access_log=False))
        server.run(sockets=[sock])
    finally:
        sock.close()
        uds.unlink(missing_ok=True)
        for path in (runtime / "ui.token", runtime / "tools.token", runtime / 'memory.token'):
            path.unlink(missing_ok=True)
        os.close(lock_fd)


if __name__ == "__main__":
    main()
