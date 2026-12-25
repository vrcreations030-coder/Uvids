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
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
    assert.equal(response.headers.get("Cache-Control"), "no-store");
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

test("protected routes forward only the signed Access assertion and normalize trailing slashes", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), headers: new Headers(init.headers) };
    return new Response('{"agents":[]}', {
      status: 200,
      headers: { "Access-Control-Allow-Origin": "https://uvids.pages.dev", "Access-Control-Allow-Credentials": "true" }
    });
  };
  try {
    const request = new Request("https://uvids.pages.dev/api/v1/agents/", {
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
    assert.equal(response.headers.has("Access-Control-Allow-Origin"), false);
    assert.equal(response.headers.has("Access-Control-Allow-Credentials"), false);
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

test("cross-origin POST requests are rejected to prevent CSRF", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response("unexpected"); };
  try {
    const request = new Request("https://uvids.pages.dev/api/v1/jobs", {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        Cookie: "CF_Authorization=header.payload.signature",
        "Content-Type": "application/json"
      },
      body: '{"task":"inspect"}'
    });
    const response = await onRequest({ request, env });
    assert.equal(response.status, 403);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("upstream timeouts return 504 without leaking internals", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    const err = new Error("timed out");
    err.name = "TimeoutError";
    throw err;
  };
  try {
    const request = new Request("https://uvids.pages.dev/api/v1/ops/summary", {
      headers: { Cookie: "CF_Authorization=header.payload.signature" }
    });
    const response = await onRequest({ request, env });
    assert.equal(response.status, 504);
    const body = await response.json();
    assert.equal(body.error, "api_upstream_timeout");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("admin console endpoints all forward the Access assertion", async () => {
  const originalFetch = globalThis.fetch;
  const routes = [
    ["GET", "/api/v1/ops/summary"],
    ["GET", "/api/v1/ops/jobs"],
    ["GET", "/api/v1/ops/errors"],
    ["GET", "/api/v1/engine/health"],
    ["POST", "/api/v1/providers/route"]
  ];
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), method: init.method, jwt: new Headers(init.headers).get("Cf-Access-Jwt-Assertion") });
    return new Response("{}", { status: 200 });
  };
  try {
    for (const [method, route] of routes) {
      const headers = { Cookie: "CF_Authorization=hdr.pay.sig" };
      const init = { method, headers };
      if (method === "POST") {
        headers.Origin = "https://uvids.pages.dev";
        headers["Content-Type"] = "application/json";
        init.body = '{"platformId":"youtube"}';
      }
      const res = await onRequest({ request: new Request("https://uvids.pages.dev" + route, init), env });
      assert.equal(res.status, 200);
    }
    assert.equal(seen.length, routes.length);
    for (const item of seen) assert.equal(item.jwt, "hdr.pay.sig");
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
      headers: {
        Origin: "https://uvids.pages.dev",
        Cookie: "CF_Authorization=header.payload.signature",
        "Content-Type": "application/json"
      },
      body: "x".repeat(1024 * 1024 + 1)
    });
    const response = await onRequest({ request, env });
    assert.equal(response.status, 413);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
