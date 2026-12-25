const ALLOWED_PATHS = [
  /^\/api\/v1\/health$/,
  /^\/api\/v1\/(?:agents|platforms|ops\/summary|ops\/jobs|ops\/errors|providers\/route|reports\/hourly\/latest|engine\/health|media\/inspect|media\/engine\/inspect|orchestrator\/plan|jobs|admin\/provider-capabilities)$/,
  /^\/api\/v1\/jobs\/[0-9a-f-]{36}(?:\/cancel|\/download)?$/i
];

function accessCookie(request) {
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const index = part.indexOf("=");
    if (index < 0 || part.slice(0, index).trim() !== "CF_Authorization") continue;
    const value = part.slice(index + 1).trim().replace(/^"|"$/g, "");
    if (value && value.length <= 16384 && /^[A-Za-z0-9._~-]+$/.test(value)) return value;
  }
  return "";
}

function jsonError(status, error) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

export async function onRequest({ request, env }) {
  const incoming = new URL(request.url);
  const path = incoming.pathname;
  if (!ALLOWED_PATHS.some((pattern) => pattern.test(path))) return jsonError(404, "not_found");
  if (request.method !== "GET" && request.method !== "POST") return jsonError(405, "method_not_allowed");

  const isHealth = path === "/api/v1/health";
  const assertion = accessCookie(request);
  if (!isHealth && !assertion) return jsonError(401, "cloudflare_access_session_required");

  let upstreamOrigin;
  try {
    const configured = new URL(env.UVIDS_API_BASE || "");
    if (configured.protocol !== "https:" || configured.username || configured.password ||
        configured.port || configured.pathname !== "/" || configured.search || configured.hash) {
      throw new Error("invalid_origin");
    }
    upstreamOrigin = configured.origin;
  } catch {
    return jsonError(503, "api_origin_not_configured");
  }

  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > 1024 * 1024) return jsonError(413, "payload_too_large");

  const headers = new Headers({ Accept: request.headers.get("Accept") || "application/json" });
  for (const name of ["Content-Type", "Idempotency-Key"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (assertion) headers.set("Cf-Access-Jwt-Assertion", assertion);

  const target = new URL(path + incoming.search, upstreamOrigin);
  let upstream;
  try {
    upstream = await fetch(target.toString(), {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
      redirect: "manual"
    });
  } catch {
    return jsonError(502, "api_upstream_unavailable");
  }

  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.set("Cache-Control", "no-store");
  responseHeaders.delete("Access-Control-Allow-Origin");
  responseHeaders.delete("Access-Control-Allow-Credentials");
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders
  });
}
