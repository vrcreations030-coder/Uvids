import importlib.util
import json
import os
import threading
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from subprocess import CompletedProcess
from unittest.mock import patch

os.environ["UVIDS_ALLOWED_DOMAINS"] = "example.com"
spec = importlib.util.spec_from_file_location("uvids_engine_http", Path(__file__).with_name("server.py"))
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)


class EngineHttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        engine.ENGINE_TOKEN = "test-engine-token"
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), engine.Handler)
        cls.server.daemon_threads = True
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.host, cls.port = cls.server.server_address

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)

    def post(self, path, payload=None, token="test-engine-token"):
        connection = HTTPConnection(self.host, self.port, timeout=3)
        body = None if payload is None else json.dumps(payload)
        headers = {}
        if token is not None:
            headers["Authorization"] = "Bearer " + token
        if body is not None:
            headers["Content-Type"] = "application/json"
        connection.request("POST", path, body=body, headers=headers)
        response = connection.getresponse()
        raw = response.read()
        connection.close()
        return response.status, raw

    @patch.object(engine.socket, "getaddrinfo", return_value=[(None, None, None, None, ("93.184.216.34", 443))])
    @patch.object(engine.shutil, "which", return_value="/usr/bin/yt-dlp")
    @patch.object(engine, "run_ytdlp", return_value=CompletedProcess([], 0, json.dumps({
        "title": "Public sample", "extractor_key": "Example", "duration": 12,
        "formats": [{"format_id": "best", "ext": "mp4", "height": 720, "filesize": 1024}]
    }), ""))
    def test_inspect_endpoint_accepts_url_without_download_rights_or_format(self, run, _which, _dns):
        status, raw = self.post("/v1/inspect", {"url": "https://media.example.com/watch/1"})
        self.assertEqual(status, 200)
        result = json.loads(raw)
        self.assertEqual(result["title"], "Public sample")
        self.assertFalse(result["downloadStarted"])
        run.assert_called_once()

    def test_post_requires_engine_token(self):
        status, raw = self.post("/v1/inspect", {"url": "https://media.example.com/watch/1"}, token=None)
        self.assertEqual(status, 401)
        self.assertEqual(json.loads(raw)["error"], "unauthorized")

    @patch.object(engine.socket, "getaddrinfo", return_value=[(None, None, None, None, ("93.184.216.34", 443))])
    def test_download_endpoint_requires_rights_confirmation(self, _dns):
        status, raw = self.post("/v1/download", {
            "url": "https://media.example.com/watch/1", "format": "720p", "rightsConfirmed": False
        })
        self.assertEqual(status, 422)
        self.assertEqual(json.loads(raw)["error"], "rights_confirmation_required")


if __name__ == "__main__":
    unittest.main()
