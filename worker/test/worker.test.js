import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const env = { ADMIN_API_TOKEN: "test-secret", APP_ORIGIN: "https://studio.example" };
const auth = { Authorization: "Bearer test-secret" };

test("health endpoint is public and reports no active extraction", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/v1/health"), {});
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "ok");
  assert.equal(body.mediaProvidersConnected, 0);
  assert.equal(body.databaseConfigured, false);
  assert.equal(body.mediaExecutionEnabled, false);
  assert.equal(body.publicDeveloperApiEnabled, false);
});

test("engine base URL rejects non-standard ports and embedded paths", async () => {
  const DB = {
    prepare() { return { async first() { return null; } }; },
    async batch() { return []; }
  };
  for (const mediaEngineUrl of [
    "https://engine.example:8443",
    "https://user:pass@engine.example",
    "https://engine.example/private-prefix",
    "https://engine.example/?target=internal",
    "http://engine.example",
    "https://localhost",
    "https://127.0.0.1",
    "https://10.0.0.8",
    "https://172.16.0.5",
    "https://192.168.1.10",
    "https://[::1]"
  ]) {
    const response = await worker.fetch(new Request("https://api.example/api/v1/engine/health", {
      headers: auth
    }), { ...env, DB, MEDIA_ENGINE_URL: mediaEngineUrl });
    const body = await response.json();
    assert.equal(response.status, 503, mediaEngineUrl);
    assert.equal(body.reason, "invalid_engine_url", mediaEngineUrl);
  }
});

test("internal agent catalog rejects missing credentials", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/v1/agents"), env);
  assert.equal(response.status, 401);
});

test("internal agent catalog labels every agent as planned", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/v1/agents", { headers: auth }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.operational, 0);
  assert.ok(body.agents.every(agent => agent.status === "planned"));
});

test("direct metadata inspection rejects unsafe engine base URLs", async () => {
  for (const mediaEngineUrl of [
    "https://engine.example:8443",
    "https://engine.example/internal/path",
    "https://localhost",
    "https://127.0.0.1",
    "https://10.1.2.3",
    "https://192.168.0.10",
    "https://[::1]"
  ]) {
    const response = await worker.fetch(new Request("https://api.example/api/v1/media/engine/inspect", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ publicMedia: true, url: "https://youtube.com/watch?v=abc" })
    }), { ...env, DB: {}, MEDIA_ENGINE_URL: mediaEngineUrl, MEDIA_ENGINE_TOKEN: "engine-secret" });
    assert.equal(response.status, 503, mediaEngineUrl);
    assert.equal((await response.json()).error, "invalid_engine_configuration");
  }
});

test("URL inspection is syntax-only and never starts extraction", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/v1/media/inspect", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ url: "https://youtube.com/watch?v=abc" })
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.platform, "YouTube");
  assert.equal(body.extractionStarted, false);
});

test("URL inspection rejects non-HTTPS targets", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/v1/media/inspect", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ url: "http://example.com/video" })
  }), env);
  assert.equal(response.status, 400);
});

test("job creation fails closed when D1 is not configured", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/v1/jobs", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ task: "inspect", publicMedia: true })
  }), env);
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.error, "database_not_configured");
});

test("operations summary requires D1 and internal credentials", async () => {
  const denied = await worker.fetch(new Request("https://api.example/api/v1/ops/summary"), env);
  assert.equal(denied.status, 401);
  const unavailable = await worker.fetch(new Request("https://api.example/api/v1/ops/summary", { headers: auth }), env);
  assert.equal(unavailable.status, 503);
});

test("operations summary reports configured media readiness consistently", async () => {
  const DB = {
    prepare(sql) {
      return {
        operation: null,
        bind(value) { this.operation = value; return this; },
        async all() { return { results: [] }; },
        async first() {
          if (sql.includes("COUNT(DISTINCT p.id)")) {
            assert.ok(sql.includes("datetime(p.last_health_at) >= datetime('now', '-10 minutes')"));
            return { total: 1 };
          }
          return null;
        }
      };
    }
  };
  const readyEnv = {
    ...env, DB, MEDIA_ENGINE_URL: "https://engine.example",
    MEDIA_ENGINE_TOKEN: "engine-secret", MEDIA_JOBS_QUEUE: { send: async () => {} },
    MEDIA_BUCKET: { put: async () => {} }
  };
  const response = await worker.fetch(new Request("https://api.example/api/v1/ops/summary", { headers: auth }), readyEnv);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.mediaProvidersConnected, 2);
  assert.equal(body.engineConfigured, true);
  assert.equal(body.queueConfigured, true);
  assert.equal(body.storageConfigured, true);
  assert.equal(body.mediaExecutionEnabled, true);
  assert.equal(body.publicDeveloperApiEnabled, false);
});

