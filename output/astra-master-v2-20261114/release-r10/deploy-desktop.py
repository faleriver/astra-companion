#!/usr/bin/env python3
"""Install only the exact reviewed release build; dry-run unless --apply."""
from pathlib import Path
from dataclasses import dataclass
import argparse, hashlib, json, os, re, shutil, subprocess, tempfile, time

root=Path('/home/s/Projects/astra-companion')
report=Path(__file__).resolve().parent
original_sha='3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28'

@dataclass(frozen=True)
class Context:
    root: Path = root
    report: Path = report
    status: Path = Path('/run/user/1000/astra-companion/desktop.status.json')
    size_file: Path = Path('/home/s/.config/astra-companion/pet-size.json')
    release: Path = root/'output/astra-master-v2-20261114/release-candidate.json'
    @property
    def current(self): return self.root/'apps/desktop/out'
    @property
    def runtime(self): return self.root/'.runtime'

def require(ok, message):
    if not ok: raise RuntimeError(message)

def digest(path):
    h=hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda:stream.read(1024*1024),b''):h.update(block)
    return h.hexdigest()

def hashes(path):
    path=Path(path)
    require(path.is_dir() and not path.is_symlink(),'BUILD_DIRECTORY_INVALID')
    result={}
    for p in sorted(path.rglob('*')):
        require(not p.is_symlink(),'BUILD_SYMLINK_REJECTED')
        if p.is_file():result[str(p.relative_to(path))]=digest(p)
        else:require(p.is_dir(),'BUILD_SPECIAL_FILE_REJECTED')
    require(bool(result),'BUILD_EMPTY')
    return result

def read_json(path): return json.loads(Path(path).read_text())
def write_json(path, value):
    path=Path(path)
    fd,tmp=tempfile.mkstemp(prefix=path.name+'.',suffix='.tmp',dir=path.parent)
    try:
        with os.fdopen(fd,'w') as stream:
            json.dump(value,stream,indent=2);stream.write('\n');stream.flush();os.fsync(stream.fileno())
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)

def snapshot_status(ctx):
    try:
        state=read_json(ctx.status)
        return state if isinstance(state,dict) else {}
    except (OSError,ValueError):return {}

def command(action,ctx):
    subprocess.run(['python3','scripts/ac1.py',action,'desktop'],cwd=ctx.root,check=True)

def wait_ready(ctx,previous_pid,started_at,timeout=30):
    deadline=time.monotonic()+timeout
    while time.monotonic()<deadline:
        try:
            require(not ctx.status.is_symlink(),'STATUS_SYMLINK_REJECTED')
            state=read_json(ctx.status)
            require(isinstance(state,dict),'STATUS_OBJECT_REQUIRED')
            pid=state.get('pid')
            if (type(pid) is int and pid>1 and pid!=previous_pid and ctx.status.stat().st_mtime>=started_at
                    and state.get('live2d_first_frame') and state.get('ready')
                    and not state.get('closed') and not state.get('load_failure')):
                os.kill(pid,0)
                return state
        except (OSError,ValueError,RuntimeError):pass
        time.sleep(.2)
    raise RuntimeError('DESKTOP_FRESH_LIVE_FRAME_TIMEOUT')

def verify_release(ctx,build,commit):
    require(not ctx.release.is_symlink(),'RELEASE_SYMLINK_REJECTED')
    release_bytes=ctx.release.read_bytes();release=json.loads(release_bytes)
    require(isinstance(release,dict),'RELEASE_OBJECT_REQUIRED')
    require(release.get('schema')=='astra.v2.derivative-release-candidate','RELEASE_SCHEMA_INVALID')
    require(bool(re.fullmatch('[0-9a-f]{40}',commit or '')) and release.get('commit')==commit,'RELEASE_COMMIT_MISMATCH')
    entries=release.get('build_files');require(isinstance(entries,list) and entries,'RELEASE_BUILD_MANIFEST_MISSING')
    expected={}
    for entry in entries:
        require(isinstance(entry,dict),'RELEASE_BUILD_ENTRY_INVALID')
        name=entry.get('path');p=Path(name) if isinstance(name,str) else None
        require(p is not None and not p.is_absolute() and name==p.as_posix() and '..' not in p.parts
                and name not in expected and bool(p.parts),'RELEASE_BUILD_PATH_INVALID')
        require(bool(re.fullmatch('[0-9a-f]{64}',entry.get('sha256',''))),'RELEASE_BUILD_HASH_INVALID')
        require(type(entry.get('bytes')) is int and entry['bytes']>=0,'RELEASE_BUILD_SIZE_INVALID')
        expected[name]=entry['sha256']
    require(hashes(build)==expected,'RELEASE_BUILD_HASH_MISMATCH')
    require(all((build/e['path']).stat().st_size==e['bytes'] for e in entries),'RELEASE_BUILD_SIZE_MISMATCH')
    require(release.get('original_sha256')==original_sha,'RELEASE_IDENTITY_MISMATCH')
    return release,expected,release_bytes

