import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runYoutubeUploadCandidateDryRun } from "./youtube-upload-candidates.mjs";

const { collections } = JSON.parse(await readFile(
  new URL("../../gate-0/p0-collection-readiness/fixture.v0.json", import.meta.url), "utf8",
));
const course = collections.find((entry) => entry.collectionId === "mit-14-12-2025f");
const channelId = "UCEBb1b_L6zDS3xTUrIALZOw";
const uploadsId = "UUEBb1b_L6zDS3xTUrIALZOw";
const second = { ...course, collectionId: "mit-3-071-test-course", providerPlaylistId: "PLMFCFeCMp5Zc" };
const a = "QaMitNew001", b = "QaMitNew002";
const background = "QaMitOld001";
const first = "2026-11-18T01:00:00.000Z";
const secondDay = "2026-11-19T01:00:00.000Z";
const third = "2026-11-20T01:00:00.000Z";
const published = "2026-11-17T01:00:00.000Z";

// MIT's channel and course IDs are real; all responses and video IDs here are synthetic.
function provider({
  uploadPages = [[a]], courseRows = {},
  failing = [], wrongOwner = null, omitted = null,
  wrongPlaylistId = null, hidden = null, itemIds = {}, itemAddedAt = published, videoPublishedAt = published,
} = {}) {
  const calls = [];
  const payload = (json, status = 200) => new Response(JSON.stringify(json), { status });
  const listRows = (playlist) => courseRows[playlist] ?? [background];
  async function fetchImpl(url, init) {
    const parsed = new URL(url);
    assert.equal(parsed.origin, "https://www.googleapis.com");
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    const endpoint = parsed.pathname.split("/").at(-1);
    const playlist = parsed.searchParams.get("playlistId") ?? parsed.searchParams.get("id");
    const token = parsed.searchParams.get("pageToken");
    const page = token ? Number(token) : 0;
    const key = `${endpoint}:${playlist ?? ""}:${page}`;
    calls.push(key);
    if (failing.includes(key)) return payload({ error: "provider body not for logs" }, 503);
    if (endpoint === "channels") {
      assert.equal(playlist, channelId);
      return payload({ items: [{ id: channelId, contentDetails: { relatedPlaylists: { uploads: uploadsId } } }] });
    }
    if (endpoint === "playlists") {
      assert.notEqual(playlist, uploadsId); // Uploads must never take the course path.
      return payload({ items: [{
        id: wrongPlaylistId === playlist ? "not-the-requested-course" : playlist,
        snippet: { channelId, title: "Synthetic MIT course" },
        contentDetails: { itemCount: listRows(playlist).length },
        status: { privacyStatus: hidden === playlist ? "unlisted" : "public" },
      }] });
    }
    if (endpoint === "playlistItems") {
      const fromUploads = playlist === uploadsId;
      const ids = fromUploads ? uploadPages[page] : listRows(playlist);
      return payload({
        items: ids.map((id, i) => ({
          // Reordering a playlist doesn't replace its items. Duplicate entries have distinct IDs.
          id: fromUploads ? `${playlist}:${page}:${i}` : itemIds[id] ?? `${playlist}:${id}:${ids.slice(0, i).filter((prev) => prev === id).length}`,
          snippet: { playlistId: playlist, position: i, publishedAt: itemAddedAt,
            videoOwnerChannelId: id === wrongOwner ? "UCAnotherSource000000000" : channelId },
          contentDetails: { videoId: id },
          status: { privacyStatus: "public" },
        })),
        pageInfo: { totalResults: fromUploads ? uploadPages.flat().length : ids.length },
        ...(fromUploads && page + 1 < uploadPages.length ? { nextPageToken: String(page + 1) } : {}),
      });
    }
    if (endpoint === "videos") {
      return payload({ items: playlist.split(",").filter((id) => id !== omitted).map((id) => ({
        id,
        snippet: { title: "Synthetic lecture", publishedAt: videoPublishedAt, channelId: id === wrongOwner ? "UCAnotherSource000000000" : channelId },
        status: { privacyStatus: "public", uploadStatus: "processed", embeddable: true },
      })) });
    }
    assert.fail("unexpected provider endpoint");
  }
  return { fetchImpl, calls };
}

const run = (source, overrides = {}) => runYoutubeUploadCandidateDryRun({
  channelId, officialCollections: [course], apiKey: "test-only-key-do-not-output",
  fetchImpl: source.fetchImpl, observedAt: first, ...overrides,
});
const rows = (...ids) => ({ [course.providerPlaylistId]: ids });
export { course, channelId, uploadsId, second, a, b, background, first, secondDay, third, published, provider, run, rows };
