// Credential-free dev catalog with the local starter pilot. No live player,
// provider credentials, auth sessions or backend writes are needed.
import assert from "node:assert/strict";
import { chromium, expect } from "playwright/test";
import { installOfflineYoutube } from "./offline-youtube.mjs";

const origin = new URL(process.env.OPENBOUND_INTERFACE_ORIGIN);
assert.ok(origin.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname)
  && !origin.username && !origin.password && origin.href === origin.origin + "/");
const browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
try {
  const context = await browser.newContext({ baseURL: origin.origin, locale: "ko-KR", reducedMotion: "reduce",
    viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const media = ["xAcTmDO6NTI", "UdEX0E9lIQM"];
  const served = await installOfflineYoutube(context, origin.origin, media);
  await context.route(url => url.origin === origin.origin && url.pathname.startsWith("/api/"), route =>
    ["GET", "HEAD"].includes(route.request().method()) ? route.continue() : route.abort());
  await page.goto("/undergraduate");
  const topic = page.locator(".catalog-primary-filters select").first();
  const difficulty = page.locator(".catalog-primary-filters select").nth(1);
  await topic.selectOption("심리학");
  await page.waitForURL(url => url.searchParams.get("subject") === "심리학");
  await difficulty.selectOption("introductory");
  await page.waitForURL(url => url.searchParams.get("level") === "introductory");
  await page.getByRole("button", { name: "전편만", exact: true }).press("Enter");
  await page.getByRole("button", { name: "전편만 해제" }).press("Enter");
  const link = page.locator(".catalog-result-card a");
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAttribute("href", /yale-psyc-110/);
  await expect(page.locator(".catalog-full-coverage")).toBeFocused();
  await link.press("Enter");
  await page.waitForURL("**/courses/yale-psyc-110**");
  await page.goBack();
  await expect(link).toBeFocused();
  await expect(topic).toHaveValue("심리학");
  await expect(difficulty).toHaveValue("introductory");
  await page.goto("/undergraduate?subject=심리학#course-results-retired");
  await expect(page.locator("main h1")).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "현재 결과에 없어" })).toBeVisible();
  console.log("PASS filter relaxation, original link and missing result recovery");

  const keys = { id: "mit-6-100l", notes: "openbound.notes:v2:mit-6-100l:lecture-1",
    progress: "openbound.learning:v1", positions: "openbound.learning:youtube:v1" };
  await page.evaluate(({ keys: { id, notes, progress, positions }, media }) => {
    const at = "2026-12-10T08:00:00Z";
    localStorage.setItem(progress, JSON.stringify({
      [id]: { lessonId: "lecture-2", completedLessonIds: ["lecture-1"], updatedAt: at },
    }));
    localStorage.setItem(positions, JSON.stringify({
      [id]: { "lecture-1": { [media[0]]: 37 }, "lecture-2": { [media[1]]: 43 } },
    }));
    localStorage.setItem(notes, JSON.stringify([{ id: "review", body: "반복문과 표현식 복습",
      timestampSeconds: 37, createdAt: at, updatedAt: at }]));
  }, { keys, media });
  const read = () => page.evaluate(({ id, notes, progress, positions }) => {
    const { lessonId, completedLessonIds } = JSON.parse(localStorage.getItem(progress))[id];
    return { lessonId, completedLessonIds, notes: localStorage.getItem(notes),
      timelines: JSON.parse(localStorage.getItem(positions))[id] };
  }, keys);
  const checkCue = async (index, seconds) => {
    const frame = page.frameLocator('iframe[src*="' + media[index] + '"]');
    await expect(frame.getByTestId("offline-youtube-state")).toHaveText("cued");
    await expect(frame.getByTestId("offline-youtube-seconds")).toHaveText(String(seconds));
    await expect(frame.getByTestId("offline-youtube-play-start")).toHaveText("");
  };
  const before = await read();
  await page.goto("/my-learning");
  await page.locator(".learning-note-review summary").press("Enter");
  await page.getByPlaceholder("노트에 적은 단어나 문장").fill("반복문");
  const result = page.locator(".course-note-result").filter({ hasText: "반복문과 표현식" });
  await result.press("Enter");
  await checkCue(0, 37);
  await page.goBack();
  await expect(result).toBeFocused();
  await expect(page.locator("main")).toContainText("필수 회차 1 / 26 완료");
  assert.deepEqual(await read(), before);
  await page.getByRole("link", { name: "0:43부터 이어보기" }).press("Enter");
  await checkCue(1, 43);
  assert.deepEqual(await read(), before);
  assert.ok(served.apiServed && served.embedsServed >= 2);
  assert.deepEqual(errors, []);
  console.log("PASS review 0:37 → notes → resume 0:43, no autoplay or record changes (offline)");
} finally {
  await browser.close();
}
