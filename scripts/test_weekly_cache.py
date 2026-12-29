"""Pruebas aisladas de selección y aplicación. No consulta servicios del host."""
import contextlib
import importlib.util
import io
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location(
    "weekly_cache", Path(__file__).with_name("importadora-cache-weekly.py")
)
worker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(worker)


class WeeklyCacheTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.tsx = root / "tsx"
        self.ff = root / "ffmpeg"
        self.tsx.mkdir()
        self.ff.mkdir()
        self.entry = self.tsx / ("12345-" + "a" * 40)
        self.entry.write_text('{"code":"test","map":null}')
        # El VPS usa archivos de root sin escritura pública. Simular únicamente
        # esos metadatos para las dos carpetas temporales en Windows y en CI.
        real_lstat = Path.lstat

        def cache_stat(path):
            s = real_lstat(path)
            if path.parent not in (self.tsx, self.ff):
                return s
            return SimpleNamespace(
                st_uid=0, st_gid=0, st_mode=s.st_mode & ~0o002,
                st_ino=s.st_ino, st_nlink=s.st_nlink, st_size=s.st_size,
                st_mtime_ns=s.st_mtime_ns, st_ctime_ns=s.st_ctime_ns,
                st_blocks=getattr(s, "st_blocks", (s.st_size + 511) // 512),
            )

        metadata = patch.object(Path, "lstat", cache_stat)
        metadata.start()
        self.addCleanup(metadata.stop)
        patches = patch.multiple(
            worker, TSX=self.tsx, FF=self.ff,
            safe=lambda d: d in (self.tsx, self.ff),
            healthy=lambda: True, idle=lambda: True, open_paths=set,
        )
        patches.start()
        self.addCleanup(patches.stop)

    def run_worker(self, *args):
        # Simula ocho días de antigüedad sin cambiar el reloj ni los archivos.
        future = worker.time.time_ns() + 8 * 86400 * 10**9
        with patch.object(sys, "argv", ["test", *args]), \
                patch.object(worker.time, "time_ns", return_value=future), \
                contextlib.redirect_stdout(io.StringIO()):
            worker.main()

    def test_preview_then_apply(self):
        self.run_worker()
        self.assertTrue(self.entry.exists())
        self.run_worker("--apply")
        self.assertFalse(self.entry.exists())

    def test_skip_recent_open_invalid_and_busy(self):
        self.assertEqual(list(worker.plan(self.tsx, self.ff, 0)), [])
        for guard in ("idle", "healthy"):
            with patch.object(worker, guard, return_value=False):
                self.run_worker("--apply")
            self.assertTrue(self.entry.exists())
        with patch.object(worker, "open_paths", return_value={str(self.entry)}):
            self.run_worker("--apply")
        self.assertTrue(self.entry.exists())
        self.entry.write_text('{"data":"keep"}')
        self.run_worker("--apply")
        self.assertTrue(self.entry.exists())

    def test_preserve_links(self):
        other = self.tsx / "original"
        self.entry.rename(other)
        self.entry.hardlink_to(other)
        self.run_worker("--apply")
        self.assertTrue(self.entry.samefile(other))
        self.entry.unlink()
        try:
            self.entry.symlink_to(other.name)
        except OSError:
            if sys.platform == "win32":
                return
            raise
        self.run_worker("--apply")
        self.assertTrue(self.entry.is_symlink())
        self.assertTrue(other.is_file())

    def test_keep_three_per_content_and_unique_download(self):
        downloads = []
        for i in range(5):
            body = self.ff / (f"{i:0128x}" + ".body")
            with body.open("wb") as f:
                f.write(b"\x1f\x8b" + (b"unique" if i == 4 else b"same"))
                f.truncate(10 * 1024**2 + 1)
            body.with_suffix(".json").write_text('{"statusCode":200}')
            downloads.append(body)
        oldest = min(downloads[:4], key=lambda p: (p.stat().st_mtime_ns, p))
        self.run_worker("--apply")
        for p in downloads:
            self.assertEqual(p.exists(), p != oldest)
            self.assertEqual(p.with_suffix(".json").exists(), p != oldest)


if __name__ == "__main__":
    unittest.main()
