"""Opt-in capture of the owned, collapsed Astra X11 window only.

Uses XGetImage on the exact native window from desktop.status.json. It never
captures the root window, other applications, audio, or screen contents. Pixel
changes alone do not establish that every listening/thinking/speaking state works.
"""
from __future__ import annotations

import argparse
import ctypes
import ctypes.util
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import time


ROOT = Path(__file__).resolve().parents[1]
RUNTIME = Path(os.environ.get('XDG_RUNTIME_DIR', f'/run/user/{os.getuid()}')) / 'astra-companion'


class ImageHeader(ctypes.Structure):
    # Stable XImage prefix. No function-table members are read or invoked.
    _fields_ = [
        ('width', ctypes.c_int), ('height', ctypes.c_int),
        ('xoffset', ctypes.c_int), ('format', ctypes.c_int),
        ('data', ctypes.c_void_p), ('byte_order', ctypes.c_int),
        ('bitmap_unit', ctypes.c_int), ('bitmap_bit_order', ctypes.c_int),
        ('bitmap_pad', ctypes.c_int), ('depth', ctypes.c_int),
        ('bytes_per_line', ctypes.c_int), ('bits_per_pixel', ctypes.c_int),
        ('red_mask', ctypes.c_ulong), ('green_mask', ctypes.c_ulong),
        ('blue_mask', ctypes.c_ulong),
    ]


def process_identity(pid):
    process = Path('/proc') / str(pid)
    assert process.stat().st_uid == os.getuid(), 'DESKTOP_PID_NOT_OWNED'
    expected = (ROOT / 'apps/desktop/node_modules/electron/dist/electron').resolve()
    assert (process / 'exe').resolve() == expected, 'UNEXPECTED_DESKTOP_EXECUTABLE'
    # Linux stat's comm may contain spaces/parentheses; fields after the last ).
    return (process / 'stat').read_text().rsplit(')', 1)[1].split()[19]


def owned_state(expected=None):
    path = RUNTIME / 'desktop.status.json'
    assert path.stat().st_uid == os.getuid() and not path.is_symlink(), 'UNOWNED_STATUS_FILE'
    state = json.loads(path.read_text())
    pid = state.get('pid'); pet = state.get('pet', {}); window = pet.get('native_window_id')
    assert type(pid) is int and pid > 0, 'INVALID_DESKTOP_PID'
    assert type(window) is int and window > 0, 'INVALID_NATIVE_WINDOW'
    assert state.get('ready') and state.get('live2d_first_frame'), 'DESKTOP_NOT_READY'
    assert not state.get('closed'), 'DESKTOP_CLOSED'
    # Avoid recording chat/history or settings: only the collapsed character.
    assert pet.get('mode') == 'pet' and pet.get('chatOpen') is False, 'COLLAPSED_PET_REQUIRED'
    assert pet.get('requested_window_backend') == 'x11', 'X11_WINDOW_REQUIRED'
    identity = (pid, window, process_identity(pid))
    if expected is not None:
        assert identity == expected, 'DESKTOP_IDENTITY_CHANGED'
    return state, identity


