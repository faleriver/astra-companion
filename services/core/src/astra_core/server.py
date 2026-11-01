from __future__ import annotations

import asyncio
import fcntl
import hmac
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
from .schemas import Request as ActionRequest, ToolRequest
from .security import CoreError, private_dir, write_secret


def runtime_path() -> Path:
    return Path(os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")) / "astra-companion"


def data_path() -> Path:
    return Path(os.environ.get("XDG_DATA_HOME", str(Path.home() / ".local/share"))) / "astra-companion"


def envelope(data=None, error=None):
    return {"ok": error is None, "data": data, "error_code": error, "request_id": uid()}


def create_app(core: Core, ui_token: str, tools_token: str, *, scheduler=True) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app):
        async def loop():
            while True:
                await asyncio.to_thread(core.tick)
                await asyncio.sleep(1)
        task = asyncio.create_task(loop()) if scheduler else None
        try:
            yield
        finally:
            if task:
                task.cancel()
                try:
                    await task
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
            if size > 65536:
                return JSONResponse(envelope(error="LIMIT_EXCEEDED"), status_code=413)
            chunks.append(chunk)
        request._body = b"".join(chunks)
        return await call_next(request)

    def auth(role):
        def check(request: Request):
            value = request.headers.get("authorization", "")
            expected = ui_token if role == "ui" else tools_token
            if not value.startswith("Bearer ") or not hmac.compare_digest(value[7:], expected):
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

    return app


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
    ui_token, tools_token = secrets.token_urlsafe(48), secrets.token_urlsafe(48)
    write_secret(runtime / "ui.token", ui_token)
    write_secret(runtime / "tools.token", tools_token)
    core = Core(data_path())
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    sock.bind(str(uds))
    uds.chmod(0o600)
    try:
        server = uvicorn.Server(uvicorn.Config(create_app(core, ui_token, tools_token), log_level="warning", access_log=False))
        server.run(sockets=[sock])
    finally:
        sock.close()
        uds.unlink(missing_ok=True)
        for path in (runtime / "ui.token", runtime / "tools.token"):
            path.unlink(missing_ok=True)
        os.close(lock_fd)


if __name__ == "__main__":
    main()
