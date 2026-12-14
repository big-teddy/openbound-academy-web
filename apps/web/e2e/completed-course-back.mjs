// OPENBOUND_REPLAY_ORIGIN=http://127.0.0.1:<port> node --experimental-strip-types e2e/completed-course-back.mjs
// Use an isolated, no-DB fixture server. No account, remote media, playback, or writes.
import assert from "node:assert/strict";
import { chromium, expect } from "playwright/test";
import { courses } from "../src/data/catalog.ts";

const origin = new URL(process.env.OPENBOUND_REPLAY_ORIGIN);
assert.ok(origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname) && !origin.username && !origin.password);
const choices = [
  { course: "mit-8-01sc", lesson: "week-3", replay: "3주차 다시 보기", heading: "Circular Motion", other: "week-4" },
  { course: "mit-8-701", lesson: "lecture-0-6", replay: "0.6강 다시 보기", heading: "Particles", other: "lecture-1-4" },
];
const completed = Object.fromEntries(choices.map(({course, lesson}) => [course, {
  lessonId: lesson, completedLessonIds: courses.find(c => c.id === course).syllabus.map(l => l.id), updatedAt: "2026-11-29T08:00:00Z",
}]));
const note = JSON.stringify([{ id: "qa-completed-focus", body: "로컬 복귀 검증용", timestampSeconds: 17, createdAt: "2026-11-29T08:00:00Z" }]);
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const [index, width] of [1440, 390].entries()) {
    const {course, lesson, replay, heading, other} = choices[index];
    const noteKey = "openbound.notes:v2:" + course + ":" + lesson;
    const theme = index ? "light" : "dark";
    const context = await browser.newContext({viewport:{width, height:900}, colorScheme:theme, reducedMotion:"reduce", serviceWorkers:"block"});
    try {
      await context.addCookies([{ name:"openbound-theme", value:theme, url:origin.origin }]);
      await context.route("**/*", route => new URL(route.request().url()).origin === origin.origin &&
        ["GET", "HEAD"].includes(route.request().method()) ? route.continue() : route.abort());
      await context.addInitScript(({site, completed, noteKey, note}) => {
        if (window.top !== window || location.origin !== site || localStorage.getItem("openbound.learning:v1")) return;
        localStorage.setItem("openbound.learning:v1", JSON.stringify(completed));
        localStorage.setItem(noteKey, note);
      }, {site:origin.origin, completed, noteKey, note});
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      await page.goto(origin.origin + "/my-learning", {waitUntil:"domcontentloaded"});
      const tab = page.getByRole("link", {name:/완료/}).first();
      await tab.press("Enter");
      await expect(tab).toHaveAttribute("aria-current", "page");
      await expect(page.locator(".learning-library-card")).toHaveCount(2);
      const panel = page.getByRole("button", {name:/필터 및 정렬/});
      await panel.press("Enter");
      await expect(panel).toHaveAttribute("aria-expanded", "true");
      const filters = [["대학 필터","university","MIT"],["전공 필터","subject","물리학"],["정렬","sort","title"]];
      for (const [label, key, value] of filters) {
        await page.getByLabel(label, {exact:true}).selectOption(value);
        await expect.poll(() => new URL(page.url()).searchParams.get(key)).toBe(value);
      }
      if (index) await panel.press("Enter"); // Both an intentionally opened and an intentionally closed panel.
      const expanded = index ? "false" : "true";
      await expect(panel).toHaveAttribute("aria-expanded", expanded);
      const cards = page.locator(".learning-library-card");
      await expect(cards).toHaveCount(2);
      const cardIds = () => cards.evaluateAll(nodes => nodes.map(node => node.id));
      const order = await cardIds(), anchor = "course-learning-" + course;
      assert.equal(order[index], anchor); // Includes a card that is not the first result.
      const listing = new URL(page.url()); listing.hash = anchor;
      const card = page.locator("#" + anchor);
      const trigger = index ? card.locator(".learning-card-heading a") : card.getByRole("link", {name:"상세 보기", exact:true});
      await trigger.press("Enter");
      const action = page.getByRole("link", {name:replay, exact:true});
      await expect(action).toBeVisible();
      await expect(action).not.toBeFocused(); // A fresh detail visit is not a Back.
      const detail = page.url();
      await action.press("Enter");
      await expect.poll(() => new URL(page.url()).pathname).toBe("/learn/" + course + "/" + lesson);
      await expect(page.getByRole("heading", {level:1, name:heading, exact:true})).toBeVisible();
      const room = page.url();
      const visibleFocus = locator => expect.poll(() => locator.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return el.matches(":focus-visible") && el.contains(document.elementFromPoint(rect.x + rect.width/2, rect.y + rect.height/2));
      })).toBe(true);
      const expectLibrary = async () => {
        await expect(page).toHaveURL(listing.href);
        await expect(trigger).toBeFocused();
        await visibleFocus(trigger);
        await expect(tab).toHaveAttribute("aria-current","page");
        await expect(panel).toHaveAttribute("aria-expanded",expanded);
        for (const [label,,value] of filters) await expect(page.getByLabel(label,{exact:true})).toHaveValue(value);
        assert.deepEqual(await cardIds(),order);
      };
      for (const revisit of [false, true]) {
        // No clicks or focus() between traversals; these must be the very same history entries.
        if (revisit) {
          await page.goForward({waitUntil:"commit"});
          await expect(page).toHaveURL(detail);
          await expect(action).toBeVisible();
          await page.goForward({waitUntil:"commit"});
          await expect(page).toHaveURL(room);
          await expect(page.getByRole("heading", {level:1, name:heading, exact:true})).toBeVisible();
        }
        await page.goBack({waitUntil:"commit"});
        await expect(page).toHaveURL(detail);
        await expect(action).toBeFocused();
        await visibleFocus(action);
        await page.goBack({waitUntil:"commit"});
        await expectLibrary();
      }
      await page.goForward({waitUntil:"commit"});
      await expect(page).toHaveURL(detail);
      await expect(action).toBeVisible();
      if (index === 0) {
        // Leaving via the same lesson's outline row supersedes replay.
        const row = page.locator("a.syllabus-row").filter({has:page.getByText(heading,{exact:true})});
        await row.press("Enter");
        await expect(page).toHaveURL(room);
        await expect(page.getByRole("heading",{level:1,name:heading,exact:true})).toBeVisible();
        await page.goBack({waitUntil:"commit"});
        await expect(page).toHaveURL(detail);
        await expect(row).toBeFocused();
      } else {
        // A reload is a fresh document even though the browser keeps the same entry.
        await page.reload({waitUntil:"domcontentloaded"});
        await expect(action).toBeVisible();
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
        await expect(action).not.toBeFocused();
      }
      const readRecords = () => page.evaluate(key => ({ progress:JSON.parse(localStorage.getItem("openbound.learning:v1")), note:localStorage.getItem(key) }), noteKey);
      const records = await readRecords();
      assert.deepEqual(records.progress, completed, "replay doesn't bump last activity, even on the same lecture");
      assert.equal(records.note,note);

      // Branch from replay to a *different* lesson. Go through the shortcut + filtered outline
      // on desktop, and the unfiltered rows on compact web. Back must not stop at a former fragment.
      await action.press("Enter");
      await expect(page).toHaveURL(room);
      await expect(page.getByRole("heading",{level:1,name:heading,exact:true})).toBeVisible();
      await page.goBack({waitUntil:"commit"});
      await expect(action).toBeFocused();
      const field = page.getByRole("searchbox",{name:"회차 찾기"});
      if (index === 0) {
        await page.getByRole("link",{name:"목차 보기",exact:true}).press("Enter");
        await expect(page.locator("#syllabus")).toBeFocused();
        await field.fill("4주차");
        await expect.poll(() => new URL(page.url()).searchParams.get("outline")).toBe("4주차");
      }
      const branchDetail = page.url();
      const selected = courses.find(c => c.id === course).syllabus.find(l => l.id === other);
      const row = page.locator("a.syllabus-row").filter({has:page.getByText(selected.title,{exact:true})});
      const branchRoom = new URL(await row.getAttribute("href"),origin.origin);
      assert.equal(branchRoom.pathname, "/learn/" + course + "/" + other);
      assert.notEqual(branchRoom.href, room);
      const roomHeading = page.getByRole("heading",{level:1,name:selected.title,exact:true});
      for (const [entry, expectedRoom, expectedHeading] of [
        [row, branchRoom.href, roomHeading],
        [action, room, page.getByRole("heading",{level:1,name:heading,exact:true})],
      ]) {
        if (entry === action) {
          // Revisit the outline selection; replay must still target the original lecture.
          await page.goForward({waitUntil:"commit"});
          await expect(page).toHaveURL(branchDetail);
          await page.goForward({waitUntil:"commit"});
          await expect(page).toHaveURL(branchRoom.href);
          await expect(roomHeading).toBeVisible();
          await page.goBack({waitUntil:"commit"});
          await expect(page).toHaveURL(branchDetail);
          await expect(row).toBeFocused();
          assert.equal(new URL(await action.getAttribute("href"), origin).pathname, "/learn/" + course + "/" + lesson);
        }
        await entry.press("Enter");
        await expect(page).toHaveURL(expectedRoom);
        await expect(expectedHeading).toBeVisible();
        for (const revisit of [false, true]) {
          if (revisit) {
            await page.goForward({waitUntil:"commit"});
            await expect(page).toHaveURL(expectedRoom);
            await expect(expectedHeading).toBeVisible();
          }
          await page.goBack({waitUntil:"commit"});
          await expect(page).toHaveURL(branchDetail);
          await expect(entry).toBeFocused();
          await visibleFocus(entry);
          if (index === 0) await expect(field).toHaveValue("4주차");
        }
        await page.goBack({waitUntil:"commit"});
        await expectLibrary();
      }
      const afterBranch = await readRecords();
      assert.deepEqual(afterBranch.progress, completed, "viewing a different completed lecture doesn't change the course anchor");
      assert.equal(afterBranch.note, note);
      assert.deepEqual(errors,[]);
      console.log("PASS", width, selected.sourceLabel, "via outline and replay → Back / Forward / Back →", anchor, "panel", expanded);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
