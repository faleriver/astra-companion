from __future__ import annotations

import fnmatch
import hashlib
import json
import os
import re
import selectors
import signal
import stat
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path


class CoreError(Exception):
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


def canonical_hash(value: dict) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


def clean(value: str, limit: int = 65536) -> str:
    value = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", value)
    value = re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", value)
    value = re.sub(r"(?i)(authorization\s*:\s*bearer\s+|(?:api[_-]?key|token|password|secret)\s*[:=]\s*)[^\s,;]+", r"\1[REDACTED]", value)
    value = re.sub(r"\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9_]{15,})\b", "[REDACTED]", value)
    return value[:limit]


def run_fixed(argv: list[str], timeout: float = 5, limit: int = 65536) -> dict:
    """No shell, bounded memory and wall time, kill the entire child group."""
    if not argv or not os.path.isabs(argv[0]):
        raise CoreError("COMMAND_FAILED")
    env = {k: os.environ[k] for k in ("PATH", "HOME", "LANG", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "DISPLAY", "WAYLAND_DISPLAY", "XDG_DATA_DIRS") if k in os.environ}
    env.update({"SYSTEMD_PAGER": "cat", "PAGER": "cat", "LC_ALL": "C.UTF-8"})
    try:
        proc = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, shell=False, start_new_session=True, env=env)
    except OSError:
        raise CoreError("COMMAND_FAILED") from None
    output = bytearray()
    deadline = time.monotonic() + timeout
    selector = selectors.DefaultSelector()
    selector.register(proc.stdout, selectors.EVENT_READ)
    truncated = False
    timed_out = False
    try:
        while selector.get_map():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                timed_out = True
                break
            for key, _ in selector.select(min(remaining, .2)):
                chunk = os.read(key.fd, min(8192, limit + 1 - len(output)))
                if not chunk:
                    selector.unregister(key.fileobj)
                else:
                    output.extend(chunk)
                    if len(output) > limit:
                        truncated = True
                        break
            if truncated:
                break
    finally:
        selector.close()
        if not truncated and not timed_out:
            try:
                proc.wait(timeout=max(.01, deadline - time.monotonic()))
            except subprocess.TimeoutExpired:
                timed_out = True
        if proc.poll() is None:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        proc.wait(timeout=2)
        proc.stdout.close()
    return {"exit_code": proc.returncode, "output": clean(output.decode("utf-8", "replace"), limit), "truncated": truncated, "timed_out": timed_out}


DENIED = {".git", ".ssh", ".venv", "venv", "node_modules", "target", "build", "dist", "__pycache__", "credentials", "token", "tokens", "secrets"}
PATTERNS = (".env*", "id_*", "*.pem", "*.key", "*.p12", "*credentials*", "*token*", "*secret*")
MAX_FILE = 1024 * 1024


def components(path: str, allow_empty: bool = False) -> list[str]:
    if not isinstance(path, str) or len(path) > 4096 or "\x00" in path or path.startswith(("/", "~")) or "\\" in path:
        raise CoreError("PATH_DENIED")
    if path in ("", ".") and allow_empty:
        return []
    parts = path.split("/")
    if any(p in ("", ".", "..") or p.lower() in DENIED or any(fnmatch.fnmatch(p.lower(), pattern) for pattern in PATTERNS) for p in parts):
        raise CoreError("PATH_DENIED")
    return parts


def open_absolute_dir(path: str) -> int:
    """Walk every directory with dirfd/O_NOFOLLOW; never reopen a checked path."""
    fd = os.open("/", os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    try:
        for part in Path(path).parts[1:]:
            nxt = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
            os.close(fd)
            fd = nxt
        return fd
    except OSError:
        os.close(fd)
        raise CoreError("PATH_DENIED") from None


@contextmanager
def safe_fd(root: dict, relative: str, directory: bool = False):
    parts = components(relative, allow_empty=directory)
    fd = open_absolute_dir(root["path"])
    try:
        info = os.fstat(fd)
        if info.st_dev != root["device"] or info.st_ino != root["inode"]:
            raise CoreError("ROOT_CHANGED")
        for i, part in enumerate(parts):
            last = i == len(parts) - 1
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK
            if not last or directory:
                flags |= os.O_DIRECTORY
            nxt = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = nxt
        info = os.fstat(fd)
        if directory and not stat.S_ISDIR(info.st_mode):
            raise CoreError("PATH_DENIED")
        if not directory and not stat.S_ISREG(info.st_mode):
            raise CoreError("PATH_DENIED")
        if not directory and info.st_nlink != 1:
            raise CoreError("PATH_DENIED")
        yield fd
    except OSError:
        raise CoreError("PATH_DENIED") from None
    finally:
        os.close(fd)


def read_text(fd: int) -> str:
    if not stat.S_ISREG(os.fstat(fd).st_mode) or os.fstat(fd).st_nlink != 1:
        raise CoreError("PATH_DENIED")
    if os.fstat(fd).st_size > MAX_FILE:
        raise CoreError("LIMIT_EXCEEDED")
    data = bytearray()
    while len(data) <= MAX_FILE:
        chunk = os.read(fd, min(65536, MAX_FILE + 1 - len(data)))
        if not chunk:
            break
        data.extend(chunk)
    if len(data) > MAX_FILE:
        raise CoreError("LIMIT_EXCEEDED")
    if b"\x00" in data:
        raise CoreError("BINARY_FILE")
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        raise CoreError("BINARY_FILE") from None


def private_dir(path: Path) -> Path:
    if path.is_symlink():
        raise CoreError("UNSAFE_STORAGE")
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    if path.stat().st_uid != os.getuid():
        raise CoreError("UNSAFE_STORAGE")
    path.chmod(0o700)
    return path


def write_secret(path: Path, value: str):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    try:
        os.fchmod(fd, 0o600)
        os.write(fd, value.encode())
    finally:
        os.close(fd)
