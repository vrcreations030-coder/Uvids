# Worker API foundation

## Routes
- GET /api/v1/health — public, non-sensitive service status.
- GET /api/v1/agents — internal token required; returns the ten planned agent definitions.
- GET /api/v1/platforms — internal token required; lists declared platform domains and adapter connection state.
- POST /api/v1/media/inspect — internal token required; validates URL syntax and basic host policy only. It does not fetch media or resolve DNS.

## Required deployment configuration
- Set APP_ORIGIN to the exact frontend origin before enabling browser calls.
- Set ADMIN_API_TOKEN as a Worker secret. Never put it in source code or frontend JavaScript.
- Keep the Worker private to the intended frontend/admin origin and add proper authentication/session management before production.

## Important limitations
This is a gateway foundation, not a production media downloader. Platform adapters, DNS-aware SSRF protection for outbound fetches, user sessions/RBAC, D1, Queues, R2, Durable Objects, provider health, agent execution, and telemetry are not implemented yet. The URL inspection endpoint performs no outbound network request, so it cannot claim that a URL is downloadable.

## Local syntax check
Run `npx wrangler deploy --dry-run` from this directory after installing Wrangler in a development environment. Do not deploy until required secrets and origin are configured.


## Hourly report scheduler

The Worker has an hourly Cron Trigger. With a D1 `DB` binding and migrations applied, it stores a deterministic operational snapshot in `hourly_reports`. This is not yet an AI Secretary or outbound notification system.
