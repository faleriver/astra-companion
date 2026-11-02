"""Explicit root integration in an isolated Core, never production approvals.

Synthetic files/commands only. --run authenticates sudo; default is read-only.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT/'services/core/src')]
from astra_core.core import Core
from astra_core.security import CoreError
from astra_core import admin_client


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--run',action='store_true')
    parser.add_argument('--output',default='tests/host_root_live_results.json');args=parser.parse_args()
    if not args.run:
        print('Read-only plan: --run uses isolated synthetic Core approval fixtures and a real root helper.');return
    subprocess.run(['/usr/bin/sudo','-v'],check=True)
    start=Path('/proc/self/stat').read_text().rsplit(')',1)[1].split()[19]
    process=subprocess.Popen(['/usr/bin/sudo','--',str(admin_client.HELPER),'--uid',str(os.getuid()),'--core-pid',str(os.getpid()),
        '--core-start',start,'--no-stdin-lease','--detach'],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    deadline=time.monotonic()+10
    while not admin_client.status()['active'] and time.monotonic()<deadline:time.sleep(.05)
    assert admin_client.status()['active'],'ROOT_HELPER_NOT_READY'
    records=[]
    with tempfile.TemporaryDirectory(prefix='astra-root-live-') as temp:
        core=Core(Path(temp)/'data',host_config=lambda:{'schema_version':1,'enabled':True,'approval_mode':'per_action'},host_admin=admin_client)
        core.state()  # Isolated trusted fixture UI heartbeat, never real-user approval.
        def propose(name,params):
            core.state();result=core.call_tool(name,params);assert result['status']=='pending';return result
        def accept(pending):
            core.state();return core.call_ui('approval.resolve',{'request_id':pending['request_id'],'approve':True,'params_hash':pending['params_hash']})
        try:
            pending=propose('host_exec',{'command':'/usr/bin/id -u','as_root':True,'timeout_seconds':5})
            receipt=accept(pending);assert receipt['success'] and receipt['result']['output'].strip()=='0'
            records.append({'case':'actual_root_uid','passed':True,'receipt':receipt})
            target=Path(temp)/'protected.txt'
            pending=propose('host_write',{'path':str(target),'content':'SYNTHETIC_ROOT_FILE','create':True,'as_root':True})
            assert not target.exists(),'WRITE_EXECUTED_BEFORE_APPROVAL'
            receipt=accept(pending);assert receipt['success'] and target.stat().st_uid==0 and target.stat().st_mode & 0o777==0o600
            try:target.read_text();raise AssertionError('ORDINARY_UID_READ_ROOT_FILE')
            except PermissionError:pass
            result=core.call_tool('host_read',{'path':str(target),'as_root':True,'max_bytes':2048})
            assert result['text']=='SYNTHETIC_ROOT_FILE' and result['uid']==0
            records.append({'case':'root_write_pending_then_confirmed_and_protected_read','passed':True,'uid':result['uid'],'sha256':result['sha256']})
            pending=propose('host_write',{'path':str(target),'content':'CORRECTED_SYNTHETIC_ROOT_FILE','expected_sha256':result['sha256'],'as_root':True})
            assert core.call_tool('host_read',{'path':str(target),'as_root':True})['text']=='SYNTHETIC_ROOT_FILE'
            receipt=accept(pending);assert receipt['success']
            pending=propose('host_exec',{'command':'exit 9','as_root':True,'timeout_seconds':5})
            receipt=accept(pending);assert not receipt['success'] and receipt['result']['exit_code']==9
            last=core.call_tool('host_last_result',{});assert not last['success'] and last['result']['exit_code']==9
            records.append({'case':'root_nonzero_not_success_and_true_last_receipt','passed':True,'exit_code':9})
            pending=propose('host_exec',{'command':'sleep 30','as_root':True,'timeout_seconds':60})
            result_box=[]
            worker=threading.Thread(target=lambda:result_box.append(accept(pending)));worker.start()
            deadline=time.monotonic()+5
            while not core.state()['host_access']['running_count'] and time.monotonic()<deadline:time.sleep(.05)
            begin=time.monotonic();cancel=core.call_ui('host.cancel',{});worker.join(5)
            assert not worker.is_alive() and result_box and not result_box[0]['success']
            assert result_box[0]['result']['cancelled'] and not result_box[0]['result']['timed_out']
            records.append({'case':'root_cancel_responsive','passed':True,'cancel_seconds':round(time.monotonic()-begin,3),'receipt':result_box[0]})
            before=admin_client.status()
            core.call_ui('host.admin.stop',{});assert not admin_client.status()['active']
            try:core.call_tool('host_read',{'path':str(target),'as_root':True});raise AssertionError('ROOT_REMAINED_ENABLED')
            except CoreError as error:assert error.code=='ADMIN_SESSION_REQUIRED'
            records.append({'case':'admin_close_revokes_new_root_access','passed':True,'session_id':before['session_id']})
        finally:
            core.close();admin_client.stop()
            try:process.wait(timeout=5)
            except subprocess.TimeoutExpired:pass
    result={'stage':'host_root_live','passed':all(r['passed'] for r in records),'records':records,
        'root_helper_installed':str(admin_client.HELPER),'approval_mode':'per_action',
        'production_core_used':False,'production_approvals_resolved':False,'real_user_data_modified':False,
        'scope':'Real root executor + isolated Core + synthetic temporary file; trusted approval simulated only inside isolated fixture, never claimed as native human confirmation'}
    with (ROOT/args.output).open('x') as output:json.dump(result,output,ensure_ascii=False,indent=2);output.write('\n')
    print(json.dumps({'passed':result['passed'],'cases':len(records),'scope':result['scope']},ensure_ascii=False),flush=True)


if __name__=='__main__':main()
