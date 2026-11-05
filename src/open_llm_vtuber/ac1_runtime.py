"""AC1 local-only policy, optional speech and authenticated browser bootstrap.

This adapter is deliberately outside upstream's model/renderer code. Local UID
security is not a sandbox against another compromised process owned by that UID.
"""
import hmac
import ipaddress
import json
import os
import secrets
import stat
import time
from http.cookies import SimpleCookie
from pathlib import Path
from urllib.parse import parse_qs

from .tts.tts_interface import TTSInterface
from .ac1_model_config import load_runtime


def runtime_dir():
    base = Path(os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}"))
    path = base / "astra-companion"
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.is_symlink() or path.stat().st_uid != os.getuid():
        raise PermissionError("Unsafe runtime directory")
    path.chmod(0o700)
    return path


def private_secret(path):
    """Create once without following symlinks; never print a credential."""
    try:
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    except FileExistsError:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd) as stream:
            info = os.fstat(stream.fileno())
            if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600:
                raise PermissionError("Unsafe token permissions")
            value = stream.read(256).strip()
            if len(value) < 32:
                raise PermissionError("Invalid token")
            return value
    with os.fdopen(fd, "w") as stream:
        value = secrets.token_urlsafe(48)
        stream.write(value)
    return value


class DisabledTTS(TTSInterface):
    disabled = True

    def generate_audio(self, text, file_name_no_ext=None):
        return None


def optional_asr(config):
    if os.environ.get("AC1_ASR_ENABLED", "0") != "1":
        return None
    if config.asr_model != "sherpa_onnx_asr":
        raise ValueError("AC1 permits only local sherpa CPU ASR")
    options = config.sherpa_onnx_asr.model_dump()
    if options.get("provider") != "cpu" or options.get("model_type") != "sense_voice":
        raise ValueError("AC1 ASR must use CPU SenseVoice")
    # Do not allow upstream's missing-model automatic network download.
    if not all(Path(options.get(k) or "").is_file() for k in ("sense_voice", "tokens")):
        return None
    from .asr.asr_factory import ASRFactory
    try:
        return ASRFactory.get_asr_system("sherpa_onnx_asr", **options)
    except Exception:
        return None


def optional_tts(config):
    if os.environ.get("AC1_TTS_ENABLED", "0") != "1":
        return DisabledTTS()
    if config.tts_model != "sherpa_onnx_tts":
        raise ValueError("AC1 permits only offline sherpa CPU TTS")
    options = config.sherpa_onnx_tts.model_dump()
    if options.get("provider") != "cpu":
        raise ValueError("AC1 TTS must use CPU")
    if not all(Path(options.get(k) or "").is_file() for k in ("vits_model", "vits_tokens")):
        return DisabledTTS()
    from .tts.tts_factory import TTSFactory
    try:
        return TTSFactory.get_tts_engine("sherpa_onnx_tts", **options)
    except Exception:
        return DisabledTTS()


def enforce_local_config(config):
    if config.system_config.host != "127.0.0.1" or config.system_config.port != 12393:
        raise ValueError("AC1 backend must bind 127.0.0.1:12393")
    if config.system_config.enable_proxy:
        raise ValueError("Upstream proxy mode is disabled")
    agent = config.character_config.agent_config
    if agent.conversation_agent_choice != "basic_memory_agent":
        raise ValueError("Unsupported agent")
    settings = agent.agent_settings.basic_memory_agent
    if settings.llm_provider != "ollama_llm":
        raise ValueError("Cloud providers are disabled")
    llm = agent.llm_configs.ollama_llm
    runtime = load_runtime(verify=True)
    if llm.base_url != runtime["base_url"] or llm.model != runtime["model"]:
        raise ValueError("LOCAL_MODEL_CONFIG_MISMATCH")
    if settings.use_mcpp and settings.mcp_enabled_servers != ["astra-safe-tools"]:
        raise ValueError("Only astra-safe-tools MCP is permitted")
    if config.character_config.vad_config.vad_model is not None:
        raise ValueError("Backend VAD is disabled; use explicit push-to-talk")
    if config.character_config.tts_preprocessor_config.translator_config.translate_audio:
        raise ValueError("External translation is disabled")


