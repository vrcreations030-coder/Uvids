# KITTU Automation — Staged Rollout

This plan separates working automation from future AI-powered autonomy.

## Stage 1 — Safe foundation
- KITTU role, mission, modes, approval rules, and reporting contract.
- Daily scheduled repository health workflow and manual dispatch.
- Existing CI remains the source of truth for comprehensive checks.
- No secrets, deployments, provider activation, or automatic merges.

## Stage 2 — Research intelligence
Connect an approved public-web research provider. Monitor official competitor pages/changelogs, platform/provider docs and deprecations, yt-dlp and FFmpeg releases/security advisories, maintained open-source projects and licenses, and Cloudflare runtime release notes.

Every finding must include a source URL, observation date, confidence, relevance, license/terms note, and proposed action. Respect robots policies, rate limits, terms, and access boundaries. Do not bypass login, DRM, CAPTCHAs, or rate limits.

## Stage 3 — Sandboxed development agent
Connect an approved model runtime and short-lived isolated coding workspace. Read repository files and CI output; write only to a dedicated feature branch; run tests without production secrets; produce a diff, test report, risk summary, and rollback notes; open draft PRs only.

Use task timeouts, retry limits, token/cost budgets, dependency/license checks, and audit logs.

## Stage 4 — Verified operations intelligence
Connect real telemetry and alerts for queue depth, retry/DLQ counts, job failures, engine health, provider evidence freshness, Worker/API latency, D1/R2 usage, and configured limits. Never expose media URLs, tokens, or personal data in reports.

## Stage 5 — Owner-controlled release
Require PR review and Security Guardian checks; protect the production environment with Veer Singh as approver; require exact release confirmation; run smoke tests and verify rollback readiness. KITTU may prepare a release but cannot approve or execute it independently.

## Current status
Stage 1 is the only stage implemented by this foundation change. Stages 2–5 require explicit provider/runtime/account setup and end-to-end tests. Scheduled CI health checks do not equal autonomous AI research or coding.
