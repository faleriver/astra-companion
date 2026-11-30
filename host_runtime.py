"""Trusted local host-access policy, never supplied by the language model."""
import json
import os
from pathlib import Path
import stat

ROOT = Path(__file__).resolve().parent
REQUIRED_FIELDS = {'schema_version', 'enabled', 'approval_mode'}
OPTIONAL_FIELDS = {'auto_start_admin'}


def load_host_access(root=None):
    path = (Path(root) if root is not None else ROOT) / 'config/host-access.json'
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022 or info.st_size > 4096:
            raise ValueError('HOST_CONFIG_PERMISSIONS')
        cfg = json.loads(os.read(fd, 4097))
    finally:
        os.close(fd)
    if not isinstance(cfg, dict) or not REQUIRED_FIELDS.issubset(cfg) or set(cfg) - REQUIRED_FIELDS - OPTIONAL_FIELDS:
        raise ValueError('HOST_CONFIG_SCHEMA')
    if type(cfg['schema_version']) is not int or cfg['schema_version'] != 1 or type(cfg['enabled']) is not bool:
        raise ValueError('HOST_CONFIG_TYPE')
    if 'auto_start_admin' in cfg and type(cfg['auto_start_admin']) is not bool:
        raise ValueError('HOST_CONFIG_TYPE')
    if cfg['approval_mode'] not in ('per_action', 'session_auto', 'auto'):
        raise ValueError('HOST_CONFIG_MODE')
    return cfg
