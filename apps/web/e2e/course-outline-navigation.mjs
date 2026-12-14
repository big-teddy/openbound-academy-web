// Run against an isolated local server with its reviewed (no-DB) catalog:
// OPENBOUND_OUTLINE_ORIGIN=http://127.0.0.1:<port> node e2e/course-outline-navigation.mjs
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright";

const target = new URL(process.env.OPENBOUND_OUTLINE_ORIGIN ?? "http://127.0.0.1:3000");
assert.ok(target.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname)
  && !target.username && !target.password, "Use an isolated loopback fixture server");
const screenshotDir = process.env.OPENBOUND_OUTLINE_EVIDENCE_DIR;
const coursePath = "/courses/oxford-general-philosophy";
const browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
try {
  for (const [width, theme] of [[1440, "dark"], [1024, "light"], [420, "light"], [390, "light"], [320, "dark"]]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce", serviceWorkers: "block" });
    try {
      await context.addCookies([{ name: "openbound-theme", value: theme, url: target.origin }]);
      await context.route("**/*", route => {
        const req = route.request();
        return new URL(req.url()).origin === target.origin && ["GET", "HEAD"].includes(req.method()) ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(target.origin);
      const hero = page.locator(".spotlight-slide.is-active").getByRole("link", { name: "강의 살펴보기" });
      await hero.press("Enter");
      await page.waitForURL(url => url.pathname === coursePath);
      await page.locator(".detail-source-line").waitFor();
      // Measure the word in the actual rendering, not a CSS declaration.
      const intact = await page.locator(".detail-source-line").evaluate(async line => {
        await document.fonts.ready;
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let text = walker.nextNode();
        while (text && !text.data.includes("시리즈")) text = walker.nextNode();
        if (!text) return false;
        const start = text.data.indexOf("시리즈");
        const range = new Range();
        range.setStart(text, start);
        range.setEnd(text, start + "시리즈".length);
        return range.getClientRects().length === 1;
      });
      assert.ok(intact, "the Korean course type must not split inside 시리즈");
      const entry = new URL(page.url()).searchParams;
      const jump = page.getByRole("link", { name: "목차 보기", exact: true });
      await jump.press("Enter");
      await page.waitForURL(url => url.hash === "#syllabus");
      const section = page.locator("#syllabus");
      const field = section.getByRole("searchbox", { name: "회차 찾기" });
      const rows = section.locator(".syllabus-row");
      await field.fill("Free Will");
      await page.waitForFunction(() => document.querySelectorAll("#syllabus .syllabus-row").length === 2);
      assert.deepEqual(await rows.locator(".syllabus-index").allTextContents(), ["6", "7"]);
      assert.equal(await section.getByRole("status").innerText(), "검색 결과 2개 · 전체 8회차");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      await field.press("Tab");
      assert.ok(await section.getByRole("button", {name:"목차 검색어 지우기"}).evaluate(el => el === document.activeElement));
      await page.keyboard.press("Tab");
      assert.ok(await rows.first().evaluate(el => el === document.activeElement));
      await page.keyboard.press("Tab");
      assert.ok(await rows.last().evaluate(el => el === document.activeElement));
      if (screenshotDir) {
        assert.equal(await page.locator("nextjs-portal [data-nextjs-dialog]:visible").count(), 0);
        await page.screenshot({ path: resolve(screenshotDir, "06-course-outline-" + width + ".png"), style: "nextjs-portal{visibility:hidden!important}" });
      }
      const lessonPath = new URL(await rows.last().getAttribute("href"), target.origin).pathname;
      await page.keyboard.press("Enter");
      await page.waitForURL(url => url.pathname === lessonPath);
      await page.getByRole("heading", {name:"Free Will and Responsibility", exact:true}).first().waitFor();
      const geometry = await page.locator(".learning-context-bar").evaluate(bar => {
        const frame = bar.getBoundingClientRect();
        const course = bar.querySelector(".context-course").getBoundingClientRect();
        const workspace = document.querySelector(".lesson-workspace").getBoundingClientRect();
        return {
          titleInset: Math.min(course.top - frame.top, frame.bottom - course.bottom),
          clearance: workspace.top - frame.bottom,
          insideViewport: workspace.height > 0 && workspace.bottom <= innerHeight + 1 &&
            document.documentElement.scrollWidth <= innerWidth,
        };
      });
      assert.ok(geometry.titleInset >= 7 && geometry.clearance >= 7 && geometry.insideViewport,
        `course context cannot collide with the player at ${width}px: ${JSON.stringify(geometry)}`);
      await page.goBack();
      await page.waitForFunction(() => document.activeElement?.closest("#syllabus a.syllabus-row")?.textContent.includes("Free Will and Responsibility"));
      assert.equal(await field.inputValue(), "Free Will");
      const back = new URL(page.url());
      for (const [key, value] of entry) assert.equal(back.searchParams.get(key), value);
      await field.fill("여기에 없는 회차");
      await section.getByRole("button", { name:"전체 목차 보기" }).press("Enter");
      assert.equal(await rows.count(), 8);
      assert.ok(await field.evaluate(el => el === document.activeElement));
      assert.deepEqual(errors, []);
      console.log(width + "px / " + theme + ": home → outline → selected lesson → original focused row; zero-result recovery passed");
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
