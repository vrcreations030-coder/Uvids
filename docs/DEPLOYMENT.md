# Uvids PRO deployment and upgrade checklist

**Existing deployment baseline:** The project owner confirms that Uvids is already deployed on Cloudflare. Use the existing Pages project and Worker as the production baseline; do not create a duplicate project or treat this guide as a first-time deployment. The manual GitHub Actions workflows below are guarded upgrade/release paths for publishing newer repository code to those existing resources. Confirm the exact existing project names, Worker origin, bindings, and secrets before running either workflow. A successful code build is not proof that the live download engine works.

This guide separates the static studio, internal Worker API, Cloudflare data services, and isolated media engine. Only configuration and live behavior verified against the Cloudflare account should be marked production-ready.

## 1. Static studio

For the existing Cloudflare Pages deployment, preserve the current project and custom domain configuration. When releasing this repository upgrade, publish the validated static artifact to that same Pages project. Confirm these paths resolve over HTTPS:

Cloudflare Pages reads the root `_headers` file. It applies baseline browser security headers and a restrictive Content Security Policy; `/admin.html` is marked `no-store` and `noindex`. The current pages use inline scripts/styles, so the policy allows inline script/style execution. A later hardening pass should move these blocks into same-origin files or use hashes/nonces before removing `unsafe-inline`. If deploying to another static host, configure equivalent response headers there.

- `/` and `/index.html`
- `/manifest.webmanifest`
- `/favicon.svg`
- `/sw.js`
- `/admin.html`

The admin page is a static UI shell, not an access-control boundary. Protect `/admin.html` with a Cloudflare Access self-hosted application (or equivalent) before public deployment. The Worker independently protects admin API routes with its bearer token. The page includes `noindex,nofollow`, which is not a substitute for Access.

### Optional GitHub Actions deployment for the static studio

A separate manual-only workflow is available at **Actions → Deploy Uvids Static Studio → Run workflow**. It publishes only the static runtime files (`index.html`, `admin.html`, `favicon.svg`, `manifest.webmanifest`, `sw.js`, and `_headers`) into a clean `dist/` directory; it deliberately excludes Worker source, engine code, docs, and repository configuration.

Before running this upgrade workflow, verify the GitHub `production` environment points to the already-existing Cloudflare account/project and contains:
- Secret `CLOUDFLARE_API_TOKEN` (Cloudflare Pages:Edit permission for the target account).
- Secret `CLOUDFLARE_ACCOUNT_ID`.
- Variable `CLOUDFLARE_PAGES_PROJECT_NAME` (the exact existing Pages project name).
- Variable `UVIDS_API_BASE` (the clean HTTPS origin of the already-deployed Worker, e.g. `https://uvids-pro-api.example.workers.dev`).

The workflow is manual-only and requires typing exactly `DEPLOY`. It validates `UVIDS_API_BASE` and injects it into the public studio at build time. It does not create a Pages project. Protect `/admin.html` with Cloudflare Access after publication. Do not run it until the project name and account are confirmed.

## 2. Create Cloudflare resources

In the intended Cloudflare account, create:

1. Confirm the existing D1 database and its real ID; do not create a duplicate if it is already attached to the live Worker.
2. Confirm the existing private R2 bucket; do not create a duplicate if it is already attached.
3. Confirm the existing Queue named `uvids-media-jobs`.
4. Confirm the existing dead-letter Queue named `uvids-media-dlq`.

Record the real D1 database ID. A complete binding template is provided at `worker/wrangler.example.toml`. Copy its contents into `worker/wrangler.toml` after replacing `REPLACE_WITH_REAL_D1_DATABASE_ID` and `YOUR-STATIC-SITE.pages.dev`. For a staged API-only deployment, remove or comment out `MEDIA_ENGINE_URL`; the Worker will report media execution as disabled. Add the real protected engine origin later, after the isolated engine is hosted and secured. The template includes D1, private R2, Queue producer/consumer, dead-letter queue, cron triggers, and non-secret variables. Never copy the placeholder database ID into a deployment.

From the `worker` directory, apply every migration to the remote D1 database:

```sh
npx wrangler d1 migrations apply uvids-pro --remote
```

Do not deploy with placeholder database IDs or uncreated resource bindings. After populating `worker/wrangler.toml`, run `python3 worker/test/deployment_preflight.py worker/wrangler.toml` from the repository root. This catches missing bindings, placeholder origins, non-standard engine ports/paths, and secrets accidentally placed in `vars`; it cannot confirm that Cloudflare resources exist.

