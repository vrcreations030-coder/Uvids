import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

class HealthDB {
  statements = [];
  prepare(sql) {
    const statement = {
      sql,
      args: [],
      bind(...args) { this.args = args; return this; },
      async first() {
        if (sql.includes("SELECT id, terms_reviewed_at FROM provider_registry")) {
          return { id: "uvids-isolated-engine", terms_reviewed_at: "2026-12-10T10:00:00.000Z" };
        }
        return null;
      },
      async all() { return { results: [] }; }
    };
    return statement;
  }
  async batch(statements) { this.statements.push(...statements); }
}

async function runProbe(engineBody, engineStatus = 200) {
  const DB = new HealthDB();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), "https://engine.example/health");
    assert.equal(options.signal instanceof AbortSignal, true);
    return new Response(JSON.stringify(engineBody), { status: engineStatus, headers: { "Content-Type": "application/json" } });
  };
  try {
    const results = await worker.scheduled(
      { cron: "*/5 * * * *", scheduledTime: Date.UTC(2026, 11, 10, 12, 5) },
      { DB, MEDIA_ENGINE_URL: "https://engine.example" },
      { waitUntil: promise => promise }
    );
    return { result: results[2].value, statements: DB.statements };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("five-minute health probe marks reviewed engine healthy when execution is ready", async () => {
  const { result, statements } = await runProbe({ status: "ok", executionEnabled: true });
  assert.equal(result.checked, true);
  assert.equal(result.healthy, true);
  const update = statements.find(item => item.sql.includes("UPDATE provider_registry"));
  assert.ok(update);
  assert.equal(update.args[0], "healthy");
});

test("five-minute health probe degrades engine when extraction is not ready", async () => {
  const { result, statements } = await runProbe({ status: "ok", executionEnabled: false });
  assert.equal(result.checked, true);
  assert.equal(result.healthy, false);
  const update = statements.find(item => item.sql.includes("UPDATE provider_registry"));
  assert.ok(update);
  assert.equal(update.args[0], "degraded");
});
