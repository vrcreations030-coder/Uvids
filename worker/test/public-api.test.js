import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import {
  segmentsToSrt,
  segmentsToVtt,
  fetchPublicMetadataFallback,
  runCreatorPack,
  runTranscription,
  runVisualIntelligence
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
          if (sql.includes("INSERT INTO rate_limits")) {
            const [keyHash, windowStart, updatedAt] = args;
            const prev = tables.rate_limits.get(keyHash);
            const nextCount = prev && Number(prev.window_start) === Number(windowStart) ? Number(prev.count) + 1 : 1;
            const row = { key_hash: keyHash, window_start: windowStart, count: nextCount, updated_at: updatedAt };
            tables.rate_limits.set(keyHash, row);
            return { count: nextCount };
          }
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
          if (sql.includes("DELETE FROM rate_limits WHERE window_start < ?")) {
            const cutoff = Number(args[0]);
            let changes = 0;
            for (const [k, v] of tables.rate_limits.entries()) {
              if (Number(v.window_start) < cutoff) {
                tables.rate_limits.delete(k);
                changes++;
              }
            }
            return { meta: { changes } };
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
  assert.equal(direct.downloadSupported, false);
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

test("direct MP4/MP3 inspect never claims downloadSupported when public jobs rejects uncatalogued downloads", async () => {
  const db = makeMemoryDb();
  const env = { DB: db, APP_ORIGIN: "https://uvids.pages.dev" };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const contentType = String(url).endsWith(".mp3") ? "audio/mpeg" : "video/mp4";
    return new Response(null, { status: 200, headers: { "Content-Type": contentType, "Content-Length": "2048" } });
  };
  try {
    for (const [idx, mediaUrl] of ["https://cdn.example.com/clip.mp4", "https://cdn.example.com/track.mp3"].entries()) {
      const inspectRes = await worker.fetch(new Request("https://api.example/api/v1/public/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": `198.51.100.${50 + idx}` },
        body: JSON.stringify({ url: mediaUrl })
      }), env);
      assert.equal(inspectRes.status, 200);
      const inspectBody = await inspectRes.json();
      assert.equal(inspectBody.inspected, true);
      assert.equal(inspectBody.metadataSource, "direct-head");
      assert.equal(inspectBody.downloadSupported, false);

      const jobRes = await worker.fetch(new Request("https://api.example/api/v1/public/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": `198.51.100.${60 + idx}` },
        body: JSON.stringify({ task: "download", publicMedia: true, rightsConfirmed: true, url: mediaUrl })
      }), env);
      assert.equal(jobRes.status, 422);
      const jobBody = await jobRes.json();
      assert.equal(jobBody.error, "platform_not_catalogued");
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("atomic D1 rate limiting enforces exact limit under concurrent requests", async () => {
  const db = makeMemoryDb();
  const env = { DB: db };
  const requests = Array.from({ length: 15 }, () =>
    worker.fetch(new Request("https://api.example/api/v1/public/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.99" },
      body: JSON.stringify({ task: "creator_pack", publicMedia: true, rightsConfirmed: true, url: "https://www.youtube.com/watch?v=concurrent" })
    }), env)
  );
  const responses = await Promise.all(requests);
  const statuses = responses.map(r => r.status);
  assert.equal(statuses.filter(s => s === 201).length, 12);
  assert.equal(statuses.filter(s => s === 429).length, 3);
});

test("scheduled cleanup deletes expired rate_limits rows without deleting active records", async () => {
  const db = makeMemoryDb();
  const nowMs = Date.UTC(2026, 11, 22, 17, 0, 0);
  const currentWindow = Math.floor(nowMs / 60000) * 60;
  db.tables.rate_limits.set("expired-key", { key_hash: "expired-key", window_start: currentWindow - 120, count: 5, updated_at: "2026-12-22T16:58:00.000Z" });
  db.tables.rate_limits.set("previous-key", { key_hash: "previous-key", window_start: currentWindow - 60, count: 3, updated_at: "2026-12-22T16:59:00.000Z" });
  db.tables.rate_limits.set("active-key", { key_hash: "active-key", window_start: currentWindow, count: 2, updated_at: "2026-12-22T17:00:00.000Z" });

  const results = await worker.scheduled(
    { cron: "0 * * * *", scheduledTime: nowMs },
    { DB: db },
    { waitUntil: p => p }
  );
  const cleanupResult = results[4].value;
  assert.equal(cleanupResult.deleted, 1);
  assert.equal(db.tables.rate_limits.has("expired-key"), false);
  assert.equal(db.tables.rate_limits.has("previous-key"), true);
  assert.equal(db.tables.rate_limits.has("active-key"), true);
});

