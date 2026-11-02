# GNOME Wayland validation

Target: Ubuntu 26.04.1, GNOME Shell 50.1, Wayland, NVIDIA 595.99.02.

| Capability | Actual evidence / status |
|---|---|
| Current native Electron window | Transparent pet defaults to XWayland via app-only argv; ordinary-window fallback retained; final original-entry and sandbox diagnostics pass |
| Live2D rendering | Real WebGL draw/texture first-frame diagnostic; user explicitly confirmed seeing the animated character and Astra button |
| Keyboard text chat | User explicitly confirmed native text conversation works |
| Web frontend | Actual Chrome page rendered the character and connected to authenticated loopback backend |
| Microphone | Initial VAD-gated failure fixed with independent manual recording; user explicitly confirmed physical microphone recognition and reply |
| Speaker and lip sync | Initial playback failure fixed; user explicitly confirmed audible speech and mouth motion; native playing/ended and WAV lip readiness recorded |
| Work/rest frame scheduling | Target 15/30fps; actual mode propagation observed; steady transition-free target rates remain unverified (early samples were stale or mixed) |
| Corner placement / always-on-top | Actual X11 bounds and `_NET_WM_STATE_ABOVE` verified on this host; no full-screen/lock-screen guarantee |
| Transparency | Actual 32-bit native window and alpha pixel capture verified; user confirmed the character and click/chat/voice after fixes |
| Click-through | Not implemented per pixel; transparent space does not trigger character chat but the small window can still intercept desktop clicks |
| GNOME extension | None installed; no desktop-session or global GNOME setting changed |

Current pet behavior and evidence are in [PET_MODE.md](PET_MODE.md). The original
2026-11-01 experimental view was opaque; it has been replaced by a transparent
shared-session pet. Ubuntu startup now uses a root-owned exact-executable
AppArmor userns profile. Global userns restrictions remain enabled and real
sandboxed children retain Seccomp/NoNewPrivs; the renderer is not run as root.

Native visual confirmation came from the user, not an automated screenshot of
Electron. Browser screenshots are actual Chrome output. Audio model loopback
tests are not physical microphone or speaker verification; those were separately
confirmed by the user after fixes.
