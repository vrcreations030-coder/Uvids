# Uvids PRO deployment checklist

This guide separates the static studio from the API. No deployment is implied by the presence of these files.

## 1. Static studio

The frontend is dependency-free static HTML, CSS, and JavaScript. Publish the repository root as the static site directory with no framework build command. Confirm that the deployed site serves:

- `/` and `/index.html`
- `/manifest.webmanifest`
- `/favicon.svg`
- `/sw.js`

Use HTTPS so browser service-worker and install features are available.

## 2. Create D1

Create a D1 database in the intended Cloudflare account. Record its real database ID. Add the `DB` binding to `worker/wrangler.toml` and set `migrations_dir = "migrations"`. Do not copy a placeholder ID into production.

From the `worker` directory, apply the migrations to the remote database:

```sh
npx wrangler d1 migrations apply uvids-pro --remote
```

The database name must match the name created in Cloudflare.

## 3. Configure Worker secrets and origin

Set `ADMIN_API_TOKEN` as a Worker secret, not a plain-text committed variable:

```sh
npx wrangler secret put ADMIN_API_TOKEN
```

Set `APP_ORIGIN` to the exact HTTPS origin of the static frontend in Worker variables. Do not include a path or trailing slash. Deploy the Worker:

```sh
npx wrangler deploy
```

## 4. Connect frontend health status

After the Worker has a real HTTPS URL, set the `data-api-base` attribute on the root `<html>` element in `index.html` to that public API origin. This URL is not a secret. Never put the admin bearer token in frontend HTML, JavaScript, local storage, or a public build variable.

The visible health indicator checks only `GET /api/v1/health`. It does not mean extraction providers are connected.

## 5. Required pre-production work

Do not announce production readiness until all items are completed and tested:

- D1 remote migrations applied and verified.
- Worker secret and exact CORS origin configured.
- Internal API authentication and rate limiting reviewed.
- DNS resolution and redirect-safe SSRF controls added before any server-side URL fetch.
- Provider-specific terms and capability evidence reviewed and populated.
- A real, permitted provider adapter configured and integration-tested.
- Queue consumer and dedicated media-processing compute deployed if media conversion is required.
- R2 lifecycle/retention and deletion behavior verified if files are stored.
- Monitoring, abuse handling, privacy notice, retention policy, and incident process reviewed.
- Public developer API remains disabled until explicit approval.

## Current limitations

The current repository has a static installable shell, Worker API foundation, D1 migrations, deterministic planning, persistent-job routes, provider eligibility selection, and an hourly aggregate report handler. It does not yet have an active D1 binding, deployed Worker, queue consumer, connected media provider, extraction engine, FFmpeg service, or production credentials. No real media is downloaded by the current build.

## 6. Dedicated media compute (optional, not enabled)

A real downloader/converter needs a Linux compute environment for the approved extraction adapter and FFmpeg. Cloudflare Workers alone are not that environment.

Cloudflare Containers are available only on the Workers Paid plan. Cloudflare documents a minimum $5 USD/month Workers Paid subscription, with container CPU, memory, disk, and network egress usage billed according to the current pricing schedule. The first container deployment also builds and pushes a Docker image; Cloudflare's getting-started guide requires Docker to be available to the deploy environment.

Official references:
- [Cloudflare Containers availability and overview](https://developers.cloudflare.com/containers/)
- [Cloudflare Workers and Containers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Cloudflare Containers deployment prerequisites](https://developers.cloudflare.com/containers/get-started/)

Do not enable this route or incur paid usage without the account owner's explicit approval. If the project must remain at zero hosting cost, keep media execution disabled; a free sleeping container host is not a reliable substitute for production media processing.


## 7. Optional isolated media engine

The `engine/` directory contains a Dockerized yt-dlp/FFmpeg service and validation tests. It is not deployed or connected to the Worker. Read [engine/README.md](../engine/README.md) first. Deploy only on private dedicated compute with strict outbound egress firewall rules. Set `UVIDS_ENGINE_TOKEN` and a narrowly reviewed `UVIDS_ALLOWED_DOMAINS`; never expose port 8788 directly to the public internet. The hostname validation is not sufficient by itself to prevent SSRF because extractors may follow CDN/manifest hosts and DNS can change. No engine deployment or provider terms approval is implied by the committed code.
