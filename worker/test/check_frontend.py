from pathlib import Path
import json
import re
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
html = (root / "index.html").read_text(encoding="utf-8")
scripts = re.findall(r"<script[^>]*>(.*?)</script>", html, flags=re.DOTALL | re.IGNORECASE)
if not scripts:
    raise SystemExit("No inline frontend script found")

for index, script in enumerate(scripts, start=1):
    with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8") as handle:
        handle.write(script)
        handle.flush()
        subprocess.run(["node", "--check", handle.name], check=True)

service_worker = root / "sw.js"
subprocess.run(["node", "--check", str(service_worker)], check=True)
manifest = json.loads((root / "manifest.webmanifest").read_text(encoding="utf-8"))
if manifest.get("display") != "standalone" or not manifest.get("icons"):
    raise SystemExit("PWA manifest is missing install metadata or icons")

print(f"Frontend checks passed: {len(scripts)} inline script block(s), service worker syntax, and PWA manifest.")