test("runVisualIntelligence supports AI provider, honest metadata fallback, and unavailable state", async () => {
  const aiResult = await runVisualIntelligence(
    { AI_API_BASE: "https://api.example.com/v1", AI_API_KEY: "test-key" },
    {
      url: "https://www.youtube.com/watch?v=demo",
      platformId: "youtube",
      metadata: { title: "Demo Video", author: "Basari", thumbnail: "https://i.ytimg.com/vi/demo/hqdefault.jpg" },
      creatorPack: { available: true, summary: "A concise demo summary." }
    },
    async () => new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            altText: "A high-contrast thumbnail showing the Demo Video studio desk.",
            concepts: ["Bold 3-word title card", "Split before/after frame"],
            visualNotes: "Use crisp navy and gold accents."
          })
        }
      }]
    }), { status: 200 })
  );
  assert.equal(aiResult.available, true);
  assert.equal(aiResult.provider, "ai-api");
  assert.equal(aiResult.capability, "ai-text-visual-brief");
  assert.equal(aiResult.pixelsInspected, false);
  assert.equal(aiResult.thumbnailUrl, "https://i.ytimg.com/vi/demo/hqdefault.jpg");
  assert.equal(aiResult.concepts.length, 2);

  const fallbackThumb = await runVisualIntelligence(
    {},
    { url: "https://www.youtube.com/watch?v=demo", platformId: "youtube", metadata: { title: "Demo Video", author: "Basari", thumbnail: "https://i.ytimg.com/vi/demo/hqdefault.jpg" } }
  );
  assert.equal(fallbackThumb.available, true);
  assert.equal(fallbackThumb.provider, "metadata-fallback");
  assert.equal(fallbackThumb.capability, "thumbnail-metadata-inspection");
  assert.equal(fallbackThumb.pixelsInspected, false);
  assert.match(fallbackThumb.altText, /Demo Video/);
  assert.match(fallbackThumb.visualNotes, /no AI model was called/i);
  assert.match(fallbackThumb.concepts[1], /not fetched or pixel-inspected/i);

  const fallbackNoHttpsThumb = await runVisualIntelligence(
    { AI_API_BASE: "https://api.example.com/v1", AI_API_KEY: "test-key" },
    { url: "https://www.youtube.com/watch?v=demo", platformId: "youtube", metadata: { title: "Insecure Thumb", thumbnail: "http://example.com/t.jpg" } },
    async () => new Response("error", { status: 500 })
  );
  assert.equal(fallbackNoHttpsThumb.available, true);
  assert.equal(fallbackNoHttpsThumb.provider, "metadata-fallback");
  assert.equal(fallbackNoHttpsThumb.providerConfigured, true);
  assert.equal(fallbackNoHttpsThumb.capability, "metadata-only-brief");
  assert.equal(fallbackNoHttpsThumb.thumbnailUrl, null);
  assert.equal(fallbackNoHttpsThumb.altText, null);

  const badThumbUrl = await runVisualIntelligence(
    { AI_API_BASE: "https://api.example.com/v1", AI_API_KEY: "test-key" },
    { url: "https://www.youtube.com/watch?v=demo", platformId: "youtube", metadata: { title: "Bad Thumb", thumbnail: "https://user:pass@127.0.0.1/img.jpg" } },
    async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ altText: "Valid alt", concepts: ["", 123, {}, "Keep me"], visualNotes: "Notes" }) } }]
    }), { status: 200 })
  );
  assert.equal(badThumbUrl.thumbnailUrl, null);
  assert.deepEqual(badThumbUrl.concepts, ["Keep me"]);

  const unavailable = await runVisualIntelligence({}, { url: "https://example.com/unknown", platformId: "direct", metadata: null });
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.provider, "none");
  assert.equal(unavailable.pixelsInspected, false);
  assert.equal(unavailable.reason, "visual_metadata_unavailable");
});

test("runCreatorPack distinguishes ai_provider_request_failed and reports usedTranscript honestly", async () => {
  const failed = await runCreatorPack(
    { AI_API_BASE: "https://api.example.com/v1", AI_API_KEY: "test-key" },
    { url: "https://example.com/x", platformId: "direct", metadata: null, transcriptText: "hello" },
    async () => new Response("server error", { status: 500 })
  );
  assert.equal(failed.available, false);
  assert.equal(failed.providerConfigured, true);
  assert.equal(failed.usedTranscript, false);
  assert.equal(failed.reason, "ai_provider_request_failed");

  const fallbackWithTx = await runCreatorPack(
    { AI_API_BASE: "https://api.example.com/v1", AI_API_KEY: "test-key" },
    { url: "https://youtube.com/watch?v=1", platformId: "youtube", metadata: { title: "Fallback Demo" }, transcriptText: "Some transcript" },
    async () => new Response("bad json", { status: 200 })
  );
  assert.equal(fallbackWithTx.available, true);
  assert.equal(fallbackWithTx.provider, "metadata-fallback");
  assert.equal(fallbackWithTx.providerConfigured, true);
  assert.equal(fallbackWithTx.usedTranscript, false);

  const okWithTx = await runCreatorPack(
    { AI_API_BASE: "https://api.example.com/v1", AI_API_KEY: "test-key" },
    { url: "https://youtube.com/watch?v=1", platformId: "youtube", metadata: { title: "AI Demo" }, transcriptText: "Actual spoken words" },
    async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ summary: "OK", bullets: ["One"], hashtags: ["#ai"] }) } }]
    }), { status: 200 })
  );
  assert.equal(okWithTx.usedTranscript, true);
  assert.equal(okWithTx.providerConfigured, true);
});