class LocalAuthMiddleware:
    """Authenticate HTTP and WebSocket before routing, including static assets."""
    def __init__(self, app, token=None, bootstrap_code=None, directory=None):
        self.app = app
        directory = directory or runtime_dir()
        self.token = token or private_secret(directory / "backend.token")
        self.bootstrap_code = bootstrap_code or secrets.token_urlsafe(32)
        self.bootstrap_expires = time.monotonic() + 3600
        self.browser_session = secrets.token_urlsafe(48)
        self.browser_expires = time.monotonic() + 8 * 3600
        if bootstrap_code is None:
            path = directory / "bootstrap.code"
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
            with os.fdopen(fd, "w") as stream:
                os.fchmod(stream.fileno(), 0o600)
                stream.write(self.bootstrap_code)
        self.origins = {"http://astra.localhost", "http://127.0.0.1:12393", "http://localhost:12393"}

    async def deny(self, scope, send, status=403):
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 1008})
        else:
            body = json.dumps({"ok": False, "error_code": "ACCESS_DENIED"}).encode()
            await send({"type": "http.response.start", "status": status,
                        "headers": [(b"content-type", b"application/json"), (b"cache-control", b"no-store")]})
            await send({"type": "http.response.body", "body": body})

    async def __call__(self, scope, receive, send):
        if scope["type"] not in {"http", "websocket"}:
            return await self.app(scope, receive, send)
        headers = {k.decode().lower(): v.decode() for k, v in scope.get("headers", [])}
        client = (scope.get("client") or ("", 0))[0]
        try:
            local = ipaddress.ip_address(client).is_loopback
        except ValueError:
            local = False
        if not local or headers.get("host") not in {"127.0.0.1:12393", "localhost:12393"}:
            return await self.deny(scope, send)
        origin = headers.get("origin")
        if origin is not None and origin not in self.origins:
            return await self.deny(scope, send)
        bearer = headers.get("authorization", "")
        bearer_ok = hmac.compare_digest(bearer, "Bearer " + self.token)
        if scope["type"] == "http" and scope["path"] == "/ac1/bootstrap":
            query = parse_qs(scope.get("query_string", b"").decode())
            code = query.get("code", [""])[0]
            if scope.get("method") != "GET" or time.monotonic() > self.bootstrap_expires or not self.bootstrap_code or not hmac.compare_digest(code, self.bootstrap_code):
                return await self.deny(scope, send)
            self.bootstrap_code = None
            await send({"type": "http.response.start", "status": 303, "headers": [
                (b"location", b"/"), (b"cache-control", b"no-store"), (b"referrer-policy", b"no-referrer"),
                (b"set-cookie", f"ac1_session={self.browser_session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800".encode())]})
            await send({"type": "http.response.body", "body": b""})
            return
        cookie = SimpleCookie()
        try:
            cookie.load(headers.get("cookie", ""))
            value = cookie.get("ac1_session")
            cookie_ok = value is not None and hmac.compare_digest(value.value, self.browser_session) and time.monotonic() < self.browser_expires
        except Exception:
            cookie_ok = False
        if scope["type"] == "websocket" and cookie_ok and origin is None and not bearer_ok:
            return await self.deny(scope, send)
        if scope["type"] == "http" and scope.get("method") not in {"GET", "HEAD"} and not bearer_ok and origin is None:
            return await self.deny(scope, send)
        if not (bearer_ok or cookie_ok):
            return await self.deny(scope, send, 401)
        if scope['type'] == 'websocket':
            scope['ac1_desktop_authorized'] = bearer_ok
        if scope["type"] == "http" and scope.get("method") not in {"GET", "HEAD", "OPTIONS"}:
            # Bound multipart before Starlette can spool UploadFile to disk.
            maximum = 2 * 1024 * 1024 + 65536
            try:
                length = int(headers.get("content-length", "0"))
            except ValueError:
                return await self.deny(scope, send, 400)
            if length > maximum or length < 0:
                return await self.deny(scope, send, 413)
            chunks, size = [], 0
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                chunk = message.get("body", b"")
                size += len(chunk)
                if size > maximum:
                    return await self.deny(scope, send, 413)
                chunks.append(chunk)
                if not message.get("more_body", False):
                    break
            body = b"".join(chunks)
            consumed = False
            original_receive = receive
            async def bounded_receive():
                nonlocal consumed
                if not consumed:
                    consumed = True
                    return {"type": "http.request", "body": body, "more_body": False}
                return await original_receive()
            receive = bounded_receive
        async def secure_send(message):
            if message["type"] == "http.response.start":
                safe = [(k, v) for k, v in message.get("headers", []) if k.lower() not in {b"access-control-allow-origin", b"access-control-allow-credentials"}]
                if origin:
                    safe += [(b"access-control-allow-origin", origin.encode()), (b"access-control-allow-credentials", b"true")]
                safe += [(b"referrer-policy", b"no-referrer"), (b"x-content-type-options", b"nosniff"), (b"cache-control", b"no-store")]
                message = {**message, "headers": safe}
            await send(message)
        await self.app(scope, receive, secure_send)
