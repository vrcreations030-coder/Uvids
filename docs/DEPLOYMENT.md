# Uvids PRO deployment checklist

This guide separates the static studio from the API. No deployment is implied by the presence of these files.

## 1. Static studio

The frontend is dependency-free static HTML, CSS, and JavaScript. Publish the repository root as the static site directory with no framework build command. Confirm that the deployed site serves:

- `/` and `/index.html`
- `/manifest.webmanifest`
- `/favicon.svg`
- `/sw.js`
- `/admin.html` (static admin UI shell; its API actions require the internal bearer token. Protect the page path itself with Cloudflare Access or equivalent).

Use HTTPS so browser service-worker and install features are available. Configure a Cloudflare Access self-hosted application for `/admin.html` (and any future private admin routes) before public deployment; the page is only a static shell, while the Worker independently enforces its bearer token.

## 2. Create D1

Create a D1 database in the intended Cloudflare account. Record its real database ID. Add the `DB` binding to `worker/wrangler.toml` and set `migrations_dir = "migrations"`. Do not copy a placeholder ID into production.

From the `worker` directory, apply the migrations to the remote database:

```sh
npx wrangler d1 migrations apply uvids-pro --remote
```

The database name must match the name created in Cloudflare.

## 3. Configure Worker secrets and origin

Set both `ADMIN_API_TOKEN` and `MEDIA_ENGINE_TOKEN` as Worker secrets, not plain-text committed variables:

```sh
npx wrangler secret put ADMIN_API_TOKEN
npx wrangler secret put MEDIA_ENGINE_TOKEN
```

Set `APP_ORIGIN` to the exact HTTPS origin of the static frontend in Worker variables. Set `MEDIA_ENGINE_URL` to the protected HTTPS ingress for the separate media engine. Do not include a path or trailing slash in `APP_ORIGIN`. Deploy the Worker:

```sh
npx wrangler deploy
```

## 4. Connect frontend health status

After the Worker has a real HTTPS URL, set the `data-api-base` attribute on the root `<html>` element in `index.html` to that public API origin. This URL is not a secret. Never put the admin bearer token in frontend HTML, JavaScript, local storage, or a public build variable.

The visible workspace health indicator checks only `GET /api/v1/health`. Open `/admin.html` to connect with the Worker URL and internal token, manage jobs, attest individually reviewed capabilities, and run the engine health check. The admin token is held in page memory and cleared when the page exits.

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

## Current implementation boundary

The repository includes source for the static PWA, internal Worker API, D1 migrations, durable job lifecycle, Queue dispatch/consumer, private R2 output delivery/expiry cleanup, provider eligibility gates, deterministic agent-stage activity, hourly reports, admin console, and isolated Docker media engine.

None of those Cloudflare resources or the engine are deployed by the presence of source files. No platform capability is pre-approved. Only metadata inspection and download have an engine execution path; transcript, creator-pack, and visual AI are not connected. No live end-to-end media download has been verified.

## 5. Required pre-production work

Do not announce production readiness until all items are completed and tested:

- D1 remote migrations applied and verified.
- R2 bucket and Queue producer/consumer plus dead-letter queue created and bound.
- Worker secrets and exact CORS origin configured.
- Dedicated engine hosted behind protected HTTPS ingress; host port remains loopback-only.
- Host/network egress firewall blocks private, loopback, link-local, reserved, and metadata ranges and permits only reviewed platform/CDN destinations.
- Provider-specific terms and capability evidence reviewed and registered one exact platform/operation/format at a time.
- Controlled end-to-end tests for inspect, authorized download, private output retrieval, expiry cleanup, and failure handling.
- Authentication/session/RBAC, rate limiting, quotas, privacy notice, retention policy, monitoring, and incident process reviewed.
- Public developer API remains disabled until explicit approval.

## 6. Dedicated media compute (optional, not enabled)

A real downloader/converter needs a Linux compute environment for the approved extraction adapter and FFmpeg. Cloudflare Workers alone are not that environment.

Cloudflare Containers are available only on the Workers Paid plan. Cloudflare documents a minimum $5 USD/month Workers Paid subscription, with container CPU, memory, disk, and network egress usage billed according to the current pricing schedule. The first container deployment also builds and pushes a Docker image; Cloudflare's getting-started guide requires Docker to be available to the deploy environment.

Official references:
- [Cloudflare Containers availability and overview](https://developers.cloudflare.com/containers/)
- [Cloudflare Workers and Containers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Cloudflare Containers deployment prerequisites](https://developers.cloudflare.com/containers/get-started/)

Do not enable this route or incur paid usage without the account owner's explicit approval. If the project must remain at zero hosting cost, keep media execution disabled; a free sleeping container host is not a reliable substitute for production media processing.


## 7. Optional isolated media engine

The `engine/` directory contains a Dockerized yt-dlp/FFmpeg service and validation tests. It is not deployed or connected to the Worker. Read [engine/README.md](../engine/README.md) first. The Compose file binds the host port to `127.0.0.1:8788`; put a protected HTTPS ingress or Cloudflare Tunnel in front of it. Set `UVIDS_ENGINE_TOKEN` and a narrowly reviewed `UVIDS_ALLOWED_DOMAINS`. Strict outbound egress firewall rules are mandatory because extractors may follow CDN/manifest hosts and DNS can change. No engine deployment or provider terms approval is implied by the committed code.
