import assert from "node:assert/strict";
import { once } from "node:events";
import { join } from "node:path";
import { chromium, expect } from "playwright/test";
import { installOfflineYoutube } from "./offline-youtube.mjs";

const course = "yale-devn-1150-fall-2026";
const video = "N_qno8u4K9I";
const positionKey = "openbound.learning:youtube:v1";
const progressKey = "openbound.learning:v1";
const completed = Array.from({ length: 17 }, (_, n) => `lecture-${n + 1}`);
const noteKeys = [2, 16, 18].map((n) => `openbound.notes:v2:${course}:lecture-${n}`);
const keys = { course, video, positionKey, progressKey, noteKeys };
const lessonPath = `/learn/${course}/lecture-18`;
const libraryPath = (tab) => `/my-learning?tab=${tab}&university=Yale`;
const label = (seconds) => `0:${seconds}부터 이어보기`;

const card = (page) => page.locator(".learning-library-card")
  .filter({ has: page.locator(`a[href^="/courses/${course}"]`) });
const open = async (page, path) => assert.equal(
  (await page.goto(path, { waitUntil: "domcontentloaded" }))?.status(), 200, path,
);

async function seed(page, tab, position) {
  await open(page, libraryPath(tab));
  await page.evaluate(({ course, video, positionKey, progressKey, noteKeys, completed, position }) => {
    const at = "2026-11-18T13:00:00Z";
    localStorage.setItem(progressKey, JSON.stringify({
      [course]: { lessonId: "lecture-18", completedLessonIds: completed, updatedAt: at },
    }));
    localStorage.setItem(positionKey, JSON.stringify({
      [course]: { "lecture-2": { vBc5EMR_ZK4: 51 }, ...(position === undefined ? {} : { "lecture-18": { [video]: position } }) },
    }));
    noteKeys.forEach((key, i) => localStorage.setItem(key, JSON.stringify([{
      id: `e2e-note-${i}`, body: `회귀 테스트 노트 ${i + 1}`, timestampSeconds: i === 2 ? 37 : 51,
      createdAt: at, updatedAt: at,
    }])));
  }, { ...keys, completed, position });
  await page.reload({ waitUntil: "domcontentloaded" });
}

function records(page) {
  return page.evaluate(({ course, video, positionKey, progressKey, noteKeys }) => {
    const progress = JSON.parse(localStorage.getItem(progressKey) || "{}")[course];
    const perVideo = JSON.parse(localStorage.getItem(positionKey) || "{}")[course];
    return {
      completed: progress?.completedLessonIds,
      position: perVideo?.["lecture-18"]?.[video],
      earlierVideo: perVideo?.["lecture-2"],
      notes: noteKeys.map((key) => localStorage.getItem(key)),
    };
  }, keys);
}

function assertRecords(actual, baseline, position, expectedCompleted = completed) {
  assert.deepEqual(actual, { ...baseline, completed: expectedCompleted, position });
}

async function player(page, seconds) {
  const selector = `iframe[src*="youtube-nocookie.com/embed/${video}?"]`;
  const iframe = page.locator(selector);
  await expect(iframe).toBeVisible();
  assert.notEqual(new URL(await iframe.getAttribute("src")).searchParams.get("autoplay"), "1");
  const frame = page.frameLocator(selector);
  const state = frame.getByTestId("offline-youtube-state");
  const start = frame.getByTestId("offline-youtube-play-start");
  const play = frame.getByRole("button", { name: "Play", exact: true });
  await expect(play).toBeEnabled();
  await expect(state).toHaveText(seconds > 0 ? "cued" : "unstarted");
  await expect(frame.getByTestId("offline-youtube-seconds")).toHaveText(String(seconds));
  await expect(start).toHaveText("");
  return {
    async play() {
      await play.click();
      await expect(state).toHaveText("playing");
      await expect(start).toHaveText(String(seconds));
    },
    async pauseAfter(action) {
      await frame.getByRole("button", { name: action, exact: true }).click();
      await frame.getByRole("button", { name: "Pause", exact: true }).click();
      await expect(state).toHaveText("paused");
    },
  };
}

