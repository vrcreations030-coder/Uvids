const OEMBED_ENDPOINTS = {
  youtube: "https://www.youtube.com/oembed?format=json&url=",
  vimeo: "https://vimeo.com/api/oembed.json?url=",
  soundcloud: "https://soundcloud.com/oembed?format=json&url="
};

const DIRECT_MEDIA_EXTENSIONS = new Set([".mp4", ".webm", ".m4v", ".mp3", ".m4a", ".wav", ".ogg"]);

function pad2(n) {
  return String(Math.floor(n)).padStart(2, "0");
}

function pad3(n) {
  return String(Math.floor(n)).padStart(3, "0");
}

export function formatTimestampSrt(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)},${pad3(ms === 1000 ? 999 : ms)}`;
}

export function formatTimestampVtt(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}.${pad3(ms === 1000 ? 999 : ms)}`;
}

export function segmentsToSrt(segments) {
  if (!Array.isArray(segments) || !segments.length) return "";
  return segments
    .map((seg, idx) => {
      const start = formatTimestampSrt(seg.start ?? 0);
      const end = formatTimestampSrt(seg.end ?? (Number(seg.start || 0) + 3));
      const text = String(seg.text || "").trim();
      return `${idx + 1}\n${start} --> ${end}\n${text}`;
    })
    .join("\n\n") + "\n";
}

export function segmentsToVtt(segments) {
  if (!Array.isArray(segments) || !segments.length) return "WEBVTT\n\n";
  const body = segments
    .map((seg) => {
      const start = formatTimestampVtt(seg.start ?? 0);
      const end = formatTimestampVtt(seg.end ?? (Number(seg.start || 0) + 3));
      const text = String(seg.text || "").trim();
      return `${start} --> ${end}\n${text}`;
    })
    .join("\n\n");
  return `WEBVTT\n\n${body}\n`;
}

export async function fetchPublicMetadataFallback(targetUrl, platformId, fetchImpl = fetch) {
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return { available: false, reason: "invalid_url" };
  }
  const pathLower = parsed.pathname.toLowerCase();
  const ext = [...DIRECT_MEDIA_EXTENSIONS].find((e) => pathLower.endsWith(e));
  if (ext) {
    try {
      const head = await fetchImpl(targetUrl, {
        method: "HEAD",
        redirect: "manual",
        signal: AbortSignal.timeout(5000)
      });
      if (head.ok) {
        const contentType = (head.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
        const contentLength = Number(head.headers.get("Content-Length") || 0) || null;
        if (contentType.startsWith("video/") || contentType.startsWith("audio/")) {
          const fileName = parsed.pathname.split("/").pop() || ("media" + ext);
          return {
            available: true,
            source: "direct-head",
            downloadSupported: true,
            metadata: {
              title: fileName,
              extractor: "DirectMedia",
              author: parsed.hostname,
              thumbnail: null,
              durationSeconds: null,
              formats: [
                {
                  formatId: "direct",
                  ext: ext.slice(1),
                  height: null,
                  filesize: contentLength,
                  mimeType: contentType,
                  label: contentType.startsWith("audio/") ? "Audio · Direct" : "Original quality"
                }
              ],
              downloadStarted: false
            }
          };
        }
      }
    } catch {
      return { available: false, reason: "direct_head_failed" };
    }
  }

  const endpointBase = OEMBED_ENDPOINTS[platformId];
  if (!endpointBase) {
    return { available: false, reason: "metadata_provider_not_connected" };
  }

  try {
    const response = await fetchImpl(endpointBase + encodeURIComponent(targetUrl), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) {
      return { available: false, reason: "oembed_http_" + response.status };
    }
    const text = await response.text();
    if (text.length > 262144) {
      return { available: false, reason: "oembed_response_too_large" };
    }
    const data = JSON.parse(text);
    const title = typeof data.title === "string" ? data.title.slice(0, 500) : null;
    const author = typeof data.author_name === "string" ? data.author_name.slice(0, 160) : null;
    const thumbnail = typeof data.thumbnail_url === "string" && data.thumbnail_url.startsWith("https://")
      ? data.thumbnail_url.slice(0, 1024)
      : null;
    if (!title) {
      return { available: false, reason: "oembed_empty_metadata" };
    }
    return {
      available: true,
      source: "oembed",
      downloadSupported: false,
      metadata: {
        title,
        extractor: platformId,
        author,
        thumbnail,
        durationSeconds: Number.isFinite(Number(data.duration)) ? Number(data.duration) : null,
        formats: [],
        downloadStarted: false
      }
    };
  } catch {
    return { available: false, reason: "oembed_unreachable" };
  }
}

function buildMetadataHashtags(metadata, platformId) {
  const tags = new Set();
  if (platformId) tags.add("#" + platformId.replace(/[^a-z0-9]/gi, ""));
  const rawTitle = String(metadata?.title || "");
  const words = rawTitle
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !["this", "that", "with", "from", "have", "your", "about", "what", "when", "where", "which"].includes(w));
  for (const w of words.slice(0, 6)) {
    tags.add("#" + w);
  }
  tags.add("#creator");
  tags.add("#media");
  return [...tags].slice(0, 10);
}

