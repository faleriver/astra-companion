"""Opt-in capture of the owned Astra chat used for synthetic emoji verification."""
import argparse
import json
import os
import re
import subprocess
from polish_native_capture import OwnedX11, process_identity, ROOT, RUNTIME


class OwnChat(OwnedX11):
    def verify_window(self):
        path = RUNTIME / 'desktop.status.json'
        assert not path.is_symlink() and path.stat().st_uid == os.getuid()
        state = json.loads(path.read_text()); pid = state['pid']; window = state['pet']['native_window_id']
        assert (pid, window, process_identity(pid)) == self.identity
        assert state['ready'] and not state['closed'] and state['pet']['chatOpen']
        value = subprocess.check_output(['xprop', '-id', str(window), '_NET_WM_PID'], text=True)
        assert re.search(r'=\s*' + str(pid) + r'\s*$', value)
        self.x.XSync(self.display, 0); assert not self.errors


def capture():
    path = RUNTIME / 'desktop.status.json'
    assert not path.is_symlink() and path.stat().st_uid == os.getuid()
    state = json.loads(path.read_text()); pid = state['pid']; window = state['pet']['native_window_id']
    reader = OwnChat((pid, window, process_identity(pid)))
    try:
        frame, meta = reader.capture(); frame.save(ROOT / 'tests/character_native_emoji.png')
        print(json.dumps({'captured': True, 'file': 'tests/character_native_emoji.png', **meta,
                         'scope': 'Exact owned Astra window only, currently containing a synthetic emoji test. No clipboard, screen, other window or control call.'}))
    finally: reader.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument('--run', action='store_true')
    if parser.parse_args().run: capture()
    else: print('Read-only plan; --run captures the exact owned Astra chat for visual emoji checking. Chat contents can be visible; this task uses synthetic text only.')
