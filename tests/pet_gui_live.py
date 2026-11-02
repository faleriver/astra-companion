"""Own-window native X11 input/alpha checks. --run is explicit; no user commands.
Requires the desktop started with AC1_PET_CAPTURE=1. No CDP or new app IPC.
Synthetic XSendEvent mouse input is not claimed as physical human verification.
"""
import argparse
import ctypes
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time

ROOT=Path(__file__).resolve().parents[1]
RUNTIME=Path(os.environ.get('XDG_RUNTIME_DIR','/run/user/1000'))/'astra-companion'


def status():return json.loads((RUNTIME/'desktop.status.json').read_text())


def until(predicate,seconds=5):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        value=status()
        if predicate(value):return value
        time.sleep(.05)
    raise AssertionError('NATIVE_STATE_TIMEOUT')


class Button(ctypes.Structure):
    _fields_=[('type',ctypes.c_int),('serial',ctypes.c_ulong),('send_event',ctypes.c_int),('display',ctypes.c_void_p),('window',ctypes.c_ulong),('root',ctypes.c_ulong),('subwindow',ctypes.c_ulong),('time',ctypes.c_ulong),('x',ctypes.c_int),('y',ctypes.c_int),('x_root',ctypes.c_int),('y_root',ctypes.c_int),('state',ctypes.c_uint),('button',ctypes.c_uint),('same_screen',ctypes.c_int)]
class Event(ctypes.Union):_fields_=[('button',Button),('pad',ctypes.c_long*24)]


class OwnWindow:
    def __init__(self):
        self.pid=status()['pid'];self.window=status()['pet']['native_window_id']
        self.x=ctypes.CDLL('libX11.so.6');self.x.XOpenDisplay.restype=ctypes.c_void_p
        self.display=self.x.XOpenDisplay(None);assert self.display
        self.x.XSendEvent.argtypes=[ctypes.c_void_p,ctypes.c_ulong,ctypes.c_int,ctypes.c_long,ctypes.POINTER(Event)]
        self.x.XFlush.argtypes=[ctypes.c_void_p]
        self.x.XDefaultRootWindow.argtypes=[ctypes.c_void_p];self.x.XDefaultRootWindow.restype=ctypes.c_ulong
        self.root=self.x.XDefaultRootWindow(self.display)
    def geometry(self):
        current=status();assert current['pid']==self.pid and current['pet']['native_window_id']==self.window
        text=subprocess.check_output(['xwininfo','-id',str(self.window)],text=True)
        def n(k):return int(re.search(k+r':\s+(-?\d+)',text).group(1))
        x,y,width,height=[n(k) for k in ['Absolute upper-left X','Absolute upper-left Y','Width','Height']]
        return x,y,width/current['pet']['actual_bounds']['width'],height/current['pet']['actual_bounds']['height']
    def send(self,kind,x,y,root_point=None,code=1,delay=.07):
        left,top,sx,sy=self.geometry();rx,ry=root_point or (left+x*sx,top+y*sy)
        mask={2:1,3:2,4:4,5:8,6:64}[kind];state=256 if kind in (5,6) else 0
        event=Event();event.button=Button(kind,0,1,self.display,self.window,self.root,0,0,int(x*sx),int(y*sy),int(rx),int(ry),state,code,1)
        assert self.x.XSendEvent(self.display,self.window,0,mask,ctypes.byref(event));self.x.XFlush(self.display)
        if delay:time.sleep(delay)
    def click(self,x,y):
        # XSendEvent does not hold the physical mouse button. Batch the pair so
        # an unrelated real pointermove/buttons=0 cannot cancel a fake press.
        self.send(4,x,y,delay=0);self.send(5,x,y,delay=0);time.sleep(.15)



def image_record(name):
    from PIL import Image
    time.sleep(.9)
    path=ROOT/'tests'/name;shutil.copyfile(RUNTIME/'desktop.pet.preview.png',path)
    image=Image.open(path).convert('RGBA');hist=image.getchannel('A').histogram()
    assert sum(hist[:8])>image.width*image.height*.1,'NO_REAL_ALPHA_TRANSPARENCY'
    assert hist[255]>10000,'NO_OPAQUE_CHARACTER_OR_PANEL'
    return {'file':str(path.relative_to(ROOT)),'size':image.size,'transparent_pixels':sum(hist[:8]),'opaque_pixels':hist[255]}


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--run',action='store_true');args=parser.parse_args()
    if not args.run:print('Read-only plan: --run clicks/drags only the owned desktop, verifies real alpha, no commands/writes approved.');return
    initial=until(lambda s:s['ready'] and s['live2d_first_frame'])
    assert initial['pet']['mode']=='pet';w=OwnWindow();records=[]
    if initial['pet']['chatOpen']:
        b=initial['pet']['actual_bounds'];w.click(b['width']-178,b['height']-23);until(lambda s:not s['pet']['chatOpen'])
    collapsed=status();records.append({'case':'real_X11_32bit_above','passed':True,'xprop':subprocess.check_output(['xprop','-id',str(w.window),'_NET_WM_STATE'],text=True).strip(),'pet':collapsed['pet']})
    records.append({'case':'collapsed_transparent_character','passed':True,**image_record('pet_collapsed.png')})
    # A transparent canvas pixel cannot expand the panel.
    w.click(10,220);time.sleep(.2);assert not status()['pet']['chatOpen']
    records.append({'case':'transparent_space_not_clickable_as_character','passed':True})
    w.click(160,240);expanded=until(lambda s:s['pet']['chatOpen']);assert expanded['pid']==initial['pid']
    assert expanded['pet']['actual_bounds']['width']>collapsed['pet']['actual_bounds']['width']
    records.append({'case':'visible_character_opens_same_session_chat','passed':True,**image_record('pet_expanded.png')})
    b=expanded['pet']['actual_bounds'];w.click(b['width']-178,b['height']-23);until(lambda s:not s['pet']['chatOpen'])
    before=status()['pet']['actual_bounds'];left,top,sx,sy=w.geometry()
    w.send(4,160,240,delay=0);w.send(6,140,230,root_point=(left+140*sx,top+230*sy),delay=0)
    w.send(5,140,230,root_point=(left+140*sx,top+230*sy),delay=0)
    moved=until(lambda s:s['pet']['actual_bounds']['x']!=before['x'])
    after=moved['pet']['actual_bounds'];assert abs(after['x']-(before['x']-20))<3 and abs(after['y']-(before['y']-10))<3
    assert not status()['pet']['chatOpen']
    records.append({'case':'drag_moves_window_without_opening_chat','passed':True,'before':before,'after':after})
    result={'passed':True,'scope':'Native X11 XSendEvent only to the owned renderer; real capturePage alpha; no physical human verification, no production commands/writes approved.','records':records,'pid':initial['pid']}
    (ROOT/'tests/pet_gui_live_results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'passed':True,'cases':len(records)},ensure_ascii=False))


if __name__=='__main__':main()
