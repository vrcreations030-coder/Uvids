import test from "node:test";
import assert from "node:assert/strict";
import { inspectMediaOutput, createBoundedMediaStream } from "../src/output-guard.js";

test("accepts a bounded audio/video output with exact content length", () => {
  const result = inspectMediaOutput(new Headers({
    "Content-Type": "video/mp4; codecs=avc1",
    "Content-Length": "1024"
  }), 2048);
  assert.deepEqual(result, { ok: true, contentType: "video/mp4", contentLength: 1024 });
});

test("rejects missing, invalid, zero, and oversized content lengths", () => {
  for (const value of [null, "abc", "0", "2049"]) {
    const headers = new Headers({ "Content-Type": "video/mp4" });
    if (value !== null) headers.set("Content-Length", value);
    assert.equal(inspectMediaOutput(headers, 2048).ok, false);
  }
});

test("rejects non-media content types", () => {
  const result = inspectMediaOutput(new Headers({
    "Content-Type": "text/html",
    "Content-Length": "12"
  }), 2048);
  assert.equal(result.error, "engine_output_type_rejected");
});

test("bounded stream forwards exactly the declared bytes", async () => {
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2]));
      controller.enqueue(new Uint8Array([3, 4]));
      controller.close();
    }
  });
  const response = new Response(createBoundedMediaStream(source, 4, 8));
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3, 4]);
});

test("bounded stream rejects a body larger than declared or allowed", async () => {
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]));
      controller.close();
    }
  });
  const response = new Response(createBoundedMediaStream(source, 2, 2));
  await assert.rejects(() => response.arrayBuffer(), /engine_output_size_rejected/);
});

test("bounded stream rejects truncated output", async () => {
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2]));
      controller.close();
    }
  });
  const response = new Response(createBoundedMediaStream(source, 3, 8));
  await assert.rejects(() => response.arrayBuffer(), /engine_output_length_mismatch/);
});
