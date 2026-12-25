from pathlib import Path
import json
import re
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
total_scripts = 0
for page in ("index.html", "admin.html"):
    html = (root / page).read_text(encoding="utf-8")
    scripts = re.findall(r"<script(?![^>]*ld\+json)[^>]*>(.*?)</script>", html, flags=re.DOTALL | re.IGNORECASE)
    if not scripts:
        raise SystemExit(f"No inline frontend script found in {page}")
    for script in scripts:
        with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8") as handle:
            handle.write(script)
            handle.flush()
            subprocess.run(["node", "--check", handle.name], check=True)
        total_scripts += 1

admin_page = (root / "admin.html").read_text(encoding="utf-8")
for safeguard in ('id="trustApiOrigin"', '$("trustApiOrigin").checked', 'fetch("/api/v1/health"', 'credentials:"same-origin"', "Cloudflare Access session"):
    if safeguard not in admin_page:
        raise SystemExit(f"Admin Access-session safeguard is missing: {safeguard}")
for forbidden in ("adminToken", 'id="token"', 'Authorization:"Bearer'):
    if forbidden in admin_page:
        raise SystemExit(f"Browser must not contain an internal API credential: {forbidden}")
proxy = root / "functions/api/v1/[[path]].js"
if not proxy.is_file():
    raise SystemExit("Same-origin Pages API proxy is missing")

service_worker = root / "sw.js"
subprocess.run(["node", "--check", str(service_worker)], check=True)
manifest = json.loads((root / "manifest.webmanifest").read_text(encoding="utf-8"))
if manifest.get("display") != "standalone" or not manifest.get("icons"):
    raise SystemExit("PWA manifest is missing install metadata or icons")

headers_file = root / "_headers"
headers = headers_file.read_text(encoding="utf-8")
for directive in (
    "X-Content-Type-Options: nosniff",
    "Referrer-Policy: strict-origin-when-cross-origin",
    "Permissions-Policy:",
    "Strict-Transport-Security:",
    "Content-Security-Policy:",
    "default-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "worker-src 'self'",
    "https://i1.sndcdn.com",
    "https://*.sndcdn.com",
    "https://pbs.twimg.com",
    "https://*.cdninstagram.com",
    "https://*.tiktokcdn.com",
    "/admin\n  Cache-Control: no-store\n  X-Robots-Tag: noindex, nofollow, noarchive",
    "/admin.html\n  Cache-Control: no-store\n  X-Robots-Tag: noindex, nofollow, noarchive",
):
    if directive not in headers:
        raise SystemExit(f"Static security headers are missing: {directive}")

img_src_match = re.search(r"img-src\s+([^;]+)", headers)
if not img_src_match or re.search(r"(?:^|\s)https:(?:\s|$)", img_src_match.group(1)):
    raise SystemExit("CSP img-src must not allow wildcard https:")

print(f"Frontend and static security-header checks passed: {total_scripts} inline script block(s) across workspace/admin, service worker syntax, and PWA manifest.")

PUBLIC_PAGES = (
    "index.html", "platforms.html", "status.html", "about.html", "help.html",
    "contact.html", "privacy.html", "terms.html", "acceptable-use.html",
    "dmca.html", "cookies.html", "disclaimer.html"
)
for page in PUBLIC_PAGES:
    text = (root / page).read_text(encoding="utf-8")
    if 'href="/admin' in text or "admin.html" in text:
        raise SystemExit(f"Public page must not expose admin links: {page}")
    if 'rel="canonical"' not in text:
        raise SystemExit(f"Missing canonical URL in {page}")
    if page != "index.html":
        for script in re.findall(r"<script(?![^>]*ld\+json)[^>]*>(.*?)</script>", text, flags=re.DOTALL | re.IGNORECASE):
            with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8") as handle:
                handle.write(script)
                handle.flush()
                subprocess.run(["node", "--check", handle.name], check=True)
    for ld in re.findall(r'<script type="application/ld\+json">(.*?)</script>', text, flags=re.DOTALL | re.IGNORECASE):
        json.loads(ld)

robots = (root / "robots.txt").read_text(encoding="utf-8")
if "Disallow: /admin" not in robots or "Sitemap: https://uvids.pages.dev/sitemap.xml" not in robots:
    raise SystemExit("robots.txt missing admin disallow or sitemap reference")

sitemap = (root / "sitemap.xml").read_text(encoding="utf-8")
if "admin" in sitemap.lower():
    raise SystemExit("sitemap.xml must not list admin routes")
for expected in ("https://uvids.pages.dev/", "/platforms", "/dmca", "/cookies", "/disclaimer", "/privacy", "/terms"):
    if expected not in sitemap:
        raise SystemExit(f"sitemap.xml missing URL: {expected}")
print(f"SEO, legal, and public-admin-removal checks passed across {len(PUBLIC_PAGES)} public pages.")
