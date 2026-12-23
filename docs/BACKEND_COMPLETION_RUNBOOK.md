# Uvids PRO — Backend Completion Runbook

Last updated: 2026-12-23  
Production API: `https://uvids-pro-api.vrcreations030.workers.dev`  
Production Frontend: `https://uvids.pages.dev/` (approved Obsidian Studio UI — do not redesign)  
Cloudflare Account ID: `c5cbf1dcd737621f61a62155d4afdf0b` (`vrcreations030@gmail.com`)

---

## 1. R2 Storage (`uvids-private-media`) — Error `10042`

### Diagnosis
- Calling `GET /accounts/c5cbf1dcd737621f61a62155d4afdf0b/r2/buckets` returns:
  - **HTTP `403`**, code **`10042`**: `Please enable R2 through the Cloudflare Dashboard.`
- Meaning: R2 has **not been activated** on this Cloudflare account yet. Cloudflare requires one-time interactive enrollment in the Dashboard (billing profile / free-tier 10 GB/month agreement). It cannot be bypassed through an API call without `billing:write` scope and interactive owner acceptance.
- Status: **BLOCKED (Owner action required)**.

### Exact Cloudflare Dashboard Action Required (Owner)
1. Sign in to **Cloudflare Dashboard** as `vrcreations030@gmail.com`.
2. Select account **Vrcreations030@gmail.com's Account** (`c5cbf1dcd737621f61a62155d4afdf0b`).
3. In the left navigation, open **R2 Object Storage** and click **Get Started / Enable R2**.
4. Review the terms / free-tier allowance (10 GB storage, 1M Class A ops, 10M Class B ops per month) and complete enrollment.
5. Click **Create bucket**:
   - Bucket name: **`uvids-private-media`**
   - Location: **Automatic** (or **APAC** to match D1 `uvids-pro`)
   - Storage class: **Standard**
   - Public access: **OFF (Private only — never enable r2.dev public access)**
