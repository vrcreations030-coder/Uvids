import { createPlan } from "./orchestrator.js";
import { selectEligibleProviders } from "./provider-router.js";
import { inspectMediaOutput, createBoundedMediaStream } from "./output-guard.js";
import { fetchPublicMetadataFallback, runCreatorPack, runTranscription, runVisualIntelligence, sanitizeHttpsPublicUrl } from "./ai-toolkit.js";
import { isAccessAuthConfigured, verifyCloudflareAccess } from "./access-auth.js";

const AGENTS = [
  ["master-commander", "BHOOPENDRA PATEL · AI Commander", "Coordinates all specialist roles; cannot override the independent security veto."],
  ["security-guardian", "Ashish Awasthi · Security Guardian", "Independent security and policy veto; enforces public-media and SSRF boundaries."],
  ["platform-intelligence", "Payal Shrivas · Platform Intelligence", "Detects platform and declared capabilities."],
  ["api-router", "Vicky Shrivas · API Routing", "Selects eligible providers using capability and health data."],
  ["media-extraction", "Rishabh Shrivas · Media Extraction", "Resolves supported public media through approved adapters."],
  ["media-processing", "Gopal Shukla · Media Processing", "Processes media outputs and converts audio via FFmpeg."],
  ["quality-assurance", "Ashish Awasthi · Quality Assurance", "Validates output integrity with FFprobe metadata, MIME/size checks, and R2 verification."],
  ["transcript-ai", "Sachin Patel · Transcript AI", "Captions, speech-to-text, and SRT/VTT export."],
  ["creator-ai", "Ankita Mishra · Creator Intelligence", "Titles, descriptions, summaries, and hashtags."],
  ["visual-intelligence", "Nitesh Kumar · Thumbnail & Visual AI", "Metadata-based thumbnail briefs, concepts, and alt-text (text-only unless vision model connected)."],
  ["secretary-agent", "Kanishta Chaudhary · Secretary & Operations", "Hourly operational reports, anomaly alerts, task monitoring, and recovery visibility."]
];

const PLATFORMS = [
  { id: "youtube", name: "YouTube", domains: ["youtube.com", "youtu.be"], status: "adapter-not-connected" },
  { id: "instagram", name: "Instagram", domains: ["instagram.com"], status: "adapter-not-connected" },
  { id: "tiktok", name: "TikTok", domains: ["tiktok.com"], status: "adapter-not-connected" },
  { id: "facebook", name: "Facebook", domains: ["facebook.com", "fb.watch"], status: "adapter-not-connected" },
  { id: "vimeo", name: "Vimeo", domains: ["vimeo.com"], status: "adapter-not-connected" },
  { id: "x", name: "X", domains: ["x.com", "twitter.com"], status: "adapter-not-connected" },
  { id: "reddit", name: "Reddit", domains: ["reddit.com"], status: "adapter-not-connected" },
  { id: "twitch", name: "Twitch", domains: ["twitch.tv"], status: "adapter-not-connected" },
  { id: "dailymotion", name: "Dailymotion", domains: ["dailymotion.com"], status: "adapter-not-connected" },
  { id: "soundcloud", name: "SoundCloud", domains: ["soundcloud.com"], status: "adapter-not-connected" },
  { id: "pinterest", name: "Pinterest", domains: ["pinterest.com", "pin.it"], status: "adapter-not-connected" },
  { id: "linkedin", name: "LinkedIn", domains: ["linkedin.com"], status: "adapter-not-connected" },
  { id: "snapchat", name: "Snapchat", domains: ["snapchat.com"], status: "adapter-not-connected" },
  { id: "rumble", name: "Rumble", domains: ["rumble.com"], status: "adapter-not-connected" },
  { id: "kick", name: "Kick", domains: ["kick.com"], status: "adapter-not-connected" },
  { id: "bandcamp", name: "Bandcamp", domains: ["bandcamp.com"], status: "adapter-not-connected" },
  { id: "mixcloud", name: "Mixcloud", domains: ["mixcloud.com"], status: "adapter-not-connected" },
  { id: "threads", name: "Threads", domains: ["threads.net"], status: "adapter-not-connected" },
  { id: "tumblr", name: "Tumblr", domains: ["tumblr.com"], status: "adapter-not-connected" },
  { id: "bilibili", name: "Bilibili", domains: ["bilibili.com", "b23.tv"], status: "adapter-not-connected" },
  { id: "odysee", name: "Odysee", domains: ["odysee.com"], status: "adapter-not-connected" },
  { id: "rednote", name: "RedNote", domains: ["xiaohongshu.com", "xhslink.com"], status: "adapter-not-connected" }
];

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
});

function secureEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isPrivateHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h === "metadata.google.internal") return true;
  if (h.includes(":")) {
    return h === "::" || h === "::1" || h.startsWith("::ffff:") ||
      h.startsWith("fc") || h.startsWith("fd") ||
      h.startsWith("fe8") || h.startsWith("fe9") || h.startsWith("fea") || h.startsWith("feb") ||
      h.startsWith("ff") || h.startsWith("2001:db8:");
  }
  const parts = h.split(".");
  if (parts.length !== 4 || parts.some(p => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return false;
  const [a,b,c] = parts.map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113);
}

function platformFor(host) {
  return PLATFORMS.find(p => p.domains.some(d => host === d || host.endsWith("." + d))) || null;
}

function parseEngineBaseUrl(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
        parsed.port !== "" || parsed.pathname !== "/" || parsed.search || parsed.hash ||
        isPrivateHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = env.APP_ORIGIN;
  const headers = { "Vary": "Origin" };
  if (origin && allowed && origin === allowed) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Access-Control-Allow-Headers"] = "Authorization, Cf-Access-Jwt-Assertion, Content-Type, Idempotency-Key";
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
  }
  return headers;
}

function unauthorized() {
  return json({ error: "unauthorized", message: "Valid internal API credentials are required." }, 401);
}

async function readJsonLimited(request, maxBytes) {
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > maxBytes) return { ok: false, error: "payload_too_large" };
  if (!request.body) return { ok: false, error: "invalid_json" };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel(); return { ok: false, error: "payload_too_large" }; }
      chunks.push(value);
    }
  } catch { return { ok: false, error: "invalid_json" }; }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) }; }
  catch { return { ok: false, error: "invalid_json" }; }
}
async function logSecurityDecision(env, task, policyCode) {
  if (!env.DB) return;
  try {
    await env.DB.prepare("INSERT INTO security_events (id, severity, event_type, subject_id, detail_json, created_at) VALUES (?, 'medium', 'policy.veto', ?, ?, ?)")
      .bind(crypto.randomUUID(), typeof task === "string" ? task.slice(0, 64) : "unknown", JSON.stringify({ policyCode }), new Date().toISOString()).run();
  } catch {
    // Security logging must not turn a denied request into an allowed one or leak request content.
  }
}

function computeAgentOperationalStatus(env, readiness) {
  const hasDb = Boolean(env.DB);
  const hasAi = Boolean(env.AI_API_BASE && env.AI_API_KEY);
  const statusMap = {
    "master-commander": hasDb,
    "security-guardian": true,
    "platform-intelligence": true,
    "api-router": hasDb,
    "media-extraction": Boolean(readiness.mediaExecutionEnabled),
    "media-processing": Boolean(readiness.mediaExecutionEnabled),
    "quality-assurance": Boolean(readiness.mediaExecutionEnabled),
    "transcript-ai": Boolean(hasAi && readiness.mediaExecutionEnabled),
    "creator-ai": Boolean(hasDb),
    "visual-intelligence": Boolean(hasDb),
    "secretary-agent": hasDb
  };
  return statusMap;
}

async function sendOpsAlertIfNeeded(env, report) {
  const webhookUrl = sanitizeHttpsPublicUrl(env?.OPS_ALERT_WEBHOOK_URL, 2048);
  if (!webhookUrl) return { sent: false, reason: "webhook_not_configured" };
  const hasAnomaly =
    report.failedJobs > 0 ||
    report.securityEventsCount > 0 ||
    report.staleJobsRecovered > 0 ||
    report.qaFailures > 0 ||
    report.unhealthyProviders > 0;
  if (!hasAnomaly) return { sent: false, reason: "no_anomalies" };
  const payload = {
    service: "uvids-pro-api",
    event: "secretary.ops_alert",
    periodStart: report.periodStart,
    periodEnd: report.periodEnd,
    failedJobs: report.failedJobs,
    securityEvents: report.securityEventsCount,
    staleJobsRecovered: report.staleJobsRecovered,
    qaFailures: report.qaFailures,
    unhealthyProviders: report.unhealthyProviders,
    mediaExecutionEnabled: report.mediaExecutionEnabled
  };
  const now = new Date().toISOString();
  try {
    const resp = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000)
    });
    const ok = resp.ok;
    await env.DB.prepare("INSERT INTO audit_logs (id, event_type, detail_json, created_at) VALUES (?, ?, ?, ?)")
      .bind(crypto.randomUUID(), ok ? "report.alert_sent" : "report.alert_failed", JSON.stringify({ status: resp.status }), now).run().catch(() => {});
    return { sent: ok, status: resp.status };
  } catch {
    await env.DB.prepare("INSERT INTO audit_logs (id, event_type, detail_json, created_at) VALUES (?, 'report.alert_failed', ?, ?)")
      .bind(crypto.randomUUID(), JSON.stringify({ reason: "webhook_unreachable" }), now).run().catch(() => {});
    return { sent: false, reason: "webhook_unreachable" };
  }
}

async function writeHourlyReport(env, scheduledTime) {
  if (!env.DB) return { stored: false, reason: "database_not_configured" };
  const instant = Number.isFinite(Number(scheduledTime)) ? new Date(Number(scheduledTime)) : new Date();
  const start = new Date(instant);
  start.setUTCMinutes(0, 0, 0);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const periodStart = start.toISOString();
  const periodEnd = end.toISOString();
  const generatedAt = new Date().toISOString();
  const [jobs, tasks, providers, security, agentBreakdown, failedJobsRow, recoveryRow, qaFailRow, readiness] = await Promise.all([
    env.DB.prepare("SELECT state, COUNT(*) AS total FROM media_jobs GROUP BY state").all(),
    env.DB.prepare("SELECT state, COUNT(*) AS total FROM agent_tasks GROUP BY state").all(),
    env.DB.prepare("SELECT status, COUNT(*) AS total FROM provider_registry GROUP BY status").all(),
    env.DB.prepare("SELECT severity, COUNT(*) AS total FROM security_events WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?) GROUP BY severity").bind(periodStart, periodEnd).all(),
    env.DB.prepare("SELECT agent_id, state, COUNT(*) AS total FROM agent_tasks GROUP BY agent_id, state").all(),
    env.DB.prepare("SELECT COUNT(*) AS total FROM media_jobs WHERE state = 'failed' AND datetime(updated_at) >= datetime(?) AND datetime(updated_at) < datetime(?)").bind(periodStart, periodEnd).first().catch(() => null),
    env.DB.prepare("SELECT COUNT(*) AS total FROM audit_logs WHERE event_type IN ('job.stale_recovered','job.stale_failed') AND datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?)").bind(periodStart, periodEnd).first().catch(() => null),
    env.DB.prepare("SELECT COUNT(*) AS total FROM agent_tasks WHERE agent_id = 'quality-assurance' AND state = 'failed' AND datetime(updated_at) >= datetime(?) AND datetime(updated_at) < datetime(?)").bind(periodStart, periodEnd).first().catch(() => null),
    getMediaReadiness(env)
  ]);
  const agentRows = agentBreakdown.results || [];
  const operationalMap = computeAgentOperationalStatus(env, readiness);
  const agents = AGENTS.map(([id, name, responsibility]) => ({
    id, name, responsibility,
    tasks: agentRows.filter(row => row.agent_id === id).reduce((sum, row) => sum + Number(row.total || 0), 0),
    states: Object.fromEntries(agentRows.filter(row => row.agent_id === id).map(row => [row.state, Number(row.total || 0)])),
    operational: Boolean(operationalMap[id])
  }));
  const agentsOperational = agents.filter(a => a.operational).length;
  const failedJobs = failedJobsRow && Number.isFinite(Number(failedJobsRow.total))
    ? Number(failedJobsRow.total)
    : (jobs.results || []).filter(r => r.state === "failed").reduce((s, r) => s + Number(r.total || 0), 0);
  const securityEventsCount = (security.results || []).reduce((s, r) => s + Number(r.total || 0), 0);
  const unhealthyProviders = (providers.results || []).filter(r => r.status && r.status !== "healthy").reduce((s, r) => s + Number(r.total || 0), 0);
  const staleJobsRecovered = Number(recoveryRow && recoveryRow.total) || 0;
  const qaFailures = Number(qaFailRow && qaFailRow.total) || 0;
  const report = {
    periodStart, periodEnd, generatedAt,
    jobs: jobs.results || [],
    agentTasks: tasks.results || [],
    agents,
    providers: providers.results || [],
    securityEvents: security.results || [],
    failedJobs,
    securityEventsCount,
    unhealthyProviders,
    staleJobsRecovered,
    qaFailures,
    agentsOperational,
    mediaExecutionEnabled: Boolean(readiness.mediaExecutionEnabled)
  };
  await env.DB.batch([
    env.DB.prepare("INSERT OR REPLACE INTO hourly_reports (id, period_start, period_end, report_json, generated_at) VALUES (?, ?, ?, ?, ?)").bind(crypto.randomUUID(), periodStart, periodEnd, JSON.stringify(report), generatedAt),
    env.DB.prepare("INSERT INTO audit_logs (id, event_type, detail_json, created_at) VALUES (?, 'report.hourly_generated', ?, ?)").bind(crypto.randomUUID(), JSON.stringify({ periodStart, periodEnd, failedJobs, staleJobsRecovered, qaFailures }), generatedAt)
  ]);
  const alert = await sendOpsAlertIfNeeded(env, report);
  return { stored: true, periodStart, periodEnd, agentsOperational, staleJobsRecovered, qaFailures, alert };
}

