import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import {
  segmentsToSrt,
  segmentsToVtt,
  fetchPublicMetadataFallback,
  runCreatorPack,
  runTranscription
} from "../src/ai-toolkit.js";

function makeMemoryDb() {
  const tables = {
    rate_limits: new Map(),
    media_jobs: new Map(),
    agent_tasks: [],
    job_dispatch_outbox: [],
    media_job_results: new Map(),
    media_outputs: new Map(),
    security_events: [],
    provider_health_logs: []
  };
  return {
    tables,
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...a) { args = a; return stmt; },
        async first() {
          if (sql.includes("FROM rate_limits WHERE key_hash")) {
            return tables.rate_limits.get(args[0]) || null;
          }
          if (sql.includes("FROM media_jobs WHERE id = ?")) {
            return tables.media_jobs.get(args[0]) || null;
          }
          if (sql.includes("FROM media_outputs WHERE job_id = ?")) {
            return tables.media_outputs.get(args[0]) || null;
          }
          if (sql.includes("FROM media_job_results WHERE job_id = ?")) {
            return tables.media_job_results.get(args[0]) || null;
          }
          if (sql.includes("SELECT id FROM agent_tasks")) {
            return tables.agent_tasks.find(t => t.job_id === args[0] && t.agent_id === args[1]) || null;
          }
          return null;
        },
        async all() {
          if (sql.includes("FROM media_jobs ORDER BY created_at DESC")) {
            return { results: [...tables.media_jobs.values()].reverse().slice(0, 30) };
          }
          if (sql.includes("FROM media_jobs WHERE state = 'failed'")) {
            return { results: [...tables.media_jobs.values()].filter(j => j.state === "failed") };
          }
          if (sql.includes("FROM security_events")) return { results: tables.security_events };
          if (sql.includes("FROM provider_health_logs")) return { results: tables.provider_health_logs };
          if (sql.includes("FROM agent_tasks WHERE job_id = ?")) {
            return { results: tables.agent_tasks.filter(t => t.job_id === args[0]) };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes("INSERT INTO rate_limits")) {
            tables.rate_limits.set(args[0], { key_hash: args[0], window_start: args[1], count: args[2], updated_at: args[3] });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("INSERT INTO media_jobs")) {
            tables.media_jobs.set(args[0], {
              id: args[0], task_type: args[1], state: "queued",
              request_json: args[2], policy_code: args[3], error_code: null,
              created_at: args[4], updated_at: args[5]
            });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("UPDATE media_jobs SET state = 'running'")) {
            const j = tables.media_jobs.get(args[1]);
            if (j && j.state === "queued") { j.state = "running"; j.updated_at = args[0]; return { meta: { changes: 1 } }; }
            return { meta: { changes: 0 } };
          }
          if (sql.includes("UPDATE media_jobs SET state = ?")) {
            const j = tables.media_jobs.get(args[3]);
            if (j) { j.state = args[0]; j.error_code = args[1]; j.updated_at = args[2]; }
            return { meta: { changes: j ? 1 : 0 } };
          }
          if (sql.includes("INSERT INTO agent_tasks")) {
            tables.agent_tasks.push({ id: args[0], job_id: args[1], agent_id: args[2], sequence_no: args[3], state: "planned", error_code: null });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("UPDATE agent_tasks SET state = ?")) {
            return { meta: { changes: 1 } };
          }
          if (sql.includes("INSERT OR REPLACE INTO media_job_results")) {
            tables.media_job_results.set(args[1], { id: args[0], job_id: args[1], result_json: args[2], created_at: args[3] });
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        }
      };
      return stmt;
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    }
  };
}

test("SRT and VTT formatters produce valid caption output", () => {
  const segs = [
    { start: 0, end: 2.5, text: "Hello Uvids" },
    { start: 65.125, end: 70, text: "Second caption" }
  ];
  const srt = segmentsToSrt(segs);
  assert.match(srt, /1\n00:00:00,000 --> 00:00:02,500\nHello Uvids/);
  assert.match(srt, /2\n00:01:05,125 --> 00:01:10,000\nSecond caption/);
  const vtt = segmentsToVtt(segs);
  assert.ok(vtt.startsWith("WEBVTT\n\n"));
  assert.match(vtt, /00:00:00\.000 --> 00:00:02\.500\nHello Uvids/);
});