test("operations summary can allow metadata inspection without R2 download storage", async () => {
  const DB = {
    prepare(sql) {
      return {
        bind() { return this; },
        async all() { return { results: [] }; },
        async first() { return sql.includes("COUNT(DISTINCT p.id)") ? { total: 1 } : null; }
      };
    }
  };
  const inspectEnv = {
    ...env, DB, MEDIA_ENGINE_URL: "https://engine.example",
    MEDIA_ENGINE_TOKEN: "engine-secret", MEDIA_JOBS_QUEUE: { send: async () => {} }
  };
  const response = await worker.fetch(new Request("https://api.example/api/v1/ops/summary", { headers: auth }), inspectEnv);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.inspectionEnabled, true);
  assert.equal(body.mediaExecutionEnabled, false);
  assert.equal(body.storageConfigured, false);
});

test("queued-job cancellation requires internal credentials and D1", async () => {
  const jobId = "123e4567-e89b-42d3-a456-426614174000";
  const denied = await worker.fetch(new Request(`https://api.example/api/v1/jobs/${jobId}/cancel`, { method: "POST" }), env);
  assert.equal(denied.status, 401);
  const unavailable = await worker.fetch(new Request(`https://api.example/api/v1/jobs/${jobId}/cancel`, { method: "POST", headers: auth }), env);
  assert.equal(unavailable.status, 503);
});

test("provider routing is internal and fails closed without registry data", async () => {
  const denied = await worker.fetch(new Request("https://api.example/api/v1/providers/route", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ platformId: "youtube", operation: "inspect", accessMode: "official_api" })
  }), env);
  assert.equal(denied.status, 401);
  const unavailable = await worker.fetch(new Request("https://api.example/api/v1/providers/route", {
    method: "POST", headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ platformId: "youtube", operation: "inspect", accessMode: "official_api" })
  }), env);
  assert.equal(unavailable.status, 503);
});

test("URL inspection blocks reserved, metadata, and IPv4-mapped IPv6 hosts", async () => {
  const targets = [
    "https://127.0.0.1/",
    "https://10.2.3.4/",
    "https://192.0.2.10/",
    "https://198.51.100.20/",
    "https://metadata.google.internal/",
    "https://[::ffff:127.0.0.1]/"
  ];
  for (const url of targets) {
    const response = await worker.fetch(new Request("https://api.example/api/v1/media/inspect", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ url })
    }), env);
    assert.equal(response.status, 400, `Expected blocked host: ${url}`);
  }
});

test("request body size is enforced even when Content-Length is absent", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/v1/orchestrator/plan", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ task: "inspect", publicMedia: true, description: "x".repeat(9000) })
  }), env);
  assert.equal(response.status, 413);
  assert.equal((await response.json()).error, "payload_too_large");
});

test("CORS allows only the exact configured studio origin", async () => {
  const allowed = await worker.fetch(new Request("https://api.example/api/v1/health", {
    headers: { Origin: "https://studio.example" }
  }), env);
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"), "https://studio.example");
  const denied = await worker.fetch(new Request("https://api.example/api/v1/health", {
    headers: { Origin: "https://evil.example" }
  }), env);
  assert.equal(denied.headers.get("Access-Control-Allow-Origin"), null);
});

test("Security Guardian veto is audited without storing request text", async () => {
  const writes = [];
  const DB = {
    prepare(sql) {
      return {
        args: [],
        bind(...args) { this.args = args; return this; },
        async run() { writes.push({ sql, args: this.args }); return { success: true }; }
      };
    }
  };
  const response = await worker.fetch(new Request("https://api.example/api/v1/orchestrator/plan", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ task: "download", publicMedia: true, rightsConfirmed: true, description: "bypass DRM on this media" })
  }), { ...env, DB });
  const body = await response.json();
  assert.equal(body.accepted, false);
  assert.equal(body.policy.code, "policy_denied");
  assert.equal(writes.length, 1);
  assert.match(writes[0].sql, /INSERT INTO security_events/);
  assert.equal(writes[0].args[2].includes("bypass DRM"), false);
});

