import test from "node:test";
import assert from "node:assert/strict";
import { fetchPublicMetadataFallback } from "../src/ai-toolkit.js";

const cases = [
  {
    platform: "dailymotion",
    endpoint: "https://www.dailymotion.com/services/oembed?format=json&url=",
    url: "https://www.dailymotion.com/video/x84sh87",
    thumbnail: "https://s2.dmcdn.net/v/example.jpg"
  },
  {
    platform: "mixcloud",
    endpoint: "https://app.mixcloud.com/oembed/?format=json&url=",
    url: "https://www.mixcloud.com/spartacus/party-time/",
    thumbnail: "https://thumbnailer.mixcloud.com/unsafe/300x300/example"
  },
  {
    platform: "reddit",
    endpoint: "https://www.reddit.com/oembed?format=json&url=",
    url: "https://www.reddit.com/r/videos/comments/abc/example/",
    thumbnail: null
  }
];

for (const item of cases) {
  test(item.platform + " official oEmbed returns metadata without enabling downloads", async () => {
    let requested;
    const fetchImpl = async (url, init) => {
      requested = { url: String(url), init };
      return new Response(JSON.stringify({
        type: "video",
        title: "Public sample title",
        author_name: "Public creator",
        thumbnail_url: item.thumbnail
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    };

    const result = await fetchPublicMetadataFallback(item.url, item.platform, fetchImpl);
    assert.equal(requested.url, item.endpoint + encodeURIComponent(item.url));
    assert.equal(requested.init.headers.Accept, "application/json");
    assert.equal(result.available, true);
    assert.equal(result.source, "oembed");
    assert.equal(result.downloadSupported, false);
    assert.equal(result.metadata.title, "Public sample title");
    assert.equal(result.metadata.author, "Public creator");
    assert.equal(result.metadata.extractor, item.platform);
    assert.equal(result.metadata.thumbnail, item.thumbnail);
    assert.equal(result.metadata.downloadStarted, false);
  });
}
