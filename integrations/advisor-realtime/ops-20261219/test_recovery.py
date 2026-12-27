import importlib.util
import json
import unittest
from types import SimpleNamespace
from pathlib import Path
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location("guard", Path(__file__).with_name("importadora-realtime-check.py"))
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class RecoveryTest(unittest.TestCase):
    def run_check(self, *, status="running", health="unhealthy", streak=4, code=42,
                  changed=False, cooldown=False, service="realtime"):
        calls = []
        def fake(*args, **kwargs):
            calls.append(args)
            if args[0] == "inspect":
                cid = "replacement" if changed and len(calls) > 1 else "original"
                return SimpleNamespace(stdout=json.dumps([cid, status, "t", health, streak, service]))
            return SimpleNamespace(returncode=code)
        stamp = Mock()
        stamp.exists.return_value = cooldown
        stamp.stat.return_value.st_mtime = guard.time.time()
        with patch("builtins.print"), patch.object(guard, "docker", fake), patch.object(guard, "STAMP", stamp):
            guard.main()
        return [a for a in calls if a[0] == "restart"]

    def test_fail_closed(self):
        for kw in (dict(health="healthy"), dict(streak=3), dict(code=0), dict(code=1),
                   dict(status="exited"), dict(changed=True), dict(cooldown=True), dict(service="other")):
            with self.subTest(kw=kw):
                self.assertEqual(self.run_check(**kw), [])

    def test_refused(self):
        self.assertEqual(self.run_check(), [("restart", "-t", "10", "original")])


if __name__ == "__main__":
    unittest.main()