async function getMediaReadiness(env) {
  let inspectProvidersConnected = 0;
  let downloadProvidersConnected = 0;
  if (env.DB) {
    const query = "SELECT COUNT(DISTINCT p.id) AS total FROM provider_registry p JOIN provider_capabilities c ON c.provider_id = p.id JOIN platform_capabilities pc ON pc.platform_id = c.platform_id AND pc.operation = c.operation AND pc.access_mode = c.access_mode AND pc.format = c.format WHERE p.status = 'healthy' AND p.terms_reviewed_at IS NOT NULL AND datetime(p.last_health_at) >= datetime('now', '-10 minutes') AND c.status = 'eligible' AND c.verified_at IS NOT NULL AND c.access_mode = 'public_page' AND pc.status = 'eligible' AND pc.verified_at IS NOT NULL AND c.operation = ?";
    try {
      const [inspectRow, downloadRow] = await Promise.all([
        env.DB.prepare(query).bind("inspect").first(),
        env.DB.prepare(query).bind("download").first()
      ]);
      inspectProvidersConnected = Number(inspectRow && inspectRow.total) || 0;
      downloadProvidersConnected = Number(downloadRow && downloadRow.total) || 0;
    } catch {
      inspectProvidersConnected = 0;
      downloadProvidersConnected = 0;
    }
  }
  const engineConfigured = Boolean(env.MEDIA_ENGINE_URL && env.MEDIA_ENGINE_TOKEN);
  const queueConfigured = Boolean(env.MEDIA_JOBS_QUEUE);
  const storageConfigured = Boolean(env.MEDIA_BUCKET);
  return {
    engineConfigured,
    queueConfigured,
    storageConfigured,
    inspectProvidersConnected,
    downloadProvidersConnected,
    mediaProvidersConnected: inspectProvidersConnected + downloadProvidersConnected,
    inspectionEnabled: Boolean(env.DB && engineConfigured && queueConfigured && inspectProvidersConnected > 0),
    mediaExecutionEnabled: Boolean(env.DB && engineConfigured && queueConfigured && storageConfigured && downloadProvidersConnected > 0)
  };
}

async function recordEngineHealth(env, healthy, latencyMs, httpStatus, errorCode) {
  if (!env.DB) return;
  try {
    const provider = await env.DB.prepare("SELECT id, terms_reviewed_at FROM provider_registry WHERE adapter_key = 'uvids-isolated-engine'").first();
    if (!provider) return;
    const now = new Date().toISOString();
    const providerHealthy = healthy && Boolean(provider.terms_reviewed_at);
    await env.DB.batch([
      env.DB.prepare("UPDATE provider_registry SET status = ?, last_health_at = ?, updated_at = ? WHERE id = ?")
        .bind(providerHealthy ? "healthy" : "degraded", now, now, provider.id),
      env.DB.prepare("INSERT INTO provider_health_logs (id, provider_id, status, latency_ms, http_status, error_code, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), provider.id, providerHealthy ? "healthy" : "degraded", Math.max(0, Math.round(latencyMs)), httpStatus, errorCode || (providerHealthy ? null : "terms_review_missing"), now)
    ]);
  } catch {
    // Health telemetry must not turn an otherwise safe health response into a crash.
  }
}

async function checkEngineHealth(env) {
  if (!env.DB || !env.MEDIA_ENGINE_URL) return { checked: false, reason: "engine_not_configured" };
  const engineUrl = parseEngineBaseUrl(env.MEDIA_ENGINE_URL);
  if (!engineUrl) {
    await recordEngineHealth(env, false, 0, null, "invalid_engine_url");
    return { checked: true, healthy: false, reason: "invalid_engine_url" };
  }
  const startedAt = Date.now();
  try {
    const response = await fetch(new URL("/health", engineUrl), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5000)
    });
    const data = response.ok ? await response.json() : null;
    const healthy = Boolean(response.ok && data && data.status === "ok" && data.executionEnabled === true);
    await recordEngineHealth(env, healthy, Date.now() - startedAt, response.status, healthy ? null : "engine_not_ready");
    return { checked: true, healthy, status: response.status };
  } catch {
    await recordEngineHealth(env, false, Date.now() - startedAt, null, "engine_unreachable");
    return { checked: true, healthy: false, reason: "engine_unreachable" };
  }
}

async function selectEngineProvider(env, platformId, operation, format) {
  const result = await env.DB.prepare("SELECT p.id AS provider_id, p.display_name, p.adapter_key, p.status AS provider_status, p.terms_reviewed_at, c.platform_id, c.operation, c.access_mode, c.format, c.status AS capability_status, c.verified_at, (SELECT AVG(latency_ms) FROM provider_health_logs h WHERE h.provider_id = p.id AND datetime(h.checked_at) >= datetime('now', '-1 day')) AS latency_ms FROM provider_registry p JOIN provider_capabilities c ON c.provider_id = p.id JOIN platform_capabilities pc ON pc.platform_id = c.platform_id AND pc.operation = c.operation AND pc.access_mode = c.access_mode AND pc.format = c.format AND pc.status = 'eligible' AND pc.verified_at IS NOT NULL WHERE p.status = 'healthy' AND p.terms_reviewed_at IS NOT NULL AND datetime(p.last_health_at) >= datetime('now', '-10 minutes') AND c.platform_id = ? AND c.operation = ? AND c.access_mode = 'public_page' AND c.format = ?")
    .bind(platformId, operation, format).all();
  const rows = result.results || [];
  return selectEligibleProviders({
    platformId, operation, accessMode: "public_page", format,
    providers: rows.map(row => ({ id: row.provider_id, display_name: row.display_name, adapter_key: row.adapter_key, status: row.provider_status, terms_reviewed_at: row.terms_reviewed_at, latency_ms: row.latency_ms })),
    capabilities: rows.map(row => ({ provider_id: row.provider_id, platform_id: row.platform_id, operation: row.operation, access_mode: row.access_mode, format: row.format, status: row.capability_status, verified_at: row.verified_at }))
  });
}

