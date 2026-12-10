from pathlib import Path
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

print(f"Frontend JavaScript syntax check passed ({len(scripts)} script block(s)).")
