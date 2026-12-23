# Uvids PRO — Infrastructure & Deployment Checklist

Last updated: 2026-12-23 (reflects live deployed production resources).  
For the full R2 `10042`, Media Engine hosting, AI provider, 2FA, and E2E verification runbook, see [`docs/BACKEND_COMPLETION_RUNBOOK.md`](BACKEND_COMPLETION_RUNBOOK.md).

## 1. Provisioned Production Cloudflare Resources

Account: `c5cbf1dcd737621f61a62155d4afdf0b` (`vrcreations030@gmail.com`)

| Resource | Name / ID | Status |
| :--- | :--- | :--- |
| **Pages** | `uvids` (`https://uvids.pages.dev/`) | ✅ Live (GitHub auto-deploy from `main`, `UVIDS_API_BASE` set) |
| **Worker API** | `uvids-pro-api` (`https://uvids-pro-api.vrcreations030.workers.dev`) | ✅ Live (`observability` enabled, crons `*/5 * * * *` & `0 * * * *`) |
| **D1 Database** | `uvids-pro` (`e0cbe132-77ab-4573-8e7d-563b91cfce06`) | ✅ Provisioned (7/7 migrations, 19 tables, 22 platforms) |
| **Queue** | `uvids-media-jobs` (`2656986afe424ff2a766ac57bc4cf0a9`) | ✅ Active (1 consumer, `batch_size=5`, `max_retries=3`) |
| **DLQ** | `uvids-media-dlq` (`a83a100c05194145a438c1ee7988c2cd`) | ✅ Provisioned |
| **Zero Trust Access** | `Uvids PRO Admin` (`dbd3b1b7-9c04-41e9-b56a-fca05659e473`) | ✅ Active (Google IdP, owner `vrcreations030@gmail.com`) |
| **R2 Bucket** | `uvids-private-media` | ❌ Blocked (HTTP `403`, code `10042` — enable R2 in Dashboard) |
| **Media Engine** | `engine/Dockerfile` | ❌ Not yet hosted |
| **AI Provider** | `AI_API_BASE` / `AI_API_KEY` | ❌ Not yet configured (metadata fallback active) |

## 2. Exact `worker/wrangler.toml` R2 Binding (Uncomment After Dashboard Activation)

```toml
[[r2_buckets]]
binding = "MEDIA_BUCKET"
bucket_name = "uvids-private-media"
```

Keep this block commented in `worker/wrangler.toml` until `uvids-private-media` is created in Cloudflare Dashboard → R2 Object Storage.

## 3. Worker Secrets (`npx wrangler secret put <NAME>`)

Never place secrets in `[vars]` inside `wrangler.toml`.

| Secret | Required | Purpose |
| :--- | :--- | :--- |
| `ADMIN_API_TOKEN` | Optional | Optional Bearer token alongside Cloudflare Access JWT for CLI/ops calls. Generate with `openssl rand -hex 32`. |
| `MEDIA_ENGINE_URL` | For downloads / engine inspect | Clean HTTPS origin of isolated engine (e.g. `https://engine.yourdomain.example`, no path/port). |
| `MEDIA_ENGINE_TOKEN` | For downloads / engine inspect | Bearer token matching `UVIDS_ENGINE_TOKEN` (`>=32` random chars). |
| `AI_API_BASE` | Optional | OpenAI-compatible public HTTPS API base URL (e.g. `https://api.openai.com/v1`). |
| `AI_API_KEY` | Optional | API key for Whisper transcription and LLM summarization. |
| `AI_MODEL` | Optional | LLM model override (default `gpt-4o-mini`). |
| `AI_WHISPER_MODEL` | Optional | Transcription model override (default `whisper-1`). |
| `OPS_ALERT_WEBHOOK_URL` | Optional | Public HTTPS webhook URL for Secretary hourly anomaly alerts. |

## 4. Remaining Completion Checklist

1. [ ] Enable **2FA** on Cloudflare account (`vrcreations030@gmail.com`).
2. [ ] Enable **R2** in Cloudflare Dashboard and create private bucket **`uvids-private-media`**.
3. [ ] Uncomment `[[r2_buckets]]` in `worker/wrangler.toml`, validate with `python3 worker/test/deployment_preflight.py`, deploy Worker.
4. [ ] Deploy `engine/Dockerfile` with `engine/compose.yaml` + `cloudflared` HTTPS tunnel + outbound egress firewall.
5. [ ] Configure `MEDIA_ENGINE_URL` and `MEDIA_ENGINE_TOKEN` via `wrangler secret put`; verify `GET /api/v1/engine/health`.
6. [ ] Configure `AI_API_BASE` and `AI_API_KEY` via `wrangler secret put` (optional).
7. [ ] Attest reviewed public-page platform capabilities in `/admin.html` and run full E2E plan in [`docs/BACKEND_COMPLETION_RUNBOOK.md`](BACKEND_COMPLETION_RUNBOOK.md).