class OwnedX11:
    def __init__(self, identity):
        library = ctypes.util.find_library('X11')
        if not library:
            raise RuntimeError('LIBX11_UNAVAILABLE')
        self.x = ctypes.CDLL(library); self.identity = identity
        self.x.XOpenDisplay.argtypes = [ctypes.c_char_p]
        self.x.XOpenDisplay.restype = ctypes.c_void_p
        self.x.XCloseDisplay.argtypes = [ctypes.c_void_p]
        self.x.XDefaultRootWindow.argtypes = [ctypes.c_void_p]
        self.x.XDefaultRootWindow.restype = ctypes.c_ulong
        self.x.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
        self.x.XInternAtom.restype = ctypes.c_ulong
        self.x.XGetWindowProperty.argtypes = [
            ctypes.c_void_p, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_long,
            ctypes.c_long, ctypes.c_int, ctypes.c_ulong,
            ctypes.POINTER(ctypes.c_ulong), ctypes.POINTER(ctypes.c_int),
            ctypes.POINTER(ctypes.c_ulong), ctypes.POINTER(ctypes.c_ulong),
            ctypes.POINTER(ctypes.POINTER(ctypes.c_ubyte)),
        ]
        self.x.XFree.argtypes = [ctypes.c_void_p]
        self.x.XGetGeometry.argtypes = [
            ctypes.c_void_p, ctypes.c_ulong, ctypes.POINTER(ctypes.c_ulong),
            ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_int),
            ctypes.POINTER(ctypes.c_uint), ctypes.POINTER(ctypes.c_uint),
            ctypes.POINTER(ctypes.c_uint), ctypes.POINTER(ctypes.c_uint),
        ]
        self.x.XGetImage.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int,
            ctypes.c_int, ctypes.c_uint, ctypes.c_uint, ctypes.c_ulong, ctypes.c_int]
        self.x.XGetImage.restype = ctypes.c_void_p
        self.x.XDestroyImage.argtypes = [ctypes.c_void_p]
        self.x.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
        self.errors = []
        self.error_handler_type = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)
        self.error_handler = self.error_handler_type(lambda _display, _error: self.errors.append('X11_READ_FAILED') or 0)
        self.x.XSetErrorHandler.argtypes = [self.error_handler_type]
        self.x.XSetErrorHandler(self.error_handler)
        self.display = self.x.XOpenDisplay(None)
        if not self.display:
            raise RuntimeError('X11_DISPLAY_UNAVAILABLE')
        assert identity[1] != self.x.XDefaultRootWindow(self.display), 'ROOT_WINDOW_FORBIDDEN'

    def verify_window(self):
        owned_state(self.identity)
        atom = self.x.XInternAtom(self.display, b'_NET_WM_PID', 1)
        assert atom, 'WINDOW_PID_PROPERTY_MISSING'
        actual_type = ctypes.c_ulong(); actual_format = ctypes.c_int()
        items = ctypes.c_ulong(); remaining = ctypes.c_ulong()
        data = ctypes.POINTER(ctypes.c_ubyte)()
        code = self.x.XGetWindowProperty(self.display, self.identity[1], atom, 0, 1, 0,
            6, ctypes.byref(actual_type), ctypes.byref(actual_format), ctypes.byref(items),
            ctypes.byref(remaining), ctypes.byref(data))  # XA_CARDINAL = 6.
        try:
            assert code == 0 and actual_type.value == 6 and actual_format.value == 32
            assert items.value == 1 and data, 'INVALID_WINDOW_PID_PROPERTY'
            pid = ctypes.cast(data, ctypes.POINTER(ctypes.c_ulong))[0]
            assert pid == self.identity[0], 'NATIVE_WINDOW_PID_MISMATCH'
        finally:
            if data: self.x.XFree(data)
        self.x.XSync(self.display, 0)
        assert not self.errors, 'X11_READ_FAILED'

    def capture(self):
        from PIL import Image
        self.verify_window()
        root = ctypes.c_ulong(); x = ctypes.c_int(); y = ctypes.c_int()
        width = ctypes.c_uint(); height = ctypes.c_uint(); border = ctypes.c_uint(); depth = ctypes.c_uint()
        assert self.x.XGetGeometry(self.display, self.identity[1], ctypes.byref(root),
            ctypes.byref(x), ctypes.byref(y), ctypes.byref(width), ctypes.byref(height),
            ctypes.byref(border), ctypes.byref(depth)), 'WINDOW_GEOMETRY_UNAVAILABLE'
        assert 0 < width.value <= 4096 and 0 < height.value <= 4096, 'INVALID_WINDOW_SIZE'
        # drawable is always the owned window, never geometry.root/the screen.
        pointer = self.x.XGetImage(self.display, self.identity[1], 0, 0,
            width.value, height.value, ctypes.c_ulong(-1).value, 2)  # ZPixmap = 2.
        assert pointer, 'OWNED_WINDOW_IMAGE_UNAVAILABLE'
        try:
            header = ctypes.cast(pointer, ctypes.POINTER(ImageHeader)).contents
            assert header.width == width.value and header.height == height.value, 'IMAGE_SIZE_CHANGED'
            assert header.bits_per_pixel == 32 and header.depth in (24, 32), 'UNSUPPORTED_XIMAGE_FORMAT'
            assert (header.red_mask, header.green_mask, header.blue_mask) == (0xff0000, 0xff00, 0xff), 'UNSUPPORTED_COLOR_MASKS'
            assert header.bytes_per_line >= header.width * 4 and header.data, 'INVALID_IMAGE_BUFFER'
            raw = ctypes.string_at(header.data, header.bytes_per_line * header.height)
            assert header.byte_order in (0, 1), 'UNSUPPORTED_BYTE_ORDER'
            if header.depth == 32:
                decoder = 'BGRA' if header.byte_order == 0 else 'ARGB'
            else:
                decoder = 'BGRX' if header.byte_order == 0 else 'XRGB'
            image = Image.frombytes('RGBA' if header.depth == 32 else 'RGB',
                (header.width, header.height), raw, 'raw', decoder, header.bytes_per_line, 1).convert('RGBA')
            info = {'size': list(image.size), 'depth': header.depth,
                'alpha_from_ximage': header.depth == 32, 'bits_per_pixel': header.bits_per_pixel}
        finally:
            self.x.XDestroyImage(pointer)
        self.verify_window()
        return image, info

    def close(self):
        if self.display:
            self.x.XCloseDisplay(self.display); self.display = None


