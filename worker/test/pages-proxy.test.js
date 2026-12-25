import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../../functions/api/v1/[[path]].js";

const env = { UVIDS_API_BASE: "https://uvids-pro-api.vrcreations030.workers.dev" };

test("health endpoint proxies without requiring an admin cookie", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async (url, init) => {
    called = true;
    assert.equal(String(url), env.UVIDS_API_BASE + "/api/v1/health");
    assert.equal(init.method, "GET");
    return new Response('{"status":"ok"}', { status: 200 });
  };
  try {
    const response = await onRequest({ request: new Request("https://uvids.pages.dev/api/v1/health"), env });
    assert.equal(response.status, 200);
    assert.equal(called, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("protected routes require the Cloudflare Access session", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response("unexpected"); };
  try {
    const response = await onRequest({ request: new Request("https://uvids.pages.dev/api/v1/agents"), env });
    assert.equal(response.status, 401);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("protected routes forward only the signed Access assertion", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), headers: new Headers(init.headers) };
    return new Response('{"agents":[]}', { status: 200 });
  };
  try {
    const request = new Request("https://uvids.pages.dev/api/v1/agents", {
      headers: {
        Cookie: "other=value; CF_Authorization=header.payload.signature",
        Authorization: "Bearer attacker-controlled"
      }
    });
    const response = await onRequest({ request, env });
    assert.equal(response.status, 200);
    assert.equal(captured.url, env.UVIDS_API_BASE + "/api/v1/agents");
    assert.equal(captured.headers.get("Cf-Access-Jwt-Assertion"), "header.payload.signature");
    assert.equal(captured.headers.has("Authorization"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("unknown API paths are not proxied", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response("unexpected"); };
  try {
    const request = new Request("https://uvids.pages.dev/api/v1/secrets", {
      headers: { Cookie: "CF_Authorization=header.payload.signature" }
    });
    const response = await onRequest({ request, env });
    assert.equal(response.status, 404);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("streamed request bodies are capped at one MiB", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response("unexpected"); };
  try {
    const request = new Request("https://uvids.pages.dev/api/v1/jobs", {
      method: "POST",
      headers: { Cookie: "CF_Authorization=header.payload.signature", "Content-Type": "application/json" },
      body: "x".repeat(1024 * 1024 + 1)
    });
    const response = await onRequest({ request, env });
    assert.equal(response.status, 413);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