## 3. Worker secrets and deployment

Set the admin secret using Cloudflare's secret store, never in Git or frontend variables:

```sh
npx wrangler secret put ADMIN_API_TOKEN
```

`MEDIA_ENGINE_TOKEN` is a second-stage secret: add it only after the isolated engine is hosted, its egress firewall is active, and its HTTPS ingress is protected. Until `MEDIA_ENGINE_URL` and the matching engine token are configured, media execution remains disabled.

Set `APP_ORIGIN` to the exact HTTPS origin of the static studio and `MEDIA_ENGINE_URL` to the protected HTTPS origin of the isolated engine. `APP_ORIGIN` must not include a path or trailing slash. Optionally set `MAX_MEDIA_OUTPUT_BYTES` as a Worker variable (default: 1 GiB); Worker independently enforces this cap while streaming engine output to R2.

After bindings, variables, and secrets are configured:

```sh
npx wrangler deploy
```

The Worker health route reports configuration and eligible-provider counts. It does not prove the engine is reachable; use the authenticated `GET /api/v1/engine/health` route from the admin console.

## 4. Connect the studio and protect admin

After deployment, set the root `<html data-api-base="https://YOUR-WORKER-ORIGIN">` attribute in `index.html` to the public Worker origin. This API origin is not a secret.

In Cloudflare Access, create a self-hosted application for the static site's `/admin.html` path and allow only the intended administrator identity/group. Do not assume that a hidden link, noindex tag, or the Worker token protects the static HTML page itself.

Open `/admin.html`, enter the Worker HTTPS origin and internal `ADMIN_API_TOKEN`, then connect. The token is held in page memory only; never place it in the public workspace, HTML, local storage, or a public build variable.

## 5. Isolated media engine

The `engine/` directory contains a Dockerized yt-dlp/FFmpeg service. It is separate from Cloudflare Workers and must be hosted on dedicated Linux compute. Read [engine/README.md](../engine/README.md) and review [the security model](SECURITY.md) before enabling it.

- Set a strong `UVIDS_ENGINE_TOKEN`.
- Set `UVIDS_ALLOWED_DOMAINS` to narrowly reviewed hostnames only.
- Keep the container host port bound to loopback (`127.0.0.1:8788`).
- Put a protected HTTPS ingress or Cloudflare Tunnel in front of it.
- Enforce outbound firewall rules that deny private, loopback, link-local, reserved, and metadata ranges, and permit only reviewed platform/CDN destinations.
- Do not treat input hostname DNS validation as a complete SSRF defense: yt-dlp can follow redirects, manifests, and CDN hosts, and DNS can change between validation and connection.

A public URL is not proof of ownership. Download requires explicit rights confirmation and an individually reviewed platform/provider capability. Never bypass DRM, login walls, private content, paywalls, or access controls.

## 6. Required pre-production verification

Before enabling real users or media execution, verify all of the following:

- D1 migrations are applied remotely and the expected tables exist.
- R2, Queue producer/consumer, and dead-letter queue bindings are live.
- Worker secrets and exact-origin CORS are configured.
- Cloudflare Access protects the static admin path.
- The isolated engine is reachable only through protected HTTPS ingress and has strict egress filtering.
- Each exact platform/operation/access-mode/format capability has current terms and technical evidence reviewed by an administrator.
- The engine health check succeeds and provider health is recorded.
- Controlled tests pass for metadata inspection, authorized download, private R2 retrieval, 24-hour expiry cleanup, cancellation, retry, and failure paths.
- Authentication/session/RBAC, rate limits, quotas, privacy notice, retention policy, monitoring, abuse handling, and incident process have been reviewed.

No platform is pre-approved by the platform catalog. Capability registration is a human attestation, not an automated legal review. Public anonymous jobs and the public developer API remain disabled until explicitly approved.

## 7. Cost and compute decision

Cloudflare Workers alone are not a suitable environment for long-running yt-dlp/FFmpeg media processing. A dedicated Linux host or supported container service is required. Cloudflare Containers are a paid capability; check the current Cloudflare pricing and account requirements before enabling it. Do not incur paid usage without the account owner's explicit approval.

Official references:
- [Cloudflare Containers overview](https://developers.cloudflare.com/containers/)
- [Cloudflare Workers and Containers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Cloudflare Containers deployment prerequisites](https://developers.cloudflare.com/containers/get-started/)

If the project must remain at zero hosting cost, keep media execution disabled until a reliable compute option is available. A free sleeping container host is not a production-grade substitute.
