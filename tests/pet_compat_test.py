"""Read-only/temporary-fixture checks; never sudo or load/remove a real profile."""
import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import stat
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('astra_desktop_compat_test', ROOT/'scripts/install-desktop-compat.py')
compat = importlib.util.module_from_spec(spec)
spec.loader.exec_module(compat)


class DesktopCompat(unittest.TestCase):
    def test_exact_executable_attachment_and_profile_syntax_not_globs(self):
        body = compat.profile_bytes().decode()
        self.assertIn('abi <abi/5.0>,', body)
        self.assertIn(f'profile astra-companion-electron "{ROOT}/apps/desktop/node_modules/electron/dist/electron" flags=(unconfined)', body)
        self.assertIn('  userns,\n  @{exec_path} mr,', body)
        self.assertEqual(body.count('profile astra-companion-electron'), 1)
        for suffix in ['electron*', 'electron?', 'electron[ab]', 'electron{a,b}', 'electron"', 'electron\n']:
            with self.subTest(suffix=suffix), patch.object(compat, 'EXECUTABLE', Path('/tmp')/suffix):
                with self.assertRaisesRegex(ValueError, 'UNSUPPORTED_EXECUTABLE_PATH'):
                    compat.profile_bytes()

    def test_existing_profile_requires_identical_content(self):
        raw = compat.profile_bytes(); digest = hashlib.sha256(raw).hexdigest()
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder)/'fixture.profile'; target.write_bytes(raw)
            metadata = SimpleNamespace(st_mode=stat.S_IFREG|0o644, st_uid=0)
            with patch.object(compat, 'TARGET', target), patch.object(compat.os, 'fstat', return_value=metadata):
                self.assertTrue(compat.inspect_target(digest))
                target.write_bytes(b'# Another administrator owns this profile\n')
                with self.assertRaisesRegex(ValueError, 'EXISTING_PROFILE_NOT_OURS'):
                    compat.inspect_target(digest)
            self.assertEqual(target.read_bytes(), b'# Another administrator owns this profile\n')

    def test_nonroot_writable_and_symlink_profiles_are_refused(self):
        raw = compat.profile_bytes(); digest = hashlib.sha256(raw).hexdigest()
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder)/'fixture.profile'; target.write_bytes(raw)
            with patch.object(compat, 'TARGET', target):
                for uid, mode in [(1000,0o644),(0,0o664),(0,0o646)]:
                    with self.subTest(uid=uid, mode=mode), patch.object(compat.os, 'fstat', return_value=SimpleNamespace(st_mode=stat.S_IFREG|mode,st_uid=uid)):
                        with self.assertRaisesRegex(ValueError, 'UNSAFE_EXISTING_PROFILE'):
                            compat.inspect_target(digest)
                target.unlink(); source = Path(folder)/'source'; source.write_bytes(raw); target.symlink_to(source)
                with self.assertRaises(OSError): compat.inspect_target(digest)
                self.assertEqual(source.read_bytes(), raw)

    def test_default_and_remove_dryruns_never_sudo_or_mutate(self):
        for options in [[], ['--remove']]:
            with self.subTest(options=options), patch('sys.argv',['install-desktop-compat.py',*options]), patch.object(compat,'validate_profile') as validate, patch.object(compat,'inspect_target',return_value=False), patch.object(compat.subprocess,'run') as run, contextlib.redirect_stdout(io.StringIO()) as output:
                compat.main()
                plan = json.loads(output.getvalue()); self.assertEqual(plan['mode'],'dry-run')
                self.assertFalse(plan['changes_sysctl']); self.assertFalse(plan['installs_setuid_binary'])
                self.assertFalse(plan['disables_electron_sandbox'])
                validate.assert_called_once_with(compat.profile_bytes()); run.assert_not_called()

    def test_remove_apply_foreign_content_fails_before_any_sudo(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder)/'fixture.profile'; target.write_text('foreign fixture\n')
            with patch('sys.argv',['install-desktop-compat.py','--remove','--apply']), patch.object(compat,'TARGET',target), patch.object(compat,'validate_profile'), patch.object(compat.os,'fstat',return_value=SimpleNamespace(st_mode=stat.S_IFREG|0o644,st_uid=0)), patch.object(compat.subprocess,'run') as run:
                with self.assertRaisesRegex(ValueError,'EXISTING_PROFILE_NOT_OURS'): compat.main()
                run.assert_not_called()
            self.assertEqual(target.read_text(),'foreign fixture\n')


if __name__ == '__main__': unittest.main(verbosity=2)
