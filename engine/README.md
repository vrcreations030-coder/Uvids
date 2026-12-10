# Isolated Media Engine

This container service is a separate compute tier for yt-dlp and FFmpeg. It is not deployed by Cloudflare Workers and is not connected to the Worker API until explicit deployment configuration is supplied.

## What it does

- `GET /health` — reports engine readiness without exposing credentials.
- `POST /v1/inspect` — retrieves metadata for a configured public HTTPS domain.
- `POST /v1/download` — downloads a configured public media URL and streams the resulting file.
- Uses yt-dlp without browser cookies, netrc, or local config.
- Requires explicit rights confirmation for downloads.
- Requires an administrator-maintained domain allowlist; an empty allowlist disables all URLs.
- Rejects non-HTTPS URLs, embedded credentials, non-global DNS results, unsupported formats, oversized requests, and oversized output files.

## Run with Docker Compose

1. Create a strong random token and set it as `UVIDS_ENGINE_TOKEN`.
2. Set `UVIDS_ALLOWED_DOMAINS` to only domains that have been reviewed for the intended operation and platform terms. Example syntax: `example.org,media.example.org`. Do not copy this example as a production allowlist.
3. Run `docker compose up --build -d` from this directory. The host port is bound to `127.0.0.1:8788`, not all network interfaces.
4. Put a host-based Cloudflare Tunnel or another protected HTTPS ingress in front of the loopback service. Keep the origin private; do not expose port 8788 directly to the public internet. The Worker authenticates media requests with `MEDIA_ENGINE_TOKEN`.
5. Test `GET /health` locally and run the validation tests before connecting it to the Worker.

## Important network boundary

The service validates the input hostname and its DNS answers, but yt-dlp may follow manifests, redirects, and media CDN URLs on other hosts. DNS can also change between validation and the downloader's connection. Production deployment MUST enforce outbound network egress restrictions at the container/host firewall layer, deny private, loopback, link-local, reserved, and metadata ranges, and permit only reviewed platform/CDN destinations. Do not assume the input domain allowlist is a complete outbound firewall. The hostname check alone is not a complete SSRF defense.

## Current limitations

- No queue or persistent download history in this service.
- No R2 storage or signed download delivery yet.
- The caller must handle client disconnects and retries.
- yt-dlp support does not mean a platform operation is permitted; Uvids' provider/platform capability registry remains the policy source of truth.
- A public URL is not proof of copyright ownership. Download requires rights confirmation and must comply with platform terms and applicable law.
- This engine has not been deployed or connected to the Worker yet.
