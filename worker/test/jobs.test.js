import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

class FakeD1 {
  jobs = new Map();
  keys = new Map();
  tasks = new Map();

  prepare(sql) {
    const db = this;
    return {
      sql,
      args: [],
      bind(...args) { this.args = args; return this; },
      async first() {
        if (sql.includes("WHERE idempotency_key = ?")) {
          const id = db.keys.get(this.args[0]);
          return id ? db.jobs.get(id) : null;
        }
        if (sql.includes("FROM media_jobs WHERE id = ?")) {
          const job = db.jobs.get(this.args[0]);
          if (!job) return null;
          if (sql.includes("request_json") || sql.includes("policy_code")) return job;
          return { id: job.id, state: job.state };
        }
        return null;
      },
      async all() {
        if (sql.includes("FROM agent_tasks WHERE job_id = ?")) {
          return { results: [...db.tasks.values()].filter(task => task.job_id === this.args[0]).sort((a,b) => a.sequence_no-b.sequence_no) };
        }
        return { results: [] };
      },
      async run() {
        if (sql.startsWith("UPDATE media_jobs SET state = 'running'")) {
          const job = db.jobs.get(this.args[1]);
          if (!job || job.state !== "queued") return { meta: { changes: 0 } };
          job.state = "running";
          job.updated_at = this.args[0];
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("UPDATE media_jobs SET state = 'cancelled'")) {
          const job = db.jobs.get(this.args[1]);
          if (!job || job.state !== "queued") return { meta: { changes: 0 } };
          job.state = "cancelled";
          job.updated_at = this.args[0];
          return { meta: { changes: 1 } };
        }
        return { meta: { changes: 1 } };
      }
    };
  }

  async batch(statements) {
    for (const statement of statements) {
      const sql = statement.sql;
      const a = statement.args;
      if (sql.startsWith("INSERT INTO media_jobs")) {
        const job = { id: a[0], task_type: a[1], state: "queued", request_json: a[2], policy_code: a[3], error_code: null, created_at: a[5], updated_at: a[6] };
        this.jobs.set(job.id, job);
        if (a[4]) this.keys.set(a[4], job.id);
      } else if (sql.startsWith("UPDATE media_jobs SET state = ?, error_code = ?")) {
        const job = this.jobs.get(a[3]);
        if (job) { job.state = a[0]; job.error_code = a[1]; job.updated_at = a[2]; }
      } else if (sql.startsWith("INSERT INTO agent_tasks")) {
        this.tasks.set(a[0], { id: a[0], job_id: a[1], agent_id: a[2], sequence_no: a[3], state: "planned", created_at: a[4], updated_at: a[5] });
      } else if (sql.startsWith("UPDATE agent_tasks SET state = 'skipped'")) {
        for (const task of this.tasks.values()) {
          if (task.job_id === a[1] && ["planned", "queued"].includes(task.state)) task.state = "skipped";
        }
      }
    }
  }
}

const token = "job-test-secret";
const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
const env = { ADMIN_API_TOKEN: token, DB: new FakeD1() };

test("creates a durable queued job and planned agent tasks", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/v1/jobs", {
    method: "POST", headers, body: JSON.stringify({ task: "inspect", publicMedia: true, url: "https://youtube.com/watch?v=abc" })
  }), env);
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.job.state, "queued");
  assert.equal(body.executionStarted, false);
  assert.equal(body.tasks[0].agentId, "security-guardian");
});

test("idempotency key prevents duplicate job creation", async () => {
  const key = "same-request-0001";
  const request = () => new Request("https://api.example/api/v1/jobs", {
    method: "POST", headers: { ...headers, "Idempotency-Key": key },
    body: JSON.stringify({ task: "inspect", publicMedia: true, url: "https://youtube.com/watch?v=abc" })
  });
  const first = await worker.fetch(request(), env);
  const second = await worker.fetch(request(), env);
  const a = await first.json();
  const b = await second.json();
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.equal(b.duplicate, true);
  assert.equal(a.job.id, b.job.id);
});

test("job status returns the persisted job and ordered agent tasks", async () => {
  const created = await worker.fetch(new Request("https://api.example/api/v1/jobs", {
    method: "POST", headers, body: JSON.stringify({ task: "inspect", publicMedia: true, url: "https://youtube.com/watch?v=abc" })
  }), env);
  const { job } = await created.json();
  const response = await worker.fetch(new Request(`https://api.example/api/v1/jobs/${job.id}`, {
    headers: { Authorization: `Bearer ${token}` }
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.job.id, job.id);
  assert.equal(body.tasks.length, 3);
});

test("queue consumer records a durable failure code when the engine is not configured", async () => {
  const created = await worker.fetch(new Request("https://api.example/api/v1/jobs", {
    method: "POST", headers, body: JSON.stringify({ task: "inspect", publicMedia: true, url: "https://youtube.com/watch?v=abc" })
  }), env);
  const { job } = await created.json();
  let acknowledged = false;
  await worker.queue({ messages: [{
    body: { jobId: job.id },
    ack() { acknowledged = true; },
    retry() { throw new Error("unexpected queue retry"); }
  }] }, env);
  const response = await worker.fetch(new Request("https://api.example/api/v1/jobs/" + job.id, {
    headers: { Authorization: "Bearer " + token }
  }), env);
  const body = await response.json();
  assert.equal(acknowledged, true);
  assert.equal(body.job.state, "failed");
  assert.equal(body.job.error_code, "media_engine_not_configured");
});

test("queued job cancellation updates job and pending agent tasks", async () => {
  const created = await worker.fetch(new Request("https://api.example/api/v1/jobs", {
    method: "POST", headers, body: JSON.stringify({ task: "inspect", publicMedia: true, url: "https://youtube.com/watch?v=abc" })
  }), env);
  const { job } = await created.json();
  const response = await worker.fetch(new Request(`https://api.example/api/v1/jobs/${job.id}/cancel`, {
    method: "POST", headers: { Authorization: `Bearer ${token}` }
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.job.state, "cancelled");
  assert.ok([...env.DB.tasks.values()].filter(task => task.job_id === job.id).every(task => task.state === "skipped"));
});

test("duplicate queue delivery cannot execute an already-finished job twice", async () => {
  const created = await worker.fetch(new Request("https://api.example/api/v1/jobs", {
    method: "POST", headers, body: JSON.stringify({ task: "inspect", publicMedia: true, url: "https://youtube.com/watch?v=abc" })
  }), env);
  const { job } = await created.json();
  let ackCount = 0;
  const delivery = () => ({
    body: { jobId: job.id },
    ack() { ackCount++; },
    retry() { throw new Error("unexpected retry for terminal job"); }
  });
  await worker.queue({ messages: [delivery()] }, env);
  await worker.queue({ messages: [delivery()] }, env);
  const status = await worker.fetch(new Request("https://api.example/api/v1/jobs/" + job.id, {
    headers: { Authorization: "Bearer " + token }
  }), env);
  const body = await status.json();
  assert.equal(ackCount, 2);
  assert.equal(body.job.state, "failed");
  assert.equal(body.job.error_code, "media_engine_not_configured");
});
