import test from "node:test";
import assert from "node:assert/strict";
import { clearAccessJwksCache, isAccessAuthConfigured, normalizeAccessTeamDomain, verifyCloudflareAccess } from "../src/access-auth.js";
import worker from "../src/index.js";

function toBase64Url(input) {
  const bytes = input instanceof Uint8Array ? input : new TextEncoder().encode(input);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function generateTestKeyPair() {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"]
  );
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  publicJwk.kid = "test-kid-1";
  publicJwk.use = "sig";
  publicJwk.alg = "RS256";
  return { privateKey: pair.privateKey, publicJwk };
}

async function signJwt(privateKey, header, payload) {
  const signingInput = `${toBase64Url(JSON.stringify(header))}.${toBase64Url(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(signingInput));
  return `${signingInput}.${toBase64Url(new Uint8Array(sig))}`;
}

test("normalizeAccessTeamDomain allows only clean cloudflareaccess.com domains", () => {
  assert.equal(normalizeAccessTeamDomain("uvids-team.cloudflareaccess.com"), "uvids-team.cloudflareaccess.com");
  assert.equal(normalizeAccessTeamDomain("https://uvids-team.cloudflareaccess.com/"), "uvids-team.cloudflareaccess.com");
  assert.equal(normalizeAccessTeamDomain("evil.example.com"), null);
  assert.equal(normalizeAccessTeamDomain("127.0.0.1"), null);
  assert.equal(normalizeAccessTeamDomain("uvids-team.cloudflareaccess.com/path"), null);
});

test("verifyCloudflareAccess validates RS256 JWT header/cookie and enforces iss, aud, exp, signature, and email allowlist", async () => {
  clearAccessJwksCache();
  const { privateKey, publicJwk } = await generateTestKeyPair();
  const env = {
    CF_ACCESS_TEAM_DOMAIN: "uvids-test.cloudflareaccess.com",
    CF_ACCESS_AUD: "aud-uvids-admin-123",
    CF_ACCESS_ALLOWED_EMAILS: "owner@example.com"
  };
  assert.equal(isAccessAuthConfigured(env), true);
  const now = Math.floor(Date.now() / 1000);
  const mockFetch = async (url) => {
    assert.equal(String(url), "https://uvids-test.cloudflareaccess.com/cdn-cgi/access/certs");
    return new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  const validJwt = await signJwt(
    privateKey,
    { alg: "RS256", kid: "test-kid-1", typ: "JWT" },
    { iss: "https://uvids-test.cloudflareaccess.com", aud: ["aud-uvids-admin-123"], exp: now + 300, nbf: now - 10, email: "owner@example.com", sub: "user-1" }
  );
  const okHeader = await verifyCloudflareAccess(
    new Request("https://api.example/api/v1/agents", { headers: { "Cf-Access-Jwt-Assertion": validJwt } }),
    env,
    { fetchImpl: mockFetch, nowSeconds: now }
  );
  assert.equal(okHeader.authorized, true);
  assert.equal(okHeader.source, "header");
  assert.equal(okHeader.email, "owner@example.com");

  const okCookie = await verifyCloudflareAccess(
    new Request("https://api.example/api/v1/agents", { headers: { Cookie: `foo=bar; CF_Authorization=${validJwt}` } }),
    env,
    { fetchImpl: mockFetch, nowSeconds: now }
  );
  assert.equal(okCookie.authorized, true);
  assert.equal(okCookie.source, "cookie");

  const wrongEmail = await signJwt(
    privateKey,
    { alg: "RS256", kid: "test-kid-1" },
    { iss: "https://uvids-test.cloudflareaccess.com", aud: ["aud-uvids-admin-123"], exp: now + 300, email: "other@example.com" }
  );
  assert.equal((await verifyCloudflareAccess(new Request("https://api.example/", { headers: { "Cf-Access-Jwt-Assertion": wrongEmail } }), env, { fetchImpl: mockFetch, nowSeconds: now })).reason, "access_email_not_allowed");

  const wrongAud = await signJwt(
    privateKey,
    { alg: "RS256", kid: "test-kid-1" },
    { iss: "https://uvids-test.cloudflareaccess.com", aud: ["other-aud"], exp: now + 300, email: "owner@example.com" }
  );
  assert.equal((await verifyCloudflareAccess(new Request("https://api.example/", { headers: { "Cf-Access-Jwt-Assertion": wrongAud } }), env, { fetchImpl: mockFetch, nowSeconds: now })).reason, "access_audience_mismatch");

  const wrongIss = await signJwt(
    privateKey,
    { alg: "RS256", kid: "test-kid-1" },
    { iss: "https://evil.cloudflareaccess.com", aud: ["aud-uvids-admin-123"], exp: now + 300, email: "owner@example.com" }
  );
  assert.equal((await verifyCloudflareAccess(new Request("https://api.example/", { headers: { "Cf-Access-Jwt-Assertion": wrongIss } }), env, { fetchImpl: mockFetch, nowSeconds: now })).reason, "access_issuer_mismatch");

  const expired = await signJwt(
    privateKey,
    { alg: "RS256", kid: "test-kid-1" },
    { iss: "https://uvids-test.cloudflareaccess.com", aud: ["aud-uvids-admin-123"], exp: now - 120, email: "owner@example.com" }
  );
  assert.equal((await verifyCloudflareAccess(new Request("https://api.example/", { headers: { "Cf-Access-Jwt-Assertion": expired } }), env, { fetchImpl: mockFetch, nowSeconds: now })).reason, "access_token_expired");

  const tampered = validJwt.slice(0, -4) + (validJwt.endsWith("AAAA") ? "BBBB" : "AAAA");
  assert.equal((await verifyCloudflareAccess(new Request("https://api.example/", { headers: { "Cf-Access-Jwt-Assertion": tampered } }), env, { fetchImpl: mockFetch, nowSeconds: now })).reason, "access_signature_invalid");
});

test("Worker accepts valid Cloudflare Access JWT on protected routes and exposes boolean readiness on /health", async () => {
  clearAccessJwksCache();
  const { privateKey, publicJwk } = await generateTestKeyPair();
  const env = {
    CF_ACCESS_TEAM_DOMAIN: "uvids-worker.cloudflareaccess.com",
    CF_ACCESS_AUD: "aud-worker-999"
  };
  const now = Math.floor(Date.now() / 1000);
  const validJwt = await signJwt(
    privateKey,
    { alg: "RS256", kid: "test-kid-1" },
    { iss: "https://uvids-worker.cloudflareaccess.com", aud: ["aud-worker-999"], exp: now + 300, email: "admin@example.com" }
  );

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("/cdn-cgi/access/certs")) {
      return new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    throw new Error("unexpected fetch: " + url);
  };
  try {
    const healthRes = await worker.fetch(new Request("https://api.example/api/v1/health"), env);
    const health = await healthRes.json();
    assert.equal(health.accessAuthConfigured, true);
    assert.equal(JSON.stringify(health).includes("aud-worker-999"), false);
    assert.equal(JSON.stringify(health).includes("uvids-worker.cloudflareaccess.com"), false);

    const denied = await worker.fetch(new Request("https://api.example/api/v1/agents"), env);
    assert.equal(denied.status, 401);

    const allowed = await worker.fetch(new Request("https://api.example/api/v1/agents", {
      headers: { "Cf-Access-Jwt-Assertion": validJwt }
    }), env);
    assert.equal(allowed.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
    clearAccessJwksCache();
  }
});