test("inline creator_pack returns actual terminal state instead of queued", async () => {
  const db = makeMemoryDb();
  const env = { DB: db };
  const res = await worker.fetch(new Request("https://api.example/api/v1/public/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.77" },
    body: JSON.stringify({ task: "creator_pack", publicMedia: true, rightsConfirmed: true, url: "https://www.instagram.com/reel/no-meta/" })
  }), env);
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.dispatchState, "inline");
  assert.equal(body.job.state, "failed");
});

test("public jobs reject uncatalogued domains for creator_pack and transcribe", async () => {
  const db = makeMemoryDb();
  const env = { DB: db };
  for (const task of ["creator_pack", "transcribe"]) {
    const res = await worker.fetch(new Request("https://api.example/api/v1/public/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.78" },
      body: JSON.stringify({ task, publicMedia: true, rightsConfirmed: true, url: "https://example.org/video.mp4" })
    }), env);
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.error, "platform_not_catalogued");
  }
});

test("oEmbed sanitizes private thumbnail URLs and runCreatorPack rejects private AI_API_BASE and parses braced prose", async () => {
  const fallback = await fetchPublicMetadataFallback(
    "https://www.youtube.com/watch?v=privthumb",
    "youtube",
    async () => new Response(JSON.stringify({
      title: "Safe Title",
      author_name: "Creator",
      thumbnail_url: "https://127.0.0.1/internal.png"
    }), { status: 200, headers: { "Content-Type": "application/json" } })
  );
  assert.equal(fallback.available, true);
  assert.equal(fallback.metadata.thumbnail, null);

  let fetchCalled = false;
  const blockedAi = await runCreatorPack(
    { AI_API_BASE: "https://127.0.0.1/v1", AI_API_KEY: "test-key" },
    { url: "https://youtube.com/watch?v=1", platformId: "youtube", metadata: null },
    async () => { fetchCalled = true; throw new Error("must not call private AI_API_BASE"); }
  );
  assert.equal(fetchCalled, false);
  assert.equal(blockedAi.providerConfigured, false);
  assert.equal(blockedAi.reason, "ai_provider_not_configured");

  const braced = await runCreatorPack(
    { AI_API_BASE: "https://api.example.com/v1", AI_API_KEY: "test-key" },
    { url: "https://youtube.com/watch?v=2", platformId: "youtube", metadata: { title: "Demo" } },
    async () => new Response(JSON.stringify({
      choices: [{ message: { content: "Note {format}: {\"summary\":\"Clean\",\"bullets\":[\"A\"],\"hashtags\":[\"#ok\"]}" } }]
    }), { status: 200 })
  );
  assert.equal(braced.available, true);
  assert.equal(braced.provider, "ai-api");
  assert.equal(braced.summary, "Clean");
});

test("protected endpoints require strict Bearer prefix on Authorization header", async () => {
  const res = await worker.fetch(new Request("https://api.example/api/v1/agents", {
    headers: { Authorization: "secret-admin-token" }
  }), { ADMIN_API_TOKEN: "secret-admin-token" });
  assert.equal(res.status, 401);
});

test("public job queue-send failure increments outbox attempt_count", async () => {
  const updates = [];
  const db = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...a) { this.args = a; return this; },
        async first() { return null; },
        async all() { return { results: [] }; },
        async run() { updates.push(sql); return { meta: { changes: 1 } }; }
      };
    },
    async batch() { return []; }
  };
  const res = await worker.fetch(new Request("https://api.example/api/v1/public/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.79" },
    body: JSON.stringify({ task: "creator_pack", publicMedia: true, rightsConfirmed: true, url: "https://www.youtube.com/watch?v=qfail" })
  }), { DB: db, MEDIA_JOBS_QUEUE: { async send() { throw new Error("queue down"); } } });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.dispatchState, "pending");
  assert.ok(updates.some(sql => sql.includes("UPDATE job_dispatch_outbox") && sql.includes("queue_send_failed")));
});
