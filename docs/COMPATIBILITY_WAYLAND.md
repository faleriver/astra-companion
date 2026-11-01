# GNOME Wayland validation

Target: Ubuntu 26.04.1, GNOME Shell 50.1, Wayland, NVIDIA 595.99.02.

| Capability | Actual evidence / status |
|---|---|
| Native ordinary Electron window | Started on the target GNOME session; ready-to-show/react loaded diagnostics pass |
| Live2D rendering | Real WebGL draw/texture first-frame diagnostic; user explicitly confirmed seeing the animated character and Astra button |
| Keyboard text chat | User explicitly confirmed native text conversation works |
| Web frontend | Actual Chrome page rendered the character and connected to authenticated loopback backend |
| Microphone | Initial VAD-gated failure fixed with independent manual recording; user explicitly confirmed physical microphone recognition and reply |
| Speaker and lip sync | Initial playback failure fixed; user explicitly confirmed audible speech and mouth motion; native playing/ended and WAV lip readiness recorded |
| Work/rest frame scheduling | Target 15/30fps; actual mode propagation observed; steady transition-free target rates remain unverified (early samples were stale or mixed) |
| Global always-on-top / placement | Not implemented as a guarantee; Wayland compositor controls these capabilities |
| Transparency / click-through | Experimental compact presentation is opaque and clickable; response explicitly reports false for unsupported capabilities |
| GNOME extension | None installed; no desktop-session or global GNOME setting changed |

The experimental pet view remains inside a recoverable normal window. It does not
pretend to implement a transparent, fully click-through desktop overlay. A future
native Wayland/XWayland/extension investigation is optional and must not break the
ordinary window or disable Chromium sandbox protections.

Native visual confirmation came from the user, not an automated screenshot of
Electron. Browser screenshots are actual Chrome output. Audio model loopback
tests are not physical microphone or speaker verification; those were separately
confirmed by the user after fixes.
