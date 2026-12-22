#!/usr/bin/env python3
"""Uvids PRO isolated media engine. Public URLs only; no cookies or credential reuse."""
from __future__ import annotations

import ipaddress
import json
import hmac
import math
import os
import re
import shutil
import socket
import subprocess
import tempfile
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ENGINE_TOKEN = os.environ.get("UVIDS_ENGINE_TOKEN", "")
ALLOWED_DOMAINS = tuple(
    item.strip().lower().lstrip(".")
    for item in os.environ.get("UVIDS_ALLOWED_DOMAINS", "").split(",")
    if item.strip()
)
MAX_BYTES = int(os.environ.get("UVIDS_MAX_REQUEST_BYTES", "8192"))
MAX_FILE_BYTES = int(os.environ.get("UVIDS_MAX_FILE_BYTES", str(1024 * 1024 * 1024)))
MAX_INSPECT_OUTPUT_BYTES = 2 * 1024 * 1024
TIMEOUT_SECONDS = int(os.environ.get("UVIDS_DOWNLOAD_TIMEOUT", "900"))
OUTPUT_ROOT = Path(os.environ.get("UVIDS_OUTPUT_DIR", "/tmp/uvids-media")).resolve()
OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)

FORMATS = {
    "Original quality": "bv*+ba/b",
    "1080p": "bv*[height<=1080]+ba/b[height<=1080]",
    "720p": "bv*[height<=720]+ba/b[height<=720]",
    "Audio · MP3": "ba/b",
}


def validate_public_url(raw: object) -> tuple[str | None, str | None]:
    if not isinstance(raw, str) or len(raw) > 4096:
        return None, "invalid_url"
    try:
        parsed = urlsplit(raw)
        host = (parsed.hostname or "").lower().rstrip(".")
        if parsed.scheme != "https" or not host or parsed.username or parsed.password:
            return None, "https_url_without_credentials_required"
        if parsed.port not in (None, 443):
            return None, "non_standard_port_rejected"
        if not ALLOWED_DOMAINS or not any(host == domain or host.endswith("." + domain) for domain in ALLOWED_DOMAINS):
            return None, "domain_not_enabled_by_admin"
        if host in {"localhost", "metadata.google.internal"} or host.endswith((".localhost", ".local")):
            return None, "private_host_rejected"
        addresses = {item[4][0] for item in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)}
        if not addresses or any(not ipaddress.ip_address(address).is_global for address in addresses):
            return None, "non_public_address_rejected"
        return raw, None
    except (ValueError, OSError):
        return None, "host_resolution_failed"


def validate_request(data: object, operation: str) -> tuple[dict | None, str | None]:
    if not isinstance(data, dict):
        return None, "invalid_json_object"
    url, error = validate_public_url(data.get("url"))
    if error:
        return None, error
    if operation == "inspect":
        return {"url": url, "format": "metadata"}, None
    if operation != "download":
        return None, "unsupported_operation"
    if data.get("rightsConfirmed") is not True:
        return None, "rights_confirmation_required"
    fmt = data.get("format", "Original quality")
    if not isinstance(fmt, str) or fmt not in FORMATS:
        return None, "unsupported_format"
    return {"url": url, "format": fmt}, None


MIME_BY_EXT = {
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
}


def guess_media_mime(file_path: Path) -> str:
    return MIME_BY_EXT.get(file_path.suffix.lower(), "application/octet-stream")


def sanitize_inspection_info(info: object) -> dict:
    if not isinstance(info, dict):
        raise ValueError("invalid_provider_response")
    title = info.get("title")
    extractor = info.get("extractor_key")
    uploader = info.get("uploader") or info.get("channel")
    thumbnail = info.get("thumbnail")
    duration = info.get("duration")
    if not isinstance(title, str):
        title = None
    else:
        title = title[:500]
    if not isinstance(extractor, str):
        extractor = None
    else:
        extractor = extractor[:120]
    if not isinstance(uploader, str):
        uploader = None
    else:
        uploader = uploader[:160]
    if not isinstance(thumbnail, str) or not thumbnail.startswith("https://"):
        thumbnail = None
    else:
        thumbnail = thumbnail[:1024]
    try:
        valid_duration = not isinstance(duration, bool) and isinstance(duration, (int, float)) and math.isfinite(float(duration)) and duration >= 0
    except (OverflowError, ValueError):
        valid_duration = False
    if not valid_duration:
        duration = None
    formats = []
    raw_formats = info.get("formats")
    if isinstance(raw_formats, list):
        for item in raw_formats[:100]:
            if not isinstance(item, dict):
                continue
            format_id = item.get("format_id")
            ext = item.get("ext")
            height = item.get("height")
            filesize = item.get("filesize")
            formats.append({
                "formatId": format_id[:80] if isinstance(format_id, str) else None,
                "ext": ext[:12] if isinstance(ext, str) else None,
                "height": height if isinstance(height, int) and not isinstance(height, bool) and 0 <= height <= 10000 else None,
                "filesize": filesize if isinstance(filesize, int) and not isinstance(filesize, bool) and 0 <= filesize <= MAX_FILE_BYTES else None
            })
    return {
        "title": title,
        "extractor": extractor,
        "author": uploader,
        "thumbnail": thumbnail,
        "durationSeconds": duration,
        "formats": formats,
        "downloadStarted": False,
    }


