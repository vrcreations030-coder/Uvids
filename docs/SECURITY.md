# Security model and known gaps

## Enforced in the current source

- All routes except public health require the internal bearer token `ADMIN_API_TOKEN`.
- CORS allows only the exact configured `APP_ORIGIN`.
- The admin console accepts only a clean HTTPS API origin (no credentials, custom port, path, query, or fragment) and requires an explicit operator trust confirmation before sending the bearer token to that origin.
- JSON request bodies are streamed and capped before parsing.
- The Worker validates HTTPS URL syntax, rejects embedded credentials and known private/reserved host literals, and does not directly fetch user-supplied media URLs.
- The isolated engine enforces an administrator-maintained domain allowlist, HTTPS on the standard port, resolves host DNS and rejects non-global addresses, accepts no cookies/netrc/local config, and limits request size, download time, and output size.
- Download jobs require explicit user rights confirmation.
- Security Guardian policy checks run before a plan is persisted; the Master Commander cannot override a deny.
- Provider routing requires exact eligible platform and provider capability rows, verification timestamps, healthy provider status refreshed within ten minutes, and reviewed provider terms.
- Failover candidates are restricted to the same exact capability tuple.
- Job creation uses idempotency keys, a durable D1 outbox, atomic job claiming, and a Queue consumer. Duplicate delivery of terminal jobs is a no-op; transient engine HTTP failures and timeouts are retried with bounded attempts and audit events, while permanent failures are recorded.
- Outputs are stored privately in R2 and delivered only through an authenticated Worker route; scheduled cleanup removes expired outputs.
- Public developer API and anonymous job submission remain disabled.

## Critical deployment requirements

- The media engine is a separate container. Bind its host port to loopback, place it behind protected HTTPS ingress/Cloudflare Tunnel, and never expose port 8788 directly.
- Host/network egress filtering is mandatory before production use. yt-dlp may follow redirects, manifests, and CDN hosts after initial URL validation; DNS may change between validation and connection. The egress layer must block private, loopback, link-local, reserved, and metadata ranges and permit only reviewed destinations.
- Use narrow `UVIDS_ALLOWED_DOMAINS` entries. Do not use wildcard suffixes for broad platform families.
- Keep `ADMIN_API_TOKEN` and `MEDIA_ENGINE_TOKEN` as secrets. Never put them in HTML, localStorage, Git, or public build variables.
- The rights confirmation and admin capability checkboxes are attestations. They do not prove ownership, consent, platform permission, or legal status.
- Admin capability registration records an evidence URL and human review statement; it does not automatically read or validate the linked policy.

## Known gaps

- Bootstrap bearer-token authentication is not full user sessions, RBAC, or per-user identity.
- No global rate limiting, abuse detection, or per-user quotas are active.
- Provider capability rows require manual review and registration; no platform is automatically eligible.
- The current engine adapter supports only metadata inspection and download. Transcription, creator packs, and visual generation are not connected.
- Agent stages are deterministic pipeline records, not independent LLM agents. Only stages that actually run are marked complete.
- Engine reachability is checked by the internal health endpoint, not by the public health endpoint.
- CI passing does not mean D1, Queues, R2, the media engine, or Cloudflare deployment have been configured.

## Non-negotiable execution rule

Do not fetch, extract, transcode, store, or deliver media unless the selected provider is eligible for the exact platform and operation, the request is authorized, and the adapter's documented terms permit that operation. Never bypass DRM, login walls, private-account controls, paywalls, or other access restrictions.
