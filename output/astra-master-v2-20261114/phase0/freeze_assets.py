#!/usr/bin/env python3
"""Read-only source inventory; writes only beside this script. No extraction into production.

Every archive is hashed. Every member of each distinct archive is streamed through
SHA-256 and ZipFile CRC validation. Duplicated archives remain named aliases.
This proves byte integrity and presence, never visual or animation acceptance.
"""
from __future__ import annotations
import collections
import concurrent.futures
import hashlib
import io
import json
from pathlib import Path
import struct
import subprocess
import zipfile

OUT = Path(__file__).resolve().parent
ROOT = Path('/home/s/Projects/astra-companion')
RECOVERED = Path('/home/s/图片/Astra_Drive_恢复_20261111')
INCOMING = ROOT / 'output/astra-cubism-production'
DATE = '2026-11-14'

def digest(path):
    with Path(path).open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def write(name, data):
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

def image_header(head):
    if head[:8] == b'\x89PNG\r\n\x1a\n' and len(head) >= 26:
        w, h = struct.unpack('>II', head[16:24])
        return {'canvas_px': [w, h], 'bit_depth': head[24], 'png_color_type': head[25]}
    if head[:4] == b'8BPS' and len(head) >= 26:
        version, = struct.unpack('>H', head[4:6])
        channels, h, w, depth, mode = struct.unpack('>HIIHH', head[12:26])
        return {'canvas_px': [w, h], 'psd_version': version, 'channels': channels, 'bit_depth': depth, 'color_mode': mode, 'native_editor_import_verified': False}
    return {}

def scope(path):
    s = str(path).lower()
    for key, token in [('Q1','01_q1'), ('Q2','02_q2'), ('Q3','03_q3'), ('Q4-historical','04_q4'), ('Q4','06_q4'), ('costume-wholebody','05_costume'), ('face','face'), ('face','expression'), ('arms','arm'), ('hands','hand'), ('legs','leg'), ('costume','costume'), ('production','src/renderer')]:
        if token in s: return key
    return 'supporting_source'

def file_record(path):
    st = path.stat()
    with path.open('rb') as f: head = f.read(64)
    return {'path': str(path), 'bytes': st.st_size, 'sha256': digest(path), 'domain': scope(path), **image_header(head)}

def zip_members(path):
    records = []
    try:
        with zipfile.ZipFile(path) as z:
            for item in sorted(z.infolist(), key=lambda i:i.filename):
                if item.is_dir(): continue
                h = hashlib.sha256(); head = b''
                with z.open(item) as f:
                    while chunk := f.read(1024*1024):
                        if not head: head = chunk[:64]
                        h.update(chunk)
                records.append({'archive': str(path), 'member': item.filename, 'bytes': item.file_size, 'sha256': h.hexdigest(), 'crc32': f'{item.CRC:08x}', **image_header(head)})
        return records, None
    except Exception as e:
        return records, f'{type(e).__name__}: {e}'

def git_snapshot(path):
    def git(*args):
        p = subprocess.run(['git','-C',str(path), *args], text=True, capture_output=True)
        return p.stdout.strip() if p.returncode == 0 else None
    return {'path':str(path), 'head':git('rev-parse','HEAD'), 'branch':git('branch','--show-current'), 'status_porcelain':git('status','--short'), 'worktrees':git('worktree','list','--porcelain')}

def main():
    roots = [RECOVERED, Path('/home/s/图片/astra')]
    roots += [INCOMING / name for name in ['hand-v1-incoming','arm-completion-incoming','leg-complete-incoming','face-review','face-v2-review']]
    files = set()
    for base in roots:
        if base.is_dir():
            files.update(p for p in base.rglob('*') if p.is_file() and not p.is_symlink() and '__pycache__' not in p.parts)
    renderer = ROOT / 'apps/desktop/src/renderer'
    for base in [renderer/'public/characters', renderer/'src/assets']:
        if base.is_dir():
            files.update(p for p in base.rglob('*') if p.is_file() and ('white-dragon' in str(p) or p.name.startswith('white-dragon')))
    # Freeze outer download containers as containers, without recursively extracting them.
    files.update(Path('/home/s/图片').glob('drive-download-20261111T132031Z-1-*.zip'))
    records = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        for record in pool.map(file_record, sorted(files)):
            records.append(record)
    write('asset_manifest.json', {'schema':'astra.asset-freeze.v2', 'date':DATE, 'scope_roots':[str(p) for p in roots], 'additional_scope':'production white-dragon assets and the three original download containers', 'excluded_scope':'user chat, memory database, model weights, credentials, unrelated images; repair-stage assets are versioned independently by parent', 'verification':'SHA-256 of actual bytes; image/PSD headers read; does not assert visual or editor import approval', 'files':records})
    print('file hashes',len(records),flush=True)
    archives = [r for r in records if r['path'].endswith('.zip') and 'drive-download-' not in Path(r['path']).name]
    groups = collections.defaultdict(list)
    for r in archives: groups[r['sha256']].append(r)
    members = []; archive_summary=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        jobs = [(sha, aliases, pool.submit(zip_members, Path(aliases[0]['path']))) for sha, aliases in sorted(groups.items())]
        for sha, aliases, job in jobs:
            rows,error=job.result(); members.extend(rows)
            count=collections.Counter(Path(r['member']).suffix.lower() for r in rows)
            archive_summary.append({'sha256':sha,'canonical_path':aliases[0]['path'],'aliases':[r['path'] for r in aliases], 'bytes':aliases[0]['bytes'],'members_hashed':len(rows),'extension_counts':dict(count),'crc_all_read':error is None,'error':error,'approved':False,'approval_scope':'Not visually or dynamically approved by inventory'})
            print('archive',Path(aliases[0]['path']).name,len(rows),error,flush=True)
    with (OUT/'archive_members.jsonl').open('w',encoding='utf-8') as f:
        for row in members: f.write(json.dumps(row,ensure_ascii=False,separators=(',',':'))+'\n')
    write('archive_manifest.json', {'schema':'astra.archives.v2','archives':archive_summary,'member_inventory':'archive_members.jsonl','unique_archives':len(groups),'named_archive_files':len(archives)})
    write('repository_snapshot.json', {'date':DATE, 'repositories':[git_snapshot(ROOT),git_snapshot(ROOT/'apps/desktop'),git_snapshot(ROOT/'upstream/Open-LLM-VTuber')], 'action':'read-only snapshot; no reset, commit, stash or branch change'})
    dups=collections.defaultdict(list)
    for r in records: dups[r['sha256']].append(r['path'])
    write('content_aliases.json', {'scope':'Filesystem assets with identical byte hashes; never merge different hashes by filename','groups':[{'sha256':h,'paths':p} for h,p in sorted(dups.items()) if len(p)>1]})
    write('freeze_summary.json', {'date':DATE,'filesystem_files':len(records),'filesystem_bytes':sum(r['bytes'] for r in records),'unique_filesystem_sha256':len(dups),'named_archive_files':len(archives),'unique_archives':len(groups),'archive_members_hashed':len(members),'unique_member_sha256':len({r['sha256'] for r in members}),'archive_errors':[a for a in archive_summary if a['error']],'source_mutations':0,'visual_acceptance_claimed':False})

if __name__ == '__main__': main()
