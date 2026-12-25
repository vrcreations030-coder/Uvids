# Uvids PRO — Admin and Deployment Guide

## Current release truth

The repository contains a static workspace, internal Worker API, D1 migrations, a queue consumer, an isolated yt-dlp/FFmpeg engine, and a private admin console. GitHub Actions validates source syntax, 58 Worker tests, SQLite migrations, frontend scripts, 18 isolated-engine tests, and the Docker Compose configuration. The isolated engine image is also built in CI.

**It is not yet a live downloader.** Cloudflare resources, secrets, engine hosting, platform-specific capability reviews, and deployment are still account-owner steps. No media provider is automatically marked eligible by the seed migration.

## 1. Publish the static studio (optional GitHub Actions path)

Open **Actions → Deploy Uvids Static Studio → Run workflow**. Configure the GitHub `production` environment first:
- Secret `CLOUDFLARE_API_TOKEN` with Pages:Edit permission.
- Secret `CLOUDFLARE_ACCOUNT_ID`.
- Variable `CLOUDFLARE_PAGES_PROJECT_NAME` set to the exact existing Cloudflare Pages project.
- Variable `UVIDS_API_BASE` set to the clean HTTPS origin of the deployed Worker API.

Type `DEPLOY` to confirm. The workflow injects the Worker origin into the public studio, then uploads only the static site files; backend source, engine code, and documentation are excluded. It does not create a Pages project or configure Access. Protect `/admin.html` with Cloudflare Access after publication.

## 2. Cloudflare resources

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

Set the admin secret from `worker/`:

```sh
npx wrangler secret put ADMIN_API_TOKEN
```

Set `MEDIA_ENGINE_TOKEN` only in the second deployment stage, after the isolated engine host, protected HTTPS ingress, and outbound egress firewall are ready. The first Worker deployment may omit `MEDIA_ENGINE_URL`; media execution then remains disabled by design.

Set `APP_ORIGIN` to the exact HTTPS origin serving the frontend (no path, no trailing slash). `MEDIA_ENGINE_URL` can be omitted for the first API-only deployment; add it only when the privately protected engine service is live. These are Worker variables; do not put secrets in HTML, Git, or public build variables.

The API allows browser CORS only for the exact `APP_ORIGIN`. The internal API remains bearer-token protected. Do not enable public developer API access.

## 3. Isolated media engine

Read [engine/README.md](../engine/README.md). Run the Docker service on dedicated compute, not inside a Cloudflare Worker. Keep its origin private behind a protected HTTPS ingress or Cloudflare Tunnel. The Worker uses `MEDIA_ENGINE_TOKEN` to authenticate to it.

Copy `engine/.env.example` to `engine/.env`, set `UVIDS_ENGINE_TOKEN` to the same secret value as the Worker `MEDIA_ENGINE_TOKEN`, and set `UVIDS_ALLOWED_DOMAINS` narrowly only after each domain and operation has been reviewed; an empty value intentionally disables all media URLs. The local Compose service binds only to `127.0.0.1:8788`, runs with a read-only root filesystem, dropped capabilities, no-new-privileges, and resource limits. It is a local/container startup path, not a substitute for protected production ingress or host egress firewall. Do not add broad wildcards. Apply host/network egress filtering as described in the engine README because URL validation alone cannot constrain every redirect, manifest, or CDN request made by yt-dlp.

## 4. Deploy the Worker

A manual GitHub Actions deployment workflow is available at **Actions → Deploy Uvids Worker → Run workflow**. It requires the exact confirmation text `DEPLOY`, runs Worker tests, validates the fully populated `worker/wrangler.toml`, applies remote D1 migrations, and then deploys the Worker. It is never triggered by a normal push.

Before using it, add these GitHub repository or `production` environment secrets:

- `CLOUDFLARE_API_TOKEN` — scoped to the intended account with Cloudflare Pages:Edit, Workers Scripts:Edit, D1:Edit, and the account-read permission required by Wrangler.
- `CLOUDFLARE_ACCOUNT_ID` — the target Cloudflare account ID.

Also configure `ADMIN_API_TOKEN` and `MEDIA_ENGINE_TOKEN` in the Cloudflare Worker secret store, and populate the real D1 ID, R2/Queue bindings, and exact HTTPS variables in `worker/wrangler.toml`. The workflow preflight blocks placeholder or incomplete bindings before any remote migration or deployment. Configure required reviewers on the GitHub `production` environment if you want an additional approval gate.

Manual CLI deployment remains available from `worker/`:

```sh
npm install
npm test
python3 test/deployment_preflight.py wrangler.toml
npx wrangler d1 migrations apply uvids-pro --remote
npx wrangler deploy
```

Verify the public health endpoint:

```
https://YOUR-WORKER-HOST/api/v1/health
```

It reports configuration and the count of exact verified provider capabilities. It does not replace the internal live engine health check.

## 5. Open the protected admin console

Open `/admin.html` on the frontend origin and complete the existing Cloudflare Access sign-in. The console calls the same-origin `/api/v1/*` Pages Function proxy. The proxy accepts only allowlisted API paths, reads the `CF_Authorization` cookie, and forwards the signed assertion to the Worker as `Cf-Access-Jwt-Assertion`; it never accepts a browser-supplied bearer token. The Pages project must have the runtime environment variable `UVIDS_API_BASE` set to the clean HTTPS origin of the deployed Worker in both production and preview. The Worker must retain `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` matching the existing Access application. Do not put `ADMIN_API_TOKEN` in HTML, browser storage, or public build variables. The admin API remains protected by the Worker-side Access JWT verifier.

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
