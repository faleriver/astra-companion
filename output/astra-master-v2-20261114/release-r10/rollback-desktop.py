#!/usr/bin/env python3
"""Restore only the retained desktop build; dry-run unless --apply."""
from pathlib import Path
import argparse, importlib.util, shutil, sys, tempfile, time

_spec=importlib.util.spec_from_file_location('astra_desktop_deploy_guard',Path(__file__).with_name('deploy-desktop.py'))
helper=importlib.util.module_from_spec(_spec);sys.modules[_spec.name]=helper;_spec.loader.exec_module(helper)
Context=helper.Context

def main(argv=None,ctx=None):
    ctx=ctx or Context()
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--apply',action='store_true');args=parser.parse_args(argv)
    manifest=helper.read_json(ctx.report/'installed-build.json')
    previous=Path(manifest['previous_build']).resolve()
    helper.require(previous.is_relative_to(ctx.runtime.resolve()) and previous.name=='previous-out','ROLLBACK_PATH_INVALID')
    prior=helper.read_json(previous.parent/'previous-installed-build.json')
    helper.require(helper.hashes(previous)==prior['files'],'RETAINED_BUILD_CHANGED')
    helper.require(helper.hashes(ctx.current)==manifest['files'],'INSTALLED_BUILD_CHANGED_PROTECT_NEWER_WORK')
    print(__import__('json').dumps({'from':manifest['source_commit'],'to':prior['source_commit'],
        'scope':'desktop build only; no source/config/chat/memory/model rollback','apply':args.apply}))
    if not args.apply:return
    staging=Path(tempfile.mkdtemp(prefix='heart-polish-rollback-',dir=ctx.runtime))
    shutil.copytree(previous,staging/'restore-out')
    helper.require(helper.hashes(staging/'restore-out')==prior['files'],'ROLLBACK_COPY_HASH_MISMATCH')
    helper.write_json(staging/'installed-build-before-rollback.json',manifest)
    helper.write_json(staging/'transaction.json',{'operation':'rollback','from':manifest['source_commit'],
        'to':prior['source_commit'],'state':'prepared','app_data_modified_by_helper':False})
    before=helper.snapshot_status(ctx);restored_pid=None
    try:
        helper.command('stop',ctx)
        helper.require(helper.hashes(ctx.current)==manifest['files'],'INSTALLED_BUILD_CHANGED_DURING_STOP')
        ctx.current.rename(staging/'newer-out')
        (staging/'restore-out').rename(ctx.current)
        started=time.time();helper.command('start',ctx)
        state=helper.wait_ready(ctx,before.get('pid'),started);restored_pid=state['pid']
        helper.require(helper.hashes(ctx.current)==prior['files'],'RESTORED_BUILD_HASH_MISMATCH')
        helper.write_json(ctx.report/'rollback-state.json',{'restored_commit':prior['source_commit'],
            'retained_newer_build':str(staging/'newer-out'),'pid':restored_pid,'restored_files':prior['files'],
            'status_fresh_live_frame_verified':True,'app_data_modified_by_helper':False})
    except BaseException as error:
        try:helper.recover(ctx,staging,'newer-out','failed-restore-out',restored_pid or helper.snapshot_status(ctx).get('pid') or before.get('pid'))
        except BaseException as recovery_error:
            helper.write_json(staging/'recovery-failed.json',{'error':str(error),'recovery_error':str(recovery_error),'builds_retained':True})
            raise RuntimeError(f'ROLLBACK_FAILED_AND_RECOVERY_INCOMPLETE: {staging}') from recovery_error
        helper.write_json(staging/'failed-transaction.json',{'error':str(error),'recovered':True})
        raise
    print('Previous desktop build restored. Chat, memory and configuration retained; source Git and retained newer build unchanged.')

if __name__=='__main__':main()
