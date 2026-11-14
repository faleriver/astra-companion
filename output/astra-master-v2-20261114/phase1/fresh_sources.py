"""Fresh byte checks for a selected material view, not cached approval flags."""
from collections import deque
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
import hashlib
import json
import os
import re
import stat
import zipfile

SHA = re.compile(r'^[0-9a-f]{64}$')
CHUNK = 1024 * 1024
DEPENDENCY_KEYS = {
    'candidate_file', 'source_file', 'source', 'lower_reference_file',
    'identity_reference', 'parent_master', 'optical_proposal',
    'source_local_hand_file', 'source_hand_file', 'evidence_file',
}


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def source_refs(value):
    if isinstance(value, dict):
        if 'sha256' in value and ('path' in value or 'archive' in value or 'member' in value):
            yield value
        for child in value.values():
            yield from source_refs(child)
    elif isinstance(value, list):
        for child in value:
            yield from source_refs(child)


def locator(ref):
    if 'archive' in ref or 'member' in ref:
        return ('archive', ref.get('archive'), ref.get('member'), ref.get('sha256'))
    return ('file', ref.get('path'), ref.get('sha256'))


def checked_read(ref):
    """Stream fresh file bytes, or one exact ZIP member; never extract it."""
    if not SHA.fullmatch(str(ref.get('sha256', ''))):
        raise ValueError('invalid_expected_sha256')
    size = ref.get('bytes')
    if isinstance(size, bool) or not isinstance(size, int) or size < 0:
        raise ValueError('invalid_expected_size')
    archive = None
    handle = None
    try:
        if 'archive' in ref or 'member' in ref:
            name = ref.get('member')
            path = ref.get('archive')
            if not isinstance(path, str) or not Path(path).is_absolute():
                raise ValueError('archive_path_not_absolute')
            if (not isinstance(name, str) or not name or '\\' in name or '\0' in name or
                    name.startswith('/') or name.endswith('/') or
                    any(p in ('', '.', '..') for p in name.split('/')) or
                    PurePosixPath(name).as_posix() != name):
                raise ValueError('unsafe_archive_member_path')
            archive = zipfile.ZipFile(path)
            entries = [i for i in archive.infolist() if i.filename == name]
            if len(entries) != 1:
                raise ValueError('archive_member_missing_or_ambiguous')
            info = entries[0]
            if info.is_dir() or stat.S_ISLNK(info.external_attr >> 16) or info.flag_bits & 1:
                raise ValueError('archive_member_not_plain_file')
            if info.file_size != size:
                raise ValueError('source_size_mismatch')
            handle = archive.open(info)
            is_json = name.endswith('.json')
            initial = None
        else:
            path = ref.get('path')
            if not isinstance(path, str) or not Path(path).is_absolute():
                raise ValueError('source_path_not_absolute')
            handle = open(path, 'rb')
            initial = os.fstat(handle.fileno())
            if not stat.S_ISREG(initial.st_mode):
                raise ValueError('source_not_regular_file')
            if initial.st_size != size:
                raise ValueError('source_size_mismatch')
            is_json = path.endswith('.json')
        sha, count = hashlib.sha256(), 0
        metadata = bytearray() if is_json else None
        while True:
            data = handle.read(CHUNK)
            if not data:
                break
            sha.update(data)
            count += len(data)
            if count > size:
                raise ValueError('source_grew_during_read')
            if metadata is not None:
                metadata.extend(data)
        if initial:
            final = os.fstat(handle.fileno())
            if (initial.st_size, initial.st_mtime_ns, initial.st_ctime_ns) != (final.st_size, final.st_mtime_ns, final.st_ctime_ns):
                raise ValueError('source_changed_during_read')
        actual = sha.hexdigest()
        if count != size or actual != ref['sha256']:
            raise ValueError('source_sha256_mismatch')
        return {'pass': True, 'bytes_read': count, 'actual_sha256': actual}, (
            json.loads(metadata) if metadata is not None else None)
    finally:
        if handle:
            handle.close()
        if archive:
            archive.close()


