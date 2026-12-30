"""Loopback-only review app. Cloud inference is disabled unless explicitly enabled."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import secrets
import select
import shutil
import socket
import subprocess
from tempfile import TemporaryDirectory
from threading import Lock
from urllib.parse import unquote, urlsplit

import fight


HOST = "127.0.0.1"
PORT = 8765
ADDRESS = f"{HOST}:{PORT}"
ORIGIN = f"http://{ADDRESS}"
WEB = Path(__file__).resolve().with_name("web")
MAX_BYTES = 256 * 1024 * 1024


def valid_origin(headers, *, post=False, address=ADDRESS):
    origins = headers.get_all("Origin", [])
    return (headers.get_all("Host") == [address]
            and (origins == [f"http://{address}"] or (not origins and not post))
            and headers.get("Sec-Fetch-Site", "none") in {"same-origin", "none"})


def authorize(headers, token, address=ADDRESS):
    if not valid_origin(headers, post=True, address=address):
        return 403, "Use the local studio address."
    given = headers.get("X-Fightcut-Token", "")
    if not given.isascii() or not secrets.compare_digest(given, token):
        return 403, "Refresh the studio to renew your session."
    if headers.get("Content-Type") != "application/octet-stream":
        return 415, "Expected the video as a binary upload."
    if headers.get("Transfer-Encoding") or headers.get("Content-Encoding"):
        return 400, "Streaming or compressed requests are unsupported."
    lengths = headers.get_all("Content-Length", [])
    if len(lengths) != 1 or not lengths[0].isascii() or not lengths[0].isdigit() or len(lengths[0]) > 10:
        return 411, "One valid Content-Length header is required."
    if not 12 <= int(lengths[0]) <= MAX_BYTES:
        return 413, f"Select an MP4 or MOV up to {MAX_BYTES // (1024 * 1024)} MiB."
    return None


def write_upload(stream, size, path):
    first = stream.read(12)
    if len(first) != 12 or first[4:8] != b"ftyp":
        raise ValueError("Select a self-contained MP4 or MOV with a file-type header.")
    with path.open("xb") as out:
        out.write(first)
        remaining = size - len(first)
        while remaining:
            chunk = stream.read(min(remaining, 1024 * 1024))
            if not chunk:
                raise ValueError("Incomplete video upload.")
            out.write(chunk)
            remaining -= len(chunk)


def analyze(video, config, every, disconnected):
    clock = fight.frame_clock(video, restricted=True)

    def predict(image):
        if disconnected():
            raise ConnectionAbortedError()
        return config.predict(image)

    samples = fight.video_samples(video, clock, every, predict, restricted=True)
    data = fight.build(samples, "Roboflow predictions")
    data.update(source="video", every=every)
    return data


class Studio(BaseHTTPRequestHandler):
    timeout = 30

    def log_message(self, *args):
        # Never log headers, request paths, credentials or upload metadata.
        pass

    def reply(self, code, data):
        body = json.dumps(data, allow_nan=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def do_GET(self):
        if not valid_origin(self.headers, address=self.server.address):
            return self.reply(403, {"error": "Use the local studio address."})
        if self.path == "/api/status":
            return self.reply(200, {
                "enabled": self.server.config is not None,
                "token": self.server.token,
                "every": self.server.every,
                "max_bytes": MAX_BYTES,
                "max_seconds": fight.MAX_SECONDS,
                "max_frames": fight.MAX_FRAMES,
                "max_pixels": fight.MAX_PIXELS,
            })
        try:
            name = unquote(urlsplit(self.path).path).lstrip("/") or "index.html"
            root = WEB.resolve()
            target = (root / name).resolve()
            if not target.is_relative_to(root) or not target.is_file():
                raise FileNotFoundError()
            f = target.open("rb")
        except (OSError, ValueError, RuntimeError):
            return self.reply(404, {"error": "File unavailable."})
        with f:
            self.send_response(200)
            mime = mimetypes.guess_type(target)[0] or "application/octet-stream"
            if target.suffix in {".js", ".mjs"}:
                mime = "text/javascript"
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(os.fstat(f.fileno()).st_size))
            self.end_headers()
            shutil.copyfileobj(f, self.wfile)

    def disconnected(self):
        ready, _, _ = select.select([self.connection], [], [], 0)
        return bool(ready) and not self.connection.recv(1, socket.MSG_PEEK)

    def do_POST(self):
        if self.path != "/api/analyze":
            return self.reply(404, {"error": "Endpoint unavailable."})
        denied = authorize(self.headers, self.server.token, self.server.address)
        if denied:
            return self.reply(denied[0], {"error": denied[1]})
        if self.server.config is None:
            return self.reply(403, {"error": "Cloud analysis is disabled."})
        if not self.server.busy.acquire(blocking=False):
            return self.reply(409, {"error": "Another video is being analyzed."})
        try:
            with TemporaryDirectory(prefix="fightcut-") as folder:
                video = Path(folder) / "upload.mp4"
                write_upload(self.rfile, int(self.headers["Content-Length"]), video)
                data = analyze(video, self.server.config, self.server.every, self.disconnected)
            self.reply(200, data)
        except ConnectionError:
            return
        except ValueError as e:
            self.reply(422, {"error": str(e)})
        except (subprocess.SubprocessError, OSError):
            self.reply(422, {"error": "Video unavailable. Check the format and FFmpeg installation."})
        finally:
            self.server.busy.release()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cloud", action="store_true", help="enable paid Roboflow frame analysis when requested")
    parser.add_argument("--port", type=int, default=PORT, help="loopback port (default %(default)s)")
    parser.add_argument("--every", type=int, default=fight.DEFAULT_STRIDE, help="stride in decoded frames (default %(default)s)")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")
    if args.every < 1:
        parser.error("--every must be at least one")
    if not (WEB / "index.html").is_file():
        parser.error("place the web/ folder beside studio.py")
    try:
        config = fight.CloudConfig.from_env() if args.cloud else None
    except ValueError as error:
        parser.error(str(error))
    if args.cloud and not all(shutil.which(tool) for tool in ("ffmpeg", "ffprobe")):
        parser.error("install FFmpeg and ffprobe first")
    try:
        server = ThreadingHTTPServer((HOST, args.port), Studio)
    except OSError as error:
        parser.error(f"Could not bind to {HOST}:{args.port}. Choose another --port. {error}")
    with server:
        server.daemon_threads = False  # let in-flight temporary-file cleanup finish on exit
        server.address = f"{HOST}:{server.server_port}"
        server.config = config
        server.every = args.every
        server.token = secrets.token_urlsafe(32)
        server.busy = Lock()
        print(f"Open http://{server.address} in your browser. Cloud analysis is {'enabled' if config else 'disabled'}.")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("Closing studio.")


if __name__ == "__main__":
    main()
