#!/usr/bin/env python3
"""Copy reviewed derivative artifacts into the existing library; never activate art."""
from pathlib import Path
import hashlib
import json
import shutil
from PIL import Image

ROOT = Path('/home/s/Projects/astra-companion')
BASE = ROOT / 'output/astra-master-v2-20261114'
HERE = BASE / 'material-library'
DEST = ROOT / 'output/astra-cubism-production/material-library/derived-review-20261114-v1'
REPORT = HERE / 'derived-review-v1'
REPORT.mkdir(exist_ok=False)
DEST.mkdir(exist_ok=False)
original_catalog = HERE / 'catalog.json'
old = original_catalog.read_bytes()
(REPORT / 'catalog-before.json').write_bytes(old)
data = json.loads(old)
added = []

def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def savejson(path, value): path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')

def add(source, filename, label, note, status='reference', featured=False):
    assert source.is_file() and not source.is_symlink()
    target = DEST / filename
    assert not target.exists()
    shutil.copyfile(source, target)
    assert sha(target) == sha(source)
    relative = target.relative_to(ROOT).as_posix()
    suffix = target.suffix.lower()
    kind = ('image' if suffix in {'.png', '.jpg'} else 'video' if suffix == '.webm'
            else 'archive' if suffix == '.zip' else 'text' if suffix in {'.txt', '.json'} else 'file')
    row = {'id': 'derivative-v1-' + hashlib.sha256(relative.encode()).hexdigest()[:20],
           'root': 'project', 'relativePath': relative, 'group': '制作中素材 · 未接入动作',
           'label': label, 'kind': kind, 'size': target.stat().st_size,
           'sha256': sha(target), 'status': status, 'runtimeStatus': 'unverified',
           'description': note, 'featured': featured,
           'coordinateNote': '独立源画布；未知解剖坐标保持空值。不是可直接替换的完整角色。'}
    if kind == 'image':
        with Image.open(target) as im:
            row['canvas'] = list(im.size)
            thumb = im.convert('RGBA')
            thumb.thumbnail((300, 300), Image.Resampling.LANCZOS)
            # Transparent assets keep their alpha. This is a preview, not a new artwork.
            thumb_path = HERE / 'thumbnails' / (row['id'] + '.png')
            assert not thumb_path.exists()
            thumb.save(thumb_path)
            row['thumbnailPath'] = thumb_path.relative_to(ROOT).as_posix()
    data['entries'].append(row)
    added.append({'entry': row, 'original_source': str(source), 'copied_sha256': sha(target)})

for pose in ['B10', 'B18', 'B19']:
    family = BASE / ('q2-independent-structure-study' if pose == 'B10' else 'b18-b19-study')
    folder = family / (pose.lower() + '-independent-structure-v1')
    note = f'{pose}同姿上半身基础衣研究。源头、手与腕饰按记录保留；灰衣只是内部结构候选，不是换装。隐藏结构和轮廓配准尚未完整验收，不接入桌宠。'
    preview = folder / ('source-generated-structure.jpg' if pose == 'B10' else 'source-and-structure.jpg')
    add(preview, pose + '-source-comparison.jpg', pose + ' 原图与结构研究对照（候选）', note, featured=True)
    for extension in ['psd', 'ora']:
        add(folder / f'{pose}-independent-structure-v1.{extension}',
            f'{pose}-independent-structure-v1.{extension}', f'{pose} 可编辑结构研究 · {extension.upper()}', note, 'source')
    add(folder / 'REVIEW_ZH.txt', pose + '-REVIEW_ZH.txt', pose + ' 已验证范围与缺口', note, 'source')
    add(family / f'{pose}_Independent_Structure_V1_Candidate_20261114.zip',
        f'{pose}-editable-candidate.zip', pose + ' 完整候选源包', note, 'source')

b28 = BASE / 'q3-contact-repairs-v2'
note = 'B28抱臂局部接口：原手、腕饰、挂件分开；手后袖布为推绘。默认重组零差，但抬手边缘与接触阴影尚待修正。不是完整抱臂动画。'
for source, dest, label, status, featured in [
    ('interface-and-lift-review.jpg', 'B28-contact-review.jpg', 'B28 抱臂接缝与微小离布诊断', 'reference', True),
    ('hand-cuff-pendant-ownership-review.png', 'B28-hand-owners.png', 'B28 原手、腕饰与挂件分离', 'reference', False),
    ('B28-hand-sleeve-interface.ora', 'B28-interface.ora', 'B28 可编辑接触接口 · ORA', 'source', False),
    ('HANDOFF_ZH.txt', 'B28-HANDOFF_ZH.txt', 'B28 接口说明与未完成项', 'source', False),
    ('ownership-check.json', 'B28-ownership-check.json', 'B28 可见部件归属检查', 'source', False)
]:
    add(b28 / source, dest, label, note, status, featured)
add(BASE / 'release-r11/derived-art-root-review.json', 'ROOT-art-review.json',
    '本批素材复核与明确限制', '内部结构候选不能替换图二；局部接缝验证不能算作整段动画通过。', 'source')
add(BASE / 'release-r11/使用与核验.txt', 'R11-use-and-limits.txt', 'R11 已上线范围、缺口与回退方法',
    '当前桌宠的实测范围；原画和特大尺寸保留。', 'source')

assert len({e['id'] for e in data['entries']}) == len(data['entries'])
assert all(x['entry']['runtimeStatus'] == 'unverified' and not x['entry'].get('action') and not x['entry'].get('expression') for x in added)
data['revision'] = 'reviewed-derivative-material-candidates-v1'
destination = REPORT / 'catalog-candidate.json'
destination.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
savejson(REPORT / 'copied-artifacts.json', {
    'schema': 'astra.reviewed-derivative-library.v1', 'catalog_before_sha256': hashlib.sha256(old).hexdigest(),
    'candidate_sha256': sha(destination), 'entries_added': len(added), 'entries_total': len(data['entries']),
    'files': added, 'production_art_modified': False, 'runtime_actions_added': 0,
    'published': False, 'scope': 'Read-only browsing of real candidate/source artifacts; no animation approval or activation.'})
print(json.dumps({'added': len(added), 'candidate': str(destination), 'published': False}))
