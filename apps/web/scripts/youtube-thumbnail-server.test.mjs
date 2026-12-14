import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { courses } from "../src/data/catalog.ts";
import * as normalization from "../src/data/youtube-thumbnail-refresh.ts";

const source = readFileSync(new URL("../src/data/youtube-thumbnail-server.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const target = normalization.getYoutubeThumbnailTarget(courses[0]);
const originalTime = Date.parse("2026-10-31T10:00:00Z");
function harness({ apiKey = "test-api-key-not-real", apiStatus = 200, wrongOwner = false, apiThrows = false, oembedStatus = 200 } = {}) {
  let now = originalTime;
  const calls = [], entries = new Map();
  let cacheOptions;
  const exports = {};
  vm.runInNewContext(compiled, {
    exports, URL, AbortSignal,
    Date: class extends Date { static now() { return now; } },
    process: { env: { YOUTUBE_API_KEY: apiKey } },
    fetch: async (endpoint, options) => {
      const url = new URL(endpoint);
      calls.push({ url, options });
      const api = url.hostname === "www.googleapis.com";
      if (api && apiThrows) throw new Error("timeout");
      const body = api ? { items: [{ id: target.videoId, snippet: {
        channelId: wrongOwner ? "wrong-owner" : target.channelId,
        thumbnails: { maxres: { url: `https://i.ytimg.com/vi/${target.videoId}/maxresdefault.jpg`, width: 1280, height: 720 } },
      } }] } : { type: "video", provider_name: "YouTube", author_url: target.authorUrl,
        thumbnail_url: courses[0].thumbnail.url, thumbnail_width: 480, thumbnail_height: 360 };
      return { ok: (api ? apiStatus : oembedStatus) === 200, text: async () => JSON.stringify(body) };
    },
    require: name => {
      if (name === "server-only") return {};
      if (name === "./youtube-thumbnail-refresh") return normalization;
      if (name === "next/cache") return { unstable_cache: (loader, _key, options) => {
        cacheOptions = options;
        return async (...args) => {
          const key = JSON.stringify(args);
          if (!entries.has(key)) entries.set(key, await loader(...args));
          return entries.get(key);
        };
      } };
      throw new Error(`Unexpected dependency ${name}`);
    },
  });
  return { calls, exports, get cacheOptions() { return cacheOptions; }, setNow: value => { now = value; } };
}

test("server chooses a returned high-resolution original and never puts its API key in URLs or catalog data", async () => {
  const h = harness();
  const result = await h.exports.readPublishedYoutubeThumbnail(target);
  assert.match(result.url, /maxresdefault\.jpg$/);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url.hostname, "www.googleapis.com");
  assert.equal(h.calls[0].url.searchParams.get("id"), target.videoId);
  assert.equal(h.calls[0].options.headers["X-Goog-Api-Key"], "test-api-key-not-real");
  assert.doesNotMatch(h.calls[0].url.toString() + JSON.stringify(result), /test-api-key-not-real/);
  assert.equal(h.calls[0].options.redirect, "error");
  assert.equal(h.cacheOptions.revalidate, 3600);
  h.setNow(originalTime + 86400000);
  assert.equal(await h.exports.readPublishedYoutubeThumbnail(target), result);
  assert.equal(Date.parse(result.fetchedAt), originalTime);
  assert.equal(h.calls.length, 1);
});

test("public oEmbed recovers missing credentials, quota errors and network errors without changing source identity", async () => {
  for (const options of [{ apiKey: "" }, { apiStatus: 403 }, { apiThrows: true }]) {
    const h = harness(options);
    const result = await h.exports.readPublishedYoutubeThumbnail(target);
    assert.equal(result.url, courses[0].thumbnail.url);
    const last = h.calls.at(-1);
    assert.equal(last.url.origin, "https://www.youtube.com");
    assert.equal(last.url.pathname, "/oembed");
    assert.equal(last.options.headers["X-Goog-Api-Key"], undefined);
  }
});

test("an explicit owner mismatch does not fall through to a more permissive provider path", async () => {
  const h = harness({ wrongOwner: true });
  assert.equal(await h.exports.readPublishedYoutubeThumbnail(target), null);
  assert.equal(h.calls.length, 1);
  const unavailable = harness({ apiKey: "", oembedStatus: 404 });
  assert.equal(await unavailable.exports.readPublishedYoutubeThumbnail(target), null);
});
