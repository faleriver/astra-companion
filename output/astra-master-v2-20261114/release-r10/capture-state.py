#!/usr/bin/env python3
"""Read service identity and hashed persistence rows, without logging chat content."""
from pathlib import Path
import datetime, hashlib, importlib.util, json, sqlite3, sys

ROOT = Path('/home/s/Projects/astra-companion')
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('astra_ac1_snapshot', ROOT / 'scripts/ac1.py')
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)

def table_state(database, tables):
    result = {}
    with sqlite3.connect(f'file:{database}?mode=ro', uri=True) as connection:
        connection.execute('BEGIN')
        for name in tables:
            rows = connection.execute('SELECT * FROM "' + name + '"').fetchall()
            encoded = sorted(json.dumps(row, ensure_ascii=False, separators=(',', ':'),
                                        default=lambda x: {'bytes': x.hex()}).encode() for row in rows)
            digest = hashlib.sha256()
            for row in encoded:
                digest.update(len(row).to_bytes(8, 'big')); digest.update(row)
            result[name] = {'rows': len(rows), 'logical_sha256': digest.hexdigest()}
    return result

def capture():
    records = launcher.read_pids()
    features = launcher.backend_features()
    assert features.get('ok') and features.get('chat_persistence') is True
    services = {name: {'pid': records[name]['pid'], 'start_ticks': records[name]['start_ticks'],
                       'alive': launcher.alive(records[name])} for name in ['core', 'backend', 'ollama']}
    assert all(item['alive'] for item in services.values())
    paths = [ROOT / 'config/local-model.json', Path('/home/s/.config/astra-companion/pet-size.json')]
    return {
        'at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'non_desktop_services': services,
        'backend': {key: features.get(key) for key in ['ok', 'provider', 'model', 'chat_persistence',
                    'audio_persistence', 'content_logging', 'asr_available', 'tts_available', 'voice']},
        'files': {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths},
        'chat': table_state(Path('/home/s/.local/share/astra-companion/chat-history.sqlite3'), ['chat_history']),
        'core_data': table_state(Path('/home/s/.local/share/astra-companion/core.sqlite3'),
                                ['entities', 'kv', 'memory_tombstones', 'memory_auto_sources']),
        'scope': 'Read-only database row counts and content hashes; no plaintext histories, preferences or credentials exported.',
    }

if __name__ == '__main__':
    name = sys.argv[1]
    assert name in ['before', 'after', 'entry-after']
    destination = HERE / (name + '-preservation.json')
    value = capture()
    if name != 'before':
        old = json.loads((HERE / 'before-preservation.json').read_text())
        value['checks'] = {key: old[key] == value[key] for key in
                           ['non_desktop_services', 'backend', 'files', 'chat', 'core_data']}
    with destination.open('x') as out:
        json.dump(value, out, ensure_ascii=False, indent=2); out.write('\n')
    print(json.dumps({'file': str(destination), 'checks': value.get('checks')}))
