// Use the local, credential-free catalog candidate from interface-journeys.mjs.
// OPENBOUND_INTERFACE_ORIGIN=http://127.0.0.1:44381 node e2e/catalog-carousel-geometry.mjs
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright";

const origin = new URL(process.env.OPENBOUND_INTERFACE_ORIGIN ?? "http://127.0.0.1:44381");
assert.ok(origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)
  && !origin.username && !origin.password, "Use a credential-free loopback fixture server");
const evidence = process.env.OPENBOUND_CAROUSEL_EVIDENCE_DIR;
const routes = ["/undergraduate", "/graduate", "/seminars", "/browse", "/"];
const profiles = [[1440, "dark"], [1440, "light"], [820, "dark"], [390, "light"]];
if (process.env.OPENBOUND_CAROUSEL_INCLUDE_320 === "1") profiles.push([320, "dark"]);
// A deterministic 4:3 response stands in for source media; requests never
// leave loopback. This verifies the product frame, not YouTube availability.
const thumbnail = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><path fill="#262d38" d="M0 0h480v360H0z"/><path fill="#b2c5dd" d="M8 8h464v344H8z"/></svg>';
const browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });

function compareGeometry(a, b, label, properties = Object.keys(a)) {
  for (const field of properties) {
    assert.ok(Math.abs(a[field] - b[field]) <= 1,
      `${label} / ${field}: ${a[field].toFixed(2)} → ${b[field].toFixed(2)} CSS px`);
  }
}

async function capture(page, root, home) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  return root.evaluate((region, isHome) => {
    const stage = isHome ? region : region.querySelector(".catalog-feature-stage");
    const copy = isHome ? region.querySelector(".spotlight-slide.is-active .spotlight-copy")
      : region.querySelector(".catalog-feature-slide-copy:not([aria-hidden='true'])")
        ?? region.querySelector(".catalog-feature-copy");
    const heading = copy?.querySelector("h1,h2");
    const primary = isHome ? copy?.querySelector(".primary-action")
      : region.querySelector(".catalog-feature-actions > a");
    const dots = region.querySelector(isHome ? ".spotlight-dots" : ".catalog-feature-pagination");
    const navigation = isHome ? dots : region.querySelector(".catalog-feature-navigation");
    const following = region.nextElementSibling;
    if (!stage || !heading || !primary || !following) throw Error("Missing expected frame, heading, primary action or following section");
    const stageRect = stage.getBoundingClientRect();
    const local = element => {
      if (!element) return null;
      const r = element.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || getComputedStyle(element).visibility !== "visible") return null;
      return { x: r.left - stageRect.left, y: r.top - stageRect.top, width: r.width, height: r.height };
    };
    const center = element => {
      const r = local(element);
      return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    };
    const source = (isHome ? region.querySelector(".spotlight-slide.is-active") : stage)
      ?.querySelector("img[data-thumbnail-kind='youtube-original']");
    const backdrop = stage.querySelector("img.catalog-feature-backdrop");
    return {
      stage: { x: stageRect.left + scrollX, y: stageRect.top + scrollY, width: stageRect.width, height: stageRect.height },
      copies: isHome ? region.querySelectorAll(".spotlight-slide.is-active").length
        : region.querySelectorAll(".catalog-feature-slide-copy:not([aria-hidden='true'])").length || 1,
      nextSection: { y: following.getBoundingClientRect().top + scrollY },
      heading: local(heading),
      primary: local(primary),
      navigation: local(navigation),
      prev: center(region.querySelector("button[aria-label='이전 추천 강의']")),
      next: center(region.querySelector("button[aria-label='다음 추천 강의']")),
      href: new URL(primary.href).pathname,
      title: heading.textContent.trim(),
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      source: source ? { fit: getComputedStyle(source).objectFit, loaded: source.complete && source.naturalWidth > 0 }
        : null,
      backdropPositioned: !backdrop || getComputedStyle(backdrop.parentElement).position === "absolute",
      sourceMissing: Boolean((isHome ? region.querySelector(".spotlight-slide.is-active") : stage)
        ?.querySelector(".course-thumbnail-unavailable[data-thumbnail-kind='youtube-original']")),
    };
  }, home);
}

