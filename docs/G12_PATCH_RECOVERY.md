# G12 patch recovery verification

Verified on 2026-11-01 against clean, committed backend and desktop trees.
`python3 scripts/export-patches.py` completed and refreshed both binary-capable
patches plus `docs/upstream-lock.json`. No repository source was committed or
modified by this verification, and no installation, service restart or model
request was performed.

| Source | Exact upstream v1.2.1 base | Exported local HEAD |
| --- | --- | --- |
| backend | `3afa41014b4548a0842e9ee2f576f4b164b48886` | `7fc94fade0f90df5145b5cfe2d88f07f69ec8dc7` |
| desktop | `7a2e214c3f266c294541127520dab7fce46787e7` | `a63c749286a3640781397522704faf3ceb3888bd` |

| Patch | Bytes | SHA-256 |
| --- | ---: | --- |
| `patches/backend.patch` | 1152315 | `3ea8c2cd8c99669ae23ab91d5010fa2492251946c58661172d839216de3c1086` |
| `patches/desktop.patch` | 1033225 | `4d55218e0dc46b4a169bb02e41ac10da5495de2a3ad07ee257c7f2106bac0074` |

## Clean baseline checks

For each repository, `git archive --format=tar <exact-base-commit>` produced a
temporary archive. Its contents were extracted into a fresh temporary directory,
then the corresponding exported patch passed `git apply --check` against those
unmodified upstream files. Both checks exited 0. Temporary baseline directories
were removed after checking; the installed trees were never reset or patched.

The backend archive SHA-256 was
`87b3fc8c2203376c7a6197ad4b748392050f9b1bacb548eec5557cc695b28d9b`;
the desktop archive SHA-256 was
`faf72ac056d043fe2a6260caaf5057fb74653b920239cdb97c393a2586ae19bf`.

## Existing applied-patch recognition

Both current trees independently passed
`git apply --reverse --check <exported-patch>`. The actual existing recovery
script was then run without modification:

```text
$ python3 scripts/prepare-sources.py
backend: AC1 patch already present
desktop: AC1 patch already present
```

The command exited 0, selected the reverse-check branch for each repository,
and performed no clone or patch application. Each repository remained clean at
the exact local HEAD listed above after the script completed. Machine-readable
local evidence is `.runtime/g12/patch-recovery.json`.

## Scope

These checks verify clean-baseline applicability and safe recognition of this
already-applied patch set. They are not a fresh network clone, dependency install,
model download, installer test or full application recovery run. `git archive`
does not populate submodules; the backend's upstream frontend submodule remains
separately recorded in `docs/upstream-lock.json` at
`06a659b114fff788cf0daaa86e484576db4975bf`. Deployment serves the separately
rebuilt `apps/desktop/dist/web`, as documented in `G12_DESKTOP.md`.

The project root owner will commit the refreshed patches, lock and this report
together with the other G12 root changes.