class FrozenDependencies:
    """Resolve provenance paths only when they exist in the original freeze.

    Legacy /workspace paths are not opened or guessed. Actual current sources
    are already included as explicit refs in the selected project view.
    """
    def __init__(self, directory):
        self.files = {}
        self.members = {}
        directory = Path(directory)
        file_manifest = directory / 'asset_manifest.json'
        member_manifest = directory / 'archive_members.jsonl'
        if file_manifest.is_file():
            self.files = {r['path']: r for r in json.loads(file_manifest.read_text())['files']}
        if member_manifest.is_file():
            self.members = {(r['archive'],r['member']): r for r in map(json.loads,member_manifest.open())}

    def resolve(self, owner, relative):
        if not isinstance(relative, str) or '\\' in relative or '\0' in relative:
            return None
        if 'archive' in owner:
            if relative.startswith('/') or '..' in PurePosixPath(relative).parts:
                return None
            root = owner['member'].split('/')[0]
            candidates = [root+'/'+relative, str(PurePosixPath(owner['member']).parent/relative)]
            for member in candidates:
                row = self.members.get((owner['archive'],member))
                if row:
                    return {k:row[k] for k in ('archive','member','sha256','bytes')}
            return None
        if relative.startswith('/'):
            candidates = [relative]
        elif '..' not in PurePosixPath(relative).parts:
            candidates = [str(parent/relative) for parent in Path(owner['path']).parents]
        else:
            return None
        for name in candidates:
            row = self.files.get(name)
            if row:
                return {k:row[k] for k in ('path','sha256','bytes')}
        return None

    def referenced_sources(self, owner, metadata):
        if isinstance(metadata, dict):
            for key,value in metadata.items():
                if key in DEPENDENCY_KEYS and isinstance(value,str):
                    ref = self.resolve(owner,value)
                    if ref:
                        yield ref
                # Source artwork records use a generic "file" field.
                if key == 'source_artworks' and isinstance(value,list):
                    for record in value:
                        ref = self.resolve(owner,record.get('file'))
                        if ref:
                            yield ref
                yield from self.referenced_sources(owner,value)
        elif isinstance(metadata,list):
            for value in metadata:
                yield from self.referenced_sources(owner,value)


def verify_selection_sources(pose, view, freeze_directory=None):
    started = utc_now()
    visible = [p for p in view.get('parts',[]) if p.get('visible') is True]
    selected = {
        'metadata':view.get('metadata'),
        'source_to_view':view.get('source_to_view'),
        'target':view.get('reconstruction',{}).get('target'),
        'visible_parts':visible,
        'related_psds':pose.get('psds',[]),
        'pose_art_sources':pose.get('assets',[]),
        'material_surface_proxies':pose.get('material_surface_proxies'),
    }
    reasons = []
    required = [('selected_metadata',selected['metadata']),('selected_target',selected['target'])]
    for part in visible:
        required += [('part_source',part.get('source')),('part_owner_evidence',part.get('owner_evidence'))]
    for label, ref in required:
        valid = (isinstance(ref,dict) and 'sha256' in ref and 'bytes' in ref and
                 (isinstance(ref.get('path'),str) or
                  (isinstance(ref.get('archive'),str) and isinstance(ref.get('member'),str))))
        if not valid: reasons.append('missing_or_malformed_'+label+'_ref')
    initial = list(source_refs(selected))
    if not initial: reasons.append('no_fresh_source_refs')
    pending = deque(initial)
    seen, checks = set(), []
    dependencies = FrozenDependencies(freeze_directory) if freeze_directory else None
    while pending:
        ref = pending.popleft()
        key = locator(ref)
        if key in seen: continue
        seen.add(key)
        public_ref = {k:ref[k] for k in ('path','archive','member','sha256','bytes') if k in ref}
        try:
            result, metadata = checked_read(ref)
            checks.append({'source':public_ref,**result})
            if dependencies and metadata is not None:
                pending.extend(dependencies.referenced_sources(ref,metadata))
        except (OSError,ValueError,KeyError,zipfile.BadZipFile,RuntimeError) as error:
            checks.append({'source':public_ref,'pass':False,'error':str(error)})
            reasons.append('fresh_source_check_failed')
    return {'pass':not reasons,'started_at':started,'checked_at':utc_now(),
            'checked_source_count':len(checks),'bytes_read':sum(r.get('bytes_read',0) for r in checks),
            'reasons':sorted(set(reasons)),'sources':checks,
            'scope':'Fresh source bytes for the selected view and provenance only; no global rebuild or native animation approval.'}
