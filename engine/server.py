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
import threading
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
MAX_CONCURRENT_JOBS = max(1, int(os.environ.get("UVIDS_MAX_CONCURRENT_JOBS", "4")))
JOB_SEMAPHORE = threading.BoundedSemaphore(MAX_CONCURRENT_JOBS)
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
    has_video = False
    has_audio = False
    max_height = 0
    raw_formats = info.get("formats")
    if isinstance(raw_formats, list):
        for item in raw_formats[:100]:
            if not isinstance(item, dict):
                continue
            format_id = item.get("format_id")
            ext = item.get("ext")
            height = item.get("height")
            filesize = item.get("filesize")
            vcodec = item.get("vcodec")
            acodec = item.get("acodec")
            ext_lower = ext.lower() if isinstance(ext, str) else ""
            is_video_container = ext_lower in {"mp4", "webm", "m4v", "mkv", "mov"}
            valid_height = height if isinstance(height, int) and not isinstance(height, bool) and 0 <= height <= 10000 else None
            if (vcodec and vcodec != "none") or valid_height or (is_video_container and vcodec != "none"):
                has_video = True
                if valid_height and valid_height > max_height:
                    max_height = valid_height
            if (acodec and acodec != "none") or (is_video_container and acodec != "none"):
                has_audio = True
            formats.append({
                "formatId": format_id[:80] if isinstance(format_id, str) else None,
                "ext": ext[:12] if isinstance(ext, str) else None,
                "height": valid_height,
                "filesize": filesize if isinstance(filesize, int) and not isinstance(filesize, bool) and 0 <= filesize <= MAX_FILE_BYTES else None
            })
    presets = []
    if has_video:
        presets.append("Original quality")
        if max_height >= 1080:
            presets.append("1080p")
        if max_height >= 720:
            presets.append("720p")
    if (has_audio or not has_video) and shutil.which("ffmpeg") is not None:
        presets.append("Audio · MP3")
    if not presets and formats:
        presets.append("Original quality")
    return {
        "title": title,
        "extractor": extractor,
        "author": uploader,
        "thumbnail": thumbnail,
        "durationSeconds": duration,
        "maxHeight": max_height or None,
        "presets": presets,
        "formats": formats,
        "downloadStarted": False,
    }


def classify_ytdlp_error(stderr: str, default_code: str) -> str:
    text = (stderr or "").lower()
    if any(k in text for k in ("drm", "paywall", "subscription", "rental", "purchase")):
        return "drm_or_paywall_blocked"
    if any(k in text for k in ("sign in to confirm you're not a bot", "not a bot", "http error 429", "too many requests", "rate limit")):
        return "bot_check_blocked"
    if any(k in text for k in ("private video", "only works when logged-in", "login required", "use --cookies", "members-only", "empty media response")):
        return "private_or_login_required"
    if any(k in text for k in ("not available in your country", "geo", "age-restricted", "sign in to confirm your age")):
        return "geo_or_age_restricted"
    if "no video could be found" in text or "no media" in text:
        return "no_media_found"
    if "unsupported url" in text:
        return "unsupported_url"
    if any(k in text for k in ("video unavailable", "unavailable", "does not exist", "removed", "http error 404", "410")):
        return "media_unavailable"
    return default_code


def run_ytdlp(args: list[str], timeout: int = TIMEOUT_SECONDS, max_stdout_bytes: int | None = None) -> subprocess.CompletedProcess:
    binary = shutil.which("yt-dlp")
    if not binary:
        raise RuntimeError("yt_dlp_not_installed")
    command = [
        binary, "--no-config", "--no-cookies", "--no-cache-dir",
        "--no-playlist", "--no-warnings", "--socket-timeout", "15",
        "--retries", "2", "--fragment-retries", "2",
        "--restrict-filenames", "--no-progress", *args
    ]
    env = {"PATH": os.environ.get("PATH", ""), "HOME": "/tmp"}
    if max_stdout_bytes is None:
        return subprocess.run(command, capture_output=True, text=True, timeout=timeout, check=False, env=env)
    proc = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
    stdout_chunks: list[bytes] = []
    stderr_chunks: list[bytes] = []

    def _drain_stderr() -> None:
        assert proc.stderr is not None
        total = 0
        while True:
            chunk = proc.stderr.read(8192)
            if not chunk:
                break
            if total < 16384:
                stderr_chunks.append(chunk[:16384 - total])
                total += len(chunk)

    stderr_thread = threading.Thread(target=_drain_stderr, daemon=True)
    stderr_thread.start()
    deadline = time.monotonic() + timeout
    exceeded = False
    try:
        assert proc.stdout is not None
        total_out = 0
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                proc.kill()
                proc.wait(timeout=5)
                raise subprocess.TimeoutExpired(command, timeout)
            chunk = proc.stdout.read(65536)
            if not chunk:
                break
            total_out += len(chunk)
            if total_out > max_stdout_bytes:
                exceeded = True
                proc.kill()
                break
            stdout_chunks.append(chunk)
        code = proc.wait(timeout=max(0.1, deadline - time.monotonic()))
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=5)
        stderr_thread.join(timeout=2)
        raise
    stderr_thread.join(timeout=2)
    out = b"".join(stdout_chunks).decode("utf-8", errors="replace")
    err = b"".join(stderr_chunks).decode("utf-8", errors="replace")
    if exceeded:
        return subprocess.CompletedProcess(command, -9, out + " ", "provider_metadata_too_large")
    return subprocess.CompletedProcess(command, code, out, err)