async function finishJob(env, jobId, state, errorCode = null) {
  const now = new Date().toISOString();
  const terminalTaskState = state === "succeeded" ? "skipped" : "failed";
  await env.DB.batch([
    env.DB.prepare("UPDATE media_jobs SET state = ?, error_code = ?, updated_at = ? WHERE id = ? AND state NOT IN ('succeeded','failed','cancelled')").bind(state, errorCode, now, jobId),
    env.DB.prepare("UPDATE agent_tasks SET state = ?, error_code = ?, updated_at = ? WHERE job_id = ? AND state IN ('planned','queued','running')")
      .bind(terminalTaskState, errorCode, now, jobId),
    env.DB.prepare("INSERT INTO audit_logs (id, event_type, subject_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), state === "succeeded" ? "job.succeeded" : "job.failed", jobId, JSON.stringify({ errorCode }), now)
  ]);
}

async function setAgentTaskState(env, jobId, agentId, state, errorCode = null, detail = {}) {
  const task = await env.DB.prepare("SELECT id, state FROM agent_tasks WHERE job_id = ? AND agent_id = ?").bind(jobId, agentId).first();
  if (!task || ["succeeded", "failed", "skipped"].includes(task.state)) return;
  const now = new Date().toISOString();
  const updateSql = state === "running"
    ? "UPDATE agent_tasks SET state = ?, attempt_count = attempt_count + 1, error_code = ?, updated_at = ? WHERE id = ? AND state NOT IN ('succeeded','failed','skipped')"
    : "UPDATE agent_tasks SET state = ?, error_code = ?, updated_at = ? WHERE id = ? AND state NOT IN ('succeeded','failed','skipped')";
  await env.DB.batch([
    env.DB.prepare(updateSql).bind(state, errorCode, now, task.id),
    env.DB.prepare("INSERT INTO agent_activity_logs (id, job_id, agent_task_id, agent_id, event_type, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), jobId, task.id, agentId, "task." + state, JSON.stringify({ errorCode, ...detail }), now)
  ]);
}

class RetryableEngineError extends Error {
  constructor(code) { super(code); this.name = "RetryableEngineError"; this.code = code; }
}

const RETRYABLE_ENGINE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

async function extractEngineAudioForTranscription(env, requestUrl, platform, timeoutMs = 120000) {
  const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
  let audioBytes = null;
  let audioMime = "audio/mpeg";
  let errorCode = null;
  if (!env.MEDIA_ENGINE_URL || !env.MEDIA_ENGINE_TOKEN) {
    return { audioBytes, audioMime, errorCode: "engine_not_configured" };
  }
  if (!platform) {
    return { audioBytes, audioMime, errorCode: "platform_not_catalogued" };
  }
  const route = await selectEngineProvider(env, platform.id, "download", "Audio · MP3");
  const engineUrl = parseEngineBaseUrl(env.MEDIA_ENGINE_URL);
  if (!engineUrl) {
    return { audioBytes, audioMime, errorCode: "invalid_engine_url" };
  }
  if (!route.eligible) {
    return { audioBytes, audioMime, errorCode: "route_not_eligible" };
  }
  try {
    const upstream = await fetch(new URL("/v1/download", engineUrl), {
      method: "POST",
      headers: { "Authorization": "Bearer " + env.MEDIA_ENGINE_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ url: requestUrl, rightsConfirmed: true, format: "Audio · MP3" }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!upstream.ok) {
      await upstream.body?.cancel?.().catch(() => {});
      return { audioBytes, audioMime, errorCode: "engine_http_" + upstream.status };
    }
    if (!upstream.body) {
      return { audioBytes, audioMime, errorCode: "engine_empty_body" };
    }
    const contentType = (upstream.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    const declaredLength = Number(upstream.headers.get("Content-Length") || 0);
    if (!contentType.startsWith("audio/")) {
      await upstream.body.cancel().catch(() => {});
      return { audioBytes, audioMime, errorCode: "non_audio_content_type" };
    }
    if (Number.isFinite(declaredLength) && declaredLength > MAX_AUDIO_BYTES) {
      await upstream.body.cancel().catch(() => {});
      return { audioBytes, audioMime, errorCode: "audio_too_large" };
    }
    const reader = upstream.body.getReader();
    const chunks = [];
    let total = 0;
    let overflow = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_AUDIO_BYTES) {
          overflow = true;
          errorCode = "audio_too_large";
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(value);
      }
    } catch {
      overflow = true;
      errorCode = "audio_stream_error";
    }
    if (!overflow && total > 0) {
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      audioBytes = merged.buffer;
      audioMime = contentType;
    } else if (!errorCode) {
      errorCode = "engine_empty_body";
    }
  } catch (err) {
    errorCode = (err?.name === "TimeoutError" || err?.name === "AbortError") ? "engine_timeout" : "engine_unreachable";
  }
  return { audioBytes, audioMime, errorCode };
}

async function processMediaJob(jobId, env, options = {}) {
  if (!env.DB || typeof jobId !== "string") return;
  const job = await env.DB.prepare("SELECT id, task_type, state, request_json FROM media_jobs WHERE id = ?").bind(jobId).first();
  if (!job || job.state !== "queued") return;
  const now = new Date().toISOString();
  const claimed = await env.DB.prepare("UPDATE media_jobs SET state = 'running', updated_at = ? WHERE id = ? AND state = 'queued'")
    .bind(now, jobId).run();
  if (!claimed.meta || claimed.meta.changes !== 1) return;

  let request;
  try { request = JSON.parse(job.request_json); } catch { await finishJob(env, jobId, "failed", "invalid_job_payload"); return; }
  const plan = createPlan(request);
  if (!plan.accepted) {
    await setAgentTaskState(env, jobId, "security-guardian", "failed", plan.policy.code);
    await finishJob(env, jobId, "failed", plan.policy.code);
    return;
  }
  await setAgentTaskState(env, jobId, "security-guardian", "succeeded", null, { policy: plan.policy.code });

  let target;
  try { target = new URL(request.url); } catch {
    await setAgentTaskState(env, jobId, "platform-intelligence", "failed", "invalid_url");
    await finishJob(env, jobId, "failed", "invalid_url"); return;
  }
  if (target.protocol !== "https:" || target.username || target.password || isPrivateHost(target.hostname)) {
    await setAgentTaskState(env, jobId, "platform-intelligence", "failed", "url_rejected");
    await finishJob(env, jobId, "failed", "url_rejected"); return;
  }
  const platform = platformFor(target.hostname);
  if (!platform && !["creator_pack", "transcribe"].includes(job.task_type)) {
    await setAgentTaskState(env, jobId, "platform-intelligence", "failed", "platform_not_catalogued");
    await finishJob(env, jobId, "failed", "platform_not_catalogued"); return;
  }
  await setAgentTaskState(env, jobId, "platform-intelligence", "succeeded", null, { platform: platform ? platform.id : "direct" });

  if (job.task_type === "creator_pack") {
    const fallback = await fetchPublicMetadataFallback(request.url, platform ? platform.id : null);
    const metadata = fallback.available ? fallback.metadata : null;

    let transcript = {
      available: false,
      provider: "none",
      reason: "transcription_provider_not_configured",
      message: "Speech-to-text requires AI_API_BASE, AI_API_KEY, and extracted audio.",
      text: "",
      segments: [],
      srt: "",
      vtt: ""
    };
    let transcriptText = "";
    const existingResultRow = await env.DB.prepare("SELECT result_json FROM media_job_results WHERE job_id = ?")
      .bind(jobId).first().catch(() => null);
    let priorTranscript = null;
    if (existingResultRow?.result_json) {
      try {
        const parsedPrior = JSON.parse(existingResultRow.result_json);
        if (parsedPrior?.transcript?.available && typeof parsedPrior.transcript.text === "string" && parsedPrior.transcript.text.trim()) {
          priorTranscript = parsedPrior.transcript;
        }
      } catch {}
    }
    if (priorTranscript) {
      transcript = priorTranscript;
      transcriptText = priorTranscript.text;
    } else if (options.inline) {
      transcript.reason = "inline_audio_skipped";
      transcript.message = "Audio transcription is skipped during inline creator pack execution. Use the Transcript tab or enable Queues.";
      await setAgentTaskState(env, jobId, "transcript-ai", "skipped", "inline_audio_skipped");
    } else if (env.AI_API_BASE && env.AI_API_KEY) {
      await setAgentTaskState(env, jobId, "transcript-ai", "running");
      const { audioBytes, audioMime, errorCode: audioError } = await extractEngineAudioForTranscription(env, request.url, platform, 60000);
      transcript = await runTranscription(env, { audioBytes, audioMime });
      if (transcript.available) {
        transcriptText = transcript.text;
        await setAgentTaskState(env, jobId, "transcript-ai", "succeeded", null, { provider: transcript.provider, chars: transcriptText.length });
      } else {
        await setAgentTaskState(env, jobId, "transcript-ai", "skipped", transcript.reason || "audio_source_unavailable", audioError ? { audioError } : {});
      }
    } else {
      await setAgentTaskState(env, jobId, "transcript-ai", "skipped", "transcription_provider_not_configured");
    }

    await setAgentTaskState(env, jobId, "creator-ai", "running");
    const pack = await runCreatorPack(env, {
      url: request.url,
      platformId: platform ? platform.id : "direct",
      metadata,
      transcriptText
    });
    if (!pack.available) {
      await env.DB.prepare("INSERT OR REPLACE INTO media_job_results (id, job_id, result_json, created_at) VALUES (?, ?, ?, ?)")
        .bind(crypto.randomUUID(), jobId, JSON.stringify({ creatorPack: pack, transcript, visual: null, metadata }), new Date().toISOString()).run();
      await setAgentTaskState(env, jobId, "creator-ai", "failed", pack.reason || "ai_provider_not_configured");
      await finishJob(env, jobId, "failed", pack.reason || "ai_provider_not_configured");
      return;
    }
    await setAgentTaskState(env, jobId, "creator-ai", "succeeded", null, { provider: pack.provider, usedTranscript: Boolean(pack.usedTranscript) });

    await setAgentTaskState(env, jobId, "visual-intelligence", "running");
    const visual = await runVisualIntelligence(env, {
      url: request.url,
      platformId: platform ? platform.id : "direct",
      metadata,
      creatorPack: pack
    });
    if (visual.available) {
      await setAgentTaskState(env, jobId, "visual-intelligence", "succeeded", null, { provider: visual.provider, capability: visual.capability, pixelsInspected: false });
    } else {
      await setAgentTaskState(env, jobId, "visual-intelligence", "skipped", visual.reason || "visual_metadata_unavailable");
    }

    await env.DB.prepare("INSERT OR REPLACE INTO media_job_results (id, job_id, result_json, created_at) VALUES (?, ?, ?, ?)")
      .bind(crypto.randomUUID(), jobId, JSON.stringify({ creatorPack: pack, transcript, visual, metadata }), new Date().toISOString()).run();
    await finishJob(env, jobId, "succeeded");
    return;
  }

  if (job.task_type === "transcribe") {
    await setAgentTaskState(env, jobId, "transcript-ai", "running");
    const audioTimeoutMs = options.inline ? 45000 : 120000;
    const { audioBytes, audioMime, errorCode: audioError } = await extractEngineAudioForTranscription(env, request.url, platform, audioTimeoutMs);
    const transcript = await runTranscription(env, { audioBytes, audioMime });
    await env.DB.prepare("INSERT OR REPLACE INTO media_job_results (id, job_id, result_json, created_at) VALUES (?, ?, ?, ?)")
      .bind(crypto.randomUUID(), jobId, JSON.stringify({ transcript }), new Date().toISOString()).run();
    if (!transcript.available) {
      await setAgentTaskState(env, jobId, "transcript-ai", "failed", transcript.reason || "transcription_unavailable", audioError ? { audioError } : {});
      await finishJob(env, jobId, "failed", transcript.reason || "transcription_unavailable");
      return;
    }
    await setAgentTaskState(env, jobId, "transcript-ai", "succeeded", null, { provider: transcript.provider });
    await finishJob(env, jobId, "succeeded");
    return;
  }

  if (!env.MEDIA_ENGINE_URL || !env.MEDIA_ENGINE_TOKEN) { await finishJob(env, jobId, "failed", "media_engine_not_configured"); return; }
  if (job.task_type === "download" && !env.MEDIA_BUCKET) { await finishJob(env, jobId, "failed", "media_bucket_not_configured"); return; }
  if (!["inspect", "download"].includes(job.task_type)) { await finishJob(env, jobId, "failed", "task_adapter_not_connected"); return; }

  const operation = job.task_type === "inspect" ? "inspect" : "download";
  const format = job.task_type === "inspect" ? "metadata" : (request.format || "Original quality");
  if (job.task_type === "inspect") await setAgentTaskState(env, jobId, "api-router", "running");
  const route = await selectEngineProvider(env, platform.id, operation, format);
  if (!route.eligible || route.selected.adapterKey !== "uvids-isolated-engine") {
    await setAgentTaskState(env, jobId, "api-router", "failed", "no_eligible_engine_provider");
    await finishJob(env, jobId, "failed", "no_eligible_engine_provider"); return;
  }
  if (job.task_type !== "inspect") {
    await setAgentTaskState(env, jobId, "api-router", "succeeded", null, { providerId: route.selected.id });
  }

  const engineUrl = parseEngineBaseUrl(env.MEDIA_ENGINE_URL);
  if (!engineUrl) { await finishJob(env, jobId, "failed", "invalid_engine_configuration"); return; }

  if (job.task_type === "download") {
    const existingOutput = await env.DB.prepare(
      "SELECT id, object_key, size_bytes, expires_at FROM media_outputs WHERE job_id = ?"
    ).bind(jobId).first();
    if (existingOutput) {
      const notExpired = Date.parse(existingOutput.expires_at) > Date.now();
      const head = notExpired && existingOutput.object_key && env.MEDIA_BUCKET && typeof env.MEDIA_BUCKET.head === "function"
        ? await env.MEDIA_BUCKET.head(existingOutput.object_key).catch(() => null)
        : null;
      const validObject = Boolean(
        notExpired &&
        head &&
        Number(head.size) > 0 &&
        Number(head.size) === Number(existingOutput.size_bytes)
      );
      if (validObject) {
        await setAgentTaskState(env, jobId, "media-extraction", "succeeded", null, { bytes: existingOutput.size_bytes, deduplicated: true });
        await setAgentTaskState(env, jobId, "media-processing", "succeeded", null, { outputVerified: true, deduplicated: true });
        await setAgentTaskState(env, jobId, "quality-assurance", "succeeded", null, { qaStatus: "reused-verified", sizeBytes: existingOutput.size_bytes });
        await finishJob(env, jobId, "succeeded");
        return;
      }
      if (existingOutput.object_key && env.MEDIA_BUCKET && typeof env.MEDIA_BUCKET.delete === "function") {
        await env.MEDIA_BUCKET.delete(existingOutput.object_key).catch(() => {});
      }
      await env.DB.prepare("DELETE FROM media_outputs WHERE id = ? AND job_id = ?")
        .bind(existingOutput.id, jobId).run();
    }
    await setAgentTaskState(env, jobId, "media-extraction", "running");
  }
  let pendingObjectKey = null;
  const rawEngineTimeout = Number(env.ENGINE_REQUEST_TIMEOUT_MS || 120000);
  const engineTimeoutMs = Number.isFinite(rawEngineTimeout) ? Math.min(300000, Math.max(5000, Math.round(rawEngineTimeout))) : 120000;
  try {
    const endpoint = job.task_type === "inspect" ? "/v1/inspect" : "/v1/download";
    const upstream = await fetch(new URL(endpoint, engineUrl), {
      method: "POST",
      headers: { "Authorization": "Bearer " + env.MEDIA_ENGINE_TOKEN, "Content-Type": "application/json", "Accept": job.task_type === "inspect" ? "application/json" : "application/octet-stream" },
      body: JSON.stringify(job.task_type === "inspect" ? { url: request.url } : { url: request.url, rightsConfirmed: request.rightsConfirmed, format }),
      signal: AbortSignal.timeout(engineTimeoutMs)
    });
    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => "");
      if (RETRYABLE_ENGINE_STATUSES.has(upstream.status)) throw new RetryableEngineError("engine_http_" + upstream.status);
      let engineCode = "";
      try {
        const parsedErr = JSON.parse(detail);
        if (typeof parsedErr?.error === "string" && /^[a-z0-9_]{1,64}$/i.test(parsedErr.error)) {
          engineCode = parsedErr.error;
        }
      } catch {}
      const code = engineCode || ("engine_" + upstream.status + (detail ? "_rejected" : ""));
      if (job.task_type === "download") {
        if (code === "corrupt_or_empty_media") {
          await setAgentTaskState(env, jobId, "quality-assurance", "failed", code);
        } else {
          await setAgentTaskState(env, jobId, "media-extraction", "failed", code);
        }
      } else {
        await setAgentTaskState(env, jobId, "api-router", "failed", code);
      }
      await finishJob(env, jobId, "failed", code);
      return;
    }

    if (job.task_type === "inspect") {
      const metadata = await upstream.json();
      await env.DB.batch([
        env.DB.prepare("INSERT OR REPLACE INTO media_job_results (id, job_id, result_json, created_at) VALUES (?, ?, ?, ?)")
          .bind(crypto.randomUUID(), jobId, JSON.stringify(metadata), new Date().toISOString())
      ]);
      await setAgentTaskState(env, jobId, "api-router", "succeeded", null, { providerId: route.selected.id });
    } else {
      if (!upstream.body) {
        await setAgentTaskState(env, jobId, "media-extraction", "failed", "empty_engine_output");
        await finishJob(env, jobId, "failed", "empty_engine_output"); return;
      }
      const qaHeader = (upstream.headers.get("X-Uvids-QA") || "unavailable").trim().toLowerCase();
      let qaSummary = null;
      const rawQaSummary = upstream.headers.get("X-Uvids-Media-Summary") || "";
      if (rawQaSummary && rawQaSummary.length <= 512) {
        try {
          const parsedQa = JSON.parse(rawQaSummary);
          if (parsedQa && typeof parsedQa === "object") qaSummary = parsedQa;
        } catch {}
      }
      if (qaHeader === "failed") {
        await upstream.body.cancel().catch(() => {});
        await setAgentTaskState(env, jobId, "quality-assurance", "failed", "corrupt_or_empty_media");
        await finishJob(env, jobId, "failed", "corrupt_or_empty_media"); return;
      }
      const objectKey = "private-media/" + jobId + "/" + crypto.randomUUID();
      pendingObjectKey = objectKey;
      const fileNameHeader = upstream.headers.get("Content-Disposition") || "";
      const fileNameMatch = fileNameHeader.match(/filename="([^"]{1,180})"/i);
      const fileName = (fileNameMatch ? fileNameMatch[1] : "uvids-media.bin").replace(/[^A-Za-z0-9._-]/g, "_");
      const configuredMax = Number(env.MAX_MEDIA_OUTPUT_BYTES || 1024 * 1024 * 1024);
      const maxOutputBytes = Number.isSafeInteger(configuredMax) && configuredMax > 0 ? configuredMax : 1024 * 1024 * 1024;
      const outputInfo = inspectMediaOutput(upstream.headers, maxOutputBytes);
      if (!outputInfo.ok) throw new Error(outputInfo.error);
      const contentType = outputInfo.contentType;
      const declaredLength = outputInfo.contentLength;
      const boundedBody = createBoundedMediaStream(upstream.body, declaredLength, maxOutputBytes);
      await env.MEDIA_BUCKET.put(objectKey, boundedBody, {
        httpMetadata: { contentType },
        customMetadata: { jobId }
      });
      await setAgentTaskState(env, jobId, "quality-assurance", "running");
      const stored = await env.MEDIA_BUCKET.head(objectKey);
      if (!stored || stored.size !== declaredLength || stored.size > maxOutputBytes) {
        await env.MEDIA_BUCKET.delete(objectKey).catch(() => {});
        pendingObjectKey = null;
        await setAgentTaskState(env, jobId, "media-extraction", "failed", "storage_verification_failed");
        await setAgentTaskState(env, jobId, "quality-assurance", "failed", "storage_verification_failed");
        await finishJob(env, jobId, "failed", "storage_verification_failed"); return;
      }
      const createdAt = new Date();
      const expiresAt = new Date(createdAt.getTime() + 24 * 60 * 60 * 1000).toISOString();
      await env.DB.prepare("INSERT INTO media_outputs (id, job_id, object_key, file_name, content_type, size_bytes, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), jobId, objectKey, fileName, contentType, stored.size, expiresAt, createdAt.toISOString()).run();
      pendingObjectKey = null;
      await env.DB.prepare("INSERT OR REPLACE INTO media_job_results (id, job_id, result_json, created_at) VALUES (?, ?, ?, ?)")
        .bind(crypto.randomUUID(), jobId, JSON.stringify({
          qa: {
            status: qaHeader === "passed" ? "passed" : "size-and-mime-only",
            ffprobeChecked: qaHeader === "passed",
            sizeBytes: stored.size,
            contentType,
            media: qaSummary
          }
        }), createdAt.toISOString()).run().catch(() => {});
      await setAgentTaskState(env, jobId, "media-extraction", "succeeded", null, { bytes: stored.size });
      await setAgentTaskState(env, jobId, "media-processing", "succeeded", null, { outputVerified: true });
      await setAgentTaskState(env, jobId, "quality-assurance", "succeeded", null, {
        qaStatus: qaHeader === "passed" ? "passed" : "size-and-mime-only",
        ffprobeChecked: qaHeader === "passed",
        bytes: stored.size
      });
    }
    await finishJob(env, jobId, "succeeded");
  } catch (error) {
    if (pendingObjectKey && env.MEDIA_BUCKET) await env.MEDIA_BUCKET.delete(pendingObjectKey).catch(() => {});
    if (error instanceof RetryableEngineError || error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw error instanceof RetryableEngineError ? error : new RetryableEngineError("engine_timeout");
    }
    if (job.task_type === "download") await setAgentTaskState(env, jobId, "media-extraction", "failed", "engine_or_storage_error");
    await finishJob(env, jobId, "failed", "engine_or_storage_error");
  }
}

