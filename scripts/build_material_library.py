#!/usr/bin/env python3
"""Index Astra's local artwork and source archives without extracting them."""

import argparse
from contextlib import contextmanager
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
from tempfile import NamedTemporaryFile
from zipfile import ZipFile


DEFAULT_PROJECT = Path(__file__).resolve().parents[1]
DEFAULT_DRIVE = Path.home() / '图片' / 'Astra_Drive_恢复_20261111'
PRODUCTION = Path('output/astra-cubism-production')
LIBRARY = PRODUCTION / 'material-library'
ORIGINAL = Path('apps/desktop/src/renderer/public/characters/white-dragon.png')
Q4 = Path('06_Q4_Latest/Astra_Q4_B30-B39_20261111')
COSTUME = Path('12_loose/available_artifact_files/Astra_Costume_C00_SourceMaster_20261111')

IMAGES = {'.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif'}
VIDEO = {'.mp4', '.webm'}
TEXT = {'.txt', '.md', '.csv', '.json', '.html', '.css', '.log', '.cjs', '.mjs', '.js',
        '.ts', '.tsx', '.py', '.svg', '.patch', '.tap', '.conf', '.yaml', '.yml'}
DRIVE_GROUPS = {
    '00_恢复清单': '恢复清单', '01_Q1': '动作与分镜', '02_Q2': '动作与分镜', '03_Q3': '动作与分镜',
    '04_Q4_earlier': '动作与分镜', '05_Costume_WholeBody_Code': '服饰与全身', '06_Q4_Latest': '动作与分镜',
    '07_Face': '表情', '08_Arms': '胳膊', '09_Hands_ArmSources': '手型',
    '10_Legs_Main': '腿脚', '11_Legs_Extra': '腿脚', '12_loose': '散件',
}

HAND_LABELS = {
    'P00': '原画手型', 'P01': '自然放松', 'P02': '托掌解释', 'P03': '张掌暂停', 'P04': '单指指向',
    'P05': '双指计数', 'P06': '轻捏', 'P07': '半握拳', 'P08': '轻握拳', 'P09': '挥手', 'P10': '竖拇指', 'P11': '抚胸',
}
HAND_VIEWS = {'original': '原画', 'edge': '侧面', 'palm_3q': '掌面', 'back_3q': '手背'}
ARM_LABELS = {
    'A09_heart': '双手比心', 'B09_palms_approach': '合掌前置',
    'A02_palm_up_origin_screen_left': '画面左侧托掌', 'A02_palm_up_origin_screen_right': '画面右侧托掌',
    'A01_origin_screen_left': '画面左手自然下垂', 'A01_origin_screen_right': '画面右手自然放松',
    'A02_origin_screen_left_cupped': '画面左手托掌', 'A02_origin_screen_right': '画面右手托掌',
    'A03_origin_screen_left': '画面左手挥手', 'A03_origin_screen_right': '画面右手挥手',
    'A09_palms_together': '合掌', 'A10_open': '双臂展开', 'A11_high_raise': '抬高手臂',
}
ARM_ACTIONS = {'A09_heart': 'heart', 'A02_origin_screen_right': 'palm-explain',
               'A02_palm_up_origin_screen_right': 'palm-explain'}
Q4_ACTIONS = {'B30': 'heart', 'B34': 'dance', 'B35': 'dance', 'B36': 'dance',
              'B37': 'takeoff-landing', 'B38': 'takeoff-landing', 'B39': 'takeoff-landing'}
PERFORMANCES = {
    'palm-explain': '单手托掌', 'heart': '双手比心', 'stage-turn': '侧身回望',
    'dance': '月下小舞', 'takeoff-landing': '展翼起降',
}


def clean_relative(value):
    name = PurePosixPath(value).as_posix()
    if (name != str(value) or name == '.' or PurePosixPath(name).is_absolute()
            or '..' in PurePosixPath(name).parts or '\\' in name or any(ord(c) < 32 for c in name)):
        raise ValueError(f'Invalid relative path: {value!r}')
    return name


