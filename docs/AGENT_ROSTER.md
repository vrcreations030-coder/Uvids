# Uvids PRO — Owner & Agent Operating Model

## Ownership
**Veer Singh — Owner & Founder.** The Owner retains final authority over production deployment, provider approvals, public API access, spending, and policy exceptions. No agent may override a Security Guardian veto.

## Named team

| Person | Product role | Responsibility |
|---|---|---|
| BHOOPENDRA PATEL | Master Commander | Coordinates the task plan and reports blocked stages. |
| Payal Shrivas | Platform Intelligence | Identifies the source platform and checks registered capabilities. |
| Rishabh Shrivas | Media Extraction | Handles eligible public-media extraction through approved adapters. |
| Kanishta Chaudhary | Secretary & Operations | Owns hourly operations summaries, incident escalation, and Owner-facing reports. |
| Ashish Awasthi | Security & QA | Applies the independent policy veto and checks output quality. |
| Gopal Shukla | Media Processing | Processes media and verifies output constraints. |
| Sachin Patel | Transcript AI | Handles transcription, captions, and translation when an approved provider is connected. |
| Ankita Mishra | Creator Intelligence | Produces creator metadata when an approved AI provider is connected. |
| Nitesh Kumar | Thumbnail & Visual AI | Handles thumbnail/visual tasks when an approved provider is connected. |
| Vicky Shrivas | API Routing | Chooses only providers with verified capability, terms, and recent health evidence. |

## Standard task flow

1. Owner or authorized operator submits a task.
2. Master Commander coordinates the deterministic plan.
3. Security & QA evaluates the request independently; a veto stops the plan.
4. Platform Intelligence identifies the platform and checks registered capability.
5. API Routing selects a provider only when all eligibility and health checks pass.
6. Media Extraction and Media Processing handle an eligible download task.
7. Transcript, Creator, and Visual roles run only after their respective provider adapters are connected and approved.
8. Secretary & Operations compiles the operational summary and escalates failures to the Owner.

## Secretary report contents

- Reporting period and generation time.
- Job counts by state and agent task counts by state.
- Provider health/readiness and whether media execution is enabled.
- Security events and retry/failure signals.
- Blockers requiring Owner action.

## Operational truth and safety boundaries

- The named roles are assignments in the product, not separate human accounts or autonomous LLM agents.
- Current orchestration and hourly reports are deterministic backend workflows; they do not imply that an AI model has independently reasoned or sent a message.
- Transcript, Creator, and Visual provider integrations are not connected yet.
- A platform appearing in the catalog does not mean extraction is supported. Only individually reviewed capabilities can be enabled.
- Public accessibility and a user's rights confirmation are attestations, not proof of copyright permission.
- DRM, private content, login-wall, and access-control bypass are out of scope.
- No production job should be marked successful until a real provider result and stored output have been validated.
- Production deployment, paid infrastructure, provider enablement, and public API activation require Owner approval.

## Current readiness

See [PROJECT_STATUS.md](../PROJECT_STATUS.md) for the verified deployment checklist and outstanding Cloudflare/engine prerequisites.
