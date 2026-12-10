import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

class ReportDB {
  statements = [];
  prepare(sql) {
    const statement = {
      sql,
      args: [],
      bind(...args) { this.args = args; return this; },
      async all() { return { results: [] }; }
    };
    return statement;
  }
  async batch(statements) { this.statements.push(...statements); }
}

test("hourly Secretary scheduler persists an operations snapshot", async () => {
  const DB = new ReportDB();
  const scheduledTime = Date.UTC(2026, 11, 10, 12, 34, 56);
  const results = await worker.scheduled({ cron: "0 * * * *", scheduledTime }, { DB }, { waitUntil: promise => promise });
  const result = results[2].value;
  assert.equal(result.stored, true);
  assert.equal(result.periodStart, "2026-12-10T12:00:00.000Z");
  assert.equal(result.periodEnd, "2026-12-10T13:00:00.000Z");
  assert.ok(DB.statements.some(statement => statement.sql.includes("INSERT OR REPLACE INTO hourly_reports")));
});

test("hourly scheduler safely no-ops without D1", async () => {
  const results = await worker.scheduled({ cron: "0 * * * *", scheduledTime: Date.UTC(2026, 11, 10, 12) }, {}, { waitUntil: promise => promise });
  const result = results[2].value;
  assert.equal(result.stored, false);
  assert.equal(result.reason, "database_not_configured");
});
