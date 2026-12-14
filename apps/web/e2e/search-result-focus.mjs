import assert from "node:assert/strict";
import { chromium } from "playwright";

// Use a credential-free Openbound local catalog pilot.
const origin = new URL(process.env.OPENBOUND_INTERFACE_ORIGIN ?? "http://127.0.0.1:44381");
assert.ok(origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)
  && !origin.username && !origin.password, "Use a credential-free loopback fixture server");
const browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
const cases = [];
try {
  for (const [width, theme] of [[1440, "dark"], [390, "light"]]) {
    const context = await browser.newContext({
      viewport: { width, height: 820 }, locale: "ko-KR", colorScheme: theme, reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) => {
      const request = route.request();
      return new URL(request.url()).origin === origin.origin && ["GET", "HEAD"].includes(request.method())
        ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const queryField = page.getByRole("searchbox", { name: "Openbound 통합 검색", exact: true });
    const disclosure = page.locator("button[aria-controls='catalog-filter-panel']");
    const clearQuery = page.getByRole("button", { name: "검색어 지우고 결과 새로 보기", exact: true });
    const clearAll = page.getByRole("button", { name: "필터 모두 지우기", exact: true });
    const universityChip = page.getByRole("button", { name: /MIT.*필터 제거/ });
    const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const open = async () => {
      await page.goto(new URL("/search?q=python&university=MIT", origin).href, { waitUntil: "domcontentloaded" });
      await queryField.waitFor();
      await queryField.evaluate(element => new Promise((resolve, reject) => {
        const start = performance.now();
        function check() {
          if (Object.keys(element).some(key => key.startsWith("__reactFiber$"))) resolve();
          else if (performance.now() - start > 7000) reject(Error("Search field did not hydrate"));
          else requestAnimationFrame(check);
        }
        check();
      }));
      assert.equal(await queryField.inputValue(), "python");
      await universityChip.waitFor();
      assert.equal(await page.locator("nextjs-portal [data-nextjs-dialog]:visible").count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    };
    const checkFocus = async (target) => {
      await settled();
      const evidence = await target.evaluate(element => ({
        matches: element === document.activeElement,
        actual: document.activeElement?.tagName + "." + (document.activeElement?.className ?? ""),
      }));
      assert.ok(evidence.matches, "Focus after settled navigation: " + evidence.actual);
    };
    const check = async (name, fn) => {
      try {
        await fn();
        console.log("PASS", width, theme, name);
      } catch (error) {
        cases.push(error);
        console.error("FAIL", width, theme, name, error.message);
      }
    };
    try {
      await check("clear committed query and go back", async () => {
        await open();
        await clearQuery.press("Enter");
        await page.waitForURL(url => url.pathname === "/search" && !url.searchParams.has("q") && url.searchParams.get("university") === "MIT");
        await clearQuery.waitFor({ state: "detached" });
        await checkFocus(queryField);
        assert.equal(await queryField.inputValue(), "");
        await page.goBack();
        await page.waitForURL(url => url.searchParams.get("q") === "python");
        await clearQuery.waitFor();
        assert.equal(await queryField.inputValue(), "python");
      });
      for (const [label, control] of [["remove active filter chip", universityChip], ["clear all extra filters", clearAll]]) {
        await check(label, async () => {
          await open();
          await control.press("Enter");
          await page.waitForURL(url => url.pathname === "/search" && url.searchParams.get("q") === "python" && !url.searchParams.has("university"));
          await universityChip.waitFor({ state: "detached" });
          await checkFocus(disclosure);
          assert.equal(await queryField.inputValue(), "python");
        });
      }
      const short = width === 1440 ? { width: 640, height: 360 } : { width: 320, height: 540 };
      await check(`first quick result before scrolling at ${short.width}×${short.height}`, async () => {
        await page.setViewportSize(short);
        const opener = page.getByRole("link", { name: "검색", exact: true }).first();
        await opener.focus();
        await page.keyboard.press("Control+k");
        const dialog = page.getByRole("dialog", { name: "무엇을 배우고 싶으세요?" });
        const input = dialog.getByRole("searchbox");
        await input.fill("MIT");
        const course = dialog.locator("a.search-result[data-quick-search-result]").first();
        await course.waitFor();
        await page.evaluate(() => document.fonts.ready);
        await settled();
        // Visibility alone misses titles clipped by a collapsed nested scroller.
        const titleVisible = await course.locator("strong").first().evaluate(element => {
          const rect = element.getBoundingClientRect();
          const list = element.closest(".search-results").getBoundingClientRect();
          const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          return rect.top >= Math.max(0, list.top) && rect.bottom <= Math.min(innerHeight, list.bottom) &&
            element.closest("a").contains(hit);
        });
        assert.ok(titleVisible, "The first course title must be readable before ArrowDown or scrolling");
        await page.keyboard.press("ArrowDown");
        await checkFocus(course);
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await checkFocus(opener);
      });
      assert.deepEqual(errors, [], "Unexpected runtime exceptions");
    } finally {
      await page.goto("about:blank", { waitUntil: "commit", timeout: 4000 }).catch(() => {});
      await page.close({ runBeforeUnload: false });
      await context.unrouteAll({ behavior: "ignoreErrors" });
      await context.close();
    }
  }
} finally {
  await browser.close();
}
assert.equal(cases.length, 0, "Search focus scenarios must all pass");