def recover(ctx,staging,saved_name,failed_name,previous_pid):
    """Never delete either build, including when the first rename failed."""
    command('stop',ctx)
    saved=staging/saved_name
    if saved.exists():
        if ctx.current.exists():ctx.current.rename(staging/failed_name)
        saved.rename(ctx.current)
    started=time.time();command('start',ctx)
    state=wait_ready(ctx,previous_pid,started)
    write_json(staging/'recovered-state.json',state)
    return state

def main(argv=None,ctx=None):
    ctx=ctx or Context()
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('build',type=Path);parser.add_argument('--commit',required=True)
    parser.add_argument('--apply',action='store_true');args=parser.parse_args(argv)
    build=args.build.resolve()
    require(build!=ctx.current.resolve(),'USE_SEPARATE_REVIEWED_BUILD')
    previous=read_json(ctx.report/'previous-installed-build.json')
    require(hashes(ctx.current)==previous['files'],'INSTALLED_BUILD_CHANGED_PROTECT_NEWER_WORK')
    release,expected,release_bytes=verify_release(ctx,build,args.commit)
    release_sha=hashlib.sha256(release_bytes).hexdigest()
    require(digest(build/'renderer/characters/white-dragon.png')==original_sha,'BUILD_IDENTITY_MISMATCH')
    require(digest(ctx.root/'apps/desktop/src/renderer/public/characters/white-dragon.png')==original_sha,'SOURCE_IDENTITY_MISMATCH')
    size_bytes=ctx.size_file.read_bytes();require(json.loads(size_bytes)['size']=='extra-large','PET_SIZE_CHANGED')
    print(json.dumps({'apply':args.apply,'source_commit':args.commit,'scope':'desktop build only',
                      'release_manifest_sha256':release_sha,'retained_previous':previous['source_commit']}))
    if not args.apply:return
    staging=Path(tempfile.mkdtemp(prefix='heart-polish-deploy-',dir=ctx.runtime))
    shutil.copytree(build,staging/'new-out')
    require(hashes(staging/'new-out')==expected,'COPIED_RELEASE_HASH_MISMATCH')
    write_json(staging/'previous-installed-build.json',previous)
    (staging/'release-candidate.json').write_bytes(release_bytes)
    write_json(staging/'transaction.json',{'operation':'deploy','from':previous['source_commit'],'to':args.commit,
        'release_manifest_sha256':release_sha,'stage':str(staging),'state':'prepared','app_data_modified_by_helper':False})
    require(digest(ctx.release)==release_sha,'RELEASE_CHANGED_DURING_PREPARATION')
    before=snapshot_status(ctx);new_pid=None
    try:
        command('stop',ctx)
        require(hashes(ctx.current)==previous['files'],'INSTALLED_BUILD_CHANGED_DURING_STOP')
        ctx.current.rename(staging/'previous-out')
        (staging/'new-out').rename(ctx.current)
        started=time.time();command('start',ctx)
        state=wait_ready(ctx,before.get('pid'),started);new_pid=state['pid']
        require(ctx.size_file.read_bytes()==size_bytes,'PET_SIZE_FILE_CHANGED')
        require(state.get('pet',{}).get('size')=='extra-large','PET_SIZE_RUNTIME_CHANGED')
        require(state['pet'].get('characterSize')=={'width':659,'height':1018},'PET_CHARACTER_SIZE_CHANGED')
        require(hashes(ctx.current)==expected,'INSTALLED_RELEASE_HASH_MISMATCH')
        manifest={'source_commit':args.commit,'files':expected,'installed':str(ctx.current),
          'previous_build':str(staging/'previous-out'),'previous_source_commit':previous['source_commit'],
          'release_manifest_sha256':release_sha,'transaction':str(staging/'transaction.json'),
          'pet_size':'extra-large','original_sha256':original_sha,'before_pid':before.get('pid'),'new_pid':new_pid,'pet':state['pet']}
        write_json(ctx.report/'deployed-state.json',state)
        write_json(ctx.report/'installed-build.json',manifest)
    except BaseException as error:
        try:recover(ctx,staging,'previous-out','failed-out',new_pid or snapshot_status(ctx).get('pid') or before.get('pid'))
        except BaseException as recovery_error:
            write_json(staging/'recovery-failed.json',{'error':str(error),'recovery_error':str(recovery_error),'builds_retained':True})
            raise RuntimeError(f'DEPLOY_FAILED_AND_RECOVERY_INCOMPLETE: {staging}') from recovery_error
        write_json(staging/'failed-transaction.json',{'error':str(error),'recovered':True})
        raise
    print(json.dumps({'ready':True,'pid':new_pid,'backup':manifest['previous_build']}))

if __name__=='__main__':main()
