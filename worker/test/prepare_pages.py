#!/usr/bin/env python3
"""Build a static-only Cloudflare Pages artifact with a validated Worker origin."""
from __future__ import annotations

import ipaddress
import os
import pathlib
import shutil
import sys
from urllib.parse import urlsplit

ROOT = pathlib.Path(__file__).resolve().parents[2]
FILES = ("index.html", "admin.html", "favicon.svg", "manifest.webmanifest", "sw.js", "_headers", "site.css", "robots.txt", "sitemap.xml", "about.html", "platforms.html", "help.html", "contact.html", "privacy.html", "terms.html", "acceptable-use.html", "dmca.html", "cookies.html", "disclaimer.html", "status.html")


def _is_disallowed_host(hostname: str) -> bool:
    host = hostname.strip().lower().rstrip(".")
    if not host or host == "localhost" or host.endswith((".localhost", ".local")) or host == "metadata.google.internal":
        return True
    try:
        ip = ipaddress.ip_address(host.strip("[]"))
        return not ip.is_global
    except ValueError:
        return False


def build(destination: pathlib.Path, api_origin: str) -> None:
    parsed = urlsplit(api_origin)
    try:
        port = parsed.port
    except ValueError as error:
        raise ValueError("UVIDS_API_BASE contains an invalid port.") from error
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or _is_disallowed_host(parsed.hostname)
        or parsed.username is not None
        or parsed.password is not None
        or port not in (None, 443)
        or parsed.path not in ("", "/")
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("UVIDS_API_BASE must be a clean public HTTPS Worker origin without credentials, custom port, path, query, or fragment.")
    origin = f"https://{parsed.hostname}"
    if parsed.port == 443:
        origin += ":443"
    destination.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        shutil.copy2(ROOT / name, destination / name)
    shutil.copytree(ROOT / "assets", destination / "assets", dirs_exist_ok=True)
    # Cloudflare Pages Functions must ship alongside the static artifact for CLI and Git deployments.
    shutil.copytree(ROOT / "functions", destination / "functions", dirs_exist_ok=True)
    index = destination / "index.html"
    source = index.read_text(encoding="utf-8")
    marker = 'data-api-base=""'
    if source.count(marker) != 1:
        raise ValueError("Expected exactly one empty data-api-base attribute in index.html.")
    index.write_text(source.replace(marker, f'data-api-base="{origin}"', 1), encoding="utf-8")


def self_test() -> None:
    import tempfile
    with tempfile.TemporaryDirectory() as temp:
        out = pathlib.Path(temp) / "dist"
        build(out, "https://uvids-api.example.workers.dev")
        assert 'data-api-base="https://uvids-api.example.workers.dev"' in (out / "index.html").read_text()
        assert set(p.name for p in out.iterdir()) == set(FILES) | {"assets", "functions"}
        assert (out / "functions" / "api" / "v1" / "[[path]].js").is_file()
        assert (out / "assets" / "uvids-mark.svg").is_file()
    for invalid in (
        "http://worker.example",
        "https://worker.example/path",
        "https://user:pass@worker.example",
        "https://worker.example:8443",
        "https://localhost",
        "https://127.0.0.1",
        "https://10.0.0.5",
        "https://metadata.google.internal",
    ):
        try:
            with tempfile.TemporaryDirectory() as temp:
                build(pathlib.Path(temp) / "dist", invalid)
        except ValueError:
            continue
        raise AssertionError(f"Accepted invalid API origin: {invalid}")
    print("Static Pages artifact self-test passed.")


if __name__ == "__main__":
    if len(sys.argv) == 2 and sys.argv[1] == "--self-test":
        self_test()
    elif len(sys.argv) == 2:
        try:
            build(pathlib.Path(sys.argv[1]), os.environ.get("UVIDS_API_BASE", ""))
        except (OSError, ValueError) as error:
            raise SystemExit(str(error))
        print(f"Static Pages artifact prepared in {sys.argv[1]}.")
    else:
        raise SystemExit("Usage: prepare_pages.py <destination> | --self-test")