function assertWithinStage(rect, size, label) {
  assert.ok(rect && rect.x >= -1 && rect.y >= -1
    && rect.x + rect.width <= size.width + 1 && rect.y + rect.height <= size.height + 1,
  `${label} clipped: ${JSON.stringify({ rect, size })}`);
}

async function visit(page, { path, width, theme, missing = false }) {
  const home = path === "/";
  const root = page.locator(home ? ".home-experience .spotlight" : ".catalog-feature-carousel");
  const dots = root.locator(home ? ".spotlight-dots > button" : ".catalog-feature-pagination > button");
  const next = root.getByRole("button", { name: "다음 추천 강의", exact: true });
  const prev = root.getByRole("button", { name: "이전 추천 강의", exact: true });
  const label = `${path} / ${width}px / ${theme}${missing ? " / missing source" : ""}`;
  const errors = [];
  const collectError = error => errors.push(error.message);
  page.on("pageerror", collectError);
  try {
    const response = await page.goto(new URL(path, origin).href, { waitUntil: "commit", timeout: 40000 });
    assert.equal(response?.ok(), true, label);
    assert.equal(new URL(page.url()).pathname, path);
    assert.ok(await page.title(), `${label}: a page title is required`);
    if (["/undergraduate", "/graduate", "/seminars"].includes(path)) {
      // The three channels no longer repeat the Home feature. Check the new
      // invariant at the same widths, including a failed original image.
      const grid = page.locator(".catalog-result-grid");
      const cards = grid.locator(".catalog-result-card");
      await cards.first().waitFor();
      await page.waitForFunction(t => document.documentElement.dataset.theme === t, theme);
      assert.equal(await root.count(), 0, label);
      const first = cards.first();
      const frame = first.locator(".editorial-course-frame");
      const thumb = grid.locator("img[data-thumbnail-kind='youtube-original']").first();
      if (missing) {
        await grid.locator(".course-thumbnail-unavailable[data-thumbnail-kind='youtube-original']").first().waitFor();
      } else if (await thumb.count()) {
        assert.equal(await thumb.evaluate(async img => {
          await img.decode();
          return getComputedStyle(img).objectFit;
        }), "contain", label);
      }
      const count = await cards.count();
      assert.ok(count >= 2, label);
      assert.equal(await cards.locator("button").count(), count);
      assert.equal(await cards.locator(".catalog-card-study").count(), count);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, label);
      const rows = await cards.evaluateAll(nodes => nodes.map(n => {
        const box = n.getBoundingClientRect();
        const save = n.querySelector("button").getBoundingClientRect();
        return { left: box.left, top: box.top, right: box.right, bottom: save.bottom };
      }));
      if (width === 1440) {
        assert.equal(rows.filter(r => r.top === rows[0].top).length, 3, label);
        assert.ok(rows.slice(0, 3).every(r => r.bottom <= 900), label + ": initial comparison includes saving");
      }
      assert.ok(rows.every(r => r.left >= 0 && r.right <= width + 1), label);
      const primary = await first.locator("a").boundingBox();
      const stage = await frame.boundingBox();
      const nextSection = await cards.nth(1).boundingBox();
      assert.ok(stage && primary && nextSection);
      // The save action is disabled until the device's saved list is ready.
      // Start keyboard interaction when the action is actually available.
      await first.locator("button:enabled").waitFor();
      await first.locator("a").focus();
      await page.keyboard.press("Tab");
      assert.ok(await first.locator("button").evaluate(el => el === document.activeElement), label);
      assert.deepEqual(errors, [], label);
      if (evidence) await page.screenshot({ path: resolve(evidence, path.slice(1) + "-" + width + "-" + theme + (missing ? "-missing" : "") + ".png") });
      console.log("PASS", label, count, "courses");
      return { stage, primary, nextSection };
    }
    await root.waitFor();
    await root.evaluate(element => {
      if (Object.keys(element).some(key => key.startsWith("__reactFiber$"))) return;
      return new Promise((done, reject) => {
        const started = performance.now();
        const check = () => {
          if (Object.keys(element).some(key => key.startsWith("__reactFiber$"))) done();
          else if (performance.now() - started > 8000) reject(Error("Carousel did not hydrate"));
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
    });
    await page.waitForFunction(expected => document.documentElement.dataset.theme === expected, theme);
    const total = await dots.count();
    assert.ok(total === 0 || total > 1, `${label}: a single slide has no pagination`);

    const seen = new Set();
    let original = 0, missingOriginal = 0;
    let baseline;
    const assertSelected = async (index, record = true) => {
      if (total) {
        await root.locator("button[aria-current='true']").and(dots.nth(index)).waitFor();
        assert.equal(await root.locator("button[aria-current='true']").count(), 1, `${label}: current dot is unique`);
      }
      const image = root.locator(home
        ? ".spotlight-slide.is-active img[data-thumbnail-kind='youtube-original']"
        : ".catalog-feature-stage img[data-thumbnail-kind='youtube-original']");
      if (await image.count()) {
        // Wait until the deterministic image finishes or intentional failure
        // swaps it for the image fallback, without advancing the selected slide.
        if (missing) {
          await root.locator(".course-thumbnail-unavailable[data-thumbnail-kind='youtube-original']").filter({ visible: true }).waitFor();
        } else {
          await image.evaluate(async img => { await img.decode(); });
        }
      }
      const now = await capture(page, root, home);
      assert.equal(now.copies, 1, `${label}: one accessible slide`);
      assert.ok(now.title && now.href.startsWith("/courses/"), `${label}: slide has a titled course action`);
      assert.equal(now.overflow, false, `${label}: no page-width overflow`);
      assert.equal(now.backdropPositioned, true, `${label}: the fill image has its own positioned parent`);
      for (const field of ["heading", "primary", ...(total ? ["navigation"] : [])]) {
        assertWithinStage(now[field], now.stage, `${label} slide ${index + 1} ${field}`);
      }
      assert.ok(now.nextSection.y >= now.stage.y + now.stage.height - 1, `${label}: subsequent section overlaps the hero`);
      if (!baseline) baseline = now;
      const name = `${label} slide ${index + 1} (${now.title})`;
      compareGeometry(baseline.stage, now.stage, `${name} frame`);
      compareGeometry(baseline.heading, now.heading, `${name} heading`, ["x", "y", "width"]);
      compareGeometry(baseline.primary, now.primary, `${name} primary action`);
      compareGeometry(baseline.nextSection, now.nextSection, `${name} next section`);
      for (const key of ["navigation", "prev", "next"]) {
        assert.equal(Boolean(now[key]), Boolean(baseline[key]), `${name} ${key} visibility`);
        if (now[key]) compareGeometry(baseline[key], now[key], `${name} ${key}`);
      }
      if (now.source) {
        assert.equal(now.source.fit, "contain", name);
        assert.equal(now.source.loaded, true, name);
        if (record) original += 1;
      }
      if (record && now.sourceMissing) missingOriginal += 1;
      if (record) {
        assert.ok(!seen.has(now.href), `${name} repeated the preceding slide's course`);
        seen.add(now.href);
        if (evidence && home) {
          await root.screenshot({
            path: resolve(evidence, `home-${width}-${theme}-${missing ? "missing-" : ""}slide-${index + 1}.png`),
            style: "nextjs-portal{visibility:hidden!important}",
          });
        }
      }
      return now;
    };

    const keyboardNext = total > 1 && await next.isVisible();
    if (keyboardNext) await next.focus();
    if (total && !keyboardNext) await dots.first().focus();
    await assertSelected(0);
    for (let index = 1; index < total; index++) {
      if (!keyboardNext) await dots.nth(index).focus();
      // Repeated key presses must keep working from the same focused arrow.
      await page.keyboard.press("Enter");
      await assertSelected(index);
      const expected = keyboardNext ? next : dots.nth(index);
      assert.ok(await expected.evaluate(el => el === document.activeElement), `${label}: focus moved on slide ${index + 1}`);
    }
    if (total) {
      if (!keyboardNext) await dots.first().focus();
      await page.keyboard.press("Enter");
      assert.equal((await assertSelected(0, false)).href, baseline.href, `${label}: wrap returns to the first course`);
      if (keyboardNext) {
        await prev.press("Enter");
        assert.ok(seen.has((await assertSelected(total - 1, false)).href), `${label}: reverse wrap`);
        assert.ok(await prev.evaluate(el => el === document.activeElement), `${label}: previous button keeps focus`);
        if (total > 2) {
          await dots.nth(1).click();
          await assertSelected(1, false);
          assert.ok(await dots.nth(1).evaluate(el => el === document.activeElement), `${label}: direct selection keeps focus`);
        }
      }
    }

    assert.equal(await page.locator("nextjs-portal [data-nextjs-dialog]:visible").count(), 0, label);
    assert.deepEqual(errors, [], label);
    console.log(`PASS ${label} — ${seen.size} slide(s); frame ${baseline.stage.width.toFixed(1)} × ${baseline.stage.height.toFixed(1)}; ${original} original / ${missingOriginal} unavailable`);
    return baseline;
  } finally {
    page.off("pageerror", collectError);
  }
}

try {
  const baselineForDark = new Map();
  for (const [width, theme] of profiles) {
    const context = await browser.newContext({
      viewport: { width, height: 900 }, colorScheme: theme, locale: "ko-KR",
      reducedMotion: "reduce", serviceWorkers: "block",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    let missing = false;
    try {
      await context.addCookies([{ name: "openbound-theme", value: theme, url: origin.origin }]);
      await context.route(url => url.origin === origin.origin && url.pathname.startsWith("/api/"), route => {
        return ["GET", "HEAD"].includes(route.request().method()) ? route.continue() : route.abort();
      });
      await context.route(url => url.origin !== origin.origin, route => {
        const request = route.request(), url = new URL(request.url());
        if (!missing && url.origin === "https://i.ytimg.com" && request.resourceType() === "image")
          return route.fulfill({ status: 200, contentType: "image/svg+xml", body: thumbnail });
        return route.abort();
      });
      for (const path of routes) {
        const measured = await visit(page, { path, width, theme });
        if (width === 1440 && theme === "dark") baselineForDark.set(path, measured);
        if (width === 1440 && theme === "light") {
          const dark = baselineForDark.get(path);
          compareGeometry(dark.stage, measured.stage, `${path} frame when theme changes`);
          compareGeometry(dark.primary, measured.primary, `${path} action when theme changes`);
          compareGeometry(dark.nextSection, measured.nextSection, `${path} next section when theme changes`);
        }
      }
      if (width === 1440 && theme === "dark") {
        missing = true;
        const measured = await visit(page, { path: "/undergraduate", width, theme, missing });
        compareGeometry(baselineForDark.get("/undergraduate").stage, measured.stage, "when original image requests fail");
      }
    } finally {
      if (!page.isClosed()) {
        await page.goto("about:blank", { waitUntil: "commit", timeout: 4000 }).catch(() => {});
        await page.close({ runBeforeUnload: false });
      }
      await context.unrouteAll({ behavior: "ignoreErrors" });
      await context.close();
    }
  }
} finally {
  await browser.close();
}
