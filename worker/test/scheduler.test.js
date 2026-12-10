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
  const result = results[3].value;
  assert.equal(result.stored, true);
  assert.equal(result.periodStart, "2026-12-10T12:00:00.000Z");
  assert.equal(result.periodEnd, "2026-12-10T13:00:00.000Z");
  assert.ok(DB.statements.some(statement => statement.sql.includes("INSERT OR REPLACE INTO hourly_reports")));
});

test("hourly scheduler safely no-ops without D1", async () => {
  const results = await worker.scheduled({ cron: "0 * * * *", scheduledTime: Date.UTC(2026, 11, 10, 12) }, {}, { waitUntil: promise => promise });
  const result = results[3].value;
  assert.equal(result.stored, false);
  assert.equal(result.reason, "database_not_configured");
});


test("five-minute scheduler dispatches pending outbox jobs to the media queue", async () => {
  const sent = [];
  const updates = [];
  const DB = {
    prepare(sql) {
      const statement = {
        sql,
        args: [],
        bind(...args) { this.args = args; return this; },
        async all() {
          if (sql.includes("FROM job_dispatch_outbox")) {
            return { results: [
              { id: "outbox-1", job_id: "job-1" },
              { id: "outbox-2", job_id: "job-2" }
            ] };
          }
          return { results: [] };
        },
        async run() { updates.push({ sql, args: this.args }); return { meta: { changes: 1 } }; }
      };
      return statement;
    }
  };
  const queue = { async send(message) { sent.push(message); } };
  const results = await worker.scheduled(
    { cron: "*/5 * * * *", scheduledTime: Date.UTC(2026, 11, 10, 12, 35) },
    { DB, MEDIA_JOBS_QUEUE: queue },
    { waitUntil: promise => promise }
  );
  assert.equal(results[0].value.dispatched, 2);
  assert.deepEqual(sent, [{ jobId: "job-1" }, { jobId: "job-2" }]);
  assert.equal(updates.length, 2);
  assert.ok(updates.every(item => item.sql.includes("SET state = 'sent'")));
});

test("five-minute scheduler records queue send failures without losing pending jobs", async () => {
  const updates = [];
  const DB = {
    prepare(sql) {
      const statement = {
        sql,
        args: [],
        bind(...args) { this.args = args; return this; },
        async all() {
          return sql.includes("FROM job_dispatch_outbox")
            ? { results: [{ id: "outbox-fail", job_id: "job-fail" }] }
            : { results: [] };
        },
        async run() { updates.push({ sql, args: this.args }); return { meta: { changes: 1 } }; }
      };
      return statement;
    }
  };
  const queue = { async send() { throw new Error("queue unavailable"); } };
  const results = await worker.scheduled(
    { cron: "*/5 * * * *", scheduledTime: Date.UTC(2026, 11, 10, 12, 40) },
    { DB, MEDIA_JOBS_QUEUE: queue },
    { waitUntil: promise => promise }
  );
  assert.equal(results[0].value.dispatched, 0);
  assert.equal(updates.length, 1);
  assert.match(updates[0].sql, /attempt_count = attempt_count \+ 1/);
  assert.equal(updates[0].args[1], "outbox-fail");
});