def kind_of(name):
    suffix = Path(name).suffix.lower()
    if suffix in IMAGES:
        return 'image'
    if suffix in VIDEO:
        return 'video'
    if suffix in TEXT:
        return 'text'
    if suffix == '.zip':
        return 'archive'
    return 'file'


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def entry_id(root, path, member):
    name = Path(member or path).stem.lower()
    slug = re.sub('[^a-z0-9]+', '-', name).strip('-')[:40].rstrip('-') or 'material'
    digest = sha256(f'{root}\0{path}\0{member or ""}'.encode()).hexdigest()[:20]
    return f'{root}-{slug}-{digest}'


@contextmanager
def atomic_target(destination):
    with NamedTemporaryFile(dir=destination.parent, prefix=f'.{destination.name}-', delete=False) as handle:
        temporary = Path(handle.name)
    try:
        yield temporary
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)


class Catalog:
    def __init__(self, drive, project):
        self.roots = {'drive': drive.resolve(strict=True), 'project': project.resolve(strict=True)}
        self.entries = {}
        self.archive_infos = {}

    def disk_path(self, root, relative):
        relative = clean_relative(relative)
        base = self.roots[root]
        path = (base / relative).resolve(strict=True)
        if not path.is_file() or not path.is_relative_to(base):
            raise ValueError(f'Material outside its root or unavailable: {relative!r}')
        if root == 'project' and relative != ORIGINAL.as_posix() and not relative.startswith(
                ('output/astra-cubism-production/', 'output/astra-palm-performance/')):
            raise ValueError(f'Project path outside the material library: {relative!r}')
        return path

    def add(self, root, relative, group, *, member=None, size=None, **details):
        relative = clean_relative(relative)
        if member is not None:
            member = clean_relative(member)
        key = (root, relative, member)
        if key in self.entries:
            if details.get('featured') is not True:
                raise ValueError(f'Duplicate material key: {key!r}')
            self.entries[key].update(group=group, **details)
            return
        if size is None:
            size = self.archive_infos[(relative, member)].file_size if member else self.disk_path(root, relative).stat().st_size
        entry = {
            'id': entry_id(root, relative, member), 'group': group, 'label': PurePosixPath(member or relative).name,
            'relativePath': relative, 'root': root, 'kind': kind_of(member or relative), 'size': size,
        }
        if member:
            entry['member'] = member
        self.entries[key] = {**entry, **details}

    def index_drive(self):
        drive = self.roots['drive']
        for path in sorted(drive.rglob('*')):
            if path.is_symlink():
                raise ValueError(f'Unexpected symlink in recovered archive: {path.relative_to(drive)}')
            if not path.is_file():
                continue
            relative = path.relative_to(drive)
            group = DRIVE_GROUPS.get(relative.parts[0], '散件')
            if relative.parts[0] == '09_Hands_ArmSources' and 'Arms' in path.name:
                group = '胳膊'
            if path.suffix.lower() != '.zip':
                self.add('drive', relative, group, size=path.stat().st_size)
                continue
            self.add('drive', relative, '恢复清单' if group == '恢复清单' else '历史归档', size=path.stat().st_size)
            with ZipFile(path) as archive:
                for info in archive.infolist():
                    if info.is_dir():
                        continue
                    member = clean_relative(info.filename)
                    key = (relative.as_posix(), member)
                    if key in self.archive_infos:
                        raise ValueError(f'Archive member name repeated: {relative} / {member}')
                    self.archive_infos[key] = info
                    self.add('drive', relative, group, member=member, size=info.file_size)

    def feature(self, root, relative, group, label, description, *, member=None, **details):
        self.add(root, relative, group, member=member, featured=True, label=label, description=description, **details)

    def project_feature(self, relative, group, label, description, **details):
        self.feature('project', PRODUCTION / relative, group, label, description, **details)

    def selected(self):
        project = self.roots['project'] / PRODUCTION
        self.feature('project', ORIGINAL, '原画', '白龙 · 图二原画', '当前桌宠的默认角色原画与站姿。')

        face = project / 'face-v2-review'
        for category in read_json(face / 'catalog.json')['groups']:
            for expression, label in category['items']:
                self.project_feature(f'face-v2-review/patches/{expression}.png', '表情', label,
                                     f"{category['label']} · 已配准到图二的表情区域。", expression=expression)

        hand = project / 'hand-v1-incoming'
        for asset in read_json(hand / 'metadata/hand_manifest.json')['assets']:
            side = '画面左侧' if asset['screen_side'] == 'screen_left' else '画面右侧'
            pose, view = asset['pose_id'], asset['view']
            label = f"{pose} · {HAND_LABELS[pose]} · {side} · {HAND_VIEWS.get(view, view)}"
            self.project_feature(f"hand-v1-incoming/{asset['path']}", '手型', label,
                                 '独立透明手型。腕饰和前臂可在组合图中对照。')

        arm = project / 'arm-completion-incoming'
        arm_manifest = read_json(arm / 'metadata/delivery_inventory.json')
        for asset in arm_manifest['assets']:
            name = asset['id']
            label = ARM_LABELS.get(name, name.replace('_', ' '))
            action = {'action': ARM_ACTIONS[name]} if name in ARM_ACTIONS else {}
            self.project_feature(f"arm-completion-incoming/{asset['composite']}", '胳膊', label,
                                 '已分层的原视角静态组合或独立过渡画。', **action)

        leg = project / 'leg-complete-incoming'
        for path in sorted((leg / 'metadata/poses').glob('L[0-9][0-9].json')):
            pose = read_json(path)
            pose_id = pose['pose_id']
            design = pose['semantic_pose_design']
            label = design.get('label') or design.get('zh') or pose_id
            if pose_id == 'L00':
                label = '原画腿脚基准'
            self.project_feature(f"leg-complete-incoming/{pose['composite_file']}", '腿脚', f'{pose_id} · {label}',
                                 '原画上半身与此腿脚姿态的静态合成。')

        q4 = read_json(self.roots['drive'] / Q4 / '03_catalog/q4_catalog.json')
        for pose in q4['poses']:
            pose_id = pose['id']
            for asset_key, suffix in [('costume', '衣装'), ('structure', '结构')]:
                asset = pose['assets'][asset_key]
                details = {'action': Q4_ACTIONS[pose_id]} if asset_key == 'costume' and pose_id in Q4_ACTIONS else {}
                self.feature('drive', Q4 / asset['path'], '动作与分镜', f"{pose_id} · {pose['title_cn']} · {suffix}",
                             'Q4 选定的静态画。对应桌宠动作可通过关联入口试播。' if details else 'Q4 选定的静态画。', **details)
        for transition in q4['transitions']:
            self.feature('drive', Q4 / transition['image']['path'], '动作与分镜',
                         f"{transition['id']} · {transition['title_cn']}", '独立绘制的过渡分镜。')

        self.feature('drive', COSTUME / '01_master/C00_original_costume_master_transparent.png', '服饰与全身',
                     'C00 · 图二礼服母版', '保留完整原画轮廓的透明礼服参考。')
        for action, label in PERFORMANCES.items():
            self.project_feature(f'performances-20261111/{action}.webm', '动作与分镜', label,
                                 '实际桌宠播放记录。可在当前白龙上试播同一动作。', action=action)

        self.boards()

    def boards(self):
        for relative, group, label in [
            ('face-v2-review/preview.png', '表情', '48 种表情总览'),
            ('hand-v1-incoming/previews/screen_left_poses.png', '手型', '画面左侧手型总览'),
            ('hand-v1-incoming/previews/screen_right_poses.png', '手型', '画面右侧手型总览'),
            ('hand-v1-incoming/previews/wrists_in_context_8.png', '手型', '手腕与袖口组合检查'),
            ('arm-completion-incoming/previews/Astra_Arms_V1_Overview.png', '胳膊', '手臂姿态总览'),
            ('arm-completion-incoming/previews/Transition_Drawings.png', '胳膊', '手臂过渡画总览'),
            ('leg-complete-incoming/previews/lower_overview_all.png', '腿脚', '48 个腿脚姿态总览'),
            ('leg-complete-incoming/previews/Astra_LegsFeet_Showcase_12.png', '腿脚', '腿脚重点姿态'),
            ('performances-20261111/release-hands.png', '动作与分镜', '双手动作收势检查'),
            ('performances-20261111/flight-phases.png', '动作与分镜', '起降阶段检查'),
        ]:
            self.project_feature(relative, group, label, '素材预览与定位检查。')

        for relative, group, label in [
            (Q4 / '06_previews/Q4_PAIRED_OVERVIEW.png', '动作与分镜', 'Q4 · B30–B39 配对总览'),
            (Q4 / '06_previews/Q4_TRANSITIONS.png', '动作与分镜', 'Q4 · 九张过渡分镜总览'),
            (COSTUME / '04_preview/C00_visible_costume_parts.jpg', '服饰与全身', 'C00 · 礼服可见分件'),
            (COSTUME / '06_editable/Astra_Costume_C00_material_reference.ora', '服饰与全身', 'C00 · 可编辑分层'),
        ]:
            self.feature('drive', relative, group, label, '归档的素材总览或可编辑源文件。')

        for relative, member, label in [
            ('01_Q1/Astra_UpperBody_Q1_COMPLETE_20261109.zip',
             'Astra_UpperBody_Q1_20261109/previews/Astra_UpperBody_Q1_Paired_10.png', 'Q1 · B00–B09 配对总览'),
            ('02_Q2/Astra_B18_B19_Final_Artwork_20261110.zip',
             'Astra_B18_B19_Final_Artwork_20261110/03_review/B18_B19_Review.png', 'Q2 · B18 和 B19 成稿'),
            ('03_Q3/Astra_Q3_FourPose_Editable_20261111.zip',
             'Astra_Q3_FourPose_Editable_20261111/previews/FourPose_Editable_Overview.jpg', 'Q3 · 四种姿态分层总览'),
        ]:
            self.feature('drive', relative, '动作与分镜', label, '历史阶段的静态姿态与分层检查。', member=member)

    def thumbnails(self):
        from PIL import Image, ImageOps

        directory = self.roots['project'] / LIBRARY / 'thumbnails'
        directory.mkdir(parents=True, exist_ok=True)
        for entry in self.entries.values():
            if not entry.get('featured') or entry['kind'] not in {'image', 'video'}:
                continue
            source = self.disk_path(entry['root'], entry['relativePath'])
            member = entry.get('member')
            if member:
                with ZipFile(source) as archive:
                    data = archive.read(member)
            else:
                data = source.read_bytes()
            digest = sha256(data).hexdigest()
            destination = directory / f'{digest}-260.webp'
            if not destination.exists():
                if entry['kind'] == 'video':
                    capture = subprocess.run([
                        'ffmpeg', '-v', 'error', '-ss', '1.6', '-i', str(source), '-frames:v', '1',
                        '-vf', 'scale=260:260:force_original_aspect_ratio=decrease', '-f', 'image2pipe',
                        '-c:v', 'png', 'pipe:1',
                    ], capture_output=True, check=True, timeout=30)
                    data = capture.stdout
                with Image.open(BytesIO(data)) as image:
                    thumb = ImageOps.exif_transpose(image).convert('RGBA')
                    thumb.thumbnail((260, 260), Image.Resampling.LANCZOS)
                    with atomic_target(destination) as temporary:
                        thumb.save(temporary, format='WEBP', quality=78, method=4)
            entry['thumbnailPath'] = destination.relative_to(self.roots['project']).as_posix()

    def export(self, destination):
        entries = sorted(self.entries.values(), key=lambda item: (
            not item.get('featured', False), item['group'], item['root'], item['relativePath'], item.get('member', ''),
        ))
        if len({item['id'] for item in entries}) != len(entries):
            raise ValueError('Material catalog contains duplicate IDs')
        destination.parent.mkdir(parents=True, exist_ok=True)
        with atomic_target(destination) as temporary:
            temporary.write_text(json.dumps({'version': 1, 'entries': entries}, ensure_ascii=False, separators=(',', ':')) + '\n',
                                 encoding='utf-8')
        return len(entries)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--drive-root', type=Path, default=DEFAULT_DRIVE)
    parser.add_argument('--project-root', type=Path, default=DEFAULT_PROJECT)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--without-thumbnails', action='store_true')
    args = parser.parse_args()
    destination = args.output or args.project_root / LIBRARY / 'catalog.json'
    catalog = Catalog(args.drive_root, args.project_root)
    catalog.index_drive()
    catalog.selected()
    if not args.without_thumbnails:
        catalog.thumbnails()
    count = catalog.export(destination)
    print(f'Indexed {count} material entries in {destination}', file=sys.stderr)


if __name__ == '__main__':
    main()
