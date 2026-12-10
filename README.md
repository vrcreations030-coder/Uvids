# Uvids PRO

A public-media workflow and creator intelligence platform by BASARI INFOTECH.

## Product principles
- Support publicly accessible media only, subject to platform terms, copyright, and provider capabilities.
- Never bypass DRM, private content, login walls, passwords, or access controls.
- Never show a download as successful until a real provider result has been validated.
- Internal/admin API access first. Public developer API remains disabled until explicitly approved.
- Keep privileged credentials server-side; never ship secrets to the browser.

## Initial build plan
1. Frontend studio and honest capability/status UX.
2. API gateway, authentication, policy enforcement, and job lifecycle.
3. Master Orchestrator with ten bounded agents and a Security Guardian veto.
4. Platform capability registry and compliant provider adapters.
5. Dedicated media workers for extraction/FFmpeg workloads.
6. Creator AI, transcripts, visual assets, and delivery.
7. Admin observability, cost controls, audit trail, and hourly Secretary reports.

## Agent roles
1. Master Commander — planning and task coordination.
2. Security Guardian — independent policy/security veto.
3. Platform Intelligence — URL and capability detection.
4. API Router — eligible provider selection and failover.
5. Media Extraction — authorized public-media resolution.
6. Media Processing — conversion and output verification.
7. Transcript AI — captions, speech-to-text, translation.
8. Creator AI — titles, descriptions, summaries, hashtags.
9. Visual AI — thumbnail concepts and visual assets.
10. Secretary Agent — hourly operational reports and recommendations.

Agents are not considered operational until their tools, permissions, telemetry, and tests are implemented.

## Status
This repository was initially empty. The first commit establishes the project baseline. The current frontend is a UI foundation; it does not claim that a media extraction backend or provider integrations are connected.

## Planned infrastructure
Cloudflare Workers for edge/API control, D1 for relational state, Queues for background jobs, R2 for temporary outputs, Durable Objects where atomic coordination/rate limiting is needed, and dedicated compute for heavy media processing.

## Development
The first milestone is a dependency-free responsive frontend. Backend infrastructure and provider credentials will be added in later milestones after implementation and verification.

## Security
Report security issues privately to the repository owner. Do not publish secrets, API keys, session cookies, or private media URLs in issues.
