"""Per-user-turn MT1 identity, limits and transient native thought ownership."""
import asyncio
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from importlib import util
import json
import re
import sys
import time
from uuid import uuid4

from .ac1_model_config import project_root, load_runtime

CURRENT_TURN = ContextVar("astra_generation_turn", default=None)


class GenerationError(RuntimeError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def mt1_module():
    path = project_root() / "mt1_runtime.py"
    name = "_astra_mt1_runtime_" + str(abs(hash(str(path))))
    if name not in sys.modules:
        spec = util.spec_from_file_location(name, path)
        if spec is None or spec.loader is None:
            raise GenerationError("MT1_RUNTIME_UNAVAILABLE")
        module = util.module_from_spec(spec)
        sys.modules[name] = module
        try:
            spec.loader.exec_module(module)
        except Exception:
            sys.modules.pop(name, None)
            raise GenerationError("MT1_RUNTIME_UNAVAILABLE") from None
    return sys.modules[name]


def feature_status():
    try:
        cfg = mt1_module().load_mt1(project_root())
        return {"enabled": cfg["enabled"], "memory_enabled": cfg["enabled"] and cfg["memory_enabled"],
                "thinking_enabled": cfg["enabled"] and cfg["thinking_enabled"],
                "profile_revision": cfg["profile_revision"]}
    except Exception:
        return {"enabled": False, "memory_enabled": False, "thinking_enabled": False, "profile_revision": None}


def request_identity(data, session_id, *, summary=False):
    if load_runtime()["model"] != "gemma4:12b-it-qat":
        raise GenerationError("MT1_GEMMA_MODEL_REQUIRED")
    allowed = {"type", "text", "images", "mode", "request_id"}
    if summary:
        allowed = {"type", "selected_message_ids", "request_id"}
    if set(data) - allowed:
        raise GenerationError("INVALID_GENERATION_FIELDS")
    mode = "summary" if summary else data.get("mode", "normal")
    if mode not in ({"summary"} if summary else {"normal", "deep"}):
        raise GenerationError("INVALID_GENERATION_MODE")
    request_id = data.get("request_id", uuid4().hex)
    if not isinstance(request_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{8,80}", request_id):
        raise GenerationError("INVALID_REQUEST_ID")
    module = mt1_module()
    try:
        profile = module.generation_profile(mode, project_root())
    except ValueError as error:
        code = str(error)
        raise GenerationError(code if re.fullmatch(r"[A-Z0-9_]+", code) else "MT1_PROFILE_INVALID") from None
    except Exception:
        raise GenerationError("MT1_PROFILE_UNAVAILABLE") from None
    if not summary:
        # Interactive chat runs until completion, budget exhaustion, or cancellation.
        # Keep the existing configuration readable by already-running versions.
        profile["deadline_seconds"] = None
    return GenerationTurn(request_id, session_id, mode, profile, profile["max_rounds"])


@dataclass(repr=False)
class NormalRetry:
    """One failed text turn, bound to the same conversation and history tail."""
    history_uid: str
    memory_policy_revision: int
    text: str
    history_tail: dict
    prior_messages: list | None = None
    memory_tokens: int | None = None


@dataclass(repr=False)
class GenerationTurn:
    request_id: str
    session_id: str
    mode: str
    profile: dict
    max_rounds: int = 3
    started: float = field(default_factory=time.monotonic)
    rounds: int = 0
    output_used: int = 0
    memory_revision: int | None = None
    state: str = "queued"
    completion_state: str = "completed"
    final_content_seen: bool = False
    active: bool = True
    cancel_reason: str | None = None
    sender: object = field(default=None, repr=False)
    revision_checker: object = field(default=None, repr=False)
    round_thinking: str = field(default="", repr=False)
    memory_bundle: dict = field(default_factory=dict, repr=False)
    budget_failure: dict = field(default_factory=dict, repr=False)
    host_access_status: dict | None = field(default=None, repr=False)
    use_memory: bool = True
    allow_memory_proposals: bool = True
    desktop_authorized: bool = False
    character_model: str = "white-dragon"
    web_search_enabled: bool = False
    web_search_explicit: bool = False
    dev_mode: bool = False
    memory_policy_checker: object = field(default=None, repr=False)
    normal_retry: NormalRetry | None = None
    retrying_normal: NormalRetry | None = None
    history_reply_replayable: bool = False

    def identity(self):
        return {"request_id": self.request_id, "mode": self.mode,
                "profile_revision": self.profile["profile_revision"], "memory_revision": self.memory_revision}

    async def emit(self, event):
        if event.get("type") in {"memory-bundle", "transcript-entry", "memory-candidate", "summary-candidate"}:
            await self.ensure_current()
        if self.sender:
            try:
                await self.sender(json.dumps({**event, **self.identity()}, ensure_ascii=False))
            except asyncio.CancelledError:
                raise
            except Exception:
                raise GenerationError("CLIENT_DISCONNECTED") from None

    async def stage(self, state, *, reason_code=None, normal_retry_available=False):
        if self.state != state:
            self.state = state
            await self.emit({"type": "generation-state", "state": state,
                             "final_content_seen": self.final_content_seen,
                             "budget_failure": self.budget_failure or None,
                             "elapsed_seconds": round(time.monotonic() - self.started, 3),
                             **({"reason_code": reason_code} if reason_code else {}),
                             **({"normal_retry_available": True} if normal_retry_available else {})})

    async def ensure_current(self):
        if not self.active:
            raise GenerationError(self.cancel_reason or "REQUEST_CANCELLED")
        if self.memory_policy_checker and not self.memory_policy_checker():
            raise GenerationError("SESSION_MEMORY_CHANGED")
        deadline = self.profile["deadline_seconds"]
        if deadline is not None and time.monotonic() - self.started >= deadline:
            raise GenerationError("GENERATION_TIMEOUT")
        if self.memory_revision is not None and self.revision_checker:
            try:
                revision = await self.revision_checker()
            except asyncio.CancelledError:
                raise
            except Exception:
                raise GenerationError("MEMORY_REVISION_UNAVAILABLE") from None
            if revision != self.memory_revision:
                self.cancel_reason = "MEMORY_REVISION_CHANGED"
                raise GenerationError(self.cancel_reason)

    async def next_call(self):
        await self.ensure_current()
        if self.rounds >= self.max_rounds:
            raise GenerationError("MODEL_ROUND_LIMIT")
        remaining = self.profile["total_output_tokens"] - self.output_used
        if remaining <= 0:
            raise GenerationError("GENERATION_BUDGET_EXCEEDED")
        self.rounds += 1
        self.round_thinking = ""
        return min(self.profile["num_predict"], remaining)

    def close(self):
        self.active = False
        self.round_thinking = ""
        self.memory_bundle.clear()
        self.host_access_status = None
        self.memory_policy_checker = None
        self.retrying_normal = None


@contextmanager
def turn_scope(turn):
    token = CURRENT_TURN.set(turn)
    try:
        yield turn
    finally:
        CURRENT_TURN.reset(token)


def current_turn():
    return CURRENT_TURN.get()


async def ensure_current():
    turn = current_turn()
    if turn:
        await turn.ensure_current()
