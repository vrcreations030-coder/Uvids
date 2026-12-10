# Security model and known gaps

## Enforced in the current Worker foundation

- All non-health API routes require an internal bearer token stored as the Worker secret `ADMIN_API_TOKEN`.
- CORS reflects only the exact configured `APP_ORIGIN`; other origins receive no allow-origin permission.
- JSON request bodies are read as streams and capped per route before parsing.
- URL inspection accepts HTTPS only, rejects embedded URL credentials, and rejects known local, private, reserved, and metadata host literals.
- URL inspection does not perform a network request, follow redirects, resolve DNS, or fetch a media URL.
- Job creation requires an explicit public-media declaration. Processing tasks also require an explicit rights confirmation attestation.
- A separate deterministic Security Guardian module evaluates each request before the orchestrator creates a plan. Its veto cannot be overridden by the Master Commander; denied decisions are recorded in D1 when available.
- Provider selection is restricted to exact capability matches, verified evidence, healthy status, and reviewed terms.
- Provider failover candidates are drawn from the same exact capability tuple; failover is not a way around a platform restriction.
- The public developer API is not enabled.

## Important limitations

- A bearer token is a bootstrap internal credential, not a complete user identity, session, role, or audit system.
- No global rate limiting or abuse detection is active yet.
- The private-host check is a preflight guard for a syntax-only endpoint. It is not a sufficient SSRF defense for future outbound requests.
- Before any server-side URL fetch, a provider adapter must use a strict host allowlist, resolve and validate all DNS answers, re-check every redirect target, reject private/reserved IPv4 and IPv6 ranges, defend against DNS rebinding, limit response size and time, and avoid forwarding credentials.
- The rights confirmation field is user attestation only. It does not prove copyright ownership, consent, or platform permission.
- Capability registry rows must be populated from real documentation and reviewed evidence; empty or unverified rows must not route to a provider.
- D1 persistence, queue processing, provider adapters, extraction, FFmpeg, R2 retention, and production monitoring are not yet active.

## Non-negotiable execution rule

Do not fetch, extract, transcode, store, or deliver a media asset unless the chosen provider is eligible for the exact platform and operation, the request is authorized, and the adapter's documented terms permit that operation. Do not bypass DRM, login walls, private-account controls, paywalls, or other access restrictions.


## Isolated media engine safeguards and residual risk

The optional `engine/` container requires an administrator-maintained domain allowlist, HTTPS URLs without embedded credentials, global DNS answers at validation time, explicit rights confirmation for downloads, fixed output-format choices, file-size/time limits, and no cookies, netrc, or local yt-dlp config. Its bearer token is compared with a constant-time function and access logs omit URL/query and authorization values.

This does not fully solve SSRF: yt-dlp may follow redirects, manifests, and CDN hosts, and DNS may change between validation and connection. The container must remain private and be deployed with host/network egress filtering that blocks private, loopback, link-local, reserved, and metadata ranges and permits only reviewed destinations. Do not connect it to the Worker until those controls and platform-specific capability evidence are in place.
