#!/usr/bin/env python3
"""Pin the explicit Qwen3 Instruct variant under the stable local AC1 alias."""
from pathlib import Path
import json
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
BASE = 'qwen3:4b-instruct-2507-q4_K_M'
ALIAS = 'astra-qwen3:4b'
EXPECTED = '0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0'
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

def request(path, data=None):
    req = urllib.request.Request('http://127.0.0.1:11434' + path,
                                 data=json.dumps(data).encode() if data is not None else None,
                                 headers={'Content-Type':'application/json'})
    with opener.open(req, timeout=180) as response: return json.load(response)

if __name__ == '__main__':
    tags = request('/api/tags')['models']
    base = next((m for m in tags if m['name'] == BASE), None)
    if not base: raise SystemExit(f'Pull the explicit base {BASE} model first')
    if base['digest'] != EXPECTED:
        raise SystemExit('Base model digest changed; review the upstream model before proceeding')
    show = request('/api/show', {'model': BASE})
    template = show['template']
    parameters = {'num_ctx':4096, 'num_predict':512, 'temperature':0.6, 'top_p':0.8, 'top_k':20}
    # Inherit the upstream Jinja template through FROM. Sending Jinja through
    # the legacy Go-template override is rejected by current Ollama.
    request('/api/create', {'model': ALIAS, 'from': BASE,
                            'parameters': parameters, 'stream': False})
    modelfile = f'FROM {BASE}\n' + ''.join(f'PARAMETER {k} {v}\n' for k,v in parameters.items())
    (ROOT / 'config/Modelfile.astra-qwen3').write_text(modelfile)
    alias = next(m for m in request('/api/tags')['models'] if m['name'] == ALIAS)
    (ROOT / 'docs/model-lock.json').write_text(json.dumps({
        'base': BASE, 'base_digest': base['digest'], 'model': ALIAS,
        'digest': alias['digest'], 'details': alias['details'],
        'parameters': parameters,
        'variant': 'Explicit non-thinking Instruct-2507; upstream template retained',
        'source': 'https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507',
    }, indent=2) + '\n')
    print(f'Created {ALIAS} using existing Q4_K_M weights; no second model download')