def difference(previous, current, roi):
    from PIL import ImageChops
    previous = previous.crop(roi); current = current.crop(roi)
    channels = [ImageChops.difference(previous.getchannel(c), current.getchannel(c)) for c in 'RGBA']
    maximum = channels[0]
    for channel in channels[1:]: maximum = ImageChops.lighter(maximum, channel)
    mask = maximum.point(lambda value: 255 if value >= 8 else 0)
    changed = mask.histogram()[255]; total = maximum.width * maximum.height
    histogram = maximum.histogram()
    return {'roi_pixels': total, 'changed_pixels_threshold_8': changed,
        'changed_fraction': round(changed / total, 6),
        'mean_max_channel_delta': round(sum(i * n for i, n in enumerate(histogram)) / total, 4),
        'changed_bbox_in_roi': mask.getbbox()}


def run():
    state, identity = owned_state(); x11 = OwnedX11(identity)
    frames = []; records = []; times = []; baseline_size = None
    try:
        for index in range(3):
            if index: time.sleep(.7)
            image, metadata = x11.capture()
            if baseline_size is None: baseline_size = image.size
            assert image.size == baseline_size, 'WINDOW_RESIZED_DURING_CAPTURE'
            times.append(time.monotonic())
            path = ROOT / 'tests' / f'polish_character_frame_{index + 1}.png'
            image.save(path); frames.append(image)
            records.append({'file': str(path.relative_to(ROOT)), **metadata})
        width, height = baseline_size
        # Includes face/torso while excluding toolbar and most transparent edges.
        roi = (int(width * .15), int(height * .14), int(width * .85), int(height * .89))
        changes = [difference(frames[i - 1], frames[i], roi) for i in range(1, len(frames))]
        result = {'capture_passed': True, 'timestamp_utc': datetime.now(timezone.utc).isoformat(),
            'scope': 'XGetImage only on the exact owned collapsed Astra X11 window; no root/screen/other windows/audio/input/permission changes.',
            'pid': identity[0], 'native_window_id': identity[1], 'frames': records,
            'frame_intervals_seconds': [round(times[i] - times[i - 1], 3) for i in range(1, len(times))],
            'character_roi': list(roi), 'changes': changes,
            'motion_observed': any(row['changed_pixels_threshold_8'] > 100 for row in changes),
            'frame_stats_at_start': state.get('frame_stats'),
            'limitations': 'Pixel change is evidence of rendered movement only. It does not prove every animation state, physical visibility, microphone, voice, lip sync, or gesture correctness. Reduced motion may intentionally have little change.'}
        (ROOT / 'tests/polish_native_capture_results.json').write_text(json.dumps(result, indent=2) + '\n')
        print(json.dumps(result, indent=2))
    finally:
        x11.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument('--run', action='store_true')
    if parser.parse_args().run: run()
    else: print('Read-only plan: --run captures three frames from the exact owned collapsed Astra X11 window, checks PID/window before and after, saves PNGs and ROI differences; never captures the screen or other windows, changes settings, or sends input.')
