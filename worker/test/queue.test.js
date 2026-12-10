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
        if (sql.includes("SELECT id FROM agent_tasks WHERE job_id = ? AND agent_id = ?")) {
          const task = db.tasks.get(this.args[1]);
          return task ? { id: task.id } : null;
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