test("fetchPublicMetadataFallback retrieves YouTube oEmbed and direct media HEAD", async () => {
  const yt = await fetchPublicMetadataFallback("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "youtube", async () =>
    new Response(JSON.stringify({ title: "Demo Video", author_name: "Demo Channel", thumbnail_url: "https://i.ytimg.com/vi/demo/hqdefault.jpg" }), { status: 200 })
  );
  assert.equal(yt.available, true);
  assert.equal(yt.source, "oembed");
  assert.equal(yt.metadata.title, "Demo Video");
  assert.equal(yt.downloadSupported, false);

  const direct = await fetchPublicMetadataFallback("https://cdn.example.com/clip.mp4", null, async () =>
    new Response(null, { status: 200, headers: { "Content-Type": "video/mp4", "Content-Length": "1048576" } })
  );
  assert.equal(direct.available, true);
  assert.equal(direct.source, "direct-head");
  assert.equal(direct.downloadSupported, true);
  assert.equal(direct.metadata.formats[0].filesize, 1048576);
});

test("runCreatorPack falls back honestly to metadata summary or unavailable", async () => {
  const fallback = await runCreatorPack({}, { url: "https://youtube.com/watch?v=1", platformId: "youtube", metadata: { title: "Building Studio Apps", author: "Basari" } });
  assert.equal(fallback.available, true);
  assert.equal(fallback.provider, "metadata-fallback");
  assert.ok(fallback.hashtags.includes("#youtube"));

  const none = await runCreatorPack({}, { url: "https://example.com", platformId: null, metadata: null });
  assert.equal(none.available, false);
  assert.equal(none.reason, "ai_provider_not_configured");
});

test("runTranscription fails honestly when AI provider is not configured and succeeds with mock API", async () => {
  const unconfigured = await runTranscription({}, { audioBytes: new Uint8Array([1, 2, 3]) });
  assert.equal(unconfigured.available, false);
  assert.equal(unconfigured.reason, "transcription_provider_not_configured");

  const ok = await runTranscription(
    { AI_API_BASE: "https://api.example.com/v1", AI_API_KEY: "test-key" },
    { audioBytes: new Uint8Array([1, 2, 3]).buffer },
    async () => new Response(JSON.stringify({ text: "Hello world", segments: [{ start: 0, end: 1.5, text: "Hello world" }] }), { status: 200 })
  );
  assert.equal(ok.available, true);
  assert.equal(ok.text, "Hello world");
  assert.match(ok.srt, /Hello world/);
  assert.match(ok.vtt, /WEBVTT/);
});

test("public inspect recognizes RedNote and rejects private hosts", async () => {
  const env = { APP_ORIGIN: "https://uvids.pages.dev" };
  const rednote = await worker.fetch(new Request("https://api.example/api/v1/public/inspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10" },
    body: JSON.stringify({ url: "https://www.xiaohongshu.com/explore/123456" })
  }), env);
  assert.equal(rednote.status, 200);
  const body = await rednote.json();
  assert.equal(body.platform, "RedNote");
  assert.equal(body.downloadSupported, false);

  const ssrf = await worker.fetch(new Request("https://api.example/api/v1/public/inspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.11" },
    body: JSON.stringify({ url: "https://127.0.0.1/secret.mp4" })
  }), env);
  assert.equal(ssrf.status, 400);
});

