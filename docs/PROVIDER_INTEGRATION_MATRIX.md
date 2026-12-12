# Uvids PRO — Provider Integration Matrix

Last reviewed: 2026-12-12

This document distinguishes a software adapter from a verified, live provider. A platform is not enabled merely because its domain appears in the catalog.

## Current repository facts

- The Worker already has an internal-only API, D1 job state, Queue dispatch, R2 output storage, provider capability attestations, health checks, and a separate isolated media-engine client.
- The engine uses yt-dlp for public URL inspection and download and FFmpeg for media post-processing where configured by the image.
- The engine is not deployed or connected to the Worker until a protected HTTPS engine host, matching engine token, and Cloudflare bindings/secrets are configured.
- The current API contract supports only `inspect` and `download` execution. Transcript and creator-pack jobs are not yet implemented.
- No provider should be marked healthy/eligible until the exact platform + operation + access mode + format has been tested and its terms reviewed.

## Provider strategy

| Capability | Preferred implementation | Credentials / infrastructure | Enablement gate |
|---|---|---|---|
| Public media metadata | Isolated yt-dlp engine | Dedicated protected compute; no browser cookies | Real per-platform test; domain/CDN egress policy; provider capability attestation |
| Public media download | Isolated yt-dlp engine | Dedicated compute, FFmpeg, private R2 bucket, Queue, D1 | Rights confirmation; exact operation and format verified; output MIME/size/signature checks |
| MP4 merge / audio extraction | FFmpeg in isolated engine | FFmpeg installed in container | Validate codecs, container, output signature, duration and size |
| Speech-to-text | Cloudflare Workers AI Whisper / Whisper large-v3-turbo | Workers AI binding `AI`; usage is metered | Add async transcription job, chunk long media, enforce audio size/duration and cost limits |
| Alternative speech-to-text | NVIDIA Speech NIM / Riva ASR | Separately hosted compatible NIM service and NGC credentials; GPU-backed host | Confirm selected model's REST/gRPC/WebSocket contract and health before routing |
| Summary / title / description / hashtags | Pluggable LLM provider adapter | Server-side provider secret or Workers AI binding | Prompt/output validation, rate limits, cost caps, generated-content labels |
| Captions already supplied by source | Source caption extraction via approved extractor | Same engine and per-platform capability review | Do not assume every video has captions or captions are downloadable |
| Thumbnail concept | Text/image model adapter | Optional model provider credentials | Concept generation only unless source-image rights and asset handling are verified |

## Platform support policy

The yt-dlp supported-sites catalogue is a discovery list, not a service-level guarantee. Its maintainers explicitly warn that sites can break as platforms change and that the only reliable check is to try the exact URL. Uvids must therefore report support per tested operation, not claim universal support.

Initial candidate platform families in the repository: YouTube, Instagram, TikTok, Facebook, Vimeo, X, Reddit, Twitch, Dailymotion, SoundCloud, Pinterest, LinkedIn, Snapchat, Rumble, Kick, Bandcamp, Mixcloud, Threads, Tumblr, Bilibili and Odysee. RedNote/Xiaohongshu should be added only after a current extractor and exact public-page test are verified.

For each platform, register capabilities independently:
- `inspect + public_page + metadata`
- `download + public_page + Original quality`
- `download + public_page + 1080p`
- `download + public_page + 720p`
- `download + public_page + Audio · MP3`

A capability is disabled by default. No login cookies, session reuse, private posts, DRM circumvention, paywall bypass, or access-control evasion is allowed. A public URL does not prove copyright ownership; download processing requires a user rights attestation and must comply with applicable platform terms and law.

## Required Cloudflare configuration

- Worker: `ADMIN_API_TOKEN`, `APP_ORIGIN`, `MEDIA_ENGINE_URL`, `MEDIA_ENGINE_TOKEN`
- D1 binding: `DB` with all migrations applied
- Queue producer and consumer: `MEDIA_JOBS_QUEUE`
- Private R2 binding: `MEDIA_BUCKET`
- Optional Workers AI binding: `AI` for transcription and text generation models supported by the account
- Engine host: `UVIDS_ENGINE_TOKEN`, exact reviewed `UVIDS_ALLOWED_DOMAINS`, FFmpeg and yt-dlp
- Host firewall: outbound allowlist for reviewed platform and CDN hosts; input-host validation alone is not a complete SSRF defence.

Never place provider secrets or the internal admin token in `index.html`, browser JavaScript, public environment variables, or a public repository.

## API contract changes required before launch

1. Add asynchronous `transcribe` and `creator_pack` task handlers; persist job status and output metadata.
2. Add audio extraction/normalization and bounded chunking before transcription.
3. Add Workers AI and optional NVIDIA provider adapters behind a server-side router.
4. Add provider health, quota, retry, circuit-breaker, timeout and cost telemetry.
5. Add transcript and creator-pack output validation and authenticated retrieval.
6. Remove all demo/fallback download links. A success response must reference a verified stored object.
7. Keep public developer API disabled. The current internal/admin-only access boundary remains in force.

## Verification checklist

- [ ] Worker and engine are deployed with private authenticated ingress.
- [ ] D1, Queue, dead-letter Queue and private R2 are bound and tested.
- [ ] Each platform/operation/format has an evidence record and exact test result.
- [ ] Real download output bytes are stored, re-read and verified before success.
- [ ] Transcript model request and response tested with a short known audio sample.
- [ ] Hindi and English transcript quality checked separately.
- [ ] Long audio chunking, retries, cancellation and timeout tested.
- [ ] Cost, file-size, duration, concurrency and retention limits enforced.
- [ ] No credentials or source URLs are written to logs.
- [ ] Mobile download flow and authenticated private output retrieval tested.