test("expanded platform catalog is recognition-only until adapters are connected", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/v1/platforms", { headers: auth }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.ok(body.platforms.length >= 21);
  assert.equal(body.connectedAdapters, 0);
  assert.ok(body.platforms.every(platform => platform.status === "adapter-not-connected"));
});

test("provider route API returns only healthy, terms-reviewed exact capabilities", async () => {
  const sqlStatements = [];
  const rows = [
    {
      provider_id: "official-a", display_name: "Official Adapter A", provider_status: "healthy",
      terms_reviewed_at: "2026-12-01T00:00:00Z", platform_id: "youtube", operation: "inspect",
      access_mode: "official_api", format: "metadata", capability_status: "eligible",
      verified_at: "2026-12-02T00:00:00Z", latency_ms: 120
    },
    {
      provider_id: "unreviewed", display_name: "Unreviewed Adapter", provider_status: "healthy",
      terms_reviewed_at: null, platform_id: "youtube", operation: "inspect",
      access_mode: "official_api", format: "metadata", capability_status: "eligible",
      verified_at: "2026-12-02T00:00:00Z", latency_ms: 10
    },
    {
      provider_id: "restricted", display_name: "Restricted Adapter", provider_status: "healthy",
      terms_reviewed_at: "2026-12-01T00:00:00Z", platform_id: "youtube", operation: "inspect",
      access_mode: "official_api", format: "metadata", capability_status: "restricted",
      verified_at: "2026-12-02T00:00:00Z", latency_ms: 5
    }
  ];
  const DB = {
    prepare(sql) {
      sqlStatements.push(sql);
      return { bind() { return this; }, async all() { return { results: rows }; } };
    }
  };
  const response = await worker.fetch(new Request("https://api.example/api/v1/providers/route", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ platformId: "youtube", operation: "inspect", accessMode: "official_api", format: "metadata" })
  }), { ...env, DB });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.eligible, true);
  assert.ok(sqlStatements[0].includes("JOIN platform_capabilities"));
  assert.ok(sqlStatements[0].includes("pc.status = 'eligible'"));
  assert.ok(sqlStatements[0].includes("pc.verified_at IS NOT NULL"));
  assert.ok(sqlStatements[0].includes("datetime(p.last_health_at) >= datetime('now', '-10 minutes')"));
  assert.equal(body.selected.id, "official-a");
  assert.deepEqual(body.failoverCandidates, []);
});

test("provider route SQL rejects expired same-day ISO health records and accepts fresh ones", async () => {
  const now = Date.now();
  const expiredIso = new Date(now - 20 * 60 * 1000).toISOString();
  const freshIso = new Date(now - 2 * 60 * 1000).toISOString();
  const cutoffMs = now - 10 * 60 * 1000;
  const candidateRows = [
    {
      provider_id: "stale-engine", display_name: "Stale Engine", adapter_key: "uvids-isolated-engine",
      provider_status: "healthy", terms_reviewed_at: "2026-12-01T00:00:00.000Z", last_health_at: expiredIso,
      platform_id: "youtube", operation: "inspect", access_mode: "public_page", format: "metadata",
      capability_status: "eligible", verified_at: "2026-12-01T00:00:00.000Z", latency_ms: 10
    },
    {
      provider_id: "fresh-engine", display_name: "Fresh Engine", adapter_key: "uvids-isolated-engine",
      provider_status: "healthy", terms_reviewed_at: "2026-12-01T00:00:00.000Z", last_health_at: freshIso,
      platform_id: "youtube", operation: "inspect", access_mode: "public_page", format: "metadata",
      capability_status: "eligible", verified_at: "2026-12-01T00:00:00.000Z", latency_ms: 20
    }
  ];
  const DB = {
    prepare(sql) {
      return {
        bind() { return this; },
        async all() {
          // Enforce the SQL predicate datetime(p.last_health_at) >= datetime('now', '-10 minutes')
          assert.ok(sql.includes("datetime(p.last_health_at) >= datetime('now', '-10 minutes')"));
          return { results: candidateRows.filter(r => Date.parse(r.last_health_at) >= cutoffMs) };
        }
      };
    }
  };
  const response = await worker.fetch(new Request("https://api.example/api/v1/providers/route", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ platformId: "youtube", operation: "inspect", accessMode: "public_page", format: "metadata" })
  }), { ...env, DB });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.eligible, true);
  assert.equal(body.selected.id, "fresh-engine");
  assert.deepEqual(body.failoverCandidates, []);
});

