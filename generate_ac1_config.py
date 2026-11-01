"""Render AC1's path-neutral templates for this installation. Never print secrets."""
import argparse
import json
import os
from pathlib import Path
import shutil
import yaml
import sys


def render(value, mapping):
    if isinstance(value, str):
        for key, target in mapping.items():
            value = value.replace('${' + key + '}', target)
        if '${' in value:
            raise ValueError('Unresolved template variable')
        return value
    if isinstance(value, dict): return {k: render(v, mapping) for k, v in value.items()}
    if isinstance(value, list): return [render(v, mapping) for v in value]
    return value


def main():
    backend=Path(__file__).resolve().parent
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root',type=Path,default=backend.parents[1])
    parser.add_argument('--model-dir',type=Path,default=Path(os.environ.get('XDG_DATA_HOME',str(Path.home()/'.local/share')))/'astra-companion/models')
    parser.add_argument('--runtime-dir',type=Path,default=Path(os.environ.get('XDG_RUNTIME_DIR',f'/run/user/{os.getuid()}')))
    parser.add_argument('--uv-bin',default=shutil.which('uv'))
    parser.add_argument('--force',action='store_true',help='Explicitly replace generated local configs; never automatic on server startup')
    args=parser.parse_args()
    if not args.uv_bin:raise SystemExit('uv executable is required')
    mapping={'AC1_ROOT':str(args.root.resolve()),'AC1_MODEL_DIR':str(args.model_dir.resolve()),'XDG_RUNTIME_DIR':str(args.runtime_dir.resolve()),'UV_BIN':str(Path(args.uv_bin).resolve())}
    sys.path.insert(0, str(args.root.resolve()))
    from model_runtime import load_runtime
    model=load_runtime(args.root)
    mapping.update(AC1_LLM_MODEL=model['model'],AC1_LLM_BASE_URL=model['base_url'])
    config=render(yaml.safe_load((backend/'config_templates/conf.AC1.local.yaml').read_text()),mapping)
    config['character_config']['agent_config']['llm_configs']['ollama_llm'].update(temperature=model['temperature'],keep_alive=model['keep_alive'])
    mcp=render(json.loads((backend/'mcp_servers.ac1.json').read_text()),mapping)
    outputs={backend/'conf.yaml':yaml.safe_dump(config,allow_unicode=True,sort_keys=False),backend/'mcp_servers.json':json.dumps(mcp,ensure_ascii=False,indent=2)+'\n'}
    # Preflight both files before writing either, preserving user edits by default.
    for path, text in outputs.items():
        if path.is_symlink():raise SystemExit('Refusing symlink config')
        if path.exists() and path.read_text()!=text and not args.force:
            raise SystemExit(f'{path.name} already exists; review changes and use --force explicitly')
    for path,text in outputs.items():
        fd=os.open(path,os.O_CREAT|os.O_WRONLY|os.O_TRUNC|os.O_NOFOLLOW,0o600)
        with os.fdopen(fd,'w') as stream:
            os.fchmod(stream.fileno(),0o600);stream.write(text)
    print('AC1 local configuration rendered; cloud providers and automatic startup disabled')


if __name__=='__main__':main()
