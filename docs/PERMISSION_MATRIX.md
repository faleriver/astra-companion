# Runtime permissions

| Capability | Default | Authorization / enforcement |
|---|---|---|
| CPU/RAM/disk/GPU snapshot | Local read only | Bounded fixed fields; no environment or full command-line dumping |
| Project tree/read/search | Denied | Native directory selection grants a root ID; checked on every call; revoke immediately |
| Service status/logs | Denied | Explicit user-unit whitelist; fixed argv/time/output limits and redaction |
| App launch | Denied | Explicit desktop-ID whitelist, frozen executable/arguments and single parameter-bound confirmation |
| Tool-initiated task/reminder/memory changes | Pending | Trusted UI approval with native confirmation, expiry, single consumption and audit |
| Direct UI task editing | User operation | Narrow validated method with explicit UI controls |
| Long-term memory | Off | Enable, propose, preview and separately accept; edit/delete/export/disable available |
| Microphone | Off | Native per-recording consent, audio only; finish/cancel/disconnect/timeout releases tracks |
| Local voice output | Off initially | Visible user control; local TTS only |
| Cloud LLM/TTS/translation | Disabled | Backend provider/config guard; no API key required |
| Shell/sudo/code writes/database commands | No tool | Not registered; cannot be enabled through model output |
| Screen/camera capture | Disabled | No UI capture entry; Electron display/video permission denied |
| Login startup | Off | Templates only, explicitly opt in later |

Implementation authority for installing AC1 is not treated as granting the product
access to all private projects. Real project/app/service allowlists start empty.
See `CORE_API.md` for method schemas and `SECURITY_MODEL.md` for threat limits.
