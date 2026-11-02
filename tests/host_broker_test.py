"""Real standalone executor behavior as ordinary UID; no privilege grant here."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT)); sys.path.insert(0, str(ROOT / 'services/core/src'))
from host_runtime import load_host_access
from astra_core import admin_client


def broker():
    spec = importlib.util.spec_from_file_location('astra_broker_fixture', ROOT / 'scripts/astra-admin-broker.py')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


class BrokerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='astra-broker-unit-'); self.path = Path(self.temp.name)
        self.b = broker(); self.server = SimpleNamespace(exec_epoch=0)
    def tearDown(self):
        self.b.HALT.set()
        for process in list(self.b.ACTIVE): self.b.stop_process(process)
        self.temp.cleanup()
    def execute(self, command, timeout=3):
        return self.b.operation('exec', {'command':command, 'cwd':str(self.path), 'timeout_seconds':timeout}, self.server, self.server.exec_epoch)
    def test_config_rejects_writable_file_and_unknown_policy(self):
        (self.path/'config').mkdir(); cfg=self.path/'config/host-access.json'
        cfg.write_text(json.dumps({'schema_version':1,'enabled':True,'approval_mode':'per_action'})); cfg.chmod(0o600)
        self.assertEqual(load_host_access(self.path)['approval_mode'],'per_action')
        cfg.chmod(0o666)
        with self.assertRaises(ValueError):load_host_access(self.path)
        cfg.chmod(0o600);cfg.write_text(json.dumps({'schema_version':1,'enabled':True,'approval_mode':'any_model_claim'}))
        with self.assertRaises(ValueError):load_host_access(self.path)
    def test_read_has_true_hash_and_bounded_content(self):
        file=self.path/'fixture';file.write_text('abcdef')
        result=self.b.operation('read',{'path':str(file),'max_bytes':3},self.server,0)
        self.assertEqual(result['text'],'abc');self.assertTrue(result['truncated'])
        self.assertEqual(result['operation'],'read');self.assertEqual(result['sha256'],hashlib.sha256(b'abcdef').hexdigest())
    def test_write_hash_binding_and_exclusive_create(self):
        file=self.path/'fixture';file.write_text('old');file.chmod(0o640)
        with self.assertRaises(self.b.Denied):self.b.write_file({'path':str(file),'content':'new','expected_sha256':'0'*64})
        self.assertEqual(file.read_text(),'old')
        result=self.b.write_file({'path':str(file),'content':'new','expected_sha256':hashlib.sha256(b'old').hexdigest()})
        self.assertTrue(result['success']);self.assertEqual(file.read_text(),'new');self.assertEqual(file.stat().st_mode & 0o777,0o640)
        with self.assertRaises(self.b.Denied):self.b.write_file({'path':str(file),'content':'overwrite','create':True})
    def test_write_does_not_follow_replaced_final_symlink(self):
        first=self.path/'first';second=self.path/'second';link=self.path/'link'
        first.write_text('same');second.write_text('same');link.symlink_to(second)
        with self.assertRaises(OSError):self.b.write_file({'path':str(link),'content':'bad','expected_sha256':hashlib.sha256(b'same').hexdigest()})
        self.assertEqual(first.read_text(),'same');self.assertEqual(second.read_text(),'same')
    def test_nonzero_exec_is_never_success_and_script_is_not_in_argv(self):
        popen=subprocess.Popen;calls=[]
        def capture(argv,**kwargs):calls.append(argv);return popen(argv,**kwargs)
        with patch.object(self.b.subprocess,'Popen',side_effect=capture):result=self.execute("printf 'synthetic-output'; exit 7")
        self.assertFalse(result['success']);self.assertEqual(result['exit_code'],7);self.assertEqual(result['output'],'synthetic-output')
        self.assertEqual(calls[0],['/bin/bash','-s'])
    def test_output_limit_is_explicit(self):
        result=self.execute("/usr/bin/python3 -c 'print(\"x\"*50000)'")
        self.assertTrue(result['success']);self.assertTrue(result['truncated']);self.assertEqual(len(result['output']),32768)
    def test_timeout_reaps_process(self):
        result=self.execute('sleep 30',1)
        self.assertTrue(result['timed_out']);self.assertFalse(result['success']);self.assertLess(result['duration_seconds'],4)
    def test_large_script_stdin_is_bounded_and_does_not_block_cancellation_lock(self):
        result=self.execute('exec sleep 30\n#'+'汉'*7000,1)
        self.assertTrue(result['timed_out']);self.assertFalse(result['success']);self.assertLess(result['duration_seconds'],4)
    def test_finished_leader_does_not_leave_background_group(self):
        result=self.execute('sleep 30 >/dev/null 2>&1 & echo $!')
        child=int(result['output'].strip());self.assertTrue(result['success'])
        identity=self.b.identity(child)
        self.assertIsNone(identity)  # zombie is also considered no longer alive
    def test_cancelled_epoch_cannot_start_a_delayed_command(self):
        self.server.exec_epoch=4
        with self.assertRaisesRegex(self.b.Denied,'ADMIN_REQUEST_CANCELLED'):
            self.b.execute({'command':'touch forbidden','cwd':str(self.path)},self.server,3)
        self.assertFalse((self.path/'forbidden').exists())
    def test_peer_pid_and_session_binding_with_real_unix_socket(self):
        server=self.b.Server(str(self.path/'broker.sock'),self.b.Handler)
        server.core_pid=os.getpid();server.core_uid=os.getuid();server.core_start=self.b.identity(os.getpid())[1];server.session_id='fixture-session';server.exec_epoch=0
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        def call(body):
            with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as client:
                client.connect(str(self.path/'broker.sock'));client.sendall(json.dumps(body).encode()+b'\n');return json.loads(client.makefile('rb').readline())
        try:
            status=call({'op':'status','params':{},'session_id':None,'epoch':None});self.assertEqual(status['data']['uid'],os.geteuid())
            wrong=call({'op':'exec','params':{'command':'touch forbidden','cwd':str(self.path)},'session_id':'other','epoch':0})
            self.assertEqual(wrong['error_code'],'ADMIN_SESSION_CHANGED');self.assertFalse((self.path/'forbidden').exists())
            script='import socket,json,sys;s=socket.socket(socket.AF_UNIX);s.connect(sys.argv[1]);s.sendall(b"{}\\n");print(s.makefile("rb").readline().decode())'
            child=subprocess.check_output([sys.executable,'-c',script,str(self.path/'broker.sock')],text=True)
            self.assertEqual(json.loads(child)['error_code'],'CORE_IDENTITY_REQUIRED')
        finally:server.shutdown();server.server_close();thread.join(2)
    def test_late_authenticated_start_is_revoked_by_closed_stdin_lease(self):
        from astra_core.security import CoreError
        class Input:
            closed=False
            def write(self,_):pass
            def flush(self):pass
            def close(self):self.closed=True
        process=SimpleNamespace(stdin=Input(),poll=lambda:None,terminate=lambda:None)
        errors=[]
        with patch.object(admin_client,'_installed',return_value=True),patch.object(admin_client,'call',side_effect=CoreError('ADMIN_UNAVAILABLE')),patch.object(admin_client.subprocess,'Popen',return_value=process):
            worker=threading.Thread(target=lambda:self._start_catching(errors));worker.start()
            deadline=time.monotonic()+2
            while admin_client._pending is None and time.monotonic()<deadline:time.sleep(.01)
            admin_client.stop();worker.join(2)
            self.assertFalse(worker.is_alive());self.assertTrue(process.stdin.closed)
            self.assertIn('ADMIN_START_CANCELLED',errors)
    @staticmethod
    def _start_catching(errors):
        try:admin_client.start()
        except Exception as error:errors.append(getattr(error,'code',type(error).__name__))


if __name__=='__main__':unittest.main(verbosity=2)