async function cleanupExpiredOutputs(env) {
  if (!env.DB || !env.MEDIA_BUCKET) return { deleted: 0, skipped: true };
  const now = new Date().toISOString();
  const expired = await env.DB.prepare("SELECT id, job_id, object_key, expires_at FROM media_outputs WHERE expires_at <= ? ORDER BY expires_at LIMIT 50")
    .bind(now).all();
  let deleted = 0;
  for (const item of expired.results || []) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(item.object_key));
    const objectKeyHash = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
    try {
      await env.MEDIA_BUCKET.delete(item.object_key);
      await env.DB.batch([
        env.DB.prepare("DELETE FROM media_outputs WHERE id = ?").bind(item.id),
        env.DB.prepare("INSERT INTO storage_retention_records (id, object_key_hash, storage_provider, retention_until, deleted_at, state, created_at) VALUES (?, ?, 'r2', ?, ?, 'deleted', ?)")
          .bind(crypto.randomUUID(), objectKeyHash, item.expires_at, now, now)
      ]);
      deleted++;
    } catch {
      await env.DB.prepare("INSERT INTO storage_retention_records (id, object_key_hash, storage_provider, retention_until, state, created_at) VALUES (?, ?, 'r2', ?, 'error', ?)")
        .bind(crypto.randomUUID(), objectKeyHash, item.expires_at, now).run().catch(() => {});
    }
  }
  return { deleted, skipped: false };
}

async function dispatchPendingJobs(env) {
  if (!env.DB || !env.MEDIA_JOBS_QUEUE) return { dispatched: 0, skipped: true };
  const pending = await env.DB.prepare("SELECT o.id, o.job_id FROM job_dispatch_outbox o JOIN media_jobs j ON j.id = o.job_id WHERE o.state = 'pending' AND j.state = 'queued' ORDER BY o.created_at LIMIT 20").all();
  let dispatched = 0;
  for (const item of pending.results || []) {
    try {
      await env.MEDIA_JOBS_QUEUE.send({ jobId: item.job_id });
      const now = new Date().toISOString();
      await env.DB.prepare("UPDATE job_dispatch_outbox SET state = 'sent', attempt_count = attempt_count + 1, last_error_code = NULL, updated_at = ? WHERE id = ? AND state = 'pending'")
        .bind(now, item.id).run();
      dispatched++;
    } catch {
      await env.DB.prepare("UPDATE job_dispatch_outbox SET attempt_count = attempt_count + 1, last_error_code = 'queue_send_failed', updated_at = ? WHERE id = ?")
        .bind(new Date().toISOString(), item.id).run();
    }
  }
  return { dispatched, skipped: false };
}

async function cleanupExpiredRateLimits(env, windowSeconds = 60, nowMs = Date.now()) {
  if (!env.DB) return { deleted: 0, skipped: true };
  const currentWindowStart = Math.floor(nowMs / (windowSeconds * 1000)) * windowSeconds;
  const cutoffWindowStart = currentWindowStart - windowSeconds;
  const result = await env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?")
    .bind(cutoffWindowStart).run();
  return { deleted: Number(result?.meta?.changes) || 0, skipped: false, cutoffWindowStart };
}

const MEMORY_RATE_LIMITS = new Map();