def run_ffprobe(file_path: Path, expected_format: str | None = None, timeout: int = 15) -> dict:
    binary = shutil.which("ffprobe")
    if not binary:
        return {
            "qaStatus": "unavailable",
            "qaChecked": False,
            "qaPassed": None,
            "reason": "ffprobe_not_installed",
            "streamCount": 0,
            "videoCodec": None,
            "audioCodec": None,
            "width": None,
            "height": None,
            "durationSeconds": None,
            "formatName": None,
        }
    command = [
        binary, "-v", "error", "-print_format", "json",
        "-show_format", "-show_streams", str(file_path)
    ]
    try:
        result = subprocess.run(
            command, capture_output=True, text=True, timeout=timeout, check=False,
            env={"PATH": os.environ.get("PATH", ""), "HOME": "/tmp"}
        )
    except subprocess.TimeoutExpired:
        return {"qaStatus": "failed", "qaChecked": True, "qaPassed": False, "reason": "ffprobe_timeout", "streamCount": 0}
    if result.returncode != 0:
        return {"qaStatus": "failed", "qaChecked": True, "qaPassed": False, "reason": "ffprobe_error", "streamCount": 0}
    try:
        data = json.loads(result.stdout)
    except json.JSONDecodeError:
        return {"qaStatus": "failed", "qaChecked": True, "qaPassed": False, "reason": "ffprobe_invalid_json", "streamCount": 0}
    streams = data.get("streams") if isinstance(data, dict) else None
    if not isinstance(streams, list):
        return {"qaStatus": "failed", "qaChecked": True, "qaPassed": False, "reason": "ffprobe_missing_streams", "streamCount": 0}
    video_stream = next(
        (
            s for s in streams
            if isinstance(s, dict)
            and s.get("codec_type") == "video"
            and (s.get("disposition") or {}).get("attached_pic") != 1
        ),
        None
    )
    audio_stream = next((s for s in streams if isinstance(s, dict) and s.get("codec_type") == "audio"), None)
    if not video_stream and not audio_stream:
        return {"qaStatus": "failed", "qaChecked": True, "qaPassed": False, "reason": "no_playable_streams", "streamCount": len(streams)}
    if expected_format == "Audio · MP3" and not audio_stream:
        return {"qaStatus": "failed", "qaChecked": True, "qaPassed": False, "reason": "missing_audio_stream", "streamCount": len(streams)}
    fmt = data.get("format") if isinstance(data.get("format"), dict) else {}
    raw_duration = fmt.get("duration")
    duration = None
    if raw_duration is not None and raw_duration != "":
        try:
            parsed_dur = float(raw_duration)
            if not math.isfinite(parsed_dur) or parsed_dur <= 0:
                return {"qaStatus": "failed", "qaChecked": True, "qaPassed": False, "reason": "invalid_duration", "streamCount": len(streams)}
            duration = round(parsed_dur, 3)
        except (TypeError, ValueError, OverflowError):
            duration = None
    width = video_stream.get("width") if video_stream else None
    height = video_stream.get("height") if video_stream else None
    valid_w = width if isinstance(width, int) and not isinstance(width, bool) and 0 < width <= 16384 else None
    valid_h = height if isinstance(height, int) and not isinstance(height, bool) and 0 < height <= 16384 else None
    vcodec = video_stream.get("codec_name")[:32] if video_stream and isinstance(video_stream.get("codec_name"), str) else None
    acodec = audio_stream.get("codec_name")[:32] if audio_stream and isinstance(audio_stream.get("codec_name"), str) else None
    fmt_name = fmt.get("format_name")[:40] if isinstance(fmt.get("format_name"), str) else None
    return {
        "qaStatus": "passed",
        "qaChecked": True,
        "qaPassed": True,
        "reason": None,
        "streamCount": len(streams),
        "videoCodec": vcodec,
        "audioCodec": acodec,
        "width": valid_w,
        "height": valid_h,
        "durationSeconds": duration,
        "formatName": fmt_name,
    }


