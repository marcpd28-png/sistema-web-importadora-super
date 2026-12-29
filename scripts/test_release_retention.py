import os
from pathlib import Path
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

import release_retention as policy


class Retention(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.now = time.time()
        root = patch.object(policy, "ROOT", self.root)
        root.start()
        self.addCleanup(root.stop)

    def release(self, number, age=90000, full=True):
        d = self.root / ("github-" + "a"*40 + f"-{number}-1")
        for name in ["package.json", "package-lock.json"] + (
                [".next/BUILD_ID", ".next/standalone/server.js", "node_modules/.package-lock.json"] if full else []):
            f = d / name
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text("demo")
        os.utime(d, (self.now-age, self.now-age))
        return d

    def test_protected_versions(self):
        dirs = [self.release(i, 90000+i) for i in range(9)]
        # Older active app and ERP, three completed reserves, one open by another process.
        out = dict(policy.plan(dirs, [dirs[8], dirs[7]], os.fsencode(dirs[6]), self.now, keep=1))
        self.assertEqual(set(out), set(dirs[3:6]))

    def test_partial_and_recent(self):
        recent = self.release(1, 3600, False)
        old = self.release(2, 90000, False)
        out = dict(policy.plan([old, recent], [], b"", self.now))
        self.assertEqual(list(out), [old])

    def test_busy_or_changed(self):
        d = self.release(1)
        initial = policy.tree([d])
        with self.assertRaises(RuntimeError):
            policy.retire(d, [d], initial, lambda: False)
        (d / "package.json").write_text("changed")
        with self.assertRaises(RuntimeError):
            policy.retire(d, [d], initial, lambda: True)
        self.assertTrue(d.is_dir())

    def test_protect_data_and_ignore_symlinks(self):
        d = self.release(1)
        for rel in ("public/uploads", ".next/standalone/public/uploads", "backups", "chat-history", "attachments"):
            p = d / rel
            p.mkdir(parents=True, exist_ok=True)
            with self.assertRaises(ValueError):
                policy.tree([d])
            p.rmdir()
        source = self.root / "shared"
        source.mkdir()
        (source / "one").write_text("live")
        (d / "public/uploads").symlink_to(source, target_is_directory=True)
        (d / ".next/static/chunks/app/uploads").mkdir(parents=True)
        policy.retire(d, [d], policy.tree([d]), lambda: True)
        self.assertEqual((source / "one").read_text(), "live")
        self.assertFalse(d.exists())

    def test_never_follow_release_link(self):
        d = self.release(1)
        link = self.root / ("github-" + "b"*40 + "-10-2")
        link.symlink_to(d, target_is_directory=True)
        self.assertFalse(policy.release_dir(link))

    def test_failed_restore_keeps_original(self):
        d = self.release(1)
        testkey = self.root / "secret"
        testkey.touch(mode=0o600)
        with patch.object(policy, "VAULT", self.root), patch.object(policy, "KEY", testkey), \
                patch.object(policy, "private_vault", return_value=True), patch.object(policy, "RESERVE", 0), \
                patch.object(policy, "borg", side_effect=[b"", subprocess.CalledProcessError(2, "borg")]), \
                patch.dict(os.environ, {}), patch.object(policy, "regular", return_value=True):
            with self.assertRaises(subprocess.CalledProcessError):
                policy.archive(d, [d], 3)
        self.assertTrue((d / "package.json").exists())


    def test_low_space_aborts_before_writing(self):
        d = self.release(1)
        with patch.object(policy, "private_vault", return_value=True), \
                patch.object(policy, "VAULT", self.root), patch.object(policy, "RESERVE", 10**20), patch.object(policy, "borg") as borg:
            with self.assertRaisesRegex(RuntimeError, "disk reserve"):
                policy.archive(d, [d], 3)
            borg.assert_not_called()
        self.assertTrue(d.is_dir())

    def test_busy_lock_does_not_start_second_operation(self):
        with patch("sys.argv", ["retention", "--apply"]), patch("os.getuid", return_value=0), \
                patch.object(policy, "directory", return_value=True), patch("os.open", return_value=88), \
                patch("fcntl.flock", side_effect=BlockingIOError), patch.object(policy, "archive") as archive, \
                patch.object(policy, "retire") as retire, patch.object(policy, "health") as health:
            policy.main()
            health.assert_not_called()
            archive.assert_not_called()
            retire.assert_not_called()

    def test_wrong_content_fails_even_with_equal_sizes(self):
        d = self.release(1)
        def simulation(command, *args, cwd):
            if command == "extract":
                restored = Path(cwd) / d.name
                policy.shutil.copytree(d, restored)
                (restored / "package.json").write_text("oops")
        with patch.object(policy, "private_vault", return_value=True), \
                patch.object(policy, "VAULT", self.root), patch.object(policy, "RESERVE", 0), \
                patch.object(policy, "borg", side_effect=simulation), patch.dict(os.environ, {}):
            with self.assertRaisesRegex(RuntimeError, "comparison"):
                policy.archive(d, [d], 3)
        self.assertEqual((d / "package.json").read_text(), "demo")


if __name__ == "__main__":
    unittest.main()
