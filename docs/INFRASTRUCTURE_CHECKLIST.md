# Uvids PRO — Infrastructure & Deployment Checklist

This checklist prepares **Uvids PRO** for production deployment without creating any paid resources or exposing secrets.

## 1. Cloudflare Resources (Free Tier Compatible)

Run these commands once from `worker/` after `wrangler login`:

```bash
# 1. Create D1 database and copy the printed database_id into worker/wrangler.toml
npx wrangler d1 create uvids-pro

# 2. Apply all 7 D1 migrations to remote
npx wrangler d1 migrations apply uvids-pro --remote

# 3. Create private R2 bucket for temporary media outputs (24h expiry)
npx wrangler r2 bucket create uvids-private-media

# 4. Create media job Queue and dead-letter Queue
npx wrangler queues create uvids-media-jobs
npx wrangler queues create uvids-media-dlq
```

### Exact `worker/wrangler.toml` Bindings

Start from `worker/wrangler.example.toml`, replace `YOUR_REAL_D1_DATABASE_ID` with the real UUID from step 1, and set `APP_ORIGIN = "https://uvids.pages.dev"`:

```toml
name = "uvids-pro-api"
main = "src/index.js"
compatibility_date = "2026-12-10"

[vars]
APP_ORIGIN = "https://uvids.pages.dev"

[[d1_databases]]
binding = "DB"
database_name = "uvids-pro"
database_id = "<REAL_D1_DATABASE_ID>"
migrations_dir = "migrations"

[[r2_buckets]]
binding = "MEDIA_BUCKET"
bucket_name = "uvids-private-media"

[[queues.producers]]
binding = "MEDIA_JOBS_QUEUE"
queue = "uvids-media-jobs"

[[queues.consumers]]
queue = "uvids-media-jobs"
max_batch_size = 5
max_retries = 3
dead_letter_queue = "uvids-media-dlq"

[triggers]
crons = ["*/5 * * * *", "0 * * * *"]
```

Validate before deploying:

```bash
python3 worker/test/deployment_preflight.py
```

## 2. Required Secrets & GitHub Environment Variables

### Cloudflare Worker Secrets (`npx wrangler secret put <NAME>`)

| Secret | Required | Purpose |
| :--- | :--- | :--- |
| `ADMIN_API_TOKEN` | Yes | Bearer token protecting `/admin.html` API calls (`/api/v1/ops/*`, `/api/v1/jobs/*`, `/api/v1/admin/*`). Generate with `openssl rand -hex 32`. |
| `MEDIA_ENGINE_TOKEN` | When engine connected | Bearer token matching `UVIDS_ENGINE_TOKEN` on the isolated engine. |
| `MEDIA_ENGINE_URL` | When engine connected | Clean HTTPS origin of the isolated engine (e.g., `https://engine.yourdomain.example`, no path/port). |
| `AI_API_BASE` | Optional | OpenAI-compatible public HTTPS API base URL (e.g., `https://api.openai.com/v1` or `https://api.groq.com/openai/v1`). |
| `AI_API_KEY` | Optional | API key for Whisper transcription and LLM summarization. |
| `AI_MODEL` | Optional | LLM model override (default `gpt-4o-mini`). |
| `AI_WHISPER_MODEL` | Optional | Transcription model override (default `whisper-1`). |
| `OPS_ALERT_WEBHOOK_URL` | Optional | Public HTTPS webhook URL for Secretary hourly anomaly alerts. |
| `MAX_MEDIA_OUTPUT_BYTES` | Optional | Max R2 output size in bytes (default `1073741824` / 1 GiB). |
| `ENGINE_REQUEST_TIMEOUT_MS` | Optional | Worker-to-engine request timeout in ms (default `120000`, clamped `5000–300000`). |
| `UVIDS_ALLOWED_DOMAINS` | Engine env | Comma-separated public domain allowlist set on the isolated Media Engine (fail-closed when empty). |
| `UVIDS_MAX_CONCURRENT_JOBS` | Engine env | Max concurrent `yt-dlp` jobs in the isolated Media Engine (default `4`). |

### GitHub `production` Environment (for Manual Actions Workflows)

- **Secrets**: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`
- **Variables**: `CLOUDFLARE_PAGES_PROJECT_NAME` (`uvids`), `UVIDS_API_BASE` (`https://uvids-pro-api.<subdomain>.workers.dev`)

## 3. Free-Tier Hosting Options for the Isolated Media Engine (`engine/Dockerfile`)

The isolated engine runs Python 3 + `yt-dlp` + `ffmpeg` inside `engine/Dockerfile`. Do **not** run it without an outbound egress firewall blocking RFC1918/loopback/metadata IPs.

1. **Oracle Cloud Always Free (Recommended Free Tier)**:
   - Up to 4 ARM Ampere OCPUs and 24 GB RAM at \$0/month.
   - Supports Docker (`docker compose -f engine/compose.yaml up -d`), persistent disk, and Security List / `iptables` outbound firewall rules.
2. **Cloudflare Tunnel (`cloudflared`) + Existing Linux Host**:
   - Exposes `http://127.0.0.1:8788` over clean HTTPS (`https://engine.yourdomain.example`) with zero open inbound ports.
3. **Render Free Web Service (Docker)**:
   - \$0/month for staging/testing (`512 MB` RAM, spins down when idle; cold starts may exceed Worker `45s` inspect timeout).

## 4. Production Deployment Checklist

1. [ ] Merge `release/uvids-pro-p0` into `main` after owner review.
2. [ ] Provision D1, R2, Queues, and set `ADMIN_API_TOKEN` + `APP_ORIGIN`.
3. [ ] Run `python3 worker/test/deployment_preflight.py` (must pass with 0 errors).
4. [ ] Run GitHub Actions → **Deploy Uvids Worker** (type `DEPLOY`).
5. [ ] Run GitHub Actions → **Deploy Uvids Static Studio** (type `DEPLOY`).
6. [ ] Enable **Cloudflare Access** on `https://uvids.pages.dev/admin.html` (Zero Trust email/SSO policy).
7. [ ] Verify `/api/v1/health` returns `status: "ok"` and `databaseConfigured: true`.
8. [ ] (Optional) Host `engine/Dockerfile`, set `MEDIA_ENGINE_URL` + `MEDIA_ENGINE_TOKEN`, check `/api/v1/engine/health`, and attest reviewed platform capabilities in `/admin.html`.
