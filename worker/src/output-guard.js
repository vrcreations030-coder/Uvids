export function inspectMediaOutput(headers, maxBytes = 1024 * 1024 * 1024) {
  const contentType = (headers.get("Content-Type") || "application/octet-stream").split(";")[0].trim().toLowerCase();
  if (!(contentType.startsWith("video/") || contentType.startsWith("audio/") || contentType === "application/octet-stream")) {
    return { ok: false, error: "engine_output_type_rejected" };
  }
  const contentLength = Number(headers.get("Content-Length"));
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 ||
      !Number.isSafeInteger(contentLength) || contentLength <= 0 || contentLength > maxBytes) {
    return { ok: false, error: "engine_output_size_rejected" };
  }
  return { ok: true, contentType, contentLength };
}

export function createBoundedMediaStream(body, contentLength, maxBytes) {
  let received = 0;
  const stream = body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > maxBytes || received > contentLength) throw new Error("engine_output_size_rejected");
      controller.enqueue(chunk);
    },
    flush() {
      if (received !== contentLength) throw new Error("engine_output_length_mismatch");
    }
  }));
  return stream;
}