async function stalePosition(context) {
  const library = await context.newPage();
  await seed(library, "in-progress", 37);
  await expect(card(library).getByRole("link", { name: label(37) })).toBeVisible();
  const before = await records(library);
  assert.equal(before.notes.filter(Boolean).length, 3);
  assertRecords(before, before, 37);

  // Real storage events and a native close; the only fault injected is a
  // quota error for the old tab's pending 38 s, until its trusted pagehide.
  await library.evaluate(({ course, video, positionKey }) => {
    window.continuityEvidence = { positions: [], closingPosition: null };
    window.continuityChannel = new BroadcastChannel("continuity-close-check");
    window.continuityChannel.onmessage = ({ data }) => { window.continuityEvidence.closingPosition = data; };
    window.addEventListener("storage", (event) => {
      if (event.isTrusted && event.key === positionKey) {
        window.continuityEvidence.positions.push(JSON.parse(event.newValue)[course]["lecture-18"][video]);
      }
    });
  }, keys);
  const stale = await context.newPage();
  await open(stale, lessonPath);
  const stalePlayer = await player(stale, 37);
  await stale.evaluate(({ course, video, positionKey }) => {
    const set = Storage.prototype.setItem;
    window.continuityFault = { blocked: 0, released: false };
    Storage.prototype.setItem = function (key, value) {
      if (!window.continuityFault.released && key === positionKey &&
          JSON.parse(value)[course]?.["lecture-18"]?.[video] === 38) {
        window.continuityFault.blocked++;
        throw new DOMException("Fixture blocks the stale checkpoint only", "QuotaExceededError");
      }
      return set.call(this, key, value);
    };
    window.addEventListener("pagehide", (event) => {
      if (!event.isTrusted) return;
      window.continuityFault.released = true;
      const witness = new BroadcastChannel("continuity-close-check");
      witness.postMessage(JSON.parse(localStorage.getItem(positionKey))[course]["lecture-18"][video]);
      witness.close();
    }, { capture: true });
  }, keys);
  await stalePlayer.play();
  await stalePlayer.pauseAfter("Move to 38 seconds");
  await stale.waitForFunction(() => window.continuityFault.blocked > 0);
  assertRecords(await records(library), before, 37);

  const writer = await context.newPage();
  await open(writer, lessonPath);
  const writerPlayer = await player(writer, 37);
  await writerPlayer.play();
  await writerPlayer.pauseAfter("Move to 43 seconds");
  await expect(card(library).getByRole("link", { name: label(43) })).toBeVisible();
  const closed = once(stale, "close");
  await stale.close({ runBeforeUnload: true });
  await closed;
  await library.waitForFunction(() => window.continuityEvidence?.closingPosition === 43);
  assert.equal((await records(library)).position, 43, "Closing the stale tab overwrote the durable 43 s checkpoint");
  assert.deepEqual(await library.evaluate(() => window.continuityEvidence.positions), [43]);
  await expect(card(library).getByRole("link", { name: label(43) })).toBeVisible();

  const resume = card(library).getByRole("link", { name: label(43) });
  await resume.focus();
  await expect(resume).toBeFocused();
  await resume.press("Enter");
  await expect(library).toHaveURL(new RegExp(lessonPath));
  const resumed = await player(library, 43);
  await resumed.play();
  await resumed.pauseAfter("Rewind 10 seconds");
  await expect.poll(async () => (await records(library)).position).toBe(33);
  await open(writer, libraryPath("in-progress"));
  await expect(card(writer).getByRole("link", { name: label(33) })).toBeVisible();
  assertRecords(await records(writer), before, 33);
}

async function completion(context) {
  const library = await context.newPage();
  await seed(library, "completed");
  const notice = library.getByRole("region", { name: "새 회차가 추가된 과정" });
  await expect(notice.getByRole("heading", { name: /18강 추가/ })).toBeVisible();
  const originalDocument = await library.evaluate(() => performance.timeOrigin);
  const baseline = await records(library);
  const room = await context.newPage();
  await open(room, lessonPath);
  await player(room, 0);
  await room.getByRole("button", { name: "학습 완료", exact: true }).click();
  await expect(card(library).getByText("현재 공개분 18개 완료")).toBeVisible();
  await expect(notice).toHaveCount(0);
  assertRecords(await records(library), baseline, undefined, [...completed, "lecture-18"]);
  await room.getByRole("button", { name: "완료 표시 취소", exact: true }).click();
  await expect(notice.getByRole("heading", { name: /18강 추가/ })).toBeVisible();
  assert.equal(await library.evaluate(() => performance.timeOrigin), originalDocument);
  await notice.getByRole("link", { name: "진행 중에서 보기" }).click();
  await expect(card(library).getByRole("link", { name: /18강 열기/ })).toBeVisible();
  assertRecords(await records(library), baseline, undefined);
}

export async function runLearningContinuity(origin, artifacts) {
  const browser = await chromium.launch({
    channel: process.env.OPENBOUND_E2E_BROWSER === "chromium" ? undefined : "chrome",
  });
  try {
    for (const [name, scenario] of [["stale-position-and-rewind", stalePosition], ["completion-and-undo", completion]]) {
      const context = await browser.newContext({
        baseURL: origin, viewport: { width: 1440, height: 900 }, locale: "ko-KR",
        reducedMotion: "reduce", serviceWorkers: "block",
      });
      const errors = [];
      context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));
      try {
        const traffic = await installOfflineYoutube(context, origin, video);
        await scenario(context);
        assert.ok(traffic.apiServed > 0 && traffic.embedsServed > 0, "Provider fixture was not exercised");
        assert.deepEqual(errors, [], "Uncaught application errors");
        console.log(`PASS ${name} (actual browser, offline media fixture; ${traffic.remoteBlocked} remote requests blocked)`);
      } catch (error) {
        await Promise.allSettled(context.pages().map((page, index) => page.screenshot({
          path: join(artifacts, `${name}-${index + 1}.png`), animations: "disabled", timeout: 3000,
        })));
        throw error;
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}
