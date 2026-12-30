"""Exercise upload checks and cloud adapter without starting any server."""

from email.message import Message
from io import BytesIO
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from threading import Lock

import fight
import studio


def valid_headers(size=12):
    headers = Message()
    headers["Host"] = studio.ADDRESS
    headers["Origin"] = studio.ORIGIN
    headers["Content-Type"] = "application/octet-stream"
    headers["Content-Length"] = str(size)
    headers["X-Fightcut-Token"] = "csrf"
    return headers


def handler(path, content=b""):
    req = object.__new__(studio.Studio)
    req.path = path
    req.requestline = "GET / HTTP/1.1"
    req.request_version = "HTTP/1.1"
    req.command = "GET"
    req.rfile = BytesIO(content)
    req.wfile = BytesIO()
    req.headers = valid_headers(len(content))
    req.server = SimpleNamespace(config=fight.CloudConfig("qa-workspace", "qa-workflow", "fake-key"),
                                 token="csrf", busy=Lock(), every=5, address=studio.ADDRESS)
    return req


class TestStudio(unittest.TestCase):
    def test_denied(self):
        self.assertIsNone(studio.authorize(valid_headers(), "csrf"))
        for name, value, code in [
            ("Host", "external.example", 403),
            ("Origin", "https://external.example", 403),
            ("Origin", None, 403),
            ("X-Fightcut-Token", None, 403),
            ("X-Fightcut-Token", "wrong", 403),
            ("Content-Type", "video/mp4", 415),
            ("Content-Length", str(studio.MAX_BYTES+1), 413),
            ("Content-Length", " 1000 ", 411),
            ("Transfer-Encoding", "chunked", 400),
            ("Sec-Fetch-Site", "cross-site", 403),
        ]:
            h = valid_headers()
            del h[name]
            if value is not None:
                h[name] = value
            self.assertEqual(studio.authorize(h, "csrf")[0], code)

    def test_bad_upload(self):
        with TemporaryDirectory() as folder:
            for i, data in enumerate([b"not a real video", b"1234ftypmp42"]):
                with self.assertRaises(ValueError):
                    studio.write_upload(BytesIO(data), 25, Path(folder) / str(i))

    def test_status_and_disabled_analysis(self):
        for enabled in (False, True):
            req = handler("/api/status")
            if not enabled:
                req.server.config = None
            req.do_GET()
            headers, body = req.wfile.getvalue().split(b"\r\n\r\n", 1)
            self.assertEqual(json.loads(body), {
                "enabled": enabled, "token": "csrf", "every": req.server.every,
                "max_seconds": fight.MAX_SECONDS, "max_bytes": studio.MAX_BYTES,
                "max_frames": fight.MAX_FRAMES, "max_pixels": fight.MAX_PIXELS})
            self.assertNotIn(b"Access-Control-Allow-Origin", headers)
        req = handler("/api/analyze", b"1234ftypmp42")
        req.server.config = None
        req.do_POST()
        self.assertIn(b"403 Forbidden", req.wfile.getvalue())

    def test_validate_bound_port(self):
        other = f"{studio.HOST}:{studio.PORT + 1}"
        headers = valid_headers()
        self.assertEqual(studio.authorize(headers, "csrf", other)[0], 403)
        headers.replace_header("Host", other)
        self.assertEqual(studio.authorize(headers, "csrf", other)[0], 403)
        headers.replace_header("Origin", f"http://{other}")
        self.assertIsNone(studio.authorize(headers, "csrf", other))

    def test_static_traversal(self):
        with TemporaryDirectory() as folder, patch("studio.WEB", Path(folder) / "web"):
            studio.WEB.mkdir()
            Path(folder, "secret.txt").write_text("hidden")
            (studio.WEB / "index.html").write_text("visible")
            for url in ("/../secret.txt", "/%2e%2e/secret.txt", "/%00", "/missing"):
                req = handler(url)
                req.do_GET()
                self.assertIn(b"404 Not Found", req.wfile.getvalue())
                self.assertNotIn(b"hidden", req.wfile.getvalue())
            req = handler("/")
            req.do_GET()
            self.assertIn(b"visible", req.wfile.getvalue())

    def test_static_root_alias(self):
        with TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            web = root / "web"
            web.mkdir()
            (web / "index.html").write_text("visible")
            (root / "secret.txt").write_text("hidden")
            alias = root / "alias"
            try:
                alias.symlink_to(web, target_is_directory=True)
            except OSError as exc:
                self.skipTest(f"directory symlinks unavailable: {exc}")
            with patch("studio.WEB", alias):
                req = handler("/")
                req.do_GET()
                self.assertIn(b"200 OK", req.wfile.getvalue())
                self.assertIn(b"visible", req.wfile.getvalue())
                req = handler("/../secret.txt")
                req.do_GET()
                self.assertIn(b"404 Not Found", req.wfile.getvalue())
                self.assertNotIn(b"hidden", req.wfile.getvalue())

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "install FFmpeg to run")
    def test_restricted_decode(self):
        with TemporaryDirectory() as folder:
            video = Path(folder) / "test.mp4"
            subprocess.run([
                "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=96x64:rate=12:duration=1",
                "-f", "lavfi", "-i", "sine=frequency=500:duration=1", "-c:v", "libx264", "-c:a", "aac",
                str(video)], check=True, env=fight.media_env())
            req = handler("/api/analyze", video.read_bytes())
            req.disconnected = lambda: False
            with patch("fight.request_predictions", return_value=[{"class":"standing","confidence":0.9}]) as mock:
                req.do_POST()
            self.assertEqual(mock.call_count, 3)
            self.assertEqual(mock.call_args.kwargs["workspace"], req.server.config.workspace)
            self.assertEqual(mock.call_args.kwargs["workflow"], req.server.config.workflow)
            headers, body = req.wfile.getvalue().split(b"\r\n\r\n", 1)
            self.assertIn(b"200 OK", headers)
            self.assertNotIn(b"fake-key", body)
            self.assertNotIn(b"qa-workspace", body)
            self.assertEqual(json.loads(body)["every"], req.server.every)
            self.assertEqual(json.loads(body)["segments"][0]["end"], 1)
            self.assertFalse(req.server.busy.locked())


if __name__ == "__main__":
    unittest.main()
