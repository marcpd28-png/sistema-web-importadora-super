"""Run on the ingestion host with Python and Pillow. No social or marketplace calls."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

module = importlib.util.spec_from_file_location("publications", Path(__file__).with_name("astra-publications.py"))
sync = importlib.util.module_from_spec(module)
module.loader.exec_module(sync)


class IngestionTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        sync.ROOT = Path(temp.name)
        sync.AUTH = sync.ROOT / "auth"
        sync.AUTH.mkdir()
        sync.PAGE = "123456789"

    def test_facebook_pages_only_one_authorized_page(self):
        pages = [{"data": [{"id": "1234567"}], "paging": {"next": "https://not-used.invalid", "cursors": {"after": "abc"}}},
                 {"data": [{"id": "2345678"}]}]
        with patch.object(sync, "execute", return_value='{"version":"v24.0","token":"stub"}'), patch.object(sync, "api", side_effect=pages) as http:
            self.assertEqual(len(sync.facebook()), 2)
            self.assertIn("/123456789/videos?", http.call_args.args[0])
            self.assertIn("after=abc", http.call_args.args[0])
            self.assertNotIn("stub", http.call_args.args[0])

    def test_tiktok_two_pages_and_rotated_tokens(self):
        sync.atomic(sync.AUTH / "app.json", {"client_key": "test","client_secret": "test"})
        sync.atomic(sync.AUTH / "tt1.json", {"open_id": "own", "refresh_token": "old"})
        import io
        token = {"access_token":"stub","open_id":"own","refresh_token":"new","scope":"video.list","expires_in":7200}
        with patch.object(sync,"connect", return_value=io.BytesIO(json.dumps(token).encode())):
            self.assertEqual(sync.tiktok_token("tt1"), "stub")
        self.assertEqual(sync.read(sync.AUTH/"tt1.json", {})["refresh_token"], "new")
        pages = [{"error":{"code":"ok"},"data":{"videos":[{"id":"234567","title":"prueba"}],"has_more":True,"cursor":123}},
                 {"error":{"code":"ok"},"data":{"videos":[{"id":"456789"}],"has_more":False}}]
        with patch.object(sync,"api",side_effect=pages):
            rows=sync.tiktok("tt1","TikTok 1")
            self.assertEqual(list(rows),["tt1-234567","tt1-456789"])
            self.assertTrue(all(v["cover"] for v in rows.values()))

    def test_second_sync_processes_new_posts_only_and_drops_unlisted_posts(self):
        def row(i):
            return dict(key=i,origin="Facebook", text="modelo x1",duration=20,url="https://example.invalid")
        def ready(item):
            d=sync.ROOT/item["key"]
            d.mkdir()
            (d/"001.jpg").write_bytes(b"test")
            report=dict(key=item["key"],origin="Facebook",text="test",frames=[[1,"fake"]],cover=False)
            sync.atomic(d/"post.json",report)
            return report
        a,b,c="fb-100001","fb-100002","fb-100003"
        with patch.object(sync,"facebook",side_effect=[{a:row(a),b:row(b)},{b:row(b),c:row(c)}]), patch.object(sync,"analyze", side_effect=ready) as run:
            sync.sync()
            sync.sync()
        self.assertEqual(run.call_count,3)
        self.assertEqual(set(v["key"] for v in sync.read(sync.ROOT/"index.json",[])),{b,c})
        self.assertFalse(sync.read(sync.ROOT/"status.json",{})["running"])

    def test_no_leaked_urls_or_credentials_and_no_untrusted_downloads(self):
        for u in ("http://v.fbcdn.net/file", "https://s.fbcdn.net@127.0.0.1/", "https://s.fbcdn.net.evil.com/", "https://fake.invalid/"):
            self.assertFalse(sync.source_ok(u, "Facebook"))
        self.assertTrue(sync.source_ok("https://v.fbcdn.net/file", "Facebook"))
        clean=sync.safe_words("Referencia x3 S/ 199.00 https://example.test/?secret=bad @demo")
        self.assertEqual(clean, "referencia x3")

    def test_no_scan_overwrite_after_provider_error(self):
        sync.atomic(sync.ROOT/"index.json", ["previous"])
        with patch.object(sync,"facebook",side_effect=ValueError()):
            sync.sync()
        self.assertEqual(sync.read(sync.ROOT/"index.json",[]),["previous"])
        self.assertEqual(sync.read(sync.ROOT/"status.json",{})["error"],"Facebook")


if __name__ == "__main__":
    unittest.main()
