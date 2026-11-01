# AC1 trust and data boundaries

- Model output, code, README text, tool results and HTML are untrusted data.
- The renderer has Node integration off, isolation and sandbox on, narrow preload
  methods, text-only chat rendering, and no screen/camera capture interface.
- Core listens over a user-owned Unix socket. Separate UI and tools credentials
  enforce method ACLs; neither token enters model context or renderer state.
- Only trusted desktop main can grant project directories or resolve approvals.
  Model-initiated changes have parameter-bound, single-use approvals, expiry and
  native confirmation. Direct UI CRUD is an explicit user action.
- Project reads require a granted root ID, bounded relative paths and safe dirfd
  traversal. Sensitive names, symlinks, hardlinks, nonregular/binary/oversize files
  and changed root identity are denied. Initial project/service/app grants are empty.
- There is no arbitrary shell, sudo, code-write, package-install or keyboard tool.
  Allowed service queries have fixed argv; app launch binds the approved desktop
  mapping and arguments. This is not a generic autonomous computer controller.
- Backend HTTP/WS is loopback-only with bearer authentication or an explicit
  one-time browser bootstrap, strict Origin/Host checks and bounded request bodies.
- LLM, ASR and TTS inference are local. Cloud providers, translation and upstream
  proxy mode are disabled by code. Model downloads contact official external hosts.
- Full conversations are session-memory only by default. Accepted memories are
  previewed and explicitly consented, revocable, bounded and exportable. Voice
  input is manual; audio responses use transient in-memory data, not a recording
  archive. Runtime logs omit conversation content and redact credentials.
- No private code root is implied by the implementation authorization. Testing
  uses synthetic repositories and temporary data. No login autostart is enabled.

The boundary protects against model instructions and component misuse. It is not
an OS sandbox against arbitrary malicious programs already running as the same
Unix user. Local file modes do not provide encryption or forensic secure erasure.
Finite security tests verify the stated cases; they do not prove universal safety.

Model calls are single-concurrency. Reminder delivery is at-most-once: missed or
uncertain deliveries are shown in the UI and never silently replayed. Unknown
side-effect outcomes after a crash require review rather than automatic retry.
