# Q9 retained-engineering patch recovery check

Verified 2026-11-01 after Q9's failed technical acceptance. These refreshed patches
describe the **currently retained engineering source**, including the independent
no-tool-call/false-completion reminder safety fix preserved for Gemma. They do not
mean the Q9 candidate passed or remains the selected model. The earlier G12 patch
set remains traceable through repository history and the protected checkpoints;
`G12_PATCH_RECOVERY.md` describes that historical check, not the current backend
patch hash.

Both isolated source repositories were clean before export:

| Source | Exact upstream v1.2.1 base | Retained local HEAD |
| --- | --- | --- |
| backend | `3afa41014b4548a0842e9ee2f576f4b164b48886` | `29ca05683e020417b0ccf0dee8a603cda99696b3` |
| desktop | `7a2e214c3f266c294541127520dab7fce46787e7` | `a63c749286a3640781397522704faf3ceb3888bd` |

`python3 scripts/export-patches.py` exited 0 and refreshed
`patches/backend.patch`, `patches/desktop.patch` and `docs/upstream-lock.json`.

| Current patch | Bytes | SHA-256 |
| --- | ---: | --- |
| `backend.patch` | 1153598 | `f7940e506db280c79de71b1c8888d7e12c45213def48186d8fb79cc8c6b7652e` |
| `desktop.patch` | 1033225 | `4d55218e0dc46b4a169bb02e41ac10da5495de2a3ad07ee257c7f2106bac0074` |

## Exact clean-source applicability

Each repository's exact upstream base commit was exported with `git archive
--format=tar` into its own temporary directory, then extracted into a fresh tree.
`git apply --check <current-patch>` passed against each unmodified archive tree
(both exit 0). The installed repositories were never reset or patched. Temporary
source/archive directories were deleted after checking.

The backend base archive SHA-256 was
`87b3fc8c2203376c7a6197ad4b748392050f9b1bacb548eec5557cc695b28d9b`;
the desktop base archive SHA-256 was
`faf72ac056d043fe2a6260caaf5057fb74653b920239cdb97c393a2586ae19bf`.

## Already-applied recognition

Both installed source trees passed `git apply --reverse --check` for their current
exported patch before running the existing recovery script. The unmodified actual
script then exited 0:

```text
$ python3 scripts/prepare-sources.py
backend: AC1 patch already present
desktop: AC1 patch already present
```

It selected the reverse-check path for each repository, performed no clone or
patch application, and left both repositories clean at the exact HEADs above.
Machine-readable evidence: `.runtime/q9/patch-recovery.json`.

## Scope and ownership

This verifies clean-baseline applicability and current-tree patch recognition.
It is not a new network clone/dependency install, full application recovery,
candidate inference, service restart or physical-device test. Git archives do not
populate submodules; backend's unchanged frontend submodule remains recorded at
`06a659b114fff788cf0daaa86e484576db4975bf` in the lock manifest. Runtime Web continues
to use the reviewed `apps/desktop/dist/web` build rather than that old submodule.

No model request, service operation or source commit was performed for this
verification. The root owner will commit these refreshed root patches, lock and
this report with the final Q9 result/restoration documentation.