6. Optional lifecycle rule on `uvids-private-media`: auto-delete objects after **1 day** (matches the Worker's 24-hour output retention policy as a safety net alongside the cron cleanup).

### Exact `worker/wrangler.toml` Binding (Prepared, Kept Commented Until Verified)
In `worker/wrangler.toml`, uncomment lines 28–30 **only after** `uvids-private-media` exists in R2:

```toml
[[r2_buckets]]
binding = "MEDIA_BUCKET"
bucket_name = "uvids-private-media"
```

Then validate and deploy:
```bash
python3 worker/test/deployment_preflight.py worker/wrangler.toml
cd worker && npx wrangler deploy
```

Verification check:
- `GET https://uvids-pro-api.vrcreations030.workers.dev/api/v1/health` must report `"storageConfigured": true`.

---

## 2. Isolated Media Engine (`engine/`)

### Audit Summary
- Runtime: Python 3.12 (`ThreadingHTTPServer`), `yt-dlp`, `ffmpeg`, `ffprobe` (`engine/Dockerfile`).
- Security strengths already in code:
  - Constant-time Bearer token comparison (`hmac.compare_digest`).
  - Fail-closed domain allowlist (`UVIDS_ALLOWED_DOMAINS` empty = rejects all requests).
  - Strict SSRF protection: HTTPS-only, port 443 only, no credentials in URL, DNS resolution check rejecting non-global/private/loopback/metadata IPs.
  - Subprocess isolation: `run_ytdlp` strips environment variables (`PATH` and `HOME=/tmp` only) so `UVIDS_ENGINE_TOKEN` is **never** passed to `yt-dlp`.
  - No cookies, no login walls, no DRM bypass (`--no-config --no-cookies --no-cache-dir --no-playlist`).
  - Bounded concurrency (`UVIDS_MAX_CONCURRENT_JOBS=4`), `2 MiB` inspect stdout cap, `1 GiB` file size cap, `ffprobe` QA validation before streaming, per-job temp dir deleted in `finally:`.
  - Logs emit only `{"event": "http_access"}` — never URLs, query strings, or auth headers.
  - Docker container runs as non-root `appuser` (UID `10001`), `read_only: true`, `cap_drop: ALL`, `no-new-privileges:true`, `pids_limit: 128`, bounded `tmpfs` (`1200m`), `mem_limit: 2g`, `cpus: 2.0`, JSON log rotation (`10m × 3`).
- Hardening added in this pass:
  - `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer` on all engine JSON & download responses.
  - Startup check requires `len(UVIDS_ENGINE_TOKEN) >= 32` characters.
  - `engine/compose.yaml` exposes `UVIDS_MAX_CONCURRENT_JOBS` and `UVIDS_MAX_REQUEST_BYTES` plus bounded Docker log rotation.

### Minimum Reliable Hosting Requirements
| Tier | vCPU | RAM | Disk / tmpfs | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Minimum (test/low traffic)** | 1 vCPU | 1 GB | 10 GB | Limit `UVIDS_MAX_CONCURRENT_JOBS=1`, `UVIDS_MAX_FILE_BYTES=262144000` (250 MB) |
| **Recommended (production)** | 2 vCPU | 2–4 GB | 20 GB | Matches `compose.yaml` (`mem_limit: 2g`, `cpus: 2.0`, `tmpfs: 1200m`, up to 4 jobs) |
| **Free-tier option** | 2–4 ARM OCPU | 12–24 GB | 50 GB | Oracle Cloud Always Free VM + Docker + `cloudflared` tunnel |

> Note: Render Free (`512 MB` RAM, sleeps when idle) is **not reliable** for production because `ffmpeg` remuxes can OOM and cold starts exceed the Worker's `45s` inspect timeout.

### Secure Deployment & Worker-to-Engine Communication
1. **Generate a strong shared secret** (run on your own machine — never paste in chat):
   ```bash
   openssl rand -hex 32
   ```
2. **Start the engine bound only to localhost** (`127.0.0.1:8788`):
   ```bash
   cp engine/.env.example engine/.env
   # Set UVIDS_ENGINE_TOKEN=<generated secret>
   # Set UVIDS_ALLOWED_DOMAINS=youtube.com,youtu.be,vimeo.com,soundcloud.com
   docker compose -f engine/compose.yaml up -d --build
   ```
3. **Restrict outbound egress on the host** (block RFC1918, loopback, link-local, and cloud metadata IPs from the container network):
   ```bash
   # Example iptables rules for DOCKER-USER chain (adjust interface/CIDR to match your host):
   sudo iptables -I DOCKER-USER -d 10.0.0.0/8 -j DROP
   sudo iptables -I DOCKER-USER -d 172.16.0.0/12 -j DROP
   sudo iptables -I DOCKER-USER -d 192.168.0.0/16 -j DROP
   sudo iptables -I DOCKER-USER -d 169.254.0.0/16 -j DROP
   sudo iptables -I DOCKER-USER -d 100.64.0.0/10 -j DROP
   ```
4. **Expose clean HTTPS origin via Cloudflare Tunnel (`cloudflared`)** — zero open inbound ports:
   - Point `https://engine.<your-domain>` → `http://127.0.0.1:8788`.
   - Note: Worker `parseEngineBaseUrl()` requires **clean `https://hostname` only** (no custom port, no path, no query, no credentials).
5. **Configure Worker secrets** (never as `[vars]` in `wrangler.toml`):
   ```bash
   cd worker
   npx wrangler secret put MEDIA_ENGINE_URL      # https://engine.<your-domain>
   npx wrangler secret put MEDIA_ENGINE_TOKEN    # must match UVIDS_ENGINE_TOKEN
   ```
6. **Verify engine health**:
   - Local: `curl -sf http://127.0.0.1:8788/health` → `executionEnabled: true`, `ytDlpInstalled: true`, `ffmpegInstalled: true`, `ffprobeInstalled: true`.
   - Via Worker (authenticated as owner via Access or `ADMIN_API_TOKEN`): `GET /api/v1/engine/health` → `connected: true`.
7. **Keep `yt-dlp` updated** (platforms rotate player scripts frequently): rebuild container weekly or monthly.
8. **Attest approved platforms in `/admin.html`**: `mediaExecutionEnabled` remains `false` until both R2 + Engine are configured **and** at least one platform capability (`public_page`) is attested as reviewed & eligible.

---

## 3. AI Provider Configuration (`AI_API_BASE` & `AI_API_KEY`)

### Audit Summary
- Code location: `worker/src/ai-toolkit.js`.
- Supports any **OpenAI-compatible HTTPS API** (e.g., OpenAI, Groq, Together, Fireworks, self-hosted gateway):
  - Summary & Hashtags: `POST {AI_API_BASE}/chat/completions` (15s timeout, prompt-injection framing around `[UNTRUSTED MEDIA METADATA]`, strict JSON extraction).
  - Transcription: `POST {AI_API_BASE}/audio/transcriptions` (45s timeout, `verbose_json`, `.SRT`/`.VTT` export).
  - Visual brief: text-only metadata brief (`pixelsInspected: false` explicitly labelled).
- Security & hardening verified/added:
  - `sanitizeAiBaseUrl` blocks HTTP, credentials, custom ports, and private/metadata IPs.
  - Added `.trim()` on `AI_API_KEY`, `AI_MODEL`, and `AI_WHISPER_MODEL` to prevent silent `401` errors from pasted trailing newlines.
  - Added `25 MiB` upload cap (`MAX_TRANSCRIPTION_BYTES`) returning honest `audio_too_large_for_transcription` before hitting upstream `413`.
  - When credentials are missing **or** the provider fails/returns invalid JSON, `runCreatorPack` and `runVisualIntelligence` fall back cleanly to deterministic metadata-based output, and `runTranscription` returns honest `available: false` (never fabricated transcripts).

### Secret Configuration (Never Put in `wrangler.toml` `[vars]`)
```bash
cd worker
npx wrangler secret put AI_API_BASE        # e.g. https://api.openai.com/v1 or https://api.groq.com/openai/v1
npx wrangler secret put AI_API_KEY         # provider secret key (never print/commit)
npx wrangler secret put AI_MODEL           # optional; default gpt-4o-mini
npx wrangler secret put AI_WHISPER_MODEL   # optional; default whisper-1
```
> Note: **Speech-to-text (`transcribe`)** requires **both** AI credentials (`AI_API_BASE` + `AI_API_KEY`) **and** the connected Media Engine (to extract audio bytes). **AI Summaries & Hashtags** work with AI credentials + public oEmbed metadata even without audio extraction.

---

## 4. Security Audit & Cloudflare 2FA Checklist

### Current Backend Security Audit
| Area | Status | Evidence / Notes |
| :--- | :--- | :--- |
| **Admin UI exposure** | ✅ Hardened | Zero Admin links on all 12 public pages; `robots.txt` disallows `/admin` & `/admin.html`; `_headers` sets `no-store` + `noindex, nofollow, noarchive`. |
| **Cloudflare Access (Zero Trust)** | ✅ Active | App `Uvids PRO Admin` (`dbd3b1b7-9c04-41e9-b56a-fca05659e473`), policy `Uvids Owner Only (Google)` (`vrcreations030@gmail.com`). Live `/admin` and `/admin.html` return `302`. |
| **Worker Admin API Auth** | ✅ Active | 13 protected endpoints + `/api/v1/jobs/:id` require either `ADMIN_API_TOKEN` (constant-time `secureEqual`) OR verified Cloudflare Access RS256 JWT (`iss`, `aud`, `exp`, `nbf`, JWKS cache, email allowlist). Note: `workerSecretNames` is currently `[]` (no Bearer token configured; Access JWT is the active auth gate). |
| **Public Rate Limiting** | ✅ Active | D1-backed per-IP hashed sliding window (with isolate fallback): `public_inspect` `30/60s`, `public_jobs` `12/60s`, `public_job_read` `120/60s`, `public_job_download` `30/60s`. |
| **CORS & Headers** | ✅ Active | Strict exact-origin CORS (`origin === env.APP_ORIGIN`); `X-Content-Type-Options: nosniff`; `Referrer-Policy: no-referrer`; private downloads return `Cache-Control: private, no-store`. |
| **Request Body & SSRF** | ✅ Active | Streaming `readJsonLimited` (8 KiB max inspect/job, 4 KiB attestation); strict HTTPS/public-host checks on URLs, thumbnails, engine URL, and AI base URL. |
| **Secret Hygiene** | ✅ Clean | Zero hardcoded API keys, tokens, or private keys in repo or `dist/`. |
| **Cloudflare Account 2FA** | ⚠️ **Action Required** | `GET /user` reports `two_factor_authentication_enabled: false`. |

### Cloudflare 2FA Enablement Checklist (Owner)
1. Go to **Cloudflare Dashboard → My Profile → Authentication**.
2. Click **Add** next to **Two-Factor Authentication**.
3. Prefer **Security Key / Passkey (WebAuthn)** or **Authenticator App (TOTP — Google Authenticator / Authy / 1Password)** — avoid SMS-only if possible.
4. Scan QR code, verify the 6-digit code, and store **Recovery Codes** safely offline (password manager or printed copy — never in GitHub or chat).
5. Verify **Active Sessions** under *My Profile → Authentication → Active Sessions* and revoke any unrecognized sessions.
6. Confirm **API Tokens** under *My Profile → API Tokens* contains no unused overly broad tokens.

---

## 5. End-to-End Functional Verification Plan

| Feature | Test Case | Expected Result | Current Status |
| :--- | :--- | :--- | :--- |
| **URL validation** | Submit `http://example.com` or `https://user:pass@youtube.com` | Rejected with HTTP `400` / error banner; logged as `Error` | ✅ **WORKING** |
| **Platform detection** | Paste URLs for YouTube, Vimeo, SoundCloud, Instagram, Facebook, X, RedNote | Correct icon & domain label across all 22 catalogued domains | ✅ **WORKING** |
| **oEmbed metadata** | Inspect public YouTube, Vimeo, SoundCloud URLs | HTTP `200`, `inspected: true`, title, author, HTTPS thumbnail (duration on Vimeo) | ✅ **WORKING** |
| **Direct media HEAD** | Inspect public HTTPS `.mp4` / `.mp3` direct file URL | HTTP `200`, `metadataSource: "direct-head"`, file size & MIME | ✅ **WORKING** (not tested on live external sample yet) |
| **Non-oEmbed inspection** | Inspect Instagram, Facebook, X, RedNote URLs | HTTP `200`, `inspected: false`, honest `metadata_provider_not_connected` | ⚠️ **PARTIAL** (awaits Media Engine + domain attestation) |
| **Summary & hashtags** | Queue `creator_pack` job on public YouTube URL (with rights checked) | Job transitions `queued → running → succeeded` via Queue; honest deterministic fallback labelled `no AI model was called` | ⚠️ **PARTIAL** (fallback works live; AI model awaits `AI_API_BASE` + `AI_API_KEY`) |
| **Transcript (`.SRT` / `.VTT`)** | Queue `transcribe` job on public URL | Returns honest `transcription_provider_not_configured` until AI + Engine connected; once connected, returns segments + downloadable `.SRT`/`.VTT` | ❌ **BLOCKED** (awaits AI keys + Media Engine) |
| **Media download** | Submit `download` job with rights confirmation | Fails closed with `media_engine_not_configured` / `media_bucket_not_configured`; once R2 + Engine + attestation active, streams via `ffprobe` QA into R2 with 24h expiry | ❌ **BLOCKED** (awaits R2 `10042` + Media Engine + attestation) |
| **Queue + DLQ** | Create `creator_pack` job, verify async consumer & hourly cron | Transitions cleanly in D1; stale jobs recovered; expired outputs purged | ✅ **WORKING** |
| **Admin Auth** | Unauthenticated `GET /api/v1/ops/summary` & `GET /admin.html` | API returns `401`; Pages returns `302` to Cloudflare Access login | ✅ **WORKING** |

---

## 6. Realistic Completion Checklist

### Owner Actions (Cannot be done by agent)
- [ ] **Enable 2FA** on Cloudflare account (`vrcreations030@gmail.com`).
- [ ] **Enable R2** in Cloudflare Dashboard (resolves error `10042`) and create private bucket **`uvids-private-media`**.
- [ ] *(Optional for real downloads)* Provision a Linux VM (recommended: Oracle Cloud Always Free ARM, 2+ vCPU / 2+ GB RAM) and configure `cloudflared` HTTPS tunnel + `iptables` egress firewall.
- [ ] *(Optional for AI transcripts/summaries)* Create an OpenAI-compatible API key (`AI_API_BASE` + `AI_API_KEY`).

### Engineering Actions (After owner prerequisites)
- [ ] Uncomment `[[r2_buckets]]` in `worker/wrangler.toml`, run `deployment_preflight.py`, deploy Worker, verify `storageConfigured: true`.
- [ ] Deploy `engine/Dockerfile` via `engine/compose.yaml`, set `MEDIA_ENGINE_URL` & `MEDIA_ENGINE_TOKEN` via `wrangler secret put`, verify `GET /api/v1/engine/health` returns `connected: true`.
- [ ] Attest reviewed public-page platform capabilities in `/admin.html`, verify `mediaExecutionEnabled: true`.
- [ ] Set `AI_API_BASE` & `AI_API_KEY` via `wrangler secret put`; run E2E tests for `creator_pack` (AI mode) and `transcribe` (`.SRT`/`.VTT`).
- [ ] Re-run `worker/test/` + live smoke tests on YouTube, Vimeo, SoundCloud, Instagram, Facebook, X, RedNote.
