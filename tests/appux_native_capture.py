"""Opt-in screenshots of the exact owned Astra window for product UI checks."""
import argparse
import json
import os
import re
import subprocess
from pathlib import Path
from polish_native_capture import OwnedX11, process_identity, ROOT, RUNTIME


class OwnApp(OwnedX11):
    def verify_window(self):
        path=RUNTIME/'desktop.status.json'
        assert not path.is_symlink() and path.stat().st_uid==os.getuid()
        state=json.loads(path.read_text());pid=state['pid'];window=state['pet']['native_window_id']
        assert (pid,window,process_identity(pid))==self.identity
        assert state['ready'] and not state['closed']
        value=subprocess.check_output(['xprop','-id',str(window),'_NET_WM_PID'],text=True)
        assert re.search(r'=\s*'+str(pid)+r'\s*$',value)
        self.x.XSync(self.display,0);assert not self.errors


def capture(name):
    assert re.fullmatch(r'appux_[A-Za-z0-9_-]+\.png',name)
    state=json.loads((RUNTIME/'desktop.status.json').read_text());pid=state['pid'];window=state['pet']['native_window_id']
    reader=OwnApp((pid,window,process_identity(pid)))
    try:
        image,meta=reader.capture();image.save(ROOT/'tests'/name)
        return {'file':'tests/'+name,**meta,'mode':state['pet']['mode'],'chat_open':state['pet']['chatOpen']}
    finally:reader.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--run',action='store_true');parser.add_argument('--output',default='appux_workspace.png');args=parser.parse_args()
    if args.run:print(json.dumps(capture(args.output)))
    else:print('Read-only plan; --run reads pixels only from the exact owned Astra window. This task uses synthetic chat data.')