async function checkRateLimit(request, env, scope, limit = 20, windowSeconds = 60) {
  const clientIp = (request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "local").split(",")[0].trim();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${scope}:${clientIp}`));
  const keyHash = [...new Uint8Array(digest)].slice(0, 16).map(b => b.toString(16).padStart(2, "0")).join("");
  const windowStart = Math.floor(Date.now() / (windowSeconds * 1000)) * windowSeconds;

  if (env.DB) {
    try {
      const row = await env.DB.prepare(
        "INSERT INTO rate_limits (key_hash, window_start, count, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(key_hash) DO UPDATE SET count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END, window_start = excluded.window_start, updated_at = excluded.updated_at RETURNING count"
      ).bind(keyHash, windowStart, new Date().toISOString()).first();
      const nextCount = Number(row && row.count) || 1;
      if (nextCount > limit) {
        return { allowed: false, retryAfter: windowSeconds };
      }
      return { allowed: true, remaining: Math.max(0, limit - nextCount) };
    } catch {
      // Fall back to isolate-local memory if rate_limits table is not migrated yet.
    }
  }

  const prev = MEMORY_RATE_LIMITS.get(keyHash);
  const count = prev && prev.windowStart === windowStart ? prev.count : 0;
  if (count >= limit) return { allowed: false, retryAfter: windowSeconds };
  MEMORY_RATE_LIMITS.set(keyHash, { windowStart, count: count + 1 });
  return { allowed: true, remaining: Math.max(0, limit - (count + 1)) };
}

async function recoverStaleJobs(env, nowMs = Date.now(), staleMinutes = 15, maxRetries = 3) {
  if (!env.DB) return { recovered: 0, failed: 0, skipped: true };
  const cutoffIso = new Date(nowMs - staleMinutes * 60 * 1000).toISOString();
  const nowIso = new Date(nowMs).toISOString();
  const stale = await env.DB.prepare(
    "SELECT j.id, j.updated_at, COALESCE(MAX(t.attempt_count), 0) AS max_attempts, COALESCE(o.attempt_count, 0) AS outbox_attempts FROM media_jobs j LEFT JOIN agent_tasks t ON t.job_id = j.id LEFT JOIN job_dispatch_outbox o ON o.job_id = j.id WHERE j.state = 'running' AND datetime(j.updated_at) <= datetime(?) GROUP BY j.id LIMIT 20"
  ).bind(cutoffIso).all();
  let recovered = 0;
  let failed = 0;
  for (const item of stale.results || []) {
    const currentAttempts = Math.max(Number(item.max_attempts) || 0, Number(item.outbox_attempts) || 0);
    if (currentAttempts < maxRetries && env.MEDIA_JOBS_QUEUE) {
      const claimed = await env.DB.prepare(
        "UPDATE media_jobs SET state = 'queued', error_code = 'stale_job_recovered', updated_at = ? WHERE id = ? AND state = 'running' AND updated_at = ?"
      ).bind(nowIso, item.id, item.updated_at).run();
      if (!claimed?.meta || claimed.meta.changes !== 1) continue;
      let dispatchState = "sent";
      let dispatchErr = null;
      try {
        await env.MEDIA_JOBS_QUEUE.send({ jobId: item.id });
      } catch {
        dispatchState = "pending";
        dispatchErr = "queue_send_failed";
      }
      await env.DB.batch([
        env.DB.prepare("UPDATE agent_tasks SET state = 'queued', error_code = 'stale_job_recovered', updated_at = ? WHERE job_id = ? AND state = 'running'")
          .bind(nowIso, item.id),
        env.DB.prepare("UPDATE job_dispatch_outbox SET state = ?, attempt_count = attempt_count + 1, last_error_code = ?, updated_at = ? WHERE job_id = ?")
          .bind(dispatchState, dispatchErr, nowIso, item.id),
        env.DB.prepare("INSERT INTO audit_logs (id, event_type, subject_id, detail_json, created_at) VALUES (?, 'job.stale_recovered', ?, ?, ?)")
          .bind(crypto.randomUUID(), item.id, JSON.stringify({ reason: "stale_running_timeout", attempt: currentAttempts + 1, dispatchState }), nowIso)
      ]);
      recovered++;
    } else {
      const errorCode = currentAttempts >= maxRetries ? "stale_retry_exhausted" : "stale_job_timed_out";
      const claimed = await env.DB.prepare(
        "UPDATE media_jobs SET state = 'failed', error_code = ?, updated_at = ? WHERE id = ? AND state = 'running' AND updated_at = ?"
      ).bind(errorCode, nowIso, item.id, item.updated_at).run();
      if (!claimed?.meta || claimed.meta.changes !== 1) continue;
      await env.DB.batch([
        env.DB.prepare("UPDATE agent_tasks SET state = 'failed', error_code = ?, updated_at = ? WHERE job_id = ? AND state IN ('planned','queued','running')")
          .bind(errorCode, nowIso, item.id),
        env.DB.prepare("INSERT INTO audit_logs (id, event_type, subject_id, detail_json, created_at) VALUES (?, 'job.stale_failed', ?, ?, ?)")
          .bind(crypto.randomUUID(), item.id, JSON.stringify({ reason: errorCode, attempt: currentAttempts }), nowIso)
      ]);
      failed++;
    }
  }
  return { recovered, failed, skipped: false };
}

async function cleanupOldOperationalRecords(env, jobRetentionDays = 30, logRetentionDays = 90, nowMs = Date.now()) {
  if (!env.DB) return { jobsDeleted: 0, logsDeleted: 0, skipped: true };
  const jobCutoffIso = new Date(nowMs - jobRetentionDays * 24 * 60 * 60 * 1000).toISOString();
  const logCutoffIso = new Date(nowMs - logRetentionDays * 24 * 60 * 60 * 1000).toISOString();
  let jobsDeleted = 0;
  let logsDeleted = 0;
  try {
    const jobRes = await env.DB.prepare(
      "DELETE FROM media_jobs WHERE id IN (SELECT j.id FROM media_jobs j WHERE j.state IN ('succeeded','failed','cancelled') AND datetime(j.updated_at) < datetime(?) AND NOT EXISTS (SELECT 1 FROM media_outputs o WHERE o.job_id = j.id AND datetime(o.expires_at) > datetime(?)) LIMIT 200)"
    ).bind(jobCutoffIso, new Date(nowMs).toISOString()).run();
    jobsDeleted = Number(jobRes?.meta?.changes) || 0;
    const logBatches = await Promise.all([
      env.DB.prepare("DELETE FROM audit_logs WHERE datetime(created_at) < datetime(?)").bind(logCutoffIso).run(),
      env.DB.prepare("DELETE FROM provider_health_logs WHERE datetime(checked_at) < datetime(?)").bind(logCutoffIso).run(),
      env.DB.prepare("DELETE FROM storage_retention_records WHERE datetime(created_at) < datetime(?)").bind(logCutoffIso).run(),
      env.DB.prepare("DELETE FROM hourly_reports WHERE datetime(period_end) < datetime(?)").bind(logCutoffIso).run()
    ]);
    for (const res of logBatches) logsDeleted += Number(res?.meta?.changes) || 0;
  } catch {
    return { jobsDeleted, logsDeleted, skipped: false, error: "retention_cleanup_failed" };
  }
  return { jobsDeleted, logsDeleted, skipped: false };
}

export default {
  async scheduled(controller, env, ctx) {
    const scheduledMs = Number.isFinite(Number(controller.scheduledTime)) ? Number(controller.scheduledTime) : Date.now();
    const tasks = [dispatchPendingJobs(env), cleanupExpiredOutputs(env), checkEngineHealth(env)];
    if (controller.cron === "0 * * * *") {
      tasks.push(writeHourlyReport(env, controller.scheduledTime));
      tasks.push(cleanupExpiredRateLimits(env, 60, scheduledMs));
      tasks.push(cleanupOldOperationalRecords(env, 30, 90, scheduledMs));
    }
    tasks.push(recoverStaleJobs(env, scheduledMs));
    const work = Promise.allSettled(tasks);
    if (ctx && typeof ctx.waitUntil === "function") return ctx.waitUntil(work);
    return work;
  },
  async queue(batch, env) {
    for (const message of batch.messages) {
      const jobId = message.body && message.body.jobId;
      try {
        await processMediaJob(jobId, env);
        message.ack();
      } catch (error) {
        if (error instanceof RetryableEngineError && env.DB) {
          const attemptRow = await env.DB.prepare("SELECT COALESCE(MAX(t.attempt_count), 0) AS max_attempts, COALESCE((SELECT o.attempt_count FROM job_dispatch_outbox o WHERE o.job_id = ?), 0) AS outbox_attempts FROM agent_tasks t WHERE t.job_id = ?")
            .bind(jobId, jobId).first().catch(() => null);
          const attempts = Math.max(
            Number(attemptRow && attemptRow.max_attempts) || 0,
            Number(attemptRow && attemptRow.outbox_attempts) || 0,
            Number(message.attempts) || 1
          );
          if (attempts < 3) {
            const now = new Date().toISOString();
            await env.DB.batch([
              env.DB.prepare("UPDATE media_jobs SET state = 'queued', error_code = ?, updated_at = ? WHERE id = ? AND state = 'running'")
                .bind(error.code, now, jobId),
              env.DB.prepare("UPDATE agent_tasks SET state = 'queued', error_code = ?, updated_at = ? WHERE job_id = ? AND state = 'running'")
                .bind(error.code, now, jobId),
              env.DB.prepare("INSERT INTO audit_logs (id, event_type, subject_id, detail_json, created_at) VALUES (?, 'job.retry_scheduled', ?, ?, ?)")
                .bind(crypto.randomUUID(), jobId, JSON.stringify({ attempt: attempts + 1, errorCode: error.code }), now)
            ]);
            message.retry();
            continue;
          }
          await finishJob(env, jobId, "failed", "engine_retry_exhausted");
          message.ack();
          continue;
        }
        message.retry();
      }
    }
  },
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, "") || "/";
    const headers = { ...cors, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };

    if (path === "/api/v1/health" && request.method === "GET") {
      const readiness = await getMediaReadiness(env);
      return json({
        status: "ok", service: "uvids-pro-api", version: "v1",
        databaseConfigured: Boolean(env.DB),
        accessAuthConfigured: isAccessAuthConfigured(env),
        ...readiness,
        agentsOperational: 0,
        healthMode: "configuration-and-eligible-provider-check; engine reachability is checked by the internal engine health endpoint",
        publicDeveloperApiEnabled: false
      }, 200, headers);
    }

    const jobPath = path.match(/^\/api\/v1\/jobs\/([0-9a-f-]{36})$/i);
    const cancelPath = path.match(/^\/api\/v1\/jobs\/([0-9a-f-]{36})\/cancel$/i);
    const downloadPath = path.match(/^\/api\/v1\/jobs\/([0-9a-f-]{36})\/download$/i);
    const protectedPaths = ["/api/v1/agents", "/api/v1/platforms", "/api/v1/media/inspect", "/api/v1/orchestrator/plan", "/api/v1/jobs", "/api/v1/ops/summary", "/api/v1/ops/jobs", "/api/v1/ops/errors", "/api/v1/providers/route", "/api/v1/reports/hourly/latest", "/api/v1/engine/health", "/api/v1/media/engine/inspect", "/api/v1/admin/provider-capabilities"];
    const isProtectedJobRead = Boolean(jobPath) && request.method === "GET";
    const isProtectedJobCancel = Boolean(cancelPath) && request.method === "POST";
    const isProtectedJobDownload = Boolean(downloadPath) && request.method === "GET";
    if (protectedPaths.includes(path) || isProtectedJobRead || isProtectedJobCancel || isProtectedJobDownload) {
      const expected = env.ADMIN_API_TOKEN;
      const authHeader = request.headers.get("Authorization") || "";
      const match = authHeader.match(/^Bearer\s+(.+)$/i);
      const supplied = match ? match[1] : "";
      const tokenAuthorized = Boolean(expected && secureEqual(supplied, expected));
      let accessAuthorized = false;
      if (!tokenAuthorized && isAccessAuthConfigured(env)) {
        const accessResult = await verifyCloudflareAccess(request, env);
        accessAuthorized = accessResult.authorized === true;
      }
      if (!tokenAuthorized && !accessAuthorized) return unauthorized();
    }

    if (path === "/api/v1/admin/provider-capabilities" && request.method === "POST") {
      if (!env.DB) return json({ error: "database_not_configured" }, 503, headers);
      const parsed = await readJsonLimited(request, 4096);
      if (!parsed.ok) return json({ error: parsed.error }, parsed.error === "payload_too_large" ? 413 : 400, headers);
      const body = parsed.value;
      const platform = PLATFORMS.find(item => item.id === body?.platformId);
      const allowedFormats = body?.operation === "inspect" ? ["metadata"] : ["Original quality", "1080p", "720p", "Audio · MP3"];
      if (!platform || !["inspect", "download"].includes(body?.operation) || body?.accessMode !== "public_page" || !allowedFormats.includes(body?.format) || body?.termsReviewed !== true || body?.capabilityVerified !== true || typeof body?.evidenceUrl !== "string" || body.evidenceUrl.length > 2048) {
        return json({ error: "invalid_capability_attestation", message: "A catalogued platform, supported public-page operation/format, explicit review confirmations, and HTTPS evidence URL are required." }, 400, headers);
      }
      let evidence;
      try { evidence = new URL(body.evidenceUrl); } catch { return json({ error: "invalid_evidence_url" }, 400, headers); }
      if (evidence.protocol !== "https:" || evidence.username || evidence.password) return json({ error: "invalid_evidence_url" }, 400, headers);
      const now = new Date().toISOString();
      const providerId = "uvids-isolated-engine";
      await env.DB.batch([
        env.DB.prepare("INSERT INTO provider_registry (id, display_name, adapter_key, status, allowed_operations_json, terms_reviewed_at, created_at, updated_at) VALUES (?, 'Uvids Isolated Media Engine', ?, 'configured', ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = 'configured', allowed_operations_json = excluded.allowed_operations_json, terms_reviewed_at = excluded.terms_reviewed_at, updated_at = excluded.updated_at")
          .bind(providerId, providerId, JSON.stringify(["inspect", "download"]), now, now, now),
        env.DB.prepare("INSERT INTO platform_capabilities (id, platform_id, operation, access_mode, format, status, evidence_url, verified_at) VALUES (?, ?, ?, 'public_page', ?, 'eligible', ?, ?) ON CONFLICT(platform_id, operation, access_mode, format) DO UPDATE SET status = 'eligible', evidence_url = excluded.evidence_url, verified_at = excluded.verified_at")
          .bind(crypto.randomUUID(), platform.id, body.operation, body.format, body.evidenceUrl, now),
        env.DB.prepare("INSERT INTO provider_capabilities (id, provider_id, platform_id, operation, access_mode, format, status, evidence_url, verified_at) VALUES (?, ?, ?, ?, 'public_page', ?, 'eligible', ?, ?) ON CONFLICT(provider_id, platform_id, operation, access_mode, format) DO UPDATE SET status = 'eligible', evidence_url = excluded.evidence_url, verified_at = excluded.verified_at")
          .bind(crypto.randomUUID(), providerId, platform.id, body.operation, body.format, body.evidenceUrl, now),
        env.DB.prepare("INSERT INTO audit_logs (id, event_type, subject_id, detail_json, created_at) VALUES (?, 'provider.capability_attested', ?, ?, ?)")
          .bind(crypto.randomUUID(), providerId, JSON.stringify({ platformId: platform.id, operation: body.operation, format: body.format, evidenceHost: evidence.hostname, adminAttested: true }), now)
      ]);
      return json({ saved: true, providerId, platform: platform.id, operation: body.operation, format: body.format, state: "awaiting_engine_health_check", warning: "The admin attestation records evidence but does not independently verify platform terms or legal permission." }, 201, headers);
    }

    if (path === "/api/v1/engine/health" && request.method === "GET") {
      if (!env.MEDIA_ENGINE_URL) {
        await recordEngineHealth(env, false, 0, null, "engine_url_missing");
        return json({ configured: false, connected: false, reason: "media_engine_url_missing" }, 200, headers);
      }
      const engineUrl = parseEngineBaseUrl(env.MEDIA_ENGINE_URL);
      if (!engineUrl) {
        await recordEngineHealth(env, false, 0, null, "invalid_engine_url");
        return json({ configured: true, connected: false, reason: "invalid_engine_url" }, 503, headers);
      }
      const startedAt = Date.now();
      try {
        const response = await fetch(new URL("/health", engineUrl), { signal: AbortSignal.timeout(5000), headers: { "Accept": "application/json" } });
        if (!response.ok) {
          await recordEngineHealth(env, false, Date.now() - startedAt, response.status, "engine_http_error");
          return json({ configured: true, connected: false, reason: "engine_unhealthy", upstreamStatus: response.status }, 502, headers);
        }
        const data = await response.json();
        const healthy = data.status === "ok" && data.executionEnabled === true;
        await recordEngineHealth(env, healthy, Date.now() - startedAt, response.status, healthy ? null : "engine_not_ready");
        return json({ configured: true, connected: healthy, engine: data }, 200, headers);
      } catch {
        await recordEngineHealth(env, false, Date.now() - startedAt, null, "engine_unreachable");
        return json({ configured: true, connected: false, reason: "engine_unreachable" }, 502, headers);
      }
    }

    if (path === "/api/v1/agents" && request.method === "GET") {
      return json({ agents: AGENTS.map(([id, name, responsibility]) => ({ id, name, responsibility, status: "planned" })), operational: 0 }, 200, headers);
    }

    if (path === "/api/v1/orchestrator/plan" && request.method === "POST") {
      const parsed = await readJsonLimited(request, 8192);
      if (!parsed.ok) return json({ error: parsed.error }, parsed.error === "payload_too_large" ? 413 : 400, headers);
      const body = parsed.value;
      if (!body || typeof body.task !== "string") return json({ error: "invalid_task" }, 400, headers);
      const plan = createPlan(body);
      if (!plan.accepted) await logSecurityDecision(env, body.task, plan.policy.code);
      return json(plan, 200, headers);
    }

    if (path === "/api/v1/platforms" && request.method === "GET") {
      if (env.DB) {
        const result = await env.DB.prepare("SELECT id, display_name AS name, status, last_verified_at AS lastVerifiedAt FROM platform_registry ORDER BY display_name").all();
        const platforms = (result.results || []).map(platform => ({
          ...platform,
          adapterStatus: "not-connected",
          capabilitiesVerified: false
        }));
        return json({ platforms, catalogSource: "d1", connectedAdapters: 0 }, 200, headers);
      }
      return json({ platforms: PLATFORMS, catalogSource: "static-fallback", connectedAdapters: 0 }, 200, headers);
    }



    if (path === "/api/v1/media/engine/inspect" && request.method === "POST") {
      if (!env.DB) return json({ error: "database_not_configured" }, 503, headers);
      if (!env.MEDIA_ENGINE_URL || !env.MEDIA_ENGINE_TOKEN) return json({ error: "media_engine_not_configured" }, 503, headers);
      const parsed = await readJsonLimited(request, 8192);
      if (!parsed.ok) return json({ error: parsed.error }, parsed.error === "payload_too_large" ? 413 : 400, headers);
      const body = parsed.value;
      if (!body || body.publicMedia !== true || typeof body.url !== "string" || body.url.length > 4096) {
        return json({ error: "invalid_inspection_request" }, 400, headers);
      }
      let target;
      try { target = new URL(body.url); } catch { return json({ error: "invalid_url" }, 400, headers); }
      if (target.protocol !== "https:" || target.username || target.password || isPrivateHost(target.hostname)) {
        return json({ error: "url_rejected" }, 400, headers);
      }
      const platform = platformFor(target.hostname);
      if (!platform) return json({ error: "platform_not_catalogued" }, 422, headers);
      const engineUrl = parseEngineBaseUrl(env.MEDIA_ENGINE_URL);
      if (!engineUrl) return json({ error: "invalid_engine_configuration" }, 503, headers);
      const result = await env.DB.prepare("SELECT p.id AS provider_id, p.display_name, p.adapter_key, p.status AS provider_status, p.terms_reviewed_at, c.platform_id, c.operation, c.access_mode, c.format, c.status AS capability_status, c.verified_at, (SELECT AVG(latency_ms) FROM provider_health_logs h WHERE h.provider_id = p.id AND datetime(h.checked_at) >= datetime('now', '-1 day')) AS latency_ms FROM provider_registry p JOIN provider_capabilities c ON c.provider_id = p.id JOIN platform_capabilities pc ON pc.platform_id = c.platform_id AND pc.operation = c.operation AND pc.access_mode = c.access_mode AND pc.format = c.format AND pc.status = 'eligible' AND pc.verified_at IS NOT NULL WHERE c.platform_id = ? AND c.operation = 'inspect' AND c.access_mode = 'public_page' AND c.format = 'metadata'")
        .bind(platform.id).all();
      const rows = result.results || [];
      const routeChoice = selectEligibleProviders({
        platformId: platform.id, operation: "inspect", accessMode: "public_page", format: "metadata",
        providers: rows.map(row => ({ id: row.provider_id, display_name: row.display_name, adapter_key: row.adapter_key, status: row.provider_status, terms_reviewed_at: row.terms_reviewed_at, latency_ms: row.latency_ms })),
        capabilities: rows.map(row => ({ provider_id: row.provider_id, platform_id: row.platform_id, operation: row.operation, access_mode: row.access_mode, format: row.format, status: row.capability_status, verified_at: row.verified_at }))
      });
      if (!routeChoice.eligible) return json({ error: "no_eligible_provider", route: routeChoice }, 409, headers);
      if (routeChoice.selected.adapterKey !== "uvids-isolated-engine") {
        return json({ error: "selected_adapter_not_connected", selectedProvider: routeChoice.selected.name }, 501, headers);
      }
      try {
        const upstream = await fetch(new URL("/v1/inspect", engineUrl), {
          method: "POST",
          headers: { "Authorization": "Bearer " + env.MEDIA_ENGINE_TOKEN, "Content-Type": "application/json", "Accept": "application/json" },
          body: JSON.stringify({ url: body.url }),
          signal: AbortSignal.timeout(65000)
        });
        const payload = await upstream.json().catch(() => ({ error: "invalid_engine_response" }));
        if (!upstream.ok) return json({ error: "media_engine_rejected", upstreamStatus: upstream.status, detail: payload }, upstream.status >= 500 ? 502 : 422, headers);
        return json({ inspected: true, extractionStarted: false, platform: platform.name, provider: routeChoice.selected.name, metadata: payload }, 200, headers);
      } catch {
        return json({ error: "media_engine_unreachable" }, 502, headers);
      }
    }

    if (path === "/api/v1/providers/route" && request.method === "POST") {
      if (!env.DB) return json({ error: "database_not_configured" }, 503, headers);
      const parsed = await readJsonLimited(request, 4096);
      if (!parsed.ok) return json({ error: parsed.error }, parsed.error === "payload_too_large" ? 413 : 400, headers);
      const body = parsed.value;
      if (!body || !["platformId", "operation", "accessMode"].every(key => typeof body[key] === "string" && body[key].length > 0) || (body.format !== undefined && typeof body.format !== "string")) {
        return json({ error: "invalid_route_request" }, 400, headers);
      }
      const result = await env.DB.prepare("SELECT p.id AS provider_id, p.display_name, p.adapter_key, p.status AS provider_status, p.terms_reviewed_at, c.platform_id, c.operation, c.access_mode, c.format, c.status AS capability_status, c.verified_at, (SELECT AVG(latency_ms) FROM provider_health_logs h WHERE h.provider_id = p.id AND datetime(h.checked_at) >= datetime('now', '-1 day')) AS latency_ms FROM provider_registry p JOIN provider_capabilities c ON c.provider_id = p.id JOIN platform_capabilities pc ON pc.platform_id = c.platform_id AND pc.operation = c.operation AND pc.access_mode = c.access_mode AND pc.format = c.format AND pc.status = 'eligible' AND pc.verified_at IS NOT NULL WHERE p.status = 'healthy' AND p.terms_reviewed_at IS NOT NULL AND datetime(p.last_health_at) >= datetime('now', '-10 minutes') AND c.platform_id = ? AND c.operation = ? AND c.access_mode = ? AND (? IS NULL OR c.format = ?)")
        .bind(body.platformId, body.operation, body.accessMode, body.format || null, body.format || null).all();
      const rows = result.results || [];
      const providers = rows.map(row => ({ id: row.provider_id, display_name: row.display_name, adapter_key: row.adapter_key, status: row.provider_status, terms_reviewed_at: row.terms_reviewed_at, latency_ms: row.latency_ms }));
      const capabilities = rows.map(row => ({ provider_id: row.provider_id, platform_id: row.platform_id, operation: row.operation, access_mode: row.access_mode, format: row.format, status: row.capability_status, verified_at: row.verified_at }));
      return json(selectEligibleProviders({ platformId: body.platformId, operation: body.operation, accessMode: body.accessMode, format: body.format || null, providers, capabilities }), 200, headers);
    }

    if (path === "/api/v1/reports/hourly/latest" && request.method === "GET") {
      if (!env.DB) return json({ error: "database_not_configured" }, 503, headers);
      const row = await env.DB.prepare("SELECT report_json, generated_at FROM hourly_reports ORDER BY period_start DESC LIMIT 1").first();
      if (!row) return json({ error: "report_not_found" }, 404, headers);
      let report;
      try { report = JSON.parse(row.report_json); } catch { return json({ error: "report_corrupt" }, 500, headers); }
      return json({ report, generatedAt: row.generated_at }, 200, headers);
    }

    if (path === "/api/v1/ops/summary" && request.method === "GET") {
      if (!env.DB) return json({ error: "database_not_configured" }, 503, headers);
      const [jobs, tasks, providers, platforms, security, agentBreakdown, recoveryRow, qaFailRow, readiness] = await Promise.all([
        env.DB.prepare("SELECT state, COUNT(*) AS total FROM media_jobs GROUP BY state").all(),
        env.DB.prepare("SELECT state, COUNT(*) AS total FROM agent_tasks GROUP BY state").all(),
        env.DB.prepare("SELECT status, COUNT(*) AS total FROM provider_registry GROUP BY status").all(),
        env.DB.prepare("SELECT status, COUNT(*) AS total FROM platform_registry GROUP BY status").all(),
        env.DB.prepare("SELECT severity, COUNT(*) AS total FROM security_events WHERE datetime(created_at) >= datetime('now', '-24 hours') GROUP BY severity").all(),
        env.DB.prepare("SELECT agent_id, state, COUNT(*) AS total FROM agent_tasks GROUP BY agent_id, state").all(),
        env.DB.prepare("SELECT COUNT(*) AS total FROM audit_logs WHERE event_type IN ('job.stale_recovered','job.stale_failed') AND datetime(created_at) >= datetime('now', '-24 hours')").first().catch(() => null),
        env.DB.prepare("SELECT COUNT(*) AS total FROM agent_tasks WHERE agent_id = 'quality-assurance' AND state = 'failed'").first().catch(() => null),
        getMediaReadiness(env)
      ]);
      const agentRows = agentBreakdown.results || [];
      const operationalMap = computeAgentOperationalStatus(env, readiness);
      const agents = AGENTS.map(([id, name, responsibility]) => ({
        id, name, responsibility,
        tasks: agentRows.filter(row => row.agent_id === id).reduce((sum, row) => sum + Number(row.total || 0), 0),
        states: Object.fromEntries(agentRows.filter(row => row.agent_id === id).map(row => [row.state, Number(row.total || 0)])),
        operational: Boolean(operationalMap[id])
      }));
      const agentsOperational = agents.filter(a => a.operational).length;
      return json({
        generatedAt: new Date().toISOString(),
        jobs: jobs.results || [],
        agentTasks: tasks.results || [],
        agents,
        providers: providers.results || [],
        platforms: platforms.results || [],
        securityEventsLast24Hours: security.results || [],
        staleJobsRecoveredLast24Hours: Number(recoveryRow && recoveryRow.total) || 0,
        qaFailures: Number(qaFailRow && qaFailRow.total) || 0,
        agentsOperational,
        ...readiness,
        publicDeveloperApiEnabled: false
      }, 200, headers);
    }

    if (path === "/api/v1/jobs" && request.method === "POST") {
      if (!env.DB) return json({ error: "database_not_configured", message: "The D1 binding is not configured yet; no job was created." }, 503, headers);
      const parsed = await readJsonLimited(request, 8192);
      if (!parsed.ok) return json({ error: parsed.error }, parsed.error === "payload_too_large" ? 413 : 400, headers);
      const body = parsed.value;
      if (!body || typeof body.task !== "string" || typeof body.publicMedia !== "boolean" || typeof body.url !== "string" || body.url.length > 4096) {
        return json({ error: "invalid_job_request", message: "task, publicMedia, and a public URL are required." }, 400, headers);
      }
      if (typeof body.description === "string" && body.description.length > 2000) return json({ error: "description_too_long" }, 400, headers);
      let target;
      try { target = new URL(body.url); } catch { return json({ error: "invalid_url" }, 400, headers); }
      if (target.protocol !== "https:" || target.username || target.password || isPrivateHost(target.hostname)) return json({ error: "url_rejected" }, 400, headers);
      const platform = platformFor(target.hostname);
      if (!platform) return json({ error: "platform_not_catalogued" }, 422, headers);
      const format = body.format || "Original quality";
      if (body.task === "download" && !["Original quality", "1080p", "720p", "Audio · MP3"].includes(format)) return json({ error: "unsupported_format" }, 400, headers);
      const plan = createPlan({ ...body, format });
      if (!plan.accepted) { await logSecurityDecision(env, body.task, plan.policy.code); return json({ accepted: false, plan }, 422, headers); }

      const rawKey = request.headers.get("Idempotency-Key") || "";
      const idempotencyKey = /^[A-Za-z0-9._:-]{8,128}$/.test(rawKey) ? rawKey : null;
      if (rawKey && !idempotencyKey) return json({ error: "invalid_idempotency_key" }, 400, headers);
      if (idempotencyKey) {
        const existing = await env.DB.prepare("SELECT id, task_type, state, created_at FROM media_jobs WHERE idempotency_key = ?")
          .bind(idempotencyKey).first();
        if (existing) return json({ accepted: true, duplicate: true, job: existing }, 200, headers);
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const requestJson = JSON.stringify({ task: body.task, publicMedia: body.publicMedia, rightsConfirmed: body.rightsConfirmed === true, url: body.url, format, description: body.description || "" });
      const statements = [
        env.DB.prepare("INSERT INTO media_jobs (id, task_type, state, request_json, policy_code, idempotency_key, created_at, updated_at) VALUES (?, ?, 'queued', ?, ?, ?, ?, ?)")
          .bind(id, body.task, requestJson, plan.policy.code, idempotencyKey, now, now),
        ...plan.tasks.map(task => env.DB.prepare("INSERT INTO agent_tasks (id, job_id, agent_id, sequence_no, state, created_at, updated_at) VALUES (?, ?, ?, ?, 'planned', ?, ?)")
          .bind(crypto.randomUUID(), id, task.agentId, task.sequence, now, now)),
        env.DB.prepare("INSERT INTO audit_logs (id, event_type, subject_id, detail_json, created_at) VALUES (?, 'job.created', ?, ?, ?)")
          .bind(crypto.randomUUID(), id, JSON.stringify({ task: body.task, platform: platform.id, policy: plan.policy.code }), now),
        env.DB.prepare("INSERT INTO job_dispatch_outbox (id, job_id, state, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?)")
          .bind(crypto.randomUUID(), id, now, now)
      ];
      try {
        await env.DB.batch(statements);
      } catch (error) {
        if (idempotencyKey) {
          const existing = await env.DB.prepare("SELECT id, task_type, state, created_at FROM media_jobs WHERE idempotency_key = ?")
            .bind(idempotencyKey).first();
          if (existing) return json({ accepted: true, duplicate: true, job: existing }, 200, headers);
        }
        return json({ error: "job_persistence_failed", message: "The job could not be saved. No execution was started." }, 500, headers);
      }
      let dispatchState = "pending";
      if (env.MEDIA_JOBS_QUEUE) {
        try {
          await env.MEDIA_JOBS_QUEUE.send({ jobId: id });
          await env.DB.prepare("UPDATE job_dispatch_outbox SET state = 'sent', attempt_count = attempt_count + 1, updated_at = ? WHERE job_id = ?")
            .bind(new Date().toISOString(), id).run();
          dispatchState = "sent";
        } catch {
          await env.DB.prepare("UPDATE job_dispatch_outbox SET attempt_count = attempt_count + 1, last_error_code = 'queue_send_failed', updated_at = ? WHERE job_id = ?")
            .bind(new Date().toISOString(), id).run();
        }
      }
      return json({ accepted: true, executionStarted: dispatchState === "sent", dispatchState, job: { id, taskType: body.task, platform: platform.id, state: "queued", createdAt: now }, tasks: plan.tasks }, 201, headers);
    }


    if (cancelPath && request.method === "POST") {
      if (!env.DB) return json({ error: "database_not_configured" }, 503, headers);
      const jobId = cancelPath[1];
      const current = await env.DB.prepare("SELECT id, state FROM media_jobs WHERE id = ?").bind(jobId).first();
      if (!current) return json({ error: "job_not_found" }, 404, headers);
      if (current.state === "cancelled") return json({ job: current, alreadyCancelled: true }, 200, headers);
      if (current.state !== "queued") {
        return json({ error: "job_not_cancellable", state: current.state, message: "Only queued jobs can be cancelled before execution." }, 409, headers);
      }
      const now = new Date().toISOString();
      const changed = await env.DB.prepare("UPDATE media_jobs SET state = 'cancelled', updated_at = ? WHERE id = ? AND state = 'queued'")
        .bind(now, jobId).run();
      if (!changed.meta || changed.meta.changes !== 1) {
        const latest = await env.DB.prepare("SELECT id, state FROM media_jobs WHERE id = ?").bind(jobId).first();
        return json({ error: "job_state_changed", job: latest || null }, 409, headers);
      }
      await env.DB.batch([
        env.DB.prepare("UPDATE job_dispatch_outbox SET state = 'failed', last_error_code = 'job_cancelled', updated_at = ? WHERE job_id = ? AND state = 'pending'").bind(now, jobId),
        env.DB.prepare("UPDATE agent_tasks SET state = 'skipped', updated_at = ? WHERE job_id = ? AND state IN ('planned','queued')").bind(now, jobId),
        env.DB.prepare("INSERT INTO audit_logs (id, event_type, subject_id, detail_json, created_at) VALUES (?, 'job.cancelled', ?, '{}', ?)")
          .bind(crypto.randomUUID(), jobId, now)
      ]);
      return json({ job: { id: jobId, state: "cancelled", updatedAt: now } }, 200, headers);
    }

    if (downloadPath && request.method === "GET") {
      if (!env.DB || !env.MEDIA_BUCKET) return json({ error: "storage_not_configured" }, 503, headers);
      const output = await env.DB.prepare("SELECT object_key, file_name, content_type, size_bytes, expires_at FROM media_outputs WHERE job_id = ?")
        .bind(downloadPath[1]).first();
      if (!output) return json({ error: "output_not_found" }, 404, headers);
      if (Date.parse(output.expires_at) <= Date.now()) return json({ error: "output_expired" }, 410, headers);
      const object = await env.MEDIA_BUCKET.get(output.object_key);
      if (!object) return json({ error: "output_missing" }, 410, headers);
      return new Response(object.body, { status: 200, headers: {
        ...headers,
        "Content-Type": output.content_type,
        "Content-Length": String(output.size_bytes),
        "Content-Disposition": "attachment; filename=\"" + output.file_name.replace(/[^A-Za-z0-9._-]/g, "_") + "\"",
        "Cache-Control": "private, no-store"
      }});
    }

    if (jobPath && request.method === "GET") {
      if (!env.DB) return json({ error: "database_not_configured" }, 503, headers);
      const job = await env.DB.prepare("SELECT id, task_type, state, policy_code, error_code, created_at, updated_at FROM media_jobs WHERE id = ?")
        .bind(jobPath[1]).first();
      if (!job) return json({ error: "job_not_found" }, 404, headers);
      const [tasks, output, result, activity] = await Promise.all([
        env.DB.prepare("SELECT agent_id, sequence_no, state, error_code, created_at, updated_at FROM agent_tasks WHERE job_id = ? ORDER BY sequence_no").bind(jobPath[1]).all(),
        env.DB.prepare("SELECT file_name, content_type, size_bytes, expires_at FROM media_outputs WHERE job_id = ?").bind(jobPath[1]).first(),
        env.DB.prepare("SELECT result_json FROM media_job_results WHERE job_id = ?").bind(jobPath[1]).first(),
        env.DB.prepare("SELECT agent_id, event_type, detail_json, created_at FROM agent_activity_logs WHERE job_id = ? ORDER BY created_at").bind(jobPath[1]).all()
      ]);
      let metadata = null;
      if (result) { try { metadata = JSON.parse(result.result_json); } catch { metadata = { error: "result_corrupt" }; } }
      return json({ job, tasks: tasks.results || [], activity: (activity.results || []).map(item => ({ ...item, detail: (() => { try { return JSON.parse(item.detail_json); } catch { return { error: "detail_corrupt" }; } })() })), output: output || null, metadata, downloadPath: output ? path + "/download" : null }, 200, headers);
    }

    if (path === "/api/v1/media/inspect" && request.method === "POST") {
      const parsed = await readJsonLimited(request, 8192);
      if (!parsed.ok) return json({ error: parsed.error }, parsed.error === "payload_too_large" ? 413 : 400, headers);
      const body = parsed.value;
      if (!body || typeof body.url !== "string" || body.url.length > 4096) return json({ error: "invalid_url" }, 400, headers);
      let target;
      try { target = new URL(body.url); } catch { return json({ error: "invalid_url" }, 400, headers); }
      if (target.protocol !== "https:" || target.username || target.password || isPrivateHost(target.hostname)) {
        return json({ error: "url_rejected", message: "Only public HTTPS URLs without embedded credentials are accepted." }, 400, headers);
      }
      const platform = platformFor(target.hostname);
      return json({
        urlSyntaxAccepted: true,
        platform: platform ? platform.name : "unrecognized",
        adapterStatus: platform ? platform.status : "unsupported",
        extractionStarted: false,
        message: "URL syntax and host policy checked. No media was fetched; a verified provider adapter is not connected."
      }, 200, headers);
    }

    if (path === "/api/v1/ops/jobs" && request.method === "GET") {
      if (!env.DB) return json({ error: "database_not_configured" }, 503, headers);
      const rows = await env.DB.prepare("SELECT id, task_type, state, policy_code, error_code, created_at, updated_at FROM media_jobs ORDER BY created_at DESC LIMIT 30").all();
      return json({ jobs: rows.results || [] }, 200, headers);
    }

    if (path === "/api/v1/ops/errors" && request.method === "GET") {
      if (!env.DB) return json({ error: "database_not_configured" }, 503, headers);
      const [failedJobs, securityEvents, healthErrors] = await Promise.all([
        env.DB.prepare("SELECT id, task_type, error_code, updated_at FROM media_jobs WHERE state = 'failed' ORDER BY updated_at DESC LIMIT 20").all(),
        env.DB.prepare("SELECT id, severity, event_type, subject_id, detail_json, created_at FROM security_events ORDER BY created_at DESC LIMIT 20").all(),
        env.DB.prepare("SELECT provider_id, status, http_status, error_code, checked_at FROM provider_health_logs WHERE status != 'healthy' ORDER BY checked_at DESC LIMIT 20").all()
      ]);
      return json({
        failedJobs: failedJobs.results || [],
        securityEvents: securityEvents.results || [],
        providerHealthErrors: healthErrors.results || []
      }, 200, headers);
    }

    if (path === "/api/v1/public/inspect" && request.method === "POST") {
      const rate = await checkRateLimit(request, env, "public_inspect", 30, 60);
      if (!rate.allowed) return json({ error: "rate_limited", message: "Too many requests. Please wait a moment and try again." }, 429, { ...headers, "Retry-After": String(rate.retryAfter) });
      const parsed = await readJsonLimited(request, 8192);
      if (!parsed.ok) return json({ error: parsed.error }, parsed.error === "payload_too_large" ? 413 : 400, headers);
      const body = parsed.value;
      if (!body || typeof body.url !== "string" || body.url.length > 4096) return json({ error: "invalid_url", message: "Provide a valid HTTPS media URL." }, 400, headers);
      let target;
      try { target = new URL(body.url); } catch { return json({ error: "invalid_url", message: "This address does not look like a valid URL." }, 400, headers); }
      if (target.protocol !== "https:" || target.username || target.password || isPrivateHost(target.hostname)) {
        return json({ error: "url_rejected", message: "Only public HTTPS URLs without credentials or private addresses are accepted." }, 400, headers);
      }
      const platform = platformFor(target.hostname);
      const readiness = await getMediaReadiness(env);

      if (platform && readiness.inspectionEnabled) {
        const route = await selectEngineProvider(env, platform.id, "inspect", "metadata");
        const engineUrl = parseEngineBaseUrl(env.MEDIA_ENGINE_URL);
        if (route.eligible && route.selected.adapterKey === "uvids-isolated-engine" && engineUrl) {
          try {
            const upstream = await fetch(new URL("/v1/inspect", engineUrl), {
              method: "POST",
              headers: { "Authorization": "Bearer " + env.MEDIA_ENGINE_TOKEN, "Content-Type": "application/json", "Accept": "application/json" },
              body: JSON.stringify({ url: body.url }),
              signal: AbortSignal.timeout(45000)
            });
            const payload = await upstream.json().catch(() => null);
            if (upstream.ok && payload) {
              return json({
                inspected: true,
                platform: platform.name,
                platformId: platform.id,
                metadataSource: "isolated-engine",
                downloadSupported: readiness.mediaExecutionEnabled,
                metadata: payload
              }, 200, headers);
            }
          } catch {
            // Fall back to safe public oEmbed/direct check below.
          }
        }
      }

      const fallback = await fetchPublicMetadataFallback(body.url, platform ? platform.id : null);
      if (fallback.available) {
        return json({
          inspected: true,
          platform: platform ? platform.name : "Direct Media",
          platformId: platform ? platform.id : "direct",
          metadataSource: fallback.source,
          downloadSupported: Boolean(platform && readiness.mediaExecutionEnabled),
          metadata: fallback.metadata
        }, 200, headers);
      }

      return json({
        inspected: false,
        platform: platform ? platform.name : "unrecognized",
        platformId: platform ? platform.id : null,
        adapterStatus: platform ? platform.status : "unsupported",
        metadataSource: "none",
        downloadSupported: false,
        reason: fallback.reason || "engine_not_connected",
        message: platform
          ? `${platform.name} link recognized. Live media extraction is not connected for this platform yet.`
          : "URL syntax verified, but this domain is not a recognized platform or direct media file."
      }, 200, headers);
    }

    if (path === "/api/v1/public/jobs" && request.method === "POST") {
      const rate = await checkRateLimit(request, env, "public_jobs", 12, 60);
      if (!rate.allowed) return json({ error: "rate_limited", message: "Too many job requests. Please wait a minute." }, 429, { ...headers, "Retry-After": String(rate.retryAfter) });
      if (!env.DB) return json({ error: "database_not_configured", message: "Job persistence (D1) is not configured in this environment." }, 503, headers);
      const parsed = await readJsonLimited(request, 8192);
      if (!parsed.ok) return json({ error: parsed.error }, parsed.error === "payload_too_large" ? 413 : 400, headers);
      const body = parsed.value;
      if (!body || !["download", "transcribe", "creator_pack"].includes(body.task) || body.publicMedia !== true || body.rightsConfirmed !== true || typeof body.url !== "string" || body.url.length > 4096) {
        return json({ error: "invalid_job_request", message: "Task, public URL, publicMedia confirmation, and rights confirmation are required." }, 400, headers);
      }
      let target;
      try { target = new URL(body.url); } catch { return json({ error: "invalid_url" }, 400, headers); }
      if (target.protocol !== "https:" || target.username || target.password || isPrivateHost(target.hostname)) {
        return json({ error: "url_rejected" }, 400, headers);
      }
      const platform = platformFor(target.hostname);
      if (!platform) return json({ error: "platform_not_catalogued" }, 422, headers);
      const format = body.format || "Original quality";
      if (body.task === "download" && !["Original quality", "1080p", "720p", "Audio · MP3"].includes(format)) {
        return json({ error: "unsupported_format" }, 400, headers);
      }
      const plan = createPlan({ task: body.task, publicMedia: true, rightsConfirmed: true, url: body.url, format });
      if (!plan.accepted) { await logSecurityDecision(env, body.task, plan.policy.code); return json({ accepted: false, plan }, 422, headers); }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const requestJson = JSON.stringify({ task: body.task, publicMedia: true, rightsConfirmed: true, url: body.url, format });
      await env.DB.batch([
        env.DB.prepare("INSERT INTO media_jobs (id, task_type, state, request_json, policy_code, created_at, updated_at) VALUES (?, ?, 'queued', ?, ?, ?, ?)")
          .bind(id, body.task, requestJson, plan.policy.code, now, now),
        ...plan.tasks.map(task => env.DB.prepare("INSERT INTO agent_tasks (id, job_id, agent_id, sequence_no, state, created_at, updated_at) VALUES (?, ?, ?, ?, 'planned', ?, ?)")
          .bind(crypto.randomUUID(), id, task.agentId, task.sequence, now, now)),
        env.DB.prepare("INSERT INTO job_dispatch_outbox (id, job_id, state, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?)")
          .bind(crypto.randomUUID(), id, now, now)
      ]);

      let dispatchState = "pending";
      let jobState = "queued";
      if (env.MEDIA_JOBS_QUEUE) {
        try {
          await env.MEDIA_JOBS_QUEUE.send({ jobId: id });
          await env.DB.prepare("UPDATE job_dispatch_outbox SET state = 'sent', attempt_count = attempt_count + 1, updated_at = ? WHERE job_id = ?")
            .bind(new Date().toISOString(), id).run();
          dispatchState = "sent";
        } catch {
          await env.DB.prepare("UPDATE job_dispatch_outbox SET attempt_count = attempt_count + 1, last_error_code = 'queue_send_failed', updated_at = ? WHERE job_id = ?")
            .bind(new Date().toISOString(), id).run();
          dispatchState = "pending";
        }
      } else if (body.task === "creator_pack" || body.task === "transcribe") {
        await processMediaJob(id, env, { inline: true });
        dispatchState = "inline";
        const latest = await env.DB.prepare("SELECT state FROM media_jobs WHERE id = ?").bind(id).first().catch(() => null);
        if (latest && typeof latest.state === "string") jobState = latest.state;
      }
      return json({ accepted: true, dispatchState, job: { id, taskType: body.task, state: jobState, createdAt: now } }, 201, headers);
    }

    const publicJobPath = path.match(/^\/api\/v1\/public\/jobs\/([0-9a-f-]{36})$/i);
    if (publicJobPath && request.method === "GET") {
      const rate = await checkRateLimit(request, env, "public_job_read", 120, 60);
      if (!rate.allowed) return json({ error: "rate_limited", message: "Too many status requests. Please wait a moment." }, 429, { ...headers, "Retry-After": String(rate.retryAfter) });
      if (!env.DB) return json({ error: "database_not_configured" }, 503, headers);
      const job = await env.DB.prepare("SELECT id, task_type, state, error_code, created_at, updated_at FROM media_jobs WHERE id = ?")
        .bind(publicJobPath[1]).first();
      if (!job) return json({ error: "job_not_found" }, 404, headers);
      const [tasks, output, result] = await Promise.all([
        env.DB.prepare("SELECT agent_id, sequence_no, state, error_code FROM agent_tasks WHERE job_id = ? ORDER BY sequence_no").bind(publicJobPath[1]).all(),
        env.DB.prepare("SELECT file_name, content_type, size_bytes, expires_at FROM media_outputs WHERE job_id = ?").bind(publicJobPath[1]).first(),
        env.DB.prepare("SELECT result_json FROM media_job_results WHERE job_id = ?").bind(publicJobPath[1]).first()
      ]);
      let data = null;
      if (result) { try { data = JSON.parse(result.result_json); } catch { data = null; } }
      return json({
        job,
        tasks: tasks.results || [],
        output: output || null,
        result: data,
        downloadPath: output && job.state === "succeeded" ? `/api/v1/public/jobs/${job.id}/download` : null
      }, 200, headers);
    }

    const publicDownloadPath = path.match(/^\/api\/v1\/public\/jobs\/([0-9a-f-]{36})\/download$/i);
    if (publicDownloadPath && request.method === "GET") {
      const rate = await checkRateLimit(request, env, "public_job_download", 30, 60);
      if (!rate.allowed) return json({ error: "rate_limited", message: "Too many download requests. Please wait a moment." }, 429, { ...headers, "Retry-After": String(rate.retryAfter) });
      if (!env.DB || !env.MEDIA_BUCKET) return json({ error: "storage_not_configured" }, 503, headers);
      const output = await env.DB.prepare("SELECT object_key, file_name, content_type, size_bytes, expires_at FROM media_outputs WHERE job_id = ?")
        .bind(publicDownloadPath[1]).first();
      if (!output) return json({ error: "output_not_found" }, 404, headers);
      if (Date.parse(output.expires_at) <= Date.now()) return json({ error: "output_expired" }, 410, headers);
      const object = await env.MEDIA_BUCKET.get(output.object_key);
      if (!object) return json({ error: "output_missing" }, 410, headers);
      return new Response(object.body, {
        status: 200,
        headers: {
          ...headers,
          "Content-Type": output.content_type,
          "Content-Length": String(output.size_bytes),
          "Content-Disposition": `attachment; filename="${output.file_name.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
          "Cache-Control": "private, no-store"
        }
      });
    }

    return json({ error: "not_found" }, 404, headers);
  }
};
