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
      async all() { return { results: [] }; },
      async first() { return null; }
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

function makeStaleRecoveryDb(jobs, tasks, outbox) {
  const audits = [];
  return {
    jobs, tasks, outbox, audits,
    prepare(sql) {
      const db = this;
      return {
        sql, args: [],
        bind(...a) { this.args = a; return this; },
        async all() {
          if (sql.includes("FROM media_jobs j") && sql.includes("j.state = 'running'")) {
            const cutoffMs = Date.parse(this.args[0]);
            const results = [...db.jobs.values()]
              .filter(j => j.state === "running" && Date.parse(j.updated_at) <= cutoffMs)
              .map(j => {
                const jobTasks = db.tasks.filter(t => t.job_id === j.id);
                const maxAttempts = jobTasks.reduce((m, t) => Math.max(m, t.attempt_count || 0), 0);
                const ob = db.outbox.find(o => o.job_id === j.id);
                return { id: j.id, updated_at: j.updated_at, max_attempts: maxAttempts, outbox_attempts: ob ? ob.attempt_count : 0 };
              });
            return { results };
          }
          return { results: [] };
        },
        async run() {
          if (sql.startsWith("UPDATE media_jobs SET state = 'queued'")) {
            const [nowIso, id, expectedUpdatedAt] = this.args;
            const j = db.jobs.get(id);
            if (j && j.state === "running" && j.updated_at === expectedUpdatedAt) {
              j.state = "queued"; j.error_code = "stale_job_recovered"; j.updated_at = nowIso;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (sql.startsWith("UPDATE media_jobs SET state = 'failed'")) {
            const [errorCode, nowIso, id, expectedUpdatedAt] = this.args;
            const j = db.jobs.get(id);
            if (j && j.state === "running" && j.updated_at === expectedUpdatedAt) {
              j.state = "failed"; j.error_code = errorCode; j.updated_at = nowIso;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (sql.startsWith("UPDATE agent_tasks SET state = 'queued'")) {
            const [nowIso, jobId] = this.args;
            for (const t of db.tasks) {
              if (t.job_id === jobId && t.state === "running") {
                t.state = "queued"; t.error_code = "stale_job_recovered"; t.updated_at = nowIso;
              }
            }
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE agent_tasks SET state = 'failed'")) {
            const [errorCode, nowIso, jobId] = this.args;
            for (const t of db.tasks) {
              if (t.job_id === jobId && ["planned", "queued", "running"].includes(t.state)) {
                t.state = "failed"; t.error_code = errorCode; t.updated_at = nowIso;
              }
            }
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE job_dispatch_outbox SET state = ?")) {
            const [state, err, nowIso, jobId] = this.args;
            const ob = db.outbox.find(o => o.job_id === jobId);
            if (ob) { ob.state = state; ob.last_error_code = err; ob.attempt_count = (ob.attempt_count || 0) + 1; ob.updated_at = nowIso; }
            return { meta: { changes: 1 } };
          }
          if (sql.includes("INSERT INTO audit_logs")) {
            db.audits.push({ event: sql.includes("job.stale_recovered") ? "job.stale_recovered" : "job.stale_failed", jobId: this.args[1], detail: JSON.parse(this.args[2]) });
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        }
      };
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    }
  };
}

test("five-minute scheduler recovers stale running jobs within retry limit and handles concurrent runs safely", async () => {
  const nowMs = Date.UTC(2026, 11, 22, 18, 0, 0);
  const staleIso = new Date(nowMs - 20 * 60 * 1000).toISOString();
  const DB = makeStaleRecoveryDb(
    new Map([["job-stale-1", { id: "job-stale-1", state: "running", updated_at: staleIso }]]),
    [{ id: "t1", job_id: "job-stale-1", agent_id: "media-extraction", state: "running", attempt_count: 1 }],
    [{ id: "o1", job_id: "job-stale-1", state: "sent", attempt_count: 1 }]
  );
  const sent = [];
  const queue = { async send(msg) { sent.push(msg); } };
  const [resA, resB] = await Promise.all([
    worker.scheduled({ cron: "*/5 * * * *", scheduledTime: nowMs }, { DB, MEDIA_JOBS_QUEUE: queue }, { waitUntil: p => p }),
    worker.scheduled({ cron: "*/5 * * * *", scheduledTime: nowMs }, { DB, MEDIA_JOBS_QUEUE: queue }, { waitUntil: p => p })
  ]);
  const totalRecovered = resA[3].value.recovered + resB[3].value.recovered;
  assert.equal(totalRecovered, 1);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { jobId: "job-stale-1" });
  assert.equal(DB.jobs.get("job-stale-1").state, "queued");
  assert.equal(DB.jobs.get("job-stale-1").error_code, "stale_job_recovered");
  assert.equal(DB.tasks[0].attempt_count, 1);
  assert.equal(DB.audits.length, 1);
  assert.equal(DB.audits[0].detail.reason, "stale_running_timeout");
  assert.equal(DB.audits[0].detail.attempt, 2);
});

test("five-minute scheduler fails stale running job when retry limit is reached", async () => {
  const nowMs = Date.UTC(2026, 11, 22, 18, 0, 0);
  const staleIso = new Date(nowMs - 20 * 60 * 1000).toISOString();
  const DB = makeStaleRecoveryDb(
    new Map([["job-exhausted", { id: "job-exhausted", state: "running", updated_at: staleIso }]]),
    [
      { id: "t1", job_id: "job-exhausted", agent_id: "media-extraction", state: "running", attempt_count: 3 },
      { id: "t2", job_id: "job-exhausted", agent_id: "media-processing", state: "planned", attempt_count: 0 }
    ],
    [{ id: "o1", job_id: "job-exhausted", state: "sent", attempt_count: 3 }]
  );
  const queue = { async send() { throw new Error("should not enqueue exhausted job"); } };
  const res = await worker.scheduled({ cron: "*/5 * * * *", scheduledTime: nowMs }, { DB, MEDIA_JOBS_QUEUE: queue }, { waitUntil: p => p });
  assert.equal(res[3].value.failed, 1);
  assert.equal(DB.jobs.get("job-exhausted").state, "failed");
  assert.equal(DB.jobs.get("job-exhausted").error_code, "stale_retry_exhausted");
  assert.ok(DB.tasks.every(t => t.state === "failed"));
  assert.equal(DB.audits[0].event, "job.stale_failed");
});

test("stale recovery marks outbox pending when MEDIA_JOBS_QUEUE.send fails so job is not lost", async () => {
  const nowMs = Date.UTC(2026, 11, 22, 18, 0, 0);
  const staleIso = new Date(nowMs - 20 * 60 * 1000).toISOString();
  const DB = makeStaleRecoveryDb(
    new Map([["job-q-fail", { id: "job-q-fail", state: "running", updated_at: staleIso }]]),
    [{ id: "t1", job_id: "job-q-fail", agent_id: "media-extraction", state: "running", attempt_count: 1 }],
    [{ id: "o1", job_id: "job-q-fail", state: "sent", attempt_count: 1, last_error_code: null }]
  );
  const failingQueue = { async send() { throw new Error("queue down"); } };
  const res = await worker.scheduled({ cron: "*/5 * * * *", scheduledTime: nowMs }, { DB, MEDIA_JOBS_QUEUE: failingQueue }, { waitUntil: p => p });
  assert.equal(res[3].value.recovered, 1);
  assert.equal(DB.jobs.get("job-q-fail").state, "queued");
  assert.equal(DB.tasks[0].state, "queued");
  assert.equal(DB.outbox[0].state, "pending");
  assert.equal(DB.outbox[0].last_error_code, "queue_send_failed");
  assert.equal(DB.audits[0].detail.dispatchState, "pending");
});

test("Secretary hourly report sends bounded webhook alert on anomalies and skips private webhooks", async () => {
  const audits = [];
  const DB = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...a) { this.args = a; return this; },
        async all() {
          if (sql.includes("FROM media_jobs GROUP BY state")) return { results: [{ state: "failed", total: 2 }] };
          return { results: [] };
        },
        async first() {
          if (sql.includes("FROM media_jobs WHERE state = 'failed'")) return { total: 2 };
          if (sql.includes("job.stale_recovered")) return { total: 1 };
          if (sql.includes("quality-assurance")) return { total: 1 };
          return { total: 0 };
        },
        async run() {
          if (sql.includes("INSERT INTO audit_logs")) audits.push({ sql, detail: this.args[1] });
          return { meta: { changes: 1 } };
        }
      };
    },
    async batch(stmts) {
      for (const s of stmts) await s.run();
    }
  };
  const posted = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    posted.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response("ok", { status: 200 });
  };
  try {
    const res = await worker.scheduled(
      { cron: "0 * * * *", scheduledTime: Date.UTC(2026, 11, 22, 18, 0, 0) },
      { DB, OPS_ALERT_WEBHOOK_URL: "https://hooks.example.com/uvids-alerts" },
      { waitUntil: p => p }
    );
    const reportResult = res[3].value;
    assert.equal(reportResult.stored, true);
    assert.ok(reportResult.agentsOperational >= 1);
    assert.equal(reportResult.staleJobsRecovered, 1);
    assert.equal(reportResult.qaFailures, 1);
    assert.equal(reportResult.alert.sent, true);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].body.event, "secretary.ops_alert");
    assert.equal(posted[0].body.failedJobs, 2);
    assert.equal(posted[0].body.qaFailures, 1);
    // Ensure webhook URL is never persisted in audit logs
    assert.ok(audits.every(a => !String(a.detail).includes("hooks.example.com")));

    // Private webhook URL must be rejected cleanly
    const privateRes = await worker.scheduled(
      { cron: "0 * * * *", scheduledTime: Date.UTC(2026, 11, 22, 19, 0, 0) },
      { DB, OPS_ALERT_WEBHOOK_URL: "https://127.0.0.1/internal" },
      { waitUntil: p => p }
    );
    assert.equal(privateRes[3].value.alert.sent, false);
    assert.equal(privateRes[3].value.alert.reason, "webhook_not_configured");
    assert.equal(posted.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Secretary webhook failure logs report.alert_failed without failing cron", async () => {
  const audits = [];
  const DB = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...a) { this.args = a; return this; },
        async all() {
          if (sql.includes("FROM media_jobs GROUP BY state")) return { results: [{ state: "failed", total: 1 }] };
          return { results: [] };
        },
        async first() {
          if (sql.includes("FROM media_jobs WHERE state = 'failed'")) return { total: 1 };
          return { total: 0 };
        },
        async run() {
          if (sql.includes("INSERT INTO audit_logs")) audits.push(sql);
          return { meta: { changes: 1 } };
        }
      };
    },
    async batch(stmts) { for (const s of stmts) await s.run(); }
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("network down"); };
  try {
    const res = await worker.scheduled(
      { cron: "0 * * * *", scheduledTime: Date.UTC(2026, 11, 22, 20, 0, 0) },
      { DB, OPS_ALERT_WEBHOOK_URL: "https://hooks.example.com/uvids-alerts" },
      { waitUntil: p => p }
    );
    assert.equal(res[3].value.stored, true);
    assert.equal(res[3].value.alert.sent, false);
    assert.equal(res[3].value.alert.reason, "webhook_unreachable");
    assert.ok(audits.some(s => s.includes("report.alert_failed")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("hourly scheduler runs operational retention cleanup for terminal old jobs and logs", async () => {
  const executed = [];
  const DB = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...a) { this.args = a; return this; },
        async all() { return { results: [] }; },
        async first() { return { total: 0 }; },
        async run() { executed.push({ sql, args: this.args }); return { meta: { changes: 2 } }; }
      };
    },
    async batch(stmts) { for (const s of stmts) await s.run(); }
  };
  const nowMs = Date.UTC(2026, 11, 23, 6, 0, 0);
  const res = await worker.scheduled({ cron: "0 * * * *", scheduledTime: nowMs }, { DB }, { waitUntil: p => p });
  assert.equal(res[5].value.jobsDeleted, 2);
  assert.equal(res[5].value.logsDeleted, 8);
  assert.ok(executed.some(e => e.sql.includes("DELETE FROM media_jobs") && e.sql.includes("state IN ('succeeded','failed','cancelled')") && e.sql.includes("NOT EXISTS")));
  assert.ok(executed.some(e => e.sql.includes("DELETE FROM audit_logs")));
  assert.ok(executed.some(e => e.sql.includes("DELETE FROM provider_health_logs")));
  assert.ok(executed.some(e => e.sql.includes("DELETE FROM storage_retention_records")));
  assert.ok(executed.some(e => e.sql.includes("DELETE FROM hourly_reports")));
});

