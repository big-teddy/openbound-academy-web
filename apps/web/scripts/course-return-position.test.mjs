import assert from "node:assert/strict";
import test from "node:test";
import { rememberCourseReturnPosition, readCourseReturnPosition, readCourseReturnFiltersOpen } from "../src/lib/course-return-position.ts";
import { prepareCourseEntryNavigation } from "../src/data/course-entry-context.ts";

function withBrowser(run) {
  const original = globalThis.window;
  const values = new Map();
  const replacements = [];
  globalThis.window = {
    location: { href: "https://openbound.test/search?q=MIT&view=all", origin: "https://openbound.test" },
    innerWidth: 1440, scrollY: 215,
    sessionStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
    history: { state: { nextRouter: true }, replaceState: (state, _title, href) => replacements.push({ state, href }) },
  };
  try { run(globalThis.window, values, replacements); }
  finally { globalThis.window = original; }
}

const destination = "/search?view=all&q=MIT#course-results-mit-18-06";
test("same-listing entry records exact scroll without changing router history state", () => withBrowser((browser, values, replacements) => {
  const href = `/courses/mit-18-06?returnTo=${encodeURIComponent(destination)}`;
  assert.equal(prepareCourseEntryNavigation(href, { button: 0 }), true);
  assert.equal(values.size, 1);
  assert.deepEqual(replacements, [{ state: { nextRouter: true }, href: destination }]);
  browser.location.href = `https://openbound.test${destination}`;
  assert.equal(readCourseReturnPosition(), 215);
}));

test("a zero scroll position is preserved as a valid snapshot", () => withBrowser(browser => {
  browser.scrollY = 0;
  assert.equal(rememberCourseReturnPosition(destination), true);
  browser.location.href = `https://openbound.test${destination}`;
  assert.equal(readCourseReturnPosition(), 0);
}));

test("a global search opened from another page cannot attach that page's scroll to its results", () => withBrowser((browser, values) => {
  browser.location.href = "https://openbound.test/";
  assert.equal(rememberCourseReturnPosition(destination), false);
  assert.equal(values.size, 0);
}));

test("different anchors, query criteria and viewport widths cannot reuse an unrelated position", () => withBrowser(browser => {
  rememberCourseReturnPosition(destination);
  for (const suffix of [destination.replace("mit-18-06", "mit-8-01sc"), destination.replace("q=MIT", "q=Yale"), "/search?q=MIT"]) {
    browser.location.href = `https://openbound.test${suffix}`;
    assert.equal(readCourseReturnPosition(), null);
  }
  browser.location.href = `https://openbound.test${destination}`;
  browser.innerWidth = 1280;
  assert.equal(readCourseReturnPosition(), null);
}));

test("invalid and foreign destinations never create a viewport snapshot", () => withBrowser((browser, values) => {
  for (const path of ["https://elsewhere.test/search?q=MIT&view=all#course-x", "/search?q=MIT&view=all#materials", "/graduate#course-x"]) {
    assert.equal(rememberCourseReturnPosition(path), false);
  }
  browser.scrollY = NaN;
  assert.equal(rememberCourseReturnPosition(destination), false);
  assert.equal(values.size, 0);
}));

test("blocked storage never prevents normal course entry or leaks its raw failure", () => withBrowser((browser, _values, replacements) => {
  browser.sessionStorage.setItem = () => { throw new Error("blocked"); };
  assert.equal(prepareCourseEntryNavigation(`/courses/mit-18-06?returnTo=${encodeURIComponent(destination)}`), true);
  assert.equal(replacements.length, 1);
  browser.sessionStorage.getItem = () => { throw new Error("blocked"); };
  assert.equal(readCourseReturnPosition(), null);
}));

test("modified clicks neither rewrite history nor replace the current tab's snapshot", () => withBrowser((_browser, values, replacements) => {
  for (const activation of [{ metaKey: true }, { ctrlKey: true }, { button: 1 }, { currentTarget: { target: "_blank" } }]) {
    assert.equal(prepareCourseEntryNavigation(`/courses/mit-18-06?returnTo=${encodeURIComponent(destination)}`, activation), false);
  }
  assert.equal(values.size, 0);
  assert.equal(replacements.length, 0);
}));

test("malformed and unsupported snapshots fail closed", () => withBrowser((browser, values) => {
  rememberCourseReturnPosition(destination);
  browser.location.href = `https://openbound.test${destination}`;
  const [key] = values.keys();
  const valid = JSON.parse(values.get(key));
  for (const value of ["{broken", "null", JSON.stringify({ ...valid, version: 2 }),
    JSON.stringify({ ...valid, top: -1 }), JSON.stringify({ ...valid, top: "215" }), JSON.stringify({ ...valid, top: 2.5 })]) {
    values.set(key, value);
    assert.equal(readCourseReturnPosition(), null);
  }
}));

test("course return preserves an explicitly closed or open filter panel only for its listing", () => withBrowser(browser => {
  const previousDocument = globalThis.document;
  try {
    for (const expanded of ["false", "true"]) {
      globalThis.document = { querySelector: () => ({ getAttribute: () => expanded }) };
      browser.location.href = "https://openbound.test/search?q=MIT&view=all";
      assert.equal(rememberCourseReturnPosition(destination), true);
      assert.equal(readCourseReturnFiltersOpen(), null);
      browser.location.href = `https://openbound.test${destination}`;
      assert.equal(readCourseReturnFiltersOpen(), expanded === "true");
      browser.innerWidth = 390;
      assert.equal(readCourseReturnFiltersOpen(), expanded === "true");
      browser.location.href = `https://openbound.test${destination.replace("q=MIT", "q=Yale")}`;
      assert.equal(readCourseReturnFiltersOpen(), null);
    }
  } finally {
    globalThis.document = previousDocument;
  }
}));

test("missing panel state and blocked storage leave the existing panel default alone", () => withBrowser((browser, values) => {
  rememberCourseReturnPosition(destination);
  browser.location.href = `https://openbound.test${destination}`;
  assert.equal(readCourseReturnFiltersOpen(), null);
  const [key] = values.keys();
  const value = JSON.parse(values.get(key));
  values.set(key, JSON.stringify({ ...value, filtersOpen: "unexpected" }));
  assert.equal(readCourseReturnFiltersOpen(), null);
  browser.sessionStorage.getItem = () => { throw new Error("blocked"); };
  assert.equal(readCourseReturnFiltersOpen(), null);
}));
