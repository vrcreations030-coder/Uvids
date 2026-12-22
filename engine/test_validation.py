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


if __name__ == "__main__":
    unittest.main()
