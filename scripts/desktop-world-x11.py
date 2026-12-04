#!/usr/bin/env python3
"""Read-only, single-shot EWMH window geometry. Never captures window contents."""
import ctypes as C
import ctypes.util
import json
import os
import sys


def emit(value):
    print(json.dumps(value, separators=(",", ":")))


def main():
    wayland = os.environ.get("XDG_SESSION_TYPE") == "wayland" or bool(os.environ.get("WAYLAND_DISPLAY"))
    base = {"available": False, "backend": "xwayland" if wayland else "x11",
            "coverage": "xwayland-only" if wayland else "all-x11", "windows": []}
    if not os.environ.get("DISPLAY"):
        emit({**base, "coverage": "none", "reason": "WAYLAND_WINDOW_GEOMETRY_UNAVAILABLE" if wayland else "X11_DISPLAY_UNAVAILABLE"})
        return
    library = ctypes.util.find_library("X11")
    if not library:
        emit({**base, "coverage": "none", "reason": "LIBX11_UNAVAILABLE"})
        return
    x = C.CDLL(library)
    display_type, window_type, atom_type = C.c_void_p, C.c_ulong, C.c_ulong
    class Attributes(C.Structure):
        _fields_ = [(name, C.c_int) for name in ("x", "y", "width", "height", "border_width", "depth")] + [
            ("visual", C.c_void_p), ("root", window_type), ("class_", C.c_int),
            ("bit_gravity", C.c_int), ("win_gravity", C.c_int), ("backing_store", C.c_int),
            ("backing_planes", C.c_ulong), ("backing_pixel", C.c_ulong), ("save_under", C.c_int),
            ("colormap", C.c_ulong), ("map_installed", C.c_int), ("map_state", C.c_int),
            ("all_event_masks", C.c_long), ("your_event_mask", C.c_long),
            ("do_not_propagate_mask", C.c_long), ("override_redirect", C.c_int), ("screen", C.c_void_p)]
    x.XOpenDisplay.argtypes, x.XOpenDisplay.restype = [C.c_char_p], display_type
    x.XDefaultRootWindow.argtypes, x.XDefaultRootWindow.restype = [display_type], window_type
    x.XInternAtom.argtypes, x.XInternAtom.restype = [display_type, C.c_char_p, C.c_int], atom_type
    x.XGetWindowAttributes.argtypes, x.XGetWindowAttributes.restype = [display_type, window_type, C.POINTER(Attributes)], C.c_int
    x.XTranslateCoordinates.argtypes = [display_type, window_type, window_type, C.c_int, C.c_int, C.POINTER(C.c_int), C.POINTER(C.c_int), C.POINTER(window_type)]
    x.XTranslateCoordinates.restype = C.c_int
    x.XGetWindowProperty.argtypes = [display_type, window_type, atom_type, C.c_long, C.c_long, C.c_int, atom_type,
        C.POINTER(atom_type), C.POINTER(C.c_int), C.POINTER(C.c_ulong), C.POINTER(C.c_ulong), C.POINTER(C.POINTER(C.c_ubyte))]
    x.XGetWindowProperty.restype = C.c_int
    x.XFree.argtypes, x.XFree.restype = [C.c_void_p], C.c_int
    x.XCloseDisplay.argtypes, x.XCloseDisplay.restype = [display_type], C.c_int
    error_type = C.CFUNCTYPE(C.c_int, display_type, C.c_void_p)
    # A window may close between the EWMH list and its attributes; do not let
    # libX11's default handler terminate the process on that expected race.
    error_handler = error_type(lambda _display, _event: 0)
    x.XSetErrorHandler.argtypes, x.XSetErrorHandler.restype = [error_type], C.c_void_p
    x.XSetErrorHandler(error_handler)
    display = x.XOpenDisplay(None)
    if not display:
        emit({**base, "coverage": "none", "reason": "X11_CONNECTION_UNAVAILABLE"})
        return
    try:
        root = x.XDefaultRootWindow(display)
        atoms = {}
        def atom(name):
            if name not in atoms:
                atoms[name] = x.XInternAtom(display, name.encode("ascii"), 1)
            return atoms[name]
        def prop(window, name, limit=64):
            token = atom(name)
            if not token:
                return []
            actual, fmt, count, after = atom_type(), C.c_int(), C.c_ulong(), C.c_ulong()
            data = C.POINTER(C.c_ubyte)()
            status = x.XGetWindowProperty(display, window, token, 0, limit, 0, 0,
                C.byref(actual), C.byref(fmt), C.byref(count), C.byref(after), C.byref(data))
            try:
                if status or fmt.value != 32 or not data:
                    return []
                # Xlib expands wire-format 32-bit values into native unsigned long.
                values = C.cast(data, C.POINTER(C.c_ulong))
                return [int(values[i]) & 0xffffffff for i in range(min(count.value, limit))]
            finally:
                if data:
                    x.XFree(data)
        clients = prop(root, "_NET_CLIENT_LIST_STACKING", 512)
        if not clients and not atom("_NET_CLIENT_LIST_STACKING"):
            emit({**base, "coverage": "none", "reason": "EWMH_STACKING_UNAVAILABLE"})
            return
        current = prop(root, "_NET_CURRENT_DESKTOP", 1)
        hidden, fullscreen = atom("_NET_WM_STATE_HIDDEN"), atom("_NET_WM_STATE_FULLSCREEN")
        kinds = {atom("_NET_WM_WINDOW_TYPE_" + kind.upper()): kind for kind in ("normal", "dialog", "dock", "desktop")}
        windows = []
        for stack, window in enumerate(clients):
            attributes = Attributes()
            if not x.XGetWindowAttributes(display, window, C.byref(attributes)) or attributes.width <= 0 or attributes.height <= 0:
                continue
            px, py, child = C.c_int(), C.c_int(), window_type()
            if not x.XTranslateCoordinates(display, window, root, 0, 0, C.byref(px), C.byref(py), C.byref(child)):
                continue
            state = prop(window, "_NET_WM_STATE")
            types = prop(window, "_NET_WM_WINDOW_TYPE")
            extents = prop(window, "_NET_FRAME_EXTENTS", 4)
            left, right, top, bottom = extents if len(extents) == 4 and max(extents) <= 512 else (0, 0, 0, 0)
            desktop = prop(window, "_NET_WM_DESKTOP", 1)
            windows.append({"id": str(window), "x": px.value - left, "y": py.value - top,
                "width": attributes.width + left + right, "height": attributes.height + top + bottom,
                "stack": stack, "mapped": attributes.map_state == 2, "minimized": hidden in state,
                "fullscreen": fullscreen in state,
                "onCurrentDesktop": not current or not desktop or desktop[0] in (current[0], 0xffffffff),
                "kind": next((kinds[t] for t in types if t in kinds), "normal" if not types else "other")})
        emit({**base, "available": True, "windows": windows,
              **({"reason": "NATIVE_WAYLAND_WINDOWS_NOT_EXPOSED"} if wayland else {})})
    finally:
        x.XCloseDisplay(display)


if __name__ == "__main__":
    if "--help" in sys.argv:
        print("Read-only EWMH geometry/stacking JSON; DISPLAY is required. Native Wayland windows are not exposed.")
    else:
        try:
            main()
        except Exception:
            emit({"available": False, "backend": "unsupported", "coverage": "none", "reason": "X11_PROBE_ERROR", "windows": []})
