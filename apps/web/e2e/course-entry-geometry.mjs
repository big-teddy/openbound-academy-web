// OPENBOUND_OUTLINE_ORIGIN=http://127.0.0.1:<review port> node e2e/course-entry-geometry.mjs
// Run only against the local catalog with OPENBOUND_LOCAL_OUTLINE_REVIEW=1.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const url = new URL(process.env.OPENBOUND_OUTLINE_ORIGIN ?? "http://127.0.0.1:3000");
assert.ok(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  && !url.username && !url.password, "Requires a credential-free loopback review server");

const browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
try {
  for (const theme of ["dark", "light"]) {
    const context = await browser.newContext({
      locale: "ko-KR", colorScheme: theme, reducedMotion: "reduce", serviceWorkers: "block",
      viewport: { width: 1440, height: 878 },
    });
    await context.route("**/*", (route) => {
      const request = route.request();
      if (new URL(request.url()).origin !== url.origin || request.method() !== "GET") {
        return route.abort();
      }
      return route.continue();
    });
    await context.addInitScript(({ origin, theme }) => {
      if (location.origin !== origin) return;
      localStorage.setItem("openbound.theme:v2", theme);
      const course = "mit-8-01sc";
      localStorage.setItem("openbound.learning:v1", JSON.stringify({
        [course]: { lessonId: "week-2", completedLessonIds: ["week-1"], updatedAt: "2026-12-05T07:00:00.000Z" },
      }));
      localStorage.setItem("openbound.learning:youtube:v1", JSON.stringify({
        [course]: { "week-2": { yLb_a1EE888: 43 } },
      }));
    }, { origin: url.origin, theme });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.name));
    await page.goto(url.origin + "/courses/mit-8-01sc", { waitUntil: "domcontentloaded" });
    const group = page.locator(".detail-actions");
    const action = group.getByRole("link", { name: /2주차 소개 · 0:43부터/ });
    const save = group.getByRole("button", { name: /저장/ });
    await action.waitFor();
    await save.waitFor();
    await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
    await page.evaluate(() => document.fonts.ready);

    // 343px is the usable page width in a 360px window with a 17px scrollbar.
    for (const width of [1440, 1024, 440, 390, 375, 360, 343, 320]) {
      await page.setViewportSize({ width, height: 878 });
      await action.focus();
      await page.keyboard.press("Tab");
      assert.equal(await save.evaluate((e) => e === document.activeElement), true);
      await page.keyboard.press("Shift+Tab");
      assert.equal(await action.evaluate((e) => e === document.activeElement), true);
      const controls = await group.locator("a,button").evaluateAll((items) => items
        .filter((e) => e.offsetWidth > 0)
        .map((e) => {
          const { x, y, right, height } = e.getBoundingClientRect();
          return { x, y, right, height, overflow: e.scrollWidth - e.clientWidth };
        }));
      const hint = JSON.stringify({ theme, width, controls });
      assert.equal(controls.length, 2, hint);
      for (const item of controls) {
        assert.ok(item.height >= 52 && item.overflow <= 1 && item.x >= 0 && item.right <= width, hint);
      }
      const [primary, secondary] = controls;
      const oneRow = Math.abs(primary.y - secondary.y) <= 1;
      if (width >= 343) assert.ok(oneRow, hint);
      const gap = oneRow ? secondary.x - primary.right : secondary.y - primary.y - primary.height;
      assert.ok(gap >= 7.9, hint);
    }
    // Back must restore the initiating action, not a syllabus row for the same URL.
    await page.setViewportSize({ width: 390, height: 878 });
    await action.press("Enter");
    await page.waitForURL("**/learn/mit-8-01sc/week-2*");
    await page.locator(".embedded-lesson").waitFor();
    await page.goBack();
    await action.waitFor();
    await page.waitForFunction(() => document.activeElement?.matches(".detail-actions a.primary-action"),
      undefined, { timeout: 5000 });
    assert.equal(await action.evaluate((e) => e === document.activeElement), true);
    assert.deepEqual(errors, []);
    await context.close();
  }
} finally {
  await browser.close();
}
