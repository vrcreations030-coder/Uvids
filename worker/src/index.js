import { createPlan } from "./orchestrator.js";

const AGENTS = [
  ["master-commander", "Master Commander", "Plans and coordinates bounded tasks."],
  ["security-guardian", "Security Guardian", "Independent security and policy veto."],
  ["platform-intelligence", "Platform Intelligence", "Detects platform and declared capabilities."],
  ["api-router", "API Router", "Selects eligible providers using capability and health data."],
  ["media-extraction", "Media Extraction", "Resolves supported public media through approved adapters."],
  ["media-processing", "Media Processing", "Processes and verifies media outputs."],
  ["transcript-ai", "Transcript AI", "Captions, speech-to-text, and translation."],
  ["creator-ai", "Creator AI", "Titles, descriptions, summaries, and hashtags."],
  ["visual-intelligence", "Visual Intelligence", "Thumbnail concepts and visual assets."],
  ["secretary-agent", "Secretary Agent", "Operational reports and recommendations."]
];

const PLATFORMS = [
  { id: "youtube", name: "YouTube", domains: ["youtube.com", "youtu.be"], status: "adapter-not-connected" },
  { id: "instagram", name: "Instagram", domains: ["instagram.com"], status: "adapter-not-connected" },
  { id: "tiktok", name: "TikTok", domains: ["tiktok.com"], status: "adapter-not-connected" },
  { id: "facebook", name: "Facebook", domains: ["facebook.com", "fb.watch"], status: "adapter-not-connected" },
  { id: "vimeo", name: "Vimeo", domains: ["vimeo.com"], status: "adapter-not-connected" },
  { id: "x", name: "X", domains: ["x.com", "twitter.com"], status: "adapter-not-connected" },
  { id: "reddit", name: "Reddit", domains: ["reddit.com"], status: "adapter-not-connected" },
  { id: "twitch", name: "Twitch", domains: ["twitch.tv"], status: "adapter-not-connected" },
  { id: "dailymotion", name: "Dailymotion", domains: ["dailymotion.com"], status: "adapter-not-connected" }
];

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
});

function secureEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isPrivateHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h === "metadata.google.internal") return true;
  if (h.includes(":")) {
    return h === "::" || h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe8") || h.startsWith("fe9") || h.startsWith("fea") || h.startsWith("feb");
  }
  const parts = h.split(".");
  if (parts.length !== 4 || parts.some(p => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return false;
  const [a,b] = parts.map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

function platformFor(host) {
  return PLATFORMS.find(p => p.domains.some(d => host === d || host.endsWith("." + d))) || null;
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = env.APP_ORIGIN;
  const headers = { "Vary": "Origin" };
  if (origin && allowed && origin === allowed) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type, Idempotency-Key";
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
  }
  return headers;
}

function unauthorized() {
  return json({ error: "unauthorized", message: "Valid internal API credentials are required." }, 401);
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, "") || "/";
    const headers = { ...cors, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };

    if (path === "/api/v1/health" && request.method === "GET") {
      return json({ status: "ok", service: "uvids-pro-api", version: "v1", mediaProvidersConnected: 0, agentsOperational: 0 }, 200, headers);
    }

    const protectedPaths = ["/api/v1/agents", "/api/v1/platforms", "/api/v1/media/inspect", "/api/v1/orchestrator/plan"];
    if (protectedPaths.includes(path)) {
      const expected = env.ADMIN_API_TOKEN;
      const supplied = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      if (!expected || !secureEqual(supplied, expected)) return unauthorized();
    }

    if (path === "/api/v1/agents" && request.method === "GET") {
      return json({ agents: AGENTS.map(([id, name, responsibility]) => ({ id, name, responsibility, status: "planned" })), operational: 0 }, 200, headers);
    }

    if (path === "/api/v1/orchestrator/plan" && request.method === "POST") {
      const length = Number(request.headers.get("Content-Length") || 0);
      if (length > 8192) return json({ error: "payload_too_large" }, 413, headers);
      let body;
      try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400, headers); }
      if (!body || typeof body.task !== "string") return json({ error: "invalid_task" }, 400, headers);
      return json(createPlan(body), 200, headers);
    }

    if (path === "/api/v1/platforms" && request.method === "GET") {
      return json({ platforms: PLATFORMS, connectedAdapters: 0 }, 200, headers);
    }

    if (path === "/api/v1/media/inspect" && request.method === "POST") {
      const length = Number(request.headers.get("Content-Length") || 0);
      if (length > 8192) return json({ error: "payload_too_large" }, 413, headers);
      let body;
      try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400, headers); }
      if (!body || typeof body.url !== "string" || body.url.length > 4096) return json({ error: "invalid_url" }, 400, headers);
      let target;
      try { target = new URL(body.url); } catch { return json({ error: "invalid_url" }, 400, headers); }
      if (target.protocol !== "https:" || target.username || target.password || isPrivateHost(target.hostname)) {
        return json({ error: "url_rejected", message: "Only public HTTPS URLs without embedded credentials are accepted." }, 400, headers);
      }
      const platform = platformFor(target.hostname);
      return json({
        acceptedForInspection: true,
        platform: platform ? platform.name : "unrecognized",
        adapterStatus: platform ? platform.status : "unsupported",
        extractionStarted: false,
        message: "URL syntax and host policy checked. No media was fetched; a verified provider adapter is not connected."
      }, 200, headers);
    }

    return json({ error: "not_found" }, 404, headers);
  }
};