export async function runCreatorPack(env, { url, platformId, metadata, transcriptText = "" }, fetchImpl = fetch) {
  const aiBase = typeof env?.AI_API_BASE === "string" ? env.AI_API_BASE.replace(/\/$/, "") : "";
  const aiKey = typeof env?.AI_API_KEY === "string" ? env.AI_API_KEY : "";
  const model = typeof env?.AI_MODEL === "string" && env.AI_MODEL ? env.AI_MODEL : "gpt-4o-mini";

  if (aiBase && aiKey) {
    try {
      const prompt = [
        "Summarize this public media item concisely in 3 bullet points and suggest 8 relevant hashtags.",
        `Platform: ${platformId || "unknown"}`,
        `Title: ${metadata?.title || "Untitled"}`,
        `Author: ${metadata?.author || "Unknown"}`,
        transcriptText ? `Transcript excerpt: ${transcriptText.slice(0, 3000)}` : `URL: ${url}`,
        'Respond strictly as JSON: {"summary":"...","bullets":["..."],"hashtags":["#tag1"]}'
      ].join("\n");
      const resp = await fetchImpl(`${aiBase}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${aiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: prompt }],
          temperature: 0.3,
          max_tokens: 400
        }),
        signal: AbortSignal.timeout(15000)
      });
      if (resp.ok) {
        const json = await resp.json();
        const content = json?.choices?.[0]?.message?.content || "";
        const match = content.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]);
          if (typeof parsed.summary === "string" && Array.isArray(parsed.hashtags)) {
            return {
              available: true,
              provider: "ai-api",
              summary: parsed.summary.slice(0, 1200),
              bullets: Array.isArray(parsed.bullets) ? parsed.bullets.slice(0, 6).map((b) => String(b).slice(0, 240)) : [],
              hashtags: parsed.hashtags.slice(0, 12).map((h) => (String(h).startsWith("#") ? String(h) : "#" + String(h)))
            };
          }
        }
      }
    } catch {
      // Fall through to honest deterministic metadata fallback below.
    }
  }

  if (metadata && (metadata.title || metadata.author)) {
    const bullets = [];
    if (metadata.title) bullets.push(`Title: ${metadata.title}`);
    if (metadata.author) bullets.push(`Creator / Channel: ${metadata.author}`);
    if (platformId) bullets.push(`Source platform: ${platformId}`);
    if (Number.isFinite(Number(metadata.durationSeconds))) {
      bullets.push(`Duration: ${Math.round(Number(metadata.durationSeconds))} seconds`);
    }
    return {
      available: true,
      provider: "metadata-fallback",
      summary: `Metadata-derived summary for "${metadata.title || url}" (no AI model was called). Connect AI_API_BASE and AI_API_KEY for AI summarization.`,
      bullets,
      hashtags: buildMetadataHashtags(metadata, platformId)
    };
  }

  return {
    available: false,
    provider: "none",
    reason: "ai_provider_not_configured",
    message: "No AI provider or media metadata is available to generate a summary and hashtags yet.",
    summary: null,
    bullets: [],
    hashtags: []
  };
}

export async function runTranscription(env, { audioBytes = null, audioMime = "audio/mpeg" }, fetchImpl = fetch) {
  const aiBase = typeof env?.AI_API_BASE === "string" ? env.AI_API_BASE.replace(/\/$/, "") : "";
  const aiKey = typeof env?.AI_API_KEY === "string" ? env.AI_API_KEY : "";

  if (!aiBase || !aiKey) {
    return {
      available: false,
      provider: "none",
      reason: "transcription_provider_not_configured",
      message: "Speech-to-text requires an AI transcription provider (AI_API_BASE + AI_API_KEY) and extracted audio.",
      text: "",
      segments: [],
      srt: "",
      vtt: ""
    };
  }

  if (!audioBytes || !audioBytes.byteLength) {
    return {
      available: false,
      provider: "ai-api",
      reason: "audio_source_unavailable",
      message: "Audio could not be extracted for transcription from this source.",
      text: "",
      segments: [],
      srt: "",
      vtt: ""
    };
  }

  try {
    const form = new FormData();
    form.append("file", new Blob([audioBytes], { type: audioMime }), "audio.mp3");
    form.append("model", env.AI_WHISPER_MODEL || "whisper-1");
    form.append("response_format", "verbose_json");
    const resp = await fetchImpl(`${aiBase}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${aiKey}` },
      body: form,
      signal: AbortSignal.timeout(45000)
    });
    if (!resp.ok) {
      return {
        available: false,
        provider: "ai-api",
        reason: "transcription_http_" + resp.status,
        message: "Transcription provider returned an error.",
        text: "",
        segments: [],
        srt: "",
        vtt: ""
      };
    }
    const data = await resp.json();
    const text = typeof data.text === "string" ? data.text.trim() : "";
    const rawSegments = Array.isArray(data.segments) && data.segments.length
      ? data.segments
      : (text ? [{ start: 0, end: 5, text }] : []);
    const segments = rawSegments.map((s) => ({
      start: Number(s.start) || 0,
      end: Number(s.end) || (Number(s.start) || 0) + 3,
      text: String(s.text || "").trim()
    })).filter((s) => s.text);
    return {
      available: Boolean(text),
      provider: "ai-api",
      reason: text ? null : "empty_transcript",
      text,
      segments,
      srt: segmentsToSrt(segments),
      vtt: segmentsToVtt(segments)
    };
  } catch {
    return {
      available: false,
      provider: "ai-api",
      reason: "transcription_unreachable",
      message: "Transcription provider could not be reached.",
      text: "",
      segments: [],
      srt: "",
      vtt: ""
    };
  }
}
