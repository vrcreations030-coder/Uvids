import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

class QueueD1 {
  constructor() {
    this.job = {
      id: "11111111-1111-4111-8111-111111111111",
      task_type: "download",
      state: "queued",
      request_json: JSON.stringify({
        task: "download", publicMedia: true, rightsConfirmed: true,
        url: "https://youtube.com/watch?v=public", format: "720p", description: ""
      })
    };
    this.tasks = new Map([
      ["security-guardian", { id: "task-security", agent_id: "security-guardian", state: "planned" }],
      ["platform-intelligence", { id: "task-platform", agent_id: "platform-intelligence", state: "planned" }],
      ["api-router", { id: "task-router", agent_id: "api-router", state: "planned" }],
      ["media-extraction", { id: "task-extract", agent_id: "media-extraction", state: "planned" }],
      ["media-processing", { id: "task-process", agent_id: "media-processing", state: "planned" }]
    ]);
    this.activity = [];
  }
  prepare(sql) {
    const db = this;
    return {
      sql, args: [],
      bind(...args) { this.args = args; return this; },
      async first() {
        if (sql.includes("SELECT id, task_type, state, request_json FROM media_jobs")) return db.job;
        if (sql.includes("FROM agent_tasks WHERE job_id = ? AND agent_id = ?")) {
          const task = db.tasks.get(this.args[1]);
          return task ? { id: task.id, state: task.state } : null;
        }
        return null;
      },
      async all() { return { results: [] }; },
      async run() {
        if (sql.startsWith("UPDATE media_jobs SET state = 'running'")) {
          if (db.job.state !== "queued") return { meta: { changes: 0 } };
          db.job.state = "running";
          return { meta: { changes: 1 } };
        }
        return { meta: { changes: 1 } };
      }
    };
  }
  async batch(statements) {
    for (const statement of statements) {
      if (statement.sql.startsWith("UPDATE agent_tasks SET state = ?, error_code") && statement.sql.includes("WHERE id = ?")) {
        const task = [...this.tasks.values()].find(item => item.id === statement.args[3]);
        if (task) { task.state = statement.args[0]; task.error_code = statement.args[1]; }
      } else if (statement.sql.startsWith("UPDATE agent_tasks SET state = ?, error_code") && statement.sql.includes("WHERE job_id = ?")) {
        for (const task of this.tasks.values()) {
          if (["planned", "queued", "running"].includes(task.state)) {
            task.state = statement.args[0];
            task.error_code = statement.args[1];
          }
        }
      } else if (statement.sql.startsWith("UPDATE media_jobs SET state = ?")) {
        this.job.state = statement.args[0];
      } else if (statement.sql.includes("INSERT INTO agent_activity_logs")) {
        this.activity.push({ agentId: statement.args[3], event: statement.args[4] });
      }
    }
  }
}

test("queue consumer fails closed when no exact eligible provider exists", async () => {
  const DB = new QueueD1();
  let acknowledged = false;
  let retried = false;
  await worker.queue({
    messages: [{
      body: { jobId: DB.job.id },
      ack() { acknowledged = true; },
      retry() { retried = true; }
    }]
  }, {
    DB,
    MEDIA_ENGINE_URL: "https://engine.example",
    MEDIA_ENGINE_TOKEN: "engine-secret",
    MEDIA_BUCKET: {}
  });
  assert.equal(DB.job.state, "failed");
  assert.equal(DB.tasks.get("security-guardian").state, "succeeded");
  assert.equal(DB.tasks.get("platform-intelligence").state, "succeeded");
  assert.equal(DB.tasks.get("api-router").state, "failed");
  assert.equal(DB.tasks.get("media-extraction").state, "failed");
  assert.equal(acknowledged, true);
  assert.equal(retried, false);
  assert.ok(DB.activity.some(item => item.agentId === "api-router" && item.event === "task.failed"));
});

