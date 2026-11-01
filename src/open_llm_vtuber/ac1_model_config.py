"""Bridge to AC1's one trusted, trusted project-owned local model runtime contract."""
from importlib import util
from pathlib import Path
import sys


def project_root():
    return Path(__file__).resolve().parents[4]


def runtime_module(root=None):
    root = Path(root or project_root()).resolve()
    path = root / 'model_runtime.py'
    name = '_ac1_controlled_model_runtime_' + str(abs(hash(str(path))))
    if name not in sys.modules:
        spec = util.spec_from_file_location(name, path)
        if spec is None or spec.loader is None:
            raise ValueError('MODEL_RUNTIME_UNAVAILABLE')
        module = util.module_from_spec(spec)
        sys.modules[name] = module
        try:
            spec.loader.exec_module(module)
        except Exception:
            sys.modules.pop(name, None)
            raise
    return sys.modules[name]


def load_runtime(root=None, *, verify=False):
    root = Path(root or project_root()).resolve()
    module = runtime_module(root)
    settings = module.load_runtime(root)
    if verify:
        module.require_identity(settings)
    return settings


def model_diagnostics(active_model=None):
    """Read metadata only; never chat, generate, pull or load a model."""
    result = {'selected_model': None, 'display_name': None, 'digest': None,
              'runner_version': None, 'load_state': 'error', 'loaded_models': [],
              'loaded_model': None, 'loaded_digest': None, 'loaded_context_length': None,
              'error_code': None}
    try:
        module = runtime_module()
        cfg = module.load_runtime(project_root())
        identity = module.verify_identity(cfg)
        result.update(selected_model=cfg['model'], display_name=cfg['display_name'], digest=cfg['digest'],
                      runner_version=identity.get('runner_version'), source=cfg['source'],
                      error_code=identity.get('error_code'))
        for item in module.running_models()[:4]:
            result['loaded_models'].append({key: item.get(key) for key in
                ('name', 'model', 'digest', 'size', 'size_vram', 'context_length', 'expires_at')})
        loaded = next((item for item in result['loaded_models'] if (item.get('name') or item.get('model')) == cfg['model']), None)
        visible = loaded or next(iter(result['loaded_models']), None)
        if visible:
            result.update(loaded_model=visible.get('name') or visible.get('model'), loaded_digest=visible.get('digest'),
                          loaded_context_length=visible.get('context_length'))
        if not identity.get('ok'):
            code = identity.get('error_code') or ''
            result['load_state'] = 'digest_mismatch' if 'DIGEST_MISMATCH' in code else 'not_ready' if code in {'MODEL_NOT_PREPARED', 'MODEL_NOT_INSTALLED'} else 'error'
        elif active_model is not None and active_model != cfg['model']:
            result.update(load_state='error', error_code='BACKEND_CONFIG_MISMATCH')
        elif loaded and loaded.get('digest') != cfg['digest']:
            result.update(load_state='digest_mismatch', error_code='LOADED_DIGEST_MISMATCH')
        else:
            result['load_state'] = 'loaded' if loaded else 'unloaded'
    except Exception:
        result.update(load_state='error', error_code='MODEL_DIAGNOSTIC_UNAVAILABLE')
    return result
