# Uvids PRO — Internal API Contract (v1)

All routes except `GET /api/v1/health` are internal/admin-only. Send `Authorization: Bearer <token>` using the Worker secret `ADMIN_API_TOKEN`. Never expose this token in public frontend code or build variables.

## Health

`GET /api/v1/health`

Returns Worker identity, D1/engine/queue/storage configuration flags, count of provider capabilities that pass both platform and provider eligibility checks, `agentsOperational`, and public developer API state. The health endpoint is configuration/registry status; use the internal engine health route to check engine reachability.

## Catalog and operations

- `GET /api/v1/agents` — planned role catalog; not proof of operational AI agents.
- `GET /api/v1/platforms` — recognized platform domains; not proof of extraction support.
- `GET /api/v1/ops/summary` — job, agent-task, provider, platform, and recent security-event counts; D1 required.
- `GET /api/v1/reports/hourly/latest` — latest deterministic scheduled operations report; D1 required.

## Plan a task

`POST /api/v1/orchestrator/plan`

Example:

```json
{
  "task": "inspect",
  "publicMedia": true,
  "description": "Inspect a public URL I am allowed to use"
}
```

Returns a plan only. It does not run agents or contact providers. Processing tasks require `rightsConfirmed: true`; this is a user attestation, not proof of rights. Provider terms and capability checks remain mandatory.

## Create a job

`POST /api/v1/jobs` requires D1.

Inspect example:

```json
{
  "task": "inspect",
  "url": "https://public.example/video",
  "publicMedia": true
}
```

Download example:

```json
{
  "task": "download",
  "url": "https://public.example/video",
  "publicMedia": true,
  "rightsConfirmed": true,
  "format": "720p"
}
```

Supported download formats: `Original quality`, `1080p`, `720p`, `Audio · MP3`. Optional `Idempotency-Key` header accepts 8–128 characters from `A-Z a-z 0-9 . _ : -`.

The endpoint creates a durable queued job and planned agent tasks. If a Queue binding is present, it sends a message; otherwise the job remains queued. Execution still requires an eligible provider, reachable engine, and (for downloads) R2 storage.

Current engine dispatch supports only `inspect` and `download`. `transcribe` and `creator_pack` are not connected to execution.

## Read, cancel, and retrieve output

- `GET /api/v1/jobs/:id` — returns job, nullable persisted `error_code`, ordered agent task states, activity timeline, metadata, output metadata, and a private download path when available.
- `POST /api/v1/jobs/:id/cancel` — cancels queued jobs only.
- `GET /api/v1/jobs/:id/download` — authenticated proxy to private R2 output; output expires after 24 hours and is not exposed as a public object URL.

## Provider routing

`POST /api/v1/providers/route`

Example:

```json
{
  "platformId": "youtube",
  "operation": "inspect",
  "accessMode": "public_page",
  "format": "metadata"
}
```

A provider is eligible only when the exact platform capability and provider capability rows are both marked eligible with verification timestamps, the provider is healthy, and provider terms have a review timestamp. Provider health must have been checked within the last ten minutes. Failover candidates must match the exact same capability tuple.

## Admin capability attestation

`POST /api/v1/admin/provider-capabilities`

Example:

```json
{
  "platformId": "youtube",
  "operation": "inspect",
  "accessMode": "public_page",
  "format": "metadata",
  "evidenceUrl": "https://official.example/policy",
  "termsReviewed": true,
  "capabilityVerified": true
}
```

The endpoint records one exact public-page capability and sets the engine provider to configured. The admin must have personally reviewed the linked terms and verified that exact operation/format. The API does not independently interpret legal terms or validate the evidence content. After registration, call the engine health route.

## Engine health and metadata inspection

- `GET /api/v1/engine/health` — internal; calls the server-configured HTTPS engine endpoint. If it reports ready and the provider has a terms review timestamp, provider health is recorded.
- `POST /api/v1/media/engine/inspect` — internal; requires D1, engine config, and an exact eligible inspect capability. Retrieves metadata only; no media download starts.

## Policy boundary

Only publicly accessible media and operations permitted by applicable terms are in scope. No DRM circumvention, login/session reuse, private-content extraction, paywall bypass, or access-control evasion. Rights confirmation is not legal verification. Public developer API remains disabled.
