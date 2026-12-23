import importlib.util
import os
import unittest
from unittest.mock import patch

os.environ["UVIDS_ALLOWED_DOMAINS"] = "example.com"
spec = importlib.util.spec_from_file_location("uvids_engine", os.path.join(os.path.dirname(__file__), "server.py"))
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)

class ValidationTests(unittest.TestCase):
    @patch.object(engine.socket, "getaddrinfo", return_value=[(None, None, None, None, ("93.184.216.34", 443))])
    def test_allows_admin_allowlisted_public_https_host(self, _):
        url, error = engine.validate_public_url("https://media.example.com/watch/1")
        self.assertIsNone(error)
        self.assertEqual(url, "https://media.example.com/watch/1")

    def test_rejects_unlisted_domain(self):
        _, error = engine.validate_public_url("https://youtube.com/watch?v=1")
        self.assertEqual(error, "domain_not_enabled_by_admin")

    def test_rejects_non_standard_https_port(self):
        _, error = engine.validate_public_url("https://media.example.com:8443/video")
        self.assertEqual(error, "non_standard_port_rejected")

    def test_rejects_embedded_credentials_and_http(self):
        _, error = engine.validate_public_url("http://user:pass@example.com/video")
        self.assertEqual(error, "https_url_without_credentials_required")

    @patch.object(engine.socket, "getaddrinfo", return_value=[(None, None, None, None, ("127.0.0.1", 443))])
    def test_rejects_private_resolution(self, _):
        _, error = engine.validate_public_url("https://media.example.com/video")
        self.assertEqual(error, "non_public_address_rejected")

    @patch.object(engine.socket, "getaddrinfo", return_value=[(None, None, None, None, ("93.184.216.34", 443))])
    def test_inspection_does_not_require_download_format_or_rights(self, _):
        request, error = engine.validate_request({"url": "https://media.example.com/video"}, "inspect")
        self.assertIsNone(error)
        self.assertEqual(request, {"url": "https://media.example.com/video", "format": "metadata"})

    def test_inspection_metadata_is_sanitized_and_bounded(self):
        payload = engine.sanitize_inspection_info({
            "title": "T" * 900,
            "extractor_key": "E" * 200,
            "duration": float("inf"),
            "formats": [{"format_id": "F" * 120, "ext": "mp4" * 20, "height": 1080, "filesize": 1000}] * 120
        })
        self.assertEqual(len(payload["title"]), 500)
        self.assertEqual(len(payload["extractor"]), 120)
        self.assertIsNone(payload["durationSeconds"])
        huge_duration = engine.sanitize_inspection_info({"duration": 10 ** 10000})
        self.assertIsNone(huge_duration["durationSeconds"])
        self.assertEqual(len(payload["formats"]), 100)
        self.assertEqual(len(payload["formats"][0]["formatId"]), 80)
        self.assertEqual(len(payload["formats"][0]["ext"]), 12)
        self.assertEqual(payload["formats"][0]["height"], 1080)

    def test_inspection_metadata_rejects_non_object(self):
        with self.assertRaises(ValueError):
            engine.sanitize_inspection_info(["not", "an", "object"])

    @patch.object(engine.socket, "getaddrinfo", return_value=[(None, None, None, None, ("93.184.216.34", 443))])
    def test_rejects_unknown_operation(self, _):
        _, error = engine.validate_request({"url": "https://media.example.com/video"}, "transcribe")
        self.assertEqual(error, "unsupported_operation")

    @patch.object(engine.socket, "getaddrinfo", return_value=[(None, None, None, None, ("93.184.216.34", 443))])
    def test_download_requires_rights_confirmation(self, _):
        _, error = engine.validate_request({"url": "https://media.example.com/video", "format": "mp4"}, "download")
        self.assertEqual(error, "rights_confirmation_required")

    @patch.object(engine.socket, "getaddrinfo", return_value=[(None, None, None, None, ("93.184.216.34", 443))])
    def test_format_is_allowlisted(self, _):
        _, error = engine.validate_request({"url": "https://media.example.com/video", "rightsConfirmed": True, "format": "arbitrary"}, "download")
        self.assertEqual(error, "unsupported_format")

    @patch.object(engine.socket, "getaddrinfo", return_value=[(None, None, None, None, ("93.184.216.34", 443))])
    def test_accepts_frontend_output_presets(self, _):
        for output in ("Original quality", "1080p", "720p", "Audio · MP3"):
            request, error = engine.validate_request({
                "url": "https://media.example.com/video",
                "rightsConfirmed": True,
                "format": output
            }, "download")
            self.assertIsNone(error, output)
            self.assertEqual(request["format"], output)

    @patch.object(engine.socket, "getaddrinfo", return_value=[(None, None, None, None, ("93.184.216.34", 443))])
    def test_rejects_domain_suffix_confusion(self, _):
        _, error = engine.validate_public_url("https://notexample.com/video")
        self.assertEqual(error, "domain_not_enabled_by_admin")

    @patch.object(engine.socket, "getaddrinfo", return_value=[
        (None, None, None, None, ("93.184.216.34", 443)),
        (None, None, None, None, ("10.0.0.8", 443))
    ])
    def test_rejects_mixed_public_and_private_dns_answers(self, _):
        _, error = engine.validate_public_url("https://media.example.com/video")
        self.assertEqual(error, "non_public_address_rejected")

    @patch.object(engine.socket, "getaddrinfo", return_value=[(None, None, None, None, ("93.184.216.34", 443))])
    def test_rejects_invalid_port_syntax(self, _):
        _, error = engine.validate_public_url("https://media.example.com:abc/video")
        self.assertEqual(error, "host_resolution_failed")

    def test_guess_media_mime(self):
        from pathlib import Path
        self.assertEqual(engine.guess_media_mime(Path("clip.mp4")), "video/mp4")
        self.assertEqual(engine.guess_media_mime(Path("audio.mp3")), "audio/mpeg")
        self.assertEqual(engine.guess_media_mime(Path("unknown.xyz")), "application/octet-stream")

    def test_sanitize_inspection_info_handles_thumbnail_and_uploader(self):
        sanitized = engine.sanitize_inspection_info({
            "title": "Test Video",
            "extractor_key": "Youtube",
            "uploader": "Basari",
            "thumbnail": "http://insecure.example.com/thumb.jpg",
            "duration": 42,
            "formats": [],
        })
        self.assertEqual(sanitized["author"], "Basari")
        self.assertIsNone(sanitized["thumbnail"])
        sanitized_https = engine.sanitize_inspection_info({
            "title": "Test Video",
            "thumbnail": "https://cdn.example.com/thumb.jpg",
        })
        self.assertEqual(sanitized_https["thumbnail"], "https://cdn.example.com/thumb.jpg")

    def test_sanitize_inspection_info_discovers_available_presets(self):
        sd_only = engine.sanitize_inspection_info({
            "title": "SD Clip",
            "formats": [{"format_id": "18", "ext": "mp4", "height": 360, "vcodec": "avc1", "acodec": "mp4a"}]
        })
        self.assertIn("Original quality", sd_only["presets"])
        self.assertNotIn("1080p", sd_only["presets"])
        self.assertNotIn("720p", sd_only["presets"])

        hd = engine.sanitize_inspection_info({
            "title": "HD Clip",
            "formats": [{"format_id": "137", "ext": "mp4", "height": 1080, "vcodec": "avc1", "acodec": "none"}]
        })
        self.assertEqual(hd["maxHeight"], 1080)
        self.assertIn("1080p", hd["presets"])
        self.assertIn("720p", hd["presets"])

        fb = engine.sanitize_inspection_info({
            "title": "Facebook Video",
            "formats": [
                {"format_id": "sd", "ext": "mp4", "height": None, "vcodec": None, "acodec": None},
                {"format_id": "hd", "ext": "mp4", "height": None, "vcodec": None, "acodec": None},
            ]
        })
        self.assertIn("Original quality", fb["presets"])

    def test_classify_ytdlp_error_maps_honest_codes(self):
        self.assertEqual(engine.classify_ytdlp_error("ERROR: Private video. Sign in if you've been granted access", "fallback"), "private_or_login_required")
        self.assertEqual(engine.classify_ytdlp_error("ERROR: Sign in to confirm you're not a bot", "fallback"), "bot_check_blocked")
        self.assertEqual(engine.classify_ytdlp_error("ERROR: This video is DRM protected", "fallback"), "drm_or_paywall_blocked")
        self.assertEqual(engine.classify_ytdlp_error("ERROR: Unsupported URL: https://example.com", "fallback"), "unsupported_url")

    def test_run_ffprobe_validates_streams_and_handles_failures(self):
        from pathlib import Path
        import json
        from subprocess import CompletedProcess

        with patch.object(engine.shutil, "which", return_value=None):
            res = engine.run_ffprobe(Path("dummy.mp4"))
            self.assertEqual(res["qaStatus"], "unavailable")
            self.assertFalse(res["qaChecked"])

        valid_json = json.dumps({
            "format": {"duration": "12.5", "format_name": "mov,mp4"},
            "streams": [
                {"codec_type": "video", "codec_name": "h264", "width": 1280, "height": 720},
                {"codec_type": "audio", "codec_name": "aac"},
            ],
        })
        with patch.object(engine.shutil, "which", return_value="/usr/bin/ffprobe"), \
             patch.object(engine.subprocess, "run", return_value=CompletedProcess([], 0, valid_json, "")):
            res = engine.run_ffprobe(Path("valid.mp4"))
            self.assertEqual(res["qaStatus"], "passed")
            self.assertTrue(res["qaPassed"])
            self.assertEqual(res["videoCodec"], "h264")
            self.assertEqual(res["audioCodec"], "aac")
            self.assertEqual(res["width"], 1280)
            self.assertEqual(res["height"], 720)
            self.assertEqual(res["durationSeconds"], 12.5)

        empty_streams = json.dumps({"format": {}, "streams": [{"codec_type": "data"}]})
        with patch.object(engine.shutil, "which", return_value="/usr/bin/ffprobe"), \
             patch.object(engine.subprocess, "run", return_value=CompletedProcess([], 0, empty_streams, "")):
            res = engine.run_ffprobe(Path("empty.bin"))
            self.assertEqual(res["qaStatus"], "failed")
            self.assertEqual(res["reason"], "no_playable_streams")

        with patch.object(engine.shutil, "which", return_value="/usr/bin/ffprobe"), \
             patch.object(engine.subprocess, "run", return_value=CompletedProcess([], 1, "", "Invalid data")):
            res = engine.run_ffprobe(Path("corrupt.mp4"))
            self.assertEqual(res["qaStatus"], "failed")
            self.assertEqual(res["reason"], "ffprobe_error")

        attached_pic_only = json.dumps({
            "format": {"duration": "3.0"},
            "streams": [{"codec_type": "video", "codec_name": "mjpeg", "disposition": {"attached_pic": 1}}],
        })
        with patch.object(engine.shutil, "which", return_value="/usr/bin/ffprobe"), \
             patch.object(engine.subprocess, "run", return_value=CompletedProcess([], 0, attached_pic_only, "")):
            res = engine.run_ffprobe(Path("cover.mp3"))
            self.assertEqual(res["qaStatus"], "failed")
            self.assertEqual(res["reason"], "no_playable_streams")

        zero_duration = json.dumps({
            "format": {"duration": "0.0"},
            "streams": [{"codec_type": "video", "codec_name": "h264", "width": 640, "height": 360}],
        })
        with patch.object(engine.shutil, "which", return_value="/usr/bin/ffprobe"), \
             patch.object(engine.subprocess, "run", return_value=CompletedProcess([], 0, zero_duration, "")):
            res = engine.run_ffprobe(Path("zero.mp4"))
            self.assertEqual(res["qaStatus"], "failed")
            self.assertEqual(res["reason"], "invalid_duration")

        video_only = json.dumps({
            "format": {"duration": "5.0"},
            "streams": [{"codec_type": "video", "codec_name": "h264", "width": 640, "height": 360}],
        })
        with patch.object(engine.shutil, "which", return_value="/usr/bin/ffprobe"), \
             patch.object(engine.subprocess, "run", return_value=CompletedProcess([], 0, video_only, "")):
            res = engine.run_ffprobe(Path("video.mp4"), expected_format="Audio · MP3")
            self.assertEqual(res["qaStatus"], "failed")
            self.assertEqual(res["reason"], "missing_audio_stream")

    def test_build_qa_summary_header_always_valid_json(self):
        import json
        long_qa = {
            "qaStatus": "passed",
            "streamCount": 2,
            "videoCodec": "h" * 200,
            "audioCodec": "a" * 200,
            "width": 1280,
            "height": 720,
            "durationSeconds": 10.5,
            "formatName": "f" * 200,
        }
        header = engine.build_qa_summary_header(long_qa)
        self.assertLessEqual(len(header), 512)
        parsed = json.loads(header)
        self.assertEqual(parsed["qaStatus"], "passed")
        self.assertEqual(parsed["streamCount"], 2)


if __name__ == "__main__":
    unittest.main()