def run_ytdlp(args: list[str], timeout: int = TIMEOUT_SECONDS) -> subprocess.CompletedProcess:
    binary = shutil.which("yt-dlp")
    if not binary:
        raise RuntimeError("yt_dlp_not_installed")
    command = [
        binary, "--no-config", "--no-cookies", "--no-netrc", "--no-cache-dir",
        "--no-playlist", "--no-warnings", "--socket-timeout", "15",
        "--retries", "2", "--fragment-retries", "2",
        "--restrict-filenames", "--no-progress", *args
    ]
    return subprocess.run(command, capture_output=True, text=True, timeout=timeout, check=False,
                          env={"PATH": os.environ.get("PATH", ""), "HOME": "/tmp"})


class Handler(BaseHTTPRequestHandler):
    server_version = "UvidsEngine/0.1"

    def _json(self, status: int, body: dict) -> None:
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _authorized(self) -> bool:
        supplied = self.headers.get("Authorization", "")
        return bool(ENGINE_TOKEN) and supplied.startswith("Bearer ") and hmac.compare_digest(supplied[7:], ENGINE_TOKEN)

    def _body(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_BYTES:
                return None
            raw = self.rfile.read(length)
            value = json.loads(raw)
            return value if isinstance(value, dict) else None
        except (ValueError, json.JSONDecodeError):
            return None

    def do_GET(self) -> None:
        if self.path != "/health":
            self._json(404, {"error": "not_found"})
            return
        self._json(200, {
            "status": "ok",
            "service": "uvids-isolated-media-engine",
            "allowedDomainsConfigured": len(ALLOWED_DOMAINS),
            "ytDlpInstalled": shutil.which("yt-dlp") is not None,
            "ffmpegInstalled": shutil.which("ffmpeg") is not None,
            "executionEnabled": bool(ENGINE_TOKEN and ALLOWED_DOMAINS and shutil.which("yt-dlp"))
        })

    def do_POST(self) -> None:
        if not self._authorized():
            self._json(401, {"error": "unauthorized"})
            return
        operation = self.path.removeprefix("/v1/")
        if operation not in {"inspect", "download"}:
            self._json(404, {"error": "not_found"})
            return
        data = self._body()
        if data is None:
            self._json(400, {"error": "invalid_or_oversized_body"})
            return
        request, error = validate_request(data, operation)
        if error:
            self._json(422, {"error": error})
            return
        if not shutil.which("yt-dlp"):
            self._json(503, {"error": "yt_dlp_not_installed"})
            return
        if operation == "inspect":
            try:
                result = run_ytdlp(["--dump-single-json", "--simulate", request["url"]], timeout=60)
            except subprocess.TimeoutExpired:
                self._json(504, {"error": "inspection_timeout"})
                return
            if result.returncode != 0:
                self._json(422, {"error": "provider_inspection_failed", "detail": result.stderr[-1200:]})
                return
            if len(result.stdout.encode("utf-8")) > MAX_INSPECT_OUTPUT_BYTES:
                self._json(502, {"error": "provider_metadata_too_large"})
                return
            try:
                info = json.loads(result.stdout)
                payload = sanitize_inspection_info(info)
            except (json.JSONDecodeError, ValueError):
                self._json(502, {"error": "invalid_provider_response"})
                return
            self._json(200, payload)
            return

        job_id = str(uuid.uuid4())
        job_dir = (OUTPUT_ROOT / job_id).resolve()
        if OUTPUT_ROOT not in job_dir.parents:
            self._json(400, {"error": "invalid_output_path"})
            return
        job_dir.mkdir(mode=0o700, parents=True, exist_ok=False)
        output = str(job_dir / "%(id)s-%(title).80B.%(ext)s")
        try:
            download_args = [
                "--format", FORMATS[request["format"]],
                "--max-filesize", str(MAX_FILE_BYTES),
                "--paths", str(job_dir),
                "--output", output
            ]
            if request["format"] == "Audio · MP3":
                download_args.extend(["--extract-audio", "--audio-format", "mp3"])
            else:
                download_args.extend(["--merge-output-format", "mp4"])
            download_args.append(request["url"])
            result = run_ytdlp(download_args)
        except subprocess.TimeoutExpired:
            shutil.rmtree(job_dir, ignore_errors=True)
            self._json(504, {"error": "download_timeout"})
            return
        if result.returncode != 0:
            shutil.rmtree(job_dir, ignore_errors=True)
            self._json(422, {"error": "provider_download_failed", "detail": result.stderr[-1200:]})
            return
        files = [p for p in job_dir.iterdir() if p.is_file()]
        if len(files) != 1 or files[0].stat().st_size > MAX_FILE_BYTES:
            shutil.rmtree(job_dir, ignore_errors=True)
            self._json(413, {"error": "output_size_or_file_count_rejected"})
            return
        file_path = files[0]
        self.send_response(200)
        self.send_header("Content-Type", guess_media_mime(file_path))
        self.send_header("Content-Disposition", 'attachment; filename="' + re.sub(r'[^A-Za-z0-9._-]', '_', file_path.name)[:180] + '"')
        self.send_header("Content-Length", str(file_path.stat().st_size))
        self.send_header("X-Uvids-Job-Id", job_id)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            with file_path.open("rb") as handle:
                shutil.copyfileobj(handle, self.wfile)
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            shutil.rmtree(job_dir, ignore_errors=True)

    def log_message(self, fmt: str, *args) -> None:
        # Never log request URLs, query strings, or authorization headers.
        print(json.dumps({"event": "http_access"}))


if __name__ == "__main__":
    if not ENGINE_TOKEN:
        raise SystemExit("UVIDS_ENGINE_TOKEN must be configured")
    server = ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8788"))), Handler)
    server.serve_forever()