def build_qa_summary_header(qa: dict) -> str:
    payload = {
        "qaStatus": qa["qaStatus"],
        "streamCount": qa.get("streamCount", 0),
        "videoCodec": qa.get("videoCodec"),
        "audioCodec": qa.get("audioCodec"),
        "width": qa.get("width"),
        "height": qa.get("height"),
        "durationSeconds": qa.get("durationSeconds"),
        "formatName": qa.get("formatName"),
    }
    encoded = json.dumps(payload, separators=(",", ":"))
    if len(encoded) <= 512:
        return encoded
    payload["formatName"] = None
    encoded = json.dumps(payload, separators=(",", ":"))
    if len(encoded) <= 512:
        return encoded
    return json.dumps({"qaStatus": qa["qaStatus"], "streamCount": qa.get("streamCount", 0)}, separators=(",", ":"))



class Handler(BaseHTTPRequestHandler):
    server_version = "UvidsEngine/0.1"
    timeout = 30

    def _json(self, status: int, body: dict) -> None:
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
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
        except (ValueError, OSError, json.JSONDecodeError):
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
            "ffprobeInstalled": shutil.which("ffprobe") is not None,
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
        if not JOB_SEMAPHORE.acquire(blocking=False):
            self._json(503, {"error": "server_busy"})
            return
        try:
            if operation == "inspect":
                try:
                    result = run_ytdlp(["--dump-single-json", "--simulate", "--", request["url"]], timeout=60, max_stdout_bytes=MAX_INSPECT_OUTPUT_BYTES)
                except subprocess.TimeoutExpired:
                    self._json(504, {"error": "inspection_timeout"})
                    return
                except RuntimeError:
                    self._json(503, {"error": "yt_dlp_not_installed"})
                    return
                if result.returncode == -9 and "provider_metadata_too_large" in (result.stderr or ""):
                    self._json(502, {"error": "provider_metadata_too_large"})
                    return
                if result.returncode != 0:
                    self._json(422, {"error": classify_ytdlp_error(result.stderr, "provider_inspection_failed")})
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

            if request["format"] == "Audio · MP3" and not shutil.which("ffmpeg"):
                self._json(503, {"error": "ffmpeg_not_installed"})
                return
            job_id = str(uuid.uuid4())
            job_dir = (OUTPUT_ROOT / job_id).resolve()
            if OUTPUT_ROOT not in job_dir.parents:
                self._json(400, {"error": "invalid_output_path"})
                return
            job_dir.mkdir(mode=0o700, parents=True, exist_ok=False)
            try:
                output = str(job_dir / "%(id)s-%(title).80B.%(ext)s")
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
                download_args.extend(["--", request["url"]])
                try:
                    result = run_ytdlp(download_args)
                except subprocess.TimeoutExpired:
                    self._json(504, {"error": "download_timeout"})
                    return
                except RuntimeError:
                    self._json(503, {"error": "yt_dlp_not_installed"})
                    return
                if result.returncode != 0:
                    self._json(422, {"error": classify_ytdlp_error(result.stderr, "provider_download_failed")})
                    return
                files = [p for p in job_dir.iterdir() if p.is_file()]
                if len(files) != 1 or files[0].stat().st_size <= 0 or files[0].stat().st_size > MAX_FILE_BYTES:
                    self._json(413, {"error": "output_size_or_file_count_rejected"})
                    return
                file_path = files[0]
                qa = run_ffprobe(file_path, expected_format=request["format"])
                if qa["qaStatus"] == "failed":
                    self._json(422, {"error": "corrupt_or_empty_media", "qa": qa})
                    return
                qa_summary = build_qa_summary_header(qa)
                self.send_response(200)
                self.send_header("Content-Type", guess_media_mime(file_path))
                self.send_header("Content-Disposition", 'attachment; filename="' + re.sub(r'[^A-Za-z0-9._-]', '_', file_path.name)[:180] + '"')
                self.send_header("Content-Length", str(file_path.stat().st_size))
                self.send_header("X-Uvids-Job-Id", job_id)
                self.send_header("X-Uvids-QA", qa["qaStatus"])
                self.send_header("X-Uvids-Media-Summary", qa_summary)
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("Referrer-Policy", "no-referrer")
                self.end_headers()
                try:
                    with file_path.open("rb") as handle:
                        shutil.copyfileobj(handle, self.wfile)
                except (BrokenPipeError, ConnectionResetError):
                    pass
            finally:
                shutil.rmtree(job_dir, ignore_errors=True)
        finally:
            JOB_SEMAPHORE.release()

    def log_message(self, fmt: str, *args) -> None:
        # Never log request URLs, query strings, or authorization headers.
        print(json.dumps({"event": "http_access"}))


if __name__ == "__main__":
    if len(ENGINE_TOKEN) < 32:
        raise SystemExit("UVIDS_ENGINE_TOKEN must be configured with at least 32 random characters")
    server = ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8788"))), Handler)
    server.serve_forever()
