"""Restricted Core memory HTTP client. No UI or tool approval credentials."""
import os
from pathlib import Path
import stat
import httpx

from .ac1_generation import GenerationError


class MemoryClient:
    def __init__(self, directory=None):
        self.directory = Path(directory or Path(os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")) / "astra-companion")

    async def request(self, method, path, payload=None):
        try:
            fd = os.open(self.directory / "memory.token", os.O_RDONLY | os.O_NOFOLLOW)
            with os.fdopen(fd) as stream:
                info = os.fstat(stream.fileno())
                if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600:
                    raise ValueError()
                token = stream.read(256).strip()
            transport = httpx.AsyncHTTPTransport(uds=str(self.directory / "core.sock"))
            async with httpx.AsyncClient(transport=transport, base_url="http://astra-core", trust_env=False, timeout=5) as client:
                response = await client.request(method, path, json=payload, headers={"Authorization": "Bearer " + token})
                body = response.json()
            if not isinstance(body, dict) or body.get("ok") is not True:
                code = body.get("error_code") if isinstance(body, dict) else None
                allowed = {"MEMORY_DISABLED", "MT1_MEMORY_DISABLED", "MEMORY_FEATURE_DISABLED", "EXPIRED", "SOURCE_CHANGED", "STALE_SOURCE", "SOURCE_ALREADY_USED", "SOURCE_CONTENT_CHANGED", "MEMORY_REVISION_CHANGED", "INVALID_PARAMS", "LIMIT_EXCEEDED", "SENSITIVE_MEMORY_REJECTED", "PERMISSION_IS_NOT_MEMORY", "VERSION_CONFLICT", "PREVIEW_CHANGED", "SCOPE_UNAUTHORIZED"}
                raise GenerationError(code if code in allowed else "MEMORY_CORE_REJECTED")
            return body["data"]
        except GenerationError:
            raise
        except Exception:
            raise GenerationError("MEMORY_CORE_UNAVAILABLE") from None

    async def revision(self):
        data = await self.request("GET", "/api/memory/revision")
        value = data.get("memory_revision")
        if type(value) is not int:
            raise GenerationError("MEMORY_REVISION_INVALID")
        return value

    async def bundle(self, query, session_id, budget_tokens, project_ids=None):
        return await self.request("POST", "/api/memory/bundle", {"query": query, "session_id": session_id,
            "project_ids": project_ids or [], "budget_tokens": budget_tokens})
