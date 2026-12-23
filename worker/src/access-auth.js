// Cloudflare Access JWT verification using Web Crypto (RS256 + JWKS cache).
// Never exposes team domain, AUD, email lists, or token values in error responses.

const JWKS_CACHE = new Map();
const JWKS_TTL_MS = 5 * 60 * 1000;
const CLOCK_SKEW_SECONDS = 30;

function base64UrlToUint8Array(segment) {
  if (typeof segment !== "string" || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new Error("invalid_base64url");
  }
  const padded = segment + "=".repeat((4 - (segment.length % 4)) % 4);
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJsonSegment(segment) {
  const bytes = base64UrlToUint8Array(segment);
  const value = JSON.parse(new TextDecoder().decode(bytes));
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("invalid_jwt_segment");
  }
  return value;
}

export function normalizeAccessTeamDomain(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/+$/, "");
  if (!cleaned || cleaned.includes("/") || cleaned.includes("?") || cleaned.includes("#") || cleaned.includes("@") || cleaned.includes(":")) {
    return null;
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function extractAccessToken(request) {
  const headerToken = (request.headers.get("Cf-Access-Jwt-Assertion") || "").trim();
  if (headerToken) return { token: headerToken, source: "header" };
  const cookieHeader = request.headers.get("Cookie") || "";
  if (cookieHeader) {
    for (const part of cookieHeader.split(";")) {
      const idx = part.indexOf("=");
      if (idx === -1) continue;
      const name = part.slice(0, idx).trim();
      if (name === "CF_Authorization") {
        const value = part.slice(idx + 1).trim();
        if (value) return { token: value, source: "cookie" };
      }
    }
  }
  return { token: "", source: null };
}

async function fetchJwks(teamDomain, fetchImpl = fetch) {
  const cached = JWKS_CACHE.get(teamDomain);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.keys;
  }
  const resp = await fetchImpl(`https://${teamDomain}/cdn-cgi/access/certs`, {
    headers: { Accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(5000)
  });
  if (!resp.ok) throw new Error("jwks_fetch_failed");
  const data = await resp.json();
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  if (!keys.length) throw new Error("jwks_empty");
  JWKS_CACHE.set(teamDomain, { keys, expiresAt: Date.now() + JWKS_TTL_MS });
  return keys;
}

export function clearAccessJwksCache() {
  JWKS_CACHE.clear();
}

export function isAccessAuthConfigured(env) {
  return Boolean(normalizeAccessTeamDomain(env?.CF_ACCESS_TEAM_DOMAIN) && typeof env?.CF_ACCESS_AUD === "string" && env.CF_ACCESS_AUD.trim().length > 0);
}

export async function verifyCloudflareAccess(request, env, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const nowSeconds = Number.isFinite(options.nowSeconds) ? options.nowSeconds : Math.floor(Date.now() / 1000);
  const teamDomain = normalizeAccessTeamDomain(env?.CF_ACCESS_TEAM_DOMAIN);
  const expectedAud = typeof env?.CF_ACCESS_AUD === "string" ? env.CF_ACCESS_AUD.trim() : "";
  if (!teamDomain || !expectedAud) {
    return { authorized: false, configured: false, reason: "access_not_configured" };
  }

  const { token, source } = extractAccessToken(request);
  if (!token) {
    return { authorized: false, configured: true, reason: "access_token_missing" };
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return { authorized: false, configured: true, reason: "access_token_malformed" };
  }

  let header;
  let payload;
  let signature;
  try {
    header = decodeJsonSegment(parts[0]);
    payload = decodeJsonSegment(parts[1]);
    signature = base64UrlToUint8Array(parts[2]);
  } catch {
    return { authorized: false, configured: true, reason: "access_token_malformed" };
  }

  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    return { authorized: false, configured: true, reason: "access_alg_or_kid_invalid" };
  }

  const expectedIssuer = `https://${teamDomain}`;
  if (payload.iss !== expectedIssuer) {
    return { authorized: false, configured: true, reason: "access_issuer_mismatch" };
  }

  const audList = Array.isArray(payload.aud) ? payload.aud : (typeof payload.aud === "string" ? [payload.aud] : []);
  if (!audList.includes(expectedAud)) {
    return { authorized: false, configured: true, reason: "access_audience_mismatch" };
  }

  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp <= nowSeconds - CLOCK_SKEW_SECONDS) {
    return { authorized: false, configured: true, reason: "access_token_expired" };
  }

  if (typeof payload.nbf === "number" && Number.isFinite(payload.nbf) && payload.nbf > nowSeconds + CLOCK_SKEW_SECONDS) {
    return { authorized: false, configured: true, reason: "access_token_not_yet_valid" };
  }

  let keys;
  try {
    keys = await fetchJwks(teamDomain, fetchImpl);
  } catch {
    return { authorized: false, configured: true, reason: "access_jwks_unavailable" };
  }

  const jwk = keys.find((k) => k && k.kid === header.kid && k.kty === "RSA");
  if (!jwk) {
    return { authorized: false, configured: true, reason: "access_key_not_found" };
  }

  let valid = false;
  try {
    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, signature, signingInput);
  } catch {
    return { authorized: false, configured: true, reason: "access_signature_error" };
  }

  if (!valid) {
    return { authorized: false, configured: true, reason: "access_signature_invalid" };
  }

  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const allowedRaw = typeof env?.CF_ACCESS_ALLOWED_EMAILS === "string" ? env.CF_ACCESS_ALLOWED_EMAILS : "";
  const allowedEmails = allowedRaw.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (allowedEmails.length > 0 && (!email || !allowedEmails.includes(email))) {
    return { authorized: false, configured: true, reason: "access_email_not_allowed" };
  }

  return {
    authorized: true,
    configured: true,
    source,
    email: email || null,
    sub: typeof payload.sub === "string" ? payload.sub : null
  };
}
