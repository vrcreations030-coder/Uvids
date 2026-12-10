# Uvids PRO — Admin and Deployment Guide

## Current release truth

The repository contains a static workspace, internal Worker API, D1 migrations, a queue consumer, an isolated yt-dlp/FFmpeg engine, and a private admin console. GitHub Actions validates source syntax, 38 Worker tests, SQLite migrations, frontend scripts, and seven engine validation tests.

**It is not yet a live downloader.** Cloudflare resources, secrets, engine hosting, platform-specific capability reviews, and deployment are still account-owner steps. No media provider is automatically marked eligible by the seed migration.

## 1. Cloudflare resources

Create these resources in the Cloudflare account that will host the Worker:

- D1 database: `uvids-pro`
- R2 bucket: `uvids-private-media`
- Queue: `uvids-media-jobs`
- Dead-letter queue: `uvids-media-dlq`

From the `worker/` directory, Wrangler commands are:

```sh
npx wrangler d1 create uvids-pro
npx wrangler r2 bucket create uvids-private-media
npx wrangler queues create uvids-media-jobs
npx wrangler queues create uvids-media-dlq
```

Copy the real D1 database ID returned by Cloudflare into `worker/wrangler.toml`; never use a made-up ID. Then enable the D1, R2, queue producer, and queue consumer blocks in that file with the exact resource names above.

Apply the migrations remotely:

```sh
npx wrangler d1 migrations apply uvids-pro --remote
```

## 2. Worker secrets and variables

Set secrets from `worker/`:

```sh
npx wrangler secret put ADMIN_API_TOKEN
npx wrangler secret put MEDIA_ENGINE_TOKEN
```

Set `APP_ORIGIN` to the exact HTTPS origin serving the frontend (no path, no trailing slash), and `MEDIA_ENGINE_URL` to the HTTPS URL of the privately protected engine service. These are Worker variables; do not put secrets in HTML, Git, or public build variables.

The API allows browser CORS only for the exact `APP_ORIGIN`. The internal API remains bearer-token protected. Do not enable public developer API access.

## 3. Isolated media engine

Read [engine/README.md](../engine/README.md). Run the Docker service on dedicated compute, not inside a Cloudflare Worker. Keep its origin private behind a protected HTTPS ingress or Cloudflare Tunnel. The Worker uses `MEDIA_ENGINE_TOKEN` to authenticate to it.

Set `UVIDS_ENGINE_TOKEN` on the engine to the same secret value. Set `UVIDS_ALLOWED_DOMAINS` narrowly; an empty value disables all media URLs. Do not add broad wildcards. Apply host/network egress filtering as described in the engine README because URL validation alone cannot constrain every redirect, manifest, or CDN request made by yt-dlp.

## 4. Deploy the Worker

From `worker/`:

```sh
npm test
npx wrangler deploy
```

Verify the public health endpoint:

```
https://YOUR-WORKER-HOST/api/v1/health
```

It reports configuration and the count of exact verified provider capabilities. It does not replace the internal live engine health check.

## 5. Review and register platform capabilities

Open `/admin.html` on the frontend origin. Enter the Worker URL and `ADMIN_API_TOKEN`; the token is held in page memory only and is not saved to localStorage.

For each exact platform + operation + output format:

1. Read the platform's current official terms and the applicable provider documentation.
2. Verify the intended operation is permitted and technically supported without login/session reuse, DRM circumvention, or access-control bypass.
3. Enter the HTTPS evidence URL.
4. Only then attest to both review checkboxes and register that single capability.
5. Run the engine health check. The provider is marked healthy only when the engine reports ready and the provider terms review exists.
6. Use the read-only provider routing check to confirm the exact capability is eligible.

The attestation endpoint records an administrator statement and evidence URL. It does not independently interpret the terms or prove legal permission. If evidence is ambiguous, do not register the capability.

## 6. Create and track jobs

In the Admin control room, create an inspect or download job. Downloads require explicit rights confirmation. Job creation is internal-only and requires D1. The job is sent to Cloudflare Queues when configured; otherwise it remains queued and is not executed.

The status view reads persisted job state, agent-stage activity, metadata, and private output availability. Download outputs are private and expire after 24 hours. The Worker does not return a public object URL.

## 7. Not included / not enabled yet

- Public developer API and public anonymous job submission
- Actual independent LLM agents for transcript, creator, and visual tasks
- Automatic terms interpretation or universal platform compatibility
- Production engine hosting, egress firewall, monitoring, backups, and cost alerts
- A claim that every public URL can be downloaded

Do not enable a capability merely to make the dashboard green. The Security Guardian and provider eligibility gates must remain authoritative.