test("public jobs and admin ops monitoring work with D1", async () => {
  const db = makeMemoryDb();
  const env = { DB: db, ADMIN_API_TOKEN: "secret-admin-token" };

  const create = await worker.fetch(new Request("https://api.example/api/v1/public/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.20" },
    body: JSON.stringify({ task: "transcribe", publicMedia: true, rightsConfirmed: true, url: "https://www.youtube.com/watch?v=abc" })
  }), env);
  assert.equal(create.status, 201);
  const created = await create.json();
  assert.ok(created.job.id);

  const poll = await worker.fetch(new Request(`https://api.example/api/v1/public/jobs/${created.job.id}`), env);
  assert.equal(poll.status, 200);
  const polled = await poll.json();
  assert.equal(polled.job.state, "failed");
  assert.equal(polled.job.error_code, "transcription_provider_not_configured");

  const unauthOps = await worker.fetch(new Request("https://api.example/api/v1/ops/jobs"), env);
  assert.equal(unauthOps.status, 401);

  const authOps = await worker.fetch(new Request("https://api.example/api/v1/ops/jobs", {
    headers: { Authorization: "Bearer secret-admin-token" }
  }), env);
  assert.equal(authOps.status, 200);
  const opsData = await authOps.json();
  assert.equal(opsData.jobs.length, 1);

  const errOps = await worker.fetch(new Request("https://api.example/api/v1/ops/errors", {
    headers: { Authorization: "Bearer secret-admin-token" }
  }), env);
  assert.equal(errOps.status, 200);
  const errData = await errOps.json();
  assert.equal(errData.failedJobs.length, 1);
});

test("all 22 catalogued platforms are detected by /api/v1/public/inspect", async () => {
  const cases = [
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "YouTube"],
    ["https://youtu.be/dQw4w9WgXcQ", "YouTube"],
    ["https://www.instagram.com/reel/abc123/", "Instagram"],
    ["https://www.tiktok.com/@user/video/123", "TikTok"],
    ["https://www.facebook.com/watch/?v=123", "Facebook"],
    ["https://fb.watch/abc123/", "Facebook"],
    ["https://vimeo.com/123456", "Vimeo"],
    ["https://x.com/user/status/123", "X"],
    ["https://twitter.com/user/status/123", "X"],
    ["https://www.reddit.com/r/videos/comments/abc/title/", "Reddit"],
    ["https://www.twitch.tv/videos/123", "Twitch"],
    ["https://www.dailymotion.com/video/x8abc", "Dailymotion"],
    ["https://soundcloud.com/artist/track", "SoundCloud"],
    ["https://www.pinterest.com/pin/123456/", "Pinterest"],
    ["https://pin.it/abc123", "Pinterest"],
    ["https://www.linkedin.com/posts/user_activity-123", "LinkedIn"],
    ["https://www.snapchat.com/spotlight/123", "Snapchat"],
    ["https://rumble.com/v123-demo.html", "Rumble"],
    ["https://kick.com/channel/videos/123", "Kick"],
    ["https://artist.bandcamp.com/track/song", "Bandcamp"],
    ["https://www.mixcloud.com/user/show/", "Mixcloud"],
    ["https://www.threads.net/@user/post/123", "Threads"],
    ["https://www.tumblr.com/blog/123", "Tumblr"],
    ["https://www.bilibili.com/video/BV1xx411c7mD", "Bilibili"],
    ["https://b23.tv/abc123", "Bilibili"],
    ["https://odysee.com/@user:1/video:2", "Odysee"],
    ["https://www.xiaohongshu.com/explore/123", "RedNote"],
    ["https://xhslink.com/abc123", "RedNote"]
  ];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ title: "Sample", author_name: "Author" }), { status: 200 });
  try {
    for (let i = 0; i < cases.length; i++) {
      const [url, expectedPlatform] = cases[i];
      const res = await worker.fetch(new Request("https://api.example/api/v1/public/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": `198.51.100.${i + 1}` },
        body: JSON.stringify({ url })
      }), { APP_ORIGIN: "https://uvids.pages.dev" });
      assert.equal(res.status, 200, url);
      const data = await res.json();
      assert.equal(data.platform, expectedPlatform, `Expected ${expectedPlatform} for ${url}, got ${data.platform}`);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