test("unexecuted planned tasks are marked skipped on succeeded job and terminal job cannot restart", async () => {
  const job = {
    id: "22222222-2222-4222-8222-222222222222",
    task_type: "creator_pack",
    state: "queued",
    request_json: JSON.stringify({
      task: "creator_pack", publicMedia: true, rightsConfirmed: true, url: "https://youtube.com/watch?v=public"
    })
  };
  const tasks = new Map([
    ["security-guardian", { id: "t1", agent_id: "security-guardian", state: "planned" }],
    ["platform-intelligence", { id: "t2", agent_id: "platform-intelligence", state: "planned" }],
    ["transcript-ai", { id: "t3", agent_id: "transcript-ai", state: "planned" }],
    ["creator-ai", { id: "t4", agent_id: "creator-ai", state: "planned" }],
    ["visual-intelligence", { id: "t5", agent_id: "visual-intelligence", state: "planned" }]
  ]);
  let claimCalls = 0;
  const DB = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...a) { this.args = a; return this; },
        async first() {
          if (sql.includes("SELECT id, task_type, state, request_json FROM media_jobs")) return job;
          if (sql.includes("FROM agent_tasks WHERE job_id = ? AND agent_id = ?")) {
            const t = tasks.get(this.args[1]);
            return t ? { id: t.id, state: t.state } : null;
          }
          return null;
        },
        async run() {
          if (sql.startsWith("UPDATE media_jobs SET state = 'running'")) {
            claimCalls++;
            if (job.state !== "queued") return { meta: { changes: 0 } };
            job.state = "running";
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        }
      };
    },
    async batch(stmts) {
      for (const s of stmts) {
        if (s.sql.startsWith("UPDATE agent_tasks SET state = ?,") && s.sql.includes("WHERE id = ?")) {
          const t = [...tasks.values()].find(x => x.id === s.args[s.args.length - 1]);
          if (t) t.state = s.args[0];
        } else if (s.sql.startsWith("UPDATE agent_tasks SET state = ?, error_code = ?, updated_at = ? WHERE job_id = ?")) {
          for (const t of tasks.values()) {
            if (["planned", "queued", "running"].includes(t.state)) t.state = s.args[0];
          }
        } else if (s.sql.startsWith("UPDATE media_jobs SET state = ?") && !["succeeded", "failed", "cancelled"].includes(job.state)) {
          job.state = s.args[0];
        }
      }
    }
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ title: "Demo", author_name: "Author" }), { status: 200 });
  try {
    await worker.queue({ messages: [{ body: { jobId: job.id }, ack() {}, retry() {} }] }, { DB });
    assert.equal(job.state, "succeeded");
    assert.equal(tasks.get("creator-ai").state, "succeeded");
    assert.equal(tasks.get("transcript-ai").state, "skipped");
    assert.equal(tasks.get("visual-intelligence").state, "succeeded");

    // Re-delivering the terminal succeeded job must not restart it.
    await worker.queue({ messages: [{ body: { jobId: job.id }, ack() {}, retry() {} }] }, { DB });
    assert.equal(job.state, "succeeded");
    assert.equal(claimCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function makeEligibleDownloadDb(job, tasks, existingOutput = null) {
  let currentOutput = existingOutput;
  let deletedOutputs = 0;
  return {
    job, tasks,
    get currentOutput() { return currentOutput; },
    get deletedOutputs() { return deletedOutputs; },
    prepare(sql) {
      return {
        sql, args: [],
        bind(...a) { this.args = a; return this; },
        async first() {
          if (sql.includes("SELECT id, task_type, state, request_json FROM media_jobs")) return job;
          if (sql.includes("SELECT id, state FROM agent_tasks WHERE job_id = ? AND agent_id = ?")) {
            const t = tasks.get(this.args[1]);
            return t ? { id: t.id, state: t.state } : null;
          }
          if (sql.includes("FROM media_outputs WHERE job_id = ?")) return currentOutput;
          if (sql.includes("AS max_attempts") && sql.includes("FROM agent_tasks")) {
            const max = [...tasks.values()].reduce((m, t) => Math.max(m, t.attempt_count || 0), 0);
            return { max_attempts: max, outbox_attempts: 0 };
          }
          return null;
        },
        async all() {
          if (sql.includes("FROM provider_registry p JOIN provider_capabilities c")) {
            const op = sql.includes("c.operation = 'inspect'") ? "inspect" : this.args[1];
            const fmt = sql.includes("c.format = 'metadata'") ? "metadata" : this.args[2];
            return {
              results: [{
                provider_id: "uvids-isolated-engine", display_name: "Engine", adapter_key: "uvids-isolated-engine",
                provider_status: "healthy", terms_reviewed_at: "2026-12-01T00:00:00.000Z",
                platform_id: "youtube", operation: op || "download", access_mode: "public_page", format: fmt || "720p",
                capability_status: "eligible", verified_at: "2026-12-01T00:00:00.000Z", latency_ms: 10
              }]
            };
          }
          return { results: [] };
        },
        async run() {
          if (sql.startsWith("UPDATE media_jobs SET state = 'running'")) {
            if (job.state !== "queued") return { meta: { changes: 0 } };
            job.state = "running";
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("DELETE FROM media_outputs WHERE id = ?")) {
            currentOutput = null;
            deletedOutputs++;
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("INSERT INTO media_outputs")) {
            currentOutput = { id: this.args[0], object_key: this.args[2], size_bytes: this.args[5], expires_at: this.args[6] };
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        }
      };
    },
    async batch(stmts) {
      for (const s of stmts) {
        if (s.sql.startsWith("UPDATE agent_tasks SET state = ?") && s.sql.includes("WHERE id = ?")) {
          const t = [...tasks.values()].find(x => x.id === s.args[s.args.length - 1]);
          if (t && !["succeeded", "failed", "skipped"].includes(t.state)) {
            t.state = s.args[0];
            if (s.sql.includes("attempt_count = attempt_count + 1")) t.attempt_count = (t.attempt_count || 0) + 1;
            t.error_code = s.args[1];
          }
        } else if (s.sql.startsWith("UPDATE agent_tasks SET state = 'queued'")) {
          for (const t of tasks.values()) {
            if (t.state === "running") { t.state = "queued"; t.error_code = s.args[0]; }
          }
        } else if (s.sql.startsWith("UPDATE agent_tasks SET state = ?, error_code = ?, updated_at = ? WHERE job_id = ?")) {
          for (const t of tasks.values()) {
            if (["planned", "queued", "running"].includes(t.state)) { t.state = s.args[0]; t.error_code = s.args[1]; }
          }
        } else if (s.sql.startsWith("UPDATE media_jobs SET state = 'queued'")) {
          if (job.state === "running") { job.state = "queued"; job.error_code = s.args[0]; }
        } else if (s.sql.startsWith("UPDATE media_jobs SET state = ?") && !["succeeded", "failed", "cancelled"].includes(job.state)) {
          job.state = s.args[0]; job.error_code = s.args[1];
        }
      }
    }
  };
}

test("valid R2 object is reused without calling engine download", async () => {
  const job = {
    id: "33333333-3333-4333-8333-333333333333",
    task_type: "download",
    state: "queued",
    request_json: JSON.stringify({ task: "download", publicMedia: true, rightsConfirmed: true, url: "https://youtube.com/watch?v=dup", format: "720p" })
  };
  const tasks = new Map([
    ["security-guardian", { id: "t1", agent_id: "security-guardian", state: "planned", attempt_count: 0 }],
    ["platform-intelligence", { id: "t2", agent_id: "platform-intelligence", state: "planned", attempt_count: 0 }],
    ["api-router", { id: "t3", agent_id: "api-router", state: "planned", attempt_count: 0 }],
    ["media-extraction", { id: "t4", agent_id: "media-extraction", state: "planned", attempt_count: 0 }],
    ["media-processing", { id: "t5", agent_id: "media-processing", state: "planned", attempt_count: 0 }]
  ]);
  const futureIso = new Date(Date.now() + 3600 * 1000).toISOString();
  const DB = makeEligibleDownloadDb(job, tasks, { id: "out-1", object_key: "private-media/333/obj", size_bytes: 4096, expires_at: futureIso });
  let engineCalled = false;
  let bucketPutCalled = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { engineCalled = true; return new Response("should not be called", { status: 500 }); };
  try {
    await worker.queue(
      { messages: [{ body: { jobId: job.id }, ack() {}, retry() {} }] },
      { DB, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok", MEDIA_BUCKET: { async head() { return { size: 4096 }; }, put() { bucketPutCalled = true; } } }
    );
    assert.equal(engineCalled, false);
    assert.equal(bucketPutCalled, false);
    assert.equal(job.state, "succeeded");
    assert.equal(tasks.get("media-extraction").state, "succeeded");
    assert.equal(tasks.get("media-processing").state, "succeeded");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("missing, expired, or size-mismatched R2 output reconciles stale record and runs fresh extraction", async () => {
  const futureIso = new Date(Date.now() + 3600 * 1000).toISOString();
  const pastIso = new Date(Date.now() - 3600 * 1000).toISOString();
  const cases = [
    { name: "missing R2 object", output: { id: "out-m", object_key: "k-missing", size_bytes: 5, expires_at: futureIso }, headResult: null },
    { name: "expired R2 output", output: { id: "out-e", object_key: "k-expired", size_bytes: 5, expires_at: pastIso }, headResult: { size: 5 } },
    { name: "R2 size mismatch", output: { id: "out-s", object_key: "k-mismatch", size_bytes: 999, expires_at: futureIso }, headResult: { size: 5 } }
  ];
  for (const c of cases) {
    const job = {
      id: "33333333-3333-4333-8333-333333333334",
      task_type: "download",
      state: "queued",
      request_json: JSON.stringify({ task: "download", publicMedia: true, rightsConfirmed: true, url: "https://youtube.com/watch?v=fresh", format: "720p" })
    };
    const tasks = new Map([
      ["security-guardian", { id: "t1", agent_id: "security-guardian", state: "planned", attempt_count: 0 }],
      ["platform-intelligence", { id: "t2", agent_id: "platform-intelligence", state: "planned", attempt_count: 0 }],
      ["api-router", { id: "t3", agent_id: "api-router", state: "planned", attempt_count: 0 }],
      ["media-extraction", { id: "t4", agent_id: "media-extraction", state: "planned", attempt_count: 0 }],
      ["media-processing", { id: "t5", agent_id: "media-processing", state: "planned", attempt_count: 0 }]
    ]);
    const DB = makeEligibleDownloadDb(job, tasks, c.output);
    let engineCalled = false;
    let deletedKey = null;
    const storedObjects = new Map();
    const bucket = {
      async head(key) { return storedObjects.has(key) ? storedObjects.get(key) : c.headResult; },
      async put(key) { storedObjects.set(key, { size: 5 }); },
      async delete(key) { deletedKey = key; storedObjects.delete(key); }
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      engineCalled = true;
      return new Response(new Uint8Array([1, 2, 3, 4, 5]), {
        status: 200,
        headers: { "Content-Type": "video/mp4", "Content-Length": "5", "Content-Disposition": 'attachment; filename="ok.mp4"' }
      });
    };
    try {
      await worker.queue(
        { messages: [{ body: { jobId: job.id }, ack() {}, retry() {} }] },
        { DB, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok", MEDIA_BUCKET: bucket }
      );
      assert.equal(DB.deletedOutputs, 1, c.name);
      assert.equal(deletedKey, c.output.object_key, c.name);
      assert.equal(engineCalled, true, c.name);
      assert.equal(job.state, "succeeded", c.name);
      assert.equal(DB.currentOutput.size_bytes, 5, c.name);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }
});

test("inspect-job retries cannot exceed three attempts after stale recovery", async () => {
  const job = {
    id: "66666666-6666-4666-8666-666666666666",
    task_type: "inspect",
    state: "queued",
    request_json: JSON.stringify({ task: "inspect", publicMedia: true, url: "https://youtube.com/watch?v=inspect-retry" })
  };
  const tasks = new Map([
    ["security-guardian", { id: "t1", agent_id: "security-guardian", state: "planned", attempt_count: 0 }],
    ["platform-intelligence", { id: "t2", agent_id: "platform-intelligence", state: "planned", attempt_count: 0 }],
    ["api-router", { id: "t3", agent_id: "api-router", state: "planned", attempt_count: 0 }]
  ]);
  const DB = makeEligibleDownloadDb(job, tasks, null);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("unavailable", { status: 503 });
  try {
    let retries = 0;
    let acks = 0;
    await worker.queue({ messages: [{ body: { jobId: job.id }, attempts: 1, ack() { acks++; }, retry() { retries++; } }] }, { DB, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok" });
    assert.equal(retries, 1);
    assert.equal(tasks.get("api-router").attempt_count, 1);

    await worker.queue({ messages: [{ body: { jobId: job.id }, attempts: 2, ack() { acks++; }, retry() { retries++; } }] }, { DB, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok" });
    assert.equal(retries, 2);
    assert.equal(tasks.get("api-router").attempt_count, 2);

    // Attempt 3 after stale recovery resets message.attempts to 1 -> must exhaust at 3!
    await worker.queue({ messages: [{ body: { jobId: job.id }, attempts: 1, ack() { acks++; }, retry() { retries++; } }] }, { DB, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok" });
    assert.equal(retries, 2);
    assert.equal(acks, 1);
    assert.equal(tasks.get("api-router").attempt_count, 3);
    assert.equal(job.state, "failed");
    assert.equal(job.error_code, "engine_retry_exhausted");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("zombie worker cannot overwrite terminal task states after job succeeds", async () => {
  const job = {
    id: "44444444-4444-4444-8444-444444444444",
    task_type: "download",
    state: "queued",
    request_json: JSON.stringify({ task: "download", publicMedia: true, rightsConfirmed: true, url: "https://youtube.com/watch?v=zombie", format: "720p" })
  };
  const tasks = new Map([
    ["security-guardian", { id: "t1", agent_id: "security-guardian", state: "planned", attempt_count: 0 }],
    ["platform-intelligence", { id: "t2", agent_id: "platform-intelligence", state: "planned", attempt_count: 0 }],
    ["api-router", { id: "t3", agent_id: "api-router", state: "planned", attempt_count: 0 }],
    ["media-extraction", { id: "t4", agent_id: "media-extraction", state: "succeeded", attempt_count: 1 }],
    ["media-processing", { id: "t5", agent_id: "media-processing", state: "succeeded", attempt_count: 1 }]
  ]);
  const DB = makeEligibleDownloadDb(job, tasks, null);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: "provider_download_failed" }), { status: 422 });
  try {
    await worker.queue(
      { messages: [{ body: { jobId: job.id }, ack() {}, retry() {} }] },
      { DB, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok", MEDIA_BUCKET: {} }
    );
    assert.equal(tasks.get("media-extraction").state, "succeeded");
    assert.equal(tasks.get("media-processing").state, "succeeded");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("unified retry accounting enforces 3-attempt budget across RetryableEngineError and stale recovery", async () => {
  const job = {
    id: "55555555-5555-4555-8555-555555555555",
    task_type: "download",
    state: "queued",
    request_json: JSON.stringify({ task: "download", publicMedia: true, rightsConfirmed: true, url: "https://youtube.com/watch?v=retry", format: "720p" })
  };
  const tasks = new Map([
    ["security-guardian", { id: "t1", agent_id: "security-guardian", state: "planned", attempt_count: 0 }],
    ["platform-intelligence", { id: "t2", agent_id: "platform-intelligence", state: "planned", attempt_count: 0 }],
    ["api-router", { id: "t3", agent_id: "api-router", state: "planned", attempt_count: 0 }],
    ["media-extraction", { id: "t4", agent_id: "media-extraction", state: "planned", attempt_count: 0 }],
    ["media-processing", { id: "t5", agent_id: "media-processing", state: "planned", attempt_count: 0 }]
  ]);
  const DB = makeEligibleDownloadDb(job, tasks, null);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("unavailable", { status: 503 });
  try {
    let retries = 0;
    let acks = 0;
    // Attempt 1 -> 503 -> retry scheduled (attempt_count = 1)
    await worker.queue(
      { messages: [{ body: { jobId: job.id }, attempts: 1, ack() { acks++; }, retry() { retries++; } }] },
      { DB, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok", MEDIA_BUCKET: {} }
    );
    assert.equal(retries, 1);
    assert.equal(tasks.get("media-extraction").attempt_count, 1);
    assert.equal(job.state, "queued");

    // Attempt 2 -> 503 -> retry scheduled (attempt_count = 2)
    await worker.queue(
      { messages: [{ body: { jobId: job.id }, attempts: 2, ack() { acks++; }, retry() { retries++; } }] },
      { DB, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok", MEDIA_BUCKET: {} }
    );
    assert.equal(retries, 2);
    assert.equal(tasks.get("media-extraction").attempt_count, 2);
    assert.equal(job.state, "queued");

    // Attempt 3 (even with fresh message.attempts = 1 after stale recovery) -> 503 -> exhausted!
    await worker.queue(
      { messages: [{ body: { jobId: job.id }, attempts: 1, ack() { acks++; }, retry() { retries++; } }] },
      { DB, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok", MEDIA_BUCKET: {} }
    );
    assert.equal(retries, 2);
    assert.equal(acks, 1);
    assert.equal(tasks.get("media-extraction").attempt_count, 3);
    assert.equal(job.state, "failed");
    assert.equal(job.error_code, "engine_retry_exhausted");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function makeCreatorPackDb(job, tasks) {
  let savedResult = null;
  const activity = [];
  return {
    job, tasks, activity,
    get savedResult() { return savedResult; },
    prepare(sql) {
      return {
        sql, args: [],
        bind(...a) { this.args = a; return this; },
        async first() {
          if (sql.includes("SELECT id, task_type, state, request_json FROM media_jobs")) return job;
          if (sql.includes("FROM agent_tasks WHERE job_id = ? AND agent_id = ?")) {
            const t = tasks.get(this.args[1]);
            return t ? { id: t.id, state: t.state } : null;
          }
          return null;
        },
        async all() {
          if (sql.includes("FROM provider_registry p JOIN provider_capabilities c")) {
            return {
              results: [{
                provider_id: "uvids-isolated-engine", display_name: "Engine", adapter_key: "uvids-isolated-engine",
                provider_status: "healthy", terms_reviewed_at: "2026-12-01T00:00:00.000Z",
                platform_id: "youtube", operation: "download", access_mode: "public_page", format: "Audio · MP3",
                capability_status: "eligible", verified_at: "2026-12-01T00:00:00.000Z", latency_ms: 10
              }]
            };
          }
          return { results: [] };
        },
        async run() {
          if (sql.startsWith("UPDATE media_jobs SET state = 'running'")) {
            if (job.state !== "queued") return { meta: { changes: 0 } };
            job.state = "running";
            return { meta: { changes: 1 } };
          }
          if (sql.includes("INSERT OR REPLACE INTO media_job_results")) {
            savedResult = JSON.parse(this.args[2]);
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        }
      };
    },
    async batch(stmts) {
      for (const s of stmts) {
        if (s.sql.startsWith("UPDATE agent_tasks SET state = ?") && s.sql.includes("WHERE id = ?")) {
          const t = [...tasks.values()].find(x => x.id === s.args[s.args.length - 1]);
          if (t && !["succeeded", "failed", "skipped"].includes(t.state)) {
            t.state = s.args[0];
            if (s.sql.includes("attempt_count = attempt_count + 1")) t.attempt_count = (t.attempt_count || 0) + 1;
            t.error_code = s.args[1];
          }
        } else if (s.sql.startsWith("UPDATE agent_tasks SET state = ?, error_code = ?, updated_at = ? WHERE job_id = ?")) {
          for (const t of tasks.values()) {
            if (["planned", "queued", "running"].includes(t.state)) { t.state = s.args[0]; t.error_code = s.args[1]; }
          }
        } else if (s.sql.startsWith("UPDATE media_jobs SET state = ?") && !["succeeded", "failed", "cancelled"].includes(job.state)) {
          job.state = s.args[0]; job.error_code = s.args[1];
        } else if (s.sql.includes("INSERT INTO agent_activity_logs")) {
          activity.push({ agentId: s.args[3], event: s.args[4], detail: JSON.parse(s.args[5]) });
        }
      }
    }
  };
}

function creatorPackTasks() {
  return new Map([
    ["security-guardian", { id: "t1", agent_id: "security-guardian", state: "planned", attempt_count: 0 }],
    ["platform-intelligence", { id: "t2", agent_id: "platform-intelligence", state: "planned", attempt_count: 0 }],
    ["transcript-ai", { id: "t3", agent_id: "transcript-ai", state: "planned", attempt_count: 0 }],
    ["creator-ai", { id: "t4", agent_id: "creator-ai", state: "planned", attempt_count: 0 }],
    ["visual-intelligence", { id: "t5", agent_id: "visual-intelligence", state: "planned", attempt_count: 0 }]
  ]);
}

test("creator_pack passes generated transcriptText into creator-ai and completes visual-intelligence via AI", async () => {
  const job = {
    id: "77777777-7777-4777-8777-777777777777",
    task_type: "creator_pack",
    state: "queued",
    request_json: JSON.stringify({ task: "creator_pack", publicMedia: true, rightsConfirmed: true, url: "https://www.youtube.com/watch?v=phaseb" })
  };
  const tasks = creatorPackTasks();
  const DB = makeCreatorPackDb(job, tasks);
  const aiPrompts = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    if (target.includes("oembed")) {
      return new Response(JSON.stringify({ title: "Phase B Demo", author_name: "Uvids Studio", thumbnail_url: "https://i.ytimg.com/vi/phaseb/hqdefault.jpg" }), { status: 200 });
    }
    if (target === "https://engine.example/v1/download") {
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "Content-Type": "audio/mpeg", "Content-Length": "4" } });
    }
    if (target === "https://ai.example/v1/audio/transcriptions") {
      return new Response(JSON.stringify({ text: "Unique transcript phrase from audio.", segments: [{ start: 0, end: 2, text: "Unique transcript phrase from audio." }] }), { status: 200 });
    }
    if (target === "https://ai.example/v1/chat/completions") {
      const payload = JSON.parse(init.body);
      const userContent = payload.messages[0].content;
      aiPrompts.push(userContent);
      if (userContent.includes("alt-text")) {
        return new Response(JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ altText: "Thumbnail of Phase B Demo", concepts: ["Clear title badge"], visualNotes: "AI brief ready." }) } }]
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ summary: "AI summary using transcript.", bullets: ["Point 1"], hashtags: ["#phaseb"] }) } }]
      }), { status: 200 });
    }
    return new Response("unexpected", { status: 500 });
  };
  try {
    await worker.queue(
      { messages: [{ body: { jobId: job.id }, ack() {}, retry() {} }] },
      { DB, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok", AI_API_BASE: "https://ai.example/v1", AI_API_KEY: "ai-key" }
    );
    assert.equal(job.state, "succeeded");
    assert.equal(tasks.get("transcript-ai").state, "succeeded");
    assert.equal(tasks.get("creator-ai").state, "succeeded");
    assert.equal(tasks.get("visual-intelligence").state, "succeeded");
    assert.ok(aiPrompts.some(p => p.includes("Unique transcript phrase from audio.")), "creator-ai prompt must include transcriptText");
    assert.equal(DB.savedResult.transcript.available, true);
    assert.equal(DB.savedResult.creatorPack.provider, "ai-api");
    assert.equal(DB.savedResult.visual.provider, "ai-api");
    assert.equal(DB.savedResult.visual.altText, "Thumbnail of Phase B Demo");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("creator_pack skips transcript-ai honestly on transcript failure and still completes creator-ai and visual-intelligence", async () => {
  const job = {
    id: "88888888-8888-4888-8888-888888888888",
    task_type: "creator_pack",
    state: "queued",
    request_json: JSON.stringify({ task: "creator_pack", publicMedia: true, rightsConfirmed: true, url: "https://www.youtube.com/watch?v=txfail" })
  };
  const tasks = creatorPackTasks();
  const DB = makeCreatorPackDb(job, tasks);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.includes("oembed")) {
      return new Response(JSON.stringify({ title: "Fallback Video", author_name: "Uvids", thumbnail_url: "https://i.ytimg.com/vi/txfail/hqdefault.jpg" }), { status: 200 });
    }
    if (target === "https://engine.example/v1/download") {
      return new Response("blocked", { status: 422 });
    }
    if (target === "https://ai.example/v1/chat/completions") {
      return new Response("ai error", { status: 500 });
    }
    return new Response("unexpected", { status: 500 });
  };
  try {
    await worker.queue(
      { messages: [{ body: { jobId: job.id }, ack() {}, retry() {} }] },
      { DB, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok", AI_API_BASE: "https://ai.example/v1", AI_API_KEY: "ai-key" }
    );
    assert.equal(job.state, "succeeded");
    assert.equal(tasks.get("transcript-ai").state, "skipped");
    assert.equal(tasks.get("transcript-ai").error_code, "audio_source_unavailable");
    assert.equal(tasks.get("creator-ai").state, "succeeded");
    assert.equal(tasks.get("visual-intelligence").state, "succeeded");
    assert.equal(DB.savedResult.transcript.available, false);
    assert.equal(DB.savedResult.creatorPack.provider, "metadata-fallback");
    assert.equal(DB.savedResult.visual.provider, "metadata-fallback");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("creator_pack fails honestly when neither AI provider nor public metadata is available", async () => {
  const job = {
    id: "99999999-9999-4999-8999-999999999999",
    task_type: "creator_pack",
    state: "queued",
    request_json: JSON.stringify({ task: "creator_pack", publicMedia: true, rightsConfirmed: true, url: "https://www.instagram.com/reel/no-meta/" })
  };
  const tasks = creatorPackTasks();
  const DB = makeCreatorPackDb(job, tasks);
  await worker.queue({ messages: [{ body: { jobId: job.id }, ack() {}, retry() {} }] }, { DB });
  assert.equal(job.state, "failed");
  assert.equal(job.error_code, "ai_provider_not_configured");
  assert.equal(tasks.get("transcript-ai").state, "skipped");
  assert.equal(tasks.get("creator-ai").state, "failed");
  assert.equal(tasks.get("visual-intelligence").state, "failed");
  assert.equal(DB.savedResult.creatorPack.available, false);
  assert.equal(DB.savedResult.visual, null);
});

test("creator_pack with Whisper success and AI summary fallback reports usedTranscript=false", async () => {
  const job = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    task_type: "creator_pack",
    state: "queued",
    request_json: JSON.stringify({ task: "creator_pack", publicMedia: true, rightsConfirmed: true, url: "https://www.youtube.com/watch?v=txok-aifail" })
  };
  const tasks = creatorPackTasks();
  const DB = makeCreatorPackDb(job, tasks);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.includes("oembed")) {
      return new Response(JSON.stringify({ title: "Half AI Demo", author_name: "Uvids", thumbnail_url: "https://i.ytimg.com/vi/half/hqdefault.jpg" }), { status: 200 });
    }
    if (target === "https://engine.example/v1/download") {
      // Chunked audio/mpeg response without Content-Length must still succeed
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
    }
    if (target === "https://ai.example/v1/audio/transcriptions") {
      return new Response(JSON.stringify({ text: "Spoken text here", segments: [{ start: 0, end: 1, text: "Spoken text here" }] }), { status: 200 });
    }
    if (target === "https://ai.example/v1/chat/completions") {
      return new Response("upstream error", { status: 500 });
    }
    return new Response("unexpected", { status: 500 });
  };
  try {
    await worker.queue(
      { messages: [{ body: { jobId: job.id }, ack() {}, retry() {} }] },
      { DB, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok", AI_API_BASE: "https://ai.example/v1", AI_API_KEY: "ai-key" }
    );
    assert.equal(job.state, "succeeded");
    assert.equal(DB.savedResult.transcript.available, true);
    assert.equal(DB.savedResult.creatorPack.provider, "metadata-fallback");
    assert.equal(DB.savedResult.creatorPack.providerConfigured, true);
    assert.equal(DB.savedResult.creatorPack.usedTranscript, false);
    assert.equal(DB.savedResult.visual.pixelsInspected, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("audio extraction rejects non-audio Content-Type without calling Whisper", async () => {
  const job = {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    task_type: "transcribe",
    state: "queued",
    request_json: JSON.stringify({ task: "transcribe", publicMedia: true, rightsConfirmed: true, url: "https://www.youtube.com/watch?v=badmime" })
  };
  const tasks = new Map([
    ["security-guardian", { id: "t1", agent_id: "security-guardian", state: "planned", attempt_count: 0 }],
    ["platform-intelligence", { id: "t2", agent_id: "platform-intelligence", state: "planned", attempt_count: 0 }],
    ["api-router", { id: "t3", agent_id: "api-router", state: "planned", attempt_count: 0 }],
    ["transcript-ai", { id: "t4", agent_id: "transcript-ai", state: "planned", attempt_count: 0 }]
  ]);
  const DB = makeCreatorPackDb(job, tasks);
  let whisperCalled = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target === "https://engine.example/v1/download") {
      return new Response("<html>error</html>", { status: 200, headers: { "Content-Type": "text/html", "Content-Length": "18" } });
    }
    if (target.includes("/audio/transcriptions")) {
      whisperCalled = true;
      return new Response("should not be called", { status: 500 });
    }
    return new Response("unexpected", { status: 500 });
  };
  try {
    await worker.queue(
      { messages: [{ body: { jobId: job.id }, ack() {}, retry() {} }] },
      { DB, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok", AI_API_BASE: "https://ai.example/v1", AI_API_KEY: "ai-key" }
    );
    assert.equal(whisperCalled, false);
    assert.equal(job.state, "failed");
    assert.equal(job.error_code, "audio_source_unavailable");
    const txFail = DB.activity.find(a => a.agentId === "transcript-ai" && a.event === "task.failed");
    assert.ok(txFail);
    assert.equal(txFail.detail.audioError, "non_audio_content_type");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("download job transitions dedicated quality-assurance agent on pass and on corrupt media", async () => {
  const makeQaDb = (job, tasks) => {
    let savedResult = null;
    return {
      get savedResult() { return savedResult; },
      prepare(sql) {
        return {
          sql, args: [],
          bind(...a) { this.args = a; return this; },
          async first() {
            if (sql.includes("SELECT id, task_type, state, request_json FROM media_jobs")) return job;
            if (sql.includes("FROM agent_tasks WHERE job_id = ? AND agent_id = ?")) {
              const t = tasks.get(this.args[1]);
              return t ? { id: t.id, state: t.state } : null;
            }
            return null;
          },
          async all() {
            if (sql.includes("FROM provider_registry p JOIN provider_capabilities c")) {
              return {
                results: [{
                  provider_id: "uvids-isolated-engine", display_name: "Engine", adapter_key: "uvids-isolated-engine",
                  provider_status: "healthy", terms_reviewed_at: "2026-12-01T00:00:00.000Z",
                  platform_id: "youtube", operation: "download", access_mode: "public_page", format: "720p",
                  capability_status: "eligible", verified_at: "2026-12-01T00:00:00.000Z", latency_ms: 10
                }]
              };
            }
            return { results: [] };
          },
          async run() {
            if (sql.startsWith("UPDATE media_jobs SET state = 'running'")) {
              if (job.state !== "queued") return { meta: { changes: 0 } };
              job.state = "running";
              return { meta: { changes: 1 } };
            }
            if (sql.includes("INSERT OR REPLACE INTO media_job_results")) {
              savedResult = JSON.parse(this.args[2]);
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 1 } };
          }
        };
      },
      async batch(stmts) {
        for (const s of stmts) {
          if (s.sql.startsWith("UPDATE agent_tasks SET state = ?") && s.sql.includes("WHERE id = ?")) {
            const t = [...tasks.values()].find(x => x.id === s.args[s.args.length - 1]);
            if (t && !["succeeded", "failed", "skipped"].includes(t.state)) {
              t.state = s.args[0];
              if (s.sql.includes("attempt_count = attempt_count + 1")) t.attempt_count = (t.attempt_count || 0) + 1;
              t.error_code = s.args[1];
            }
          } else if (s.sql.startsWith("UPDATE agent_tasks SET state = ?, error_code = ?, updated_at = ? WHERE job_id = ?")) {
            for (const t of tasks.values()) {
              if (["planned", "queued", "running"].includes(t.state)) { t.state = s.args[0]; t.error_code = s.args[1]; }
            }
          } else if (s.sql.startsWith("UPDATE media_jobs SET state = ?") && !["succeeded", "failed", "cancelled"].includes(job.state)) {
            job.state = s.args[0]; job.error_code = s.args[1];
          }
        }
      }
    };
  };

  const makeTasks = () => new Map([
    ["security-guardian", { id: "t1", agent_id: "security-guardian", state: "planned", attempt_count: 0 }],
    ["platform-intelligence", { id: "t2", agent_id: "platform-intelligence", state: "planned", attempt_count: 0 }],
    ["api-router", { id: "t3", agent_id: "api-router", state: "planned", attempt_count: 0 }],
    ["media-extraction", { id: "t4", agent_id: "media-extraction", state: "planned", attempt_count: 0 }],
    ["media-processing", { id: "t5", agent_id: "media-processing", state: "planned", attempt_count: 0 }],
    ["quality-assurance", { id: "t6", agent_id: "quality-assurance", state: "planned", attempt_count: 0 }]
  ]);

  const originalFetch = globalThis.fetch;
  try {
    // Pass case with FFprobe headers
    const okJob = {
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      task_type: "download",
      state: "queued",
      request_json: JSON.stringify({ task: "download", publicMedia: true, rightsConfirmed: true, url: "https://youtube.com/watch?v=qaok", format: "720p" })
    };
    const okTasks = makeTasks();
    const okDb = makeQaDb(okJob, okTasks);
    const objects = new Map();
    const bucket = {
      async put(k) { objects.set(k, { size: 4 }); },
      async head(k) { return objects.get(k) || null; },
      async delete(k) { objects.delete(k); }
    };
    globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 200,
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": "4",
        "Content-Disposition": 'attachment; filename="qa-ok.mp4"',
        "X-Uvids-QA": "passed",
        "X-Uvids-Media-Summary": JSON.stringify({ qaStatus: "passed", streamCount: 2, videoCodec: "h264", audioCodec: "aac", width: 1280, height: 720 })
      }
    });
    await worker.queue({ messages: [{ body: { jobId: okJob.id }, ack() {}, retry() {} }] }, { DB: okDb, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok", MEDIA_BUCKET: bucket });
    assert.equal(okJob.state, "succeeded");
    assert.equal(okTasks.get("quality-assurance").state, "succeeded");
    assert.equal(okDb.savedResult.qa.ffprobeChecked, true);
    assert.equal(okDb.savedResult.qa.media.videoCodec, "h264");

    // Corrupt media rejection case
    const badJob = {
      id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      task_type: "download",
      state: "queued",
      request_json: JSON.stringify({ task: "download", publicMedia: true, rightsConfirmed: true, url: "https://youtube.com/watch?v=qabad", format: "720p" })
    };
    const badTasks = makeTasks();
    const badDb = makeQaDb(badJob, badTasks);
    globalThis.fetch = async () => new Response(JSON.stringify({ error: "corrupt_or_empty_media" }), { status: 422 });
    await worker.queue({ messages: [{ body: { jobId: badJob.id }, ack() {}, retry() {} }] }, { DB: badDb, MEDIA_ENGINE_URL: "https://engine.example", MEDIA_ENGINE_TOKEN: "tok", MEDIA_BUCKET: bucket });
    assert.equal(badJob.state, "failed");
    assert.equal(badJob.error_code, "corrupt_or_empty_media");
    assert.equal(badTasks.get("quality-assurance").state, "failed");
  } finally {
    globalThis.fetch = originalFetch;
  }
});