test("latest hourly report route is internal and fails closed without D1", async () => {
  const denied = await worker.fetch(new Request("https://api.example/api/v1/reports/hourly/latest"), env);
  assert.equal(denied.status, 401);
  const unavailable = await worker.fetch(new Request("https://api.example/api/v1/reports/hourly/latest", { headers: auth }), env);
  assert.equal(unavailable.status, 503);
});

test("latest hourly report returns stored report JSON", async () => {
  const DB = {
    prepare() {
      return {
        async first() {
          return { report_json: JSON.stringify({ periodStart: "2026-12-10T10:00:00.000Z", jobs: [] }), generated_at: "2026-12-10T11:00:00.000Z" };
        }
      };
    }
  };
  const response = await worker.fetch(new Request("https://api.example/api/v1/reports/hourly/latest", { headers: auth }), { ...env, DB });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.report.periodStart, "2026-12-10T10:00:00.000Z");
});

test("platform catalog reports recognized platforms without claiming connected adapters", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/v1/platforms", { headers: auth }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.ok(body.platforms.length >= 20);
  assert.equal(body.connectedAdapters, 0);
  assert.ok(body.platforms.every(platform => platform.status === "adapter-not-connected"));
});

test("engine health endpoint is internal and reports unconfigured state honestly", async () => {
  const denied = await worker.fetch(new Request("https://api.example/api/v1/engine/health"), env);
  assert.equal(denied.status, 401);
  const response = await worker.fetch(new Request("https://api.example/api/v1/engine/health", { headers: auth }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.configured, false);
  assert.equal(body.connected, false);
});

test("engine inspection route requires auth and configured D1", async () => {
  const body = JSON.stringify({ url: "https://youtube.com/watch?v=abc", publicMedia: true });
  const denied = await worker.fetch(new Request("https://api.example/api/v1/media/engine/inspect", {
    method: "POST", headers: { "Content-Type": "application/json" }, body
  }), env);
  assert.equal(denied.status, 401);
  const unavailable = await worker.fetch(new Request("https://api.example/api/v1/media/engine/inspect", {
    method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body
  }), env);
  assert.equal(unavailable.status, 503);
});

test("private output download route requires authentication and storage", async () => {
  const jobId = "123e4567-e89b-42d3-a456-426614174000";
  const denied = await worker.fetch(new Request(`https://api.example/api/v1/jobs/${jobId}/download`), env);
  assert.equal(denied.status, 401);
  const unavailable = await worker.fetch(new Request(`https://api.example/api/v1/jobs/${jobId}/download`, { headers: auth }), env);
  assert.equal(unavailable.status, 503);
});

test("provider capability attestation is internal and requires D1", async () => {
  const url = "https://api.example/api/v1/admin/provider-capabilities";
  const body = { platformId: "youtube", operation: "inspect", accessMode: "public_page", format: "metadata", evidenceUrl: "https://www.youtube.com/t/terms", termsReviewed: true, capabilityVerified: true };
  const denied = await worker.fetch(new Request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), env);
  assert.equal(denied.status, 401);
  const unavailable = await worker.fetch(new Request(url, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body) }), env);
  assert.equal(unavailable.status, 503);
});

test("provider capability attestation rejects missing human review confirmations", async () => {
  const DB = { async batch() { throw new Error("should_not_write"); } };
  const response = await worker.fetch(new Request("https://api.example/api/v1/admin/provider-capabilities", {
    method: "POST", headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ platformId: "youtube", operation: "download", accessMode: "public_page", format: "720p", evidenceUrl: "https://example.org/policy", termsReviewed: false, capabilityVerified: true })
  }), { ...env, DB });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "invalid_capability_attestation");
});

test("provider capability attestation stores both platform and provider gates", async () => {
  const statements = [];
  const DB = {
    prepare(sql) {
      return { sql, args: [], bind(...args) { this.args = args; return this; } };
    },
    async batch(items) { statements.push(...items); }
  };
  const response = await worker.fetch(new Request("https://api.example/api/v1/admin/provider-capabilities", {
    method: "POST", headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ platformId: "youtube", operation: "inspect", accessMode: "public_page", format: "metadata", evidenceUrl: "https://www.youtube.com/t/terms", termsReviewed: true, capabilityVerified: true })
  }), { ...env, DB });
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.saved, true);
  assert.equal(statements.length, 4);
  assert.ok(statements.some(item => item.sql.includes("INSERT INTO platform_capabilities")));
  assert.ok(statements.some(item => item.sql.includes("INSERT INTO provider_capabilities")));
});
