#!/usr/bin/env python3
"""Install an exact-executable Ubuntu AppArmor userns profile for Astra Electron.

Default: validate the generated profile without loading it, then print a plan.
--apply installs and loads only this profile. --remove --apply removes only the
identical root-owned profile generated here. No sysctl or setuid changes.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
EXECUTABLE = ROOT / 'apps/desktop/node_modules/electron/dist/electron'
TARGET = Path('/etc/apparmor.d/astra-companion-electron')
PARSER = Path('/usr/sbin/apparmor_parser')
PROFILE_NAME = 'astra-companion-electron'


def profile_bytes():
    # A fixed quoted path, never AppArmor glob syntax or an arbitrary directory.
    path = str(EXECUTABLE)
    if any(char in path for char in '\x00\n\r"\\*?[]{}'):
        raise ValueError('UNSUPPORTED_EXECUTABLE_PATH')
    return (f'# Managed by Astra Companion install-desktop-compat.py; exact executable only.\n'
            f'abi <abi/5.0>,\ninclude <tunables/global>\n\n'
            f'profile {PROFILE_NAME} "{path}" flags=(unconfined) {{\n'
            f'  userns,\n  @{{exec_path}} mr,\n}}\n').encode()


def inspect_target(expected):
    try:
        fd = os.open(TARGET, os.O_RDONLY | os.O_NOFOLLOW)
    except FileNotFoundError:
        return False
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
            raise ValueError('UNSAFE_EXISTING_PROFILE')
        content = os.read(fd, 65537)
        if len(content) > 65536 or hashlib.sha256(content).hexdigest() != expected:
            raise ValueError('EXISTING_PROFILE_NOT_OURS')
    finally:
        os.close(fd)
    return True


def validate_profile(raw):
    # -Q skips kernel loading, -T skips cache access. This is deliberately run
    # as the invoking user before any sudo command or system-file mutation.
    with tempfile.NamedTemporaryFile(prefix='astra-electron-apparmor-', suffix='.profile') as source:
        source.write(raw); source.flush()
        subprocess.run([str(PARSER), '-Q', '-T', '-I', '/etc/apparmor.d', source.name], check=True)


PRIVILEGED = r'''
import hashlib,json,os,pathlib,stat,subprocess,sys,uuid
target=pathlib.Path('/etc/apparmor.d/astra-companion-electron')
mode,expected=sys.argv[1:3]
raw=sys.stdin.buffer.read(65537)
if len(raw)>65536 or hashlib.sha256(raw).hexdigest()!=expected:raise SystemExit('PROFILE_DIGEST_CHANGED')
parent=os.open(target.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
try:
 info=os.fstat(parent)
 if info.st_uid!=0 or info.st_mode&0o022:raise SystemExit('UNSAFE_PROFILE_PARENT')
 present=False
 try:fd=os.open(target.name,os.O_RDONLY|os.O_NOFOLLOW,dir_fd=parent)
 except FileNotFoundError:pass
 else:
  try:
   info=os.fstat(fd);body=os.read(fd,65537)
   if not stat.S_ISREG(info.st_mode) or info.st_uid!=0 or info.st_mode&0o022:raise SystemExit('UNSAFE_EXISTING_PROFILE')
   if len(body)>65536 or hashlib.sha256(body).hexdigest()!=expected:raise SystemExit('EXISTING_PROFILE_NOT_OURS')
   present=True
  finally:os.close(fd)
 if mode=='remove':
  if present:
   subprocess.run(['/usr/sbin/apparmor_parser','-R',str(target)],check=True)
   # Recheck the exact bytes after parser completion before unlinking anything.
   fd=os.open(target.name,os.O_RDONLY|os.O_NOFOLLOW,dir_fd=parent)
   try:
    info=os.fstat(fd);body=os.read(fd,65537)
    if info.st_uid!=0 or not stat.S_ISREG(info.st_mode) or info.st_mode&0o022 or hashlib.sha256(body).hexdigest()!=expected:raise SystemExit('PROFILE_CHANGED_BEFORE_REMOVE')
   finally:os.close(fd)
   os.unlink(target.name,dir_fd=parent);os.fsync(parent)
  print(json.dumps({'removed':present,'profile_loaded':False,'sha256':expected}));sys.exit(0)
 if mode!='install':raise SystemExit('INVALID_INSTALL_MODE')
 name='.astra-companion-electron-'+uuid.uuid4().hex
 fd=os.open(name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=parent)
 try:
  offset=0
  while offset<len(raw):offset+=os.write(fd,raw[offset:])
  os.fchown(fd,0,0);os.fchmod(fd,0o644);os.fsync(fd)
 finally:os.close(fd)
 os.replace(name,target.name,src_dir_fd=parent,dst_dir_fd=parent);os.fsync(parent)
 subprocess.run(['/usr/sbin/apparmor_parser','-r',str(target)],check=True)
 print(json.dumps({'installed':True,'profile_loaded':True,'sha256':expected,'owner':'root:root','mode':'0644'}))
finally:os.close(parent)
'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--remove', action='store_true', help='Remove only our identical profile; dry-run unless --apply is also provided')
    args = parser.parse_args()
    raw = profile_bytes(); digest = hashlib.sha256(raw).hexdigest()
    validate_profile(raw)
    present = inspect_target(digest)
    plan = {'mode': 'apply' if args.apply else 'dry-run', 'operation': 'remove' if args.remove else 'install',
            'target': str(TARGET), 'executable': str(EXECUTABLE), 'profile_name': PROFILE_NAME,
            'sha256': digest, 'profile_validated_without_loading': True, 'identical_existing_profile': present,
            'changes_sysctl': False, 'installs_setuid_binary': False, 'disables_electron_sandbox': False}
    print(json.dumps(plan, indent=2), flush=True)
    if not args.apply: return
    if not args.remove and not EXECUTABLE.is_file(): raise ValueError('ELECTRON_EXECUTABLE_MISSING')
    subprocess.run(['/usr/bin/sudo', '--', '/usr/bin/python3', '-I', '-c', PRIVILEGED,
                    'remove' if args.remove else 'install', digest], input=raw, check=True)
    if args.remove:
        if TARGET.exists(): raise ValueError('PROFILE_NOT_REMOVED')
    elif not inspect_target(digest):
        raise ValueError('PROFILE_NOT_INSTALLED')


if __name__ == '__main__': main()
