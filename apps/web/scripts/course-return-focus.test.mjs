import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../src/components/navigation/use-course-return-focus.ts", import.meta.url), "utf8");

function mountReturnFocus({ onMissingResult, hash = "#course-results-example", target, ready = true, previousTop = null, cardReturn = null, activeElement, contentKey = "initial", bounds = { top: 200, bottom: 244 }, catalogToolbar } = {}) {
  const calls = [];
  const frames = new Map();
  const listeners = new Map();
  let nextFrame = 0;
  let cleanup;
  let previousDependencies;
  const hookModule = { exports: {} };
  const context = vm.createContext({
    module: hookModule, exports: hookModule.exports,
    document: { activeElement, getElementById: (id) => {
      calls.push(["lookup", id]);
      if (target) {
        // Real DOM elements always expose a client rect; the fixtures below
        // customize focus/scroll behavior, and share a deterministic viewport.
        const container = target.closest?.("[data-course-return-container]") ?? target;
        const originalQuery = container.querySelector?.bind(container);
        const link = originalQuery?.("[data-course-return-focus]");
        const focus = link ?? container;
        target.closest = selector => selector === "main" ? (catalogToolbar ? { querySelector: () => catalogToolbar } : null) : container === target ? null : container;
        if (container !== target) container.closest = () => catalogToolbar ? { querySelector: () => catalogToolbar } : null;
        container.matches = selector => selector === ".catalog-result-card" && !!catalogToolbar;
        container.querySelector = (selector) => selector === "[data-course-return-focus]"
          ? link : originalQuery?.(selector);
        focus.getBoundingClientRect = () => bounds;
      }
      return target ?? null;
    } },
    window: {
      location: { hash },
      innerHeight: 800,
      getComputedStyle: node => node === catalogToolbar ? { position: catalogToolbar.position } : { scrollMarginTop: "120px" },
      scrollTo: (options) => calls.push(["viewport", options.top, options.behavior]),
      scrollBy: (options) => calls.push(["reveal-focus", options.top, options.behavior]),
      requestAnimationFrame: (callback) => {
        frames.set(++nextFrame, callback);
        return nextFrame;
      },
      cancelAnimationFrame: (id) => frames.delete(id),
      addEventListener: (event, callback) => listeners.set(event, callback),
      removeEventListener: (event, callback) => {
        if (listeners.get(event) === callback) listeners.delete(event);
      },
    },
    require: (name) => {
      if (name === "@/lib/course-return-position") return { readCourseReturnPosition: () => previousTop };
      if (name === "@/lib/course-control-return") return { readLearningCardReturn: () => cardReturn };
      assert.equal(name, "react");
      return { useEffect: (callback, dependencies) => {
        if (previousDependencies && dependencies.every((value, index) => Object.is(value, previousDependencies[index]))) return;
        cleanup?.();
        previousDependencies = dependencies;
        cleanup = callback();
      } };
    },
  });
  vm.runInContext(ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, context);
  const onRestored = () => calls.push(["restored"]);
  const render = (key = contentKey) => context.module.exports.useCourseReturnFocus(onRestored, ready, key, onMissingResult);
  render();
  return {
    calls, frames, listeners,
    render,
    setTarget(value) { target = value; },
    setHash(value) { context.window.location.hash = value; },
    cleanup: () => cleanup?.(),
    settle: () => {
      while (frames.size) {
        const [id, callback] = frames.entries().next().value;
        frames.delete(id);
        callback();
      }
    },
  };
}

test("restoration scrolls the result card but focuses its named actionable course link", () => {
  const operations = [];
  const link = { focus: (options) => operations.push(["link-focus", options.preventScroll]) };
  const card = {
    querySelector: (selector) => {
      assert.equal(selector, "[data-course-return-focus]");
      return link;
    },
    scrollIntoView: (options) => operations.push(["card-scroll", options.block, options.behavior]),
    focus: () => assert.fail("A named course link must receive focus, not its article."),
  };
  const mounted = mountReturnFocus({ target: { closest: () => card } });
  mounted.settle();
  assert.deepEqual(operations, [["card-scroll", "nearest", "instant"], ["link-focus", true]]);
  assert.deepEqual(mounted.calls, [["lookup", "course-results-example"], ["restored"]]);
  mounted.listeners.get("popstate")();
  mounted.settle();
  assert.equal(operations.filter(([operation]) => operation === "link-focus").length, 2);
  mounted.cleanup();
  assert.equal(mounted.listeners.size, 0);
});

test("a library return restores the original control, falls back when hidden, and respects focus moved during restoration", () => {
  for (const [visible, moved, expected] of [[true, false, ["details"]], [false, false, ["primary"]], [true, true, []]]) {
    const focused = [];
    const primary = { focus: () => focused.push("primary") };
    const details = { getClientRects: () => visible ? [{}] : [], getBoundingClientRect: () => ({ top: 200, bottom: 240 }), focus: () => focused.push("details") };
    const container = { querySelector: selector => selector === '[data-course-return-action="details"]' ? details : primary,
      closest: () => null, scrollIntoView() {} };
    const hook = mountReturnFocus({ hash: "#course-learning-example", cardReturn: {action: "details", expanded: true},
      activeElement: moved ? {} : null, target: { closest: () => container } });
    hook.settle();
    assert.deepEqual(focused, expected);
    hook.cleanup();
  }
});

test("returning to the same listing restores its previous viewport without losing horizontal reveal or keyboard focus", () => {
  const operations = [];
  const card = {
    querySelector: () => ({ focus: options => operations.push(["focus", options.preventScroll]) }),
    scrollIntoView: options => operations.push(["reveal", options.block, options.inline]),
  };
  const mounted = mountReturnFocus({ previousTop: 0, target: { closest: () => card } });
  mounted.settle();
  assert.deepEqual(operations, [["reveal", "nearest", "nearest"], ["focus", true]]);
  assert.deepEqual(mounted.calls, [["lookup", "course-results-example"], ["viewport", 0, "instant"], ["restored"]]);
});

test("a stale saved viewport cannot leave the restored action underneath floating navigation", () => {
  const card = {
    querySelector: () => ({ focus() {} }),
    scrollIntoView() {},
  };
  const mounted = mountReturnFocus({ previousTop: 459, bounds: { top: 68, bottom: 112 }, target: { closest: () => card } });
  mounted.settle();
  assert.deepEqual(mounted.calls.filter(([event]) => event === "reveal-focus"), [["reveal-focus", -52, "instant"]]);
});

test("a catalog return reveals focus below the measured sticky toolbar, including a taller wrapped summary", () => {
  for (const [toolbarBottom, previousTop, adjustment] of [[160, null, -28], [224, 420, -92], [780, null, -648]]) {
    const card = { querySelector: () => ({ focus() {} }), scrollIntoView() {} };
    const mounted = mountReturnFocus({
      target: { closest: () => card }, previousTop, bounds: { top: 140, bottom: 400 },
      catalogToolbar: { getBoundingClientRect: () => ({ bottom: toolbarBottom }), position: "sticky" },
    });
    mounted.settle();
    assert.deepEqual(mounted.calls.filter(([event]) => event === "reveal-focus"), [["reveal-focus", adjustment, "instant"]]);
  }
});

test("a tall results link never scrolls its visible start under the sticky toolbar to reveal its bottom", () => {
  const card = { querySelector: () => ({ focus() {} }), scrollIntoView() {} };
  const mounted = mountReturnFocus({
    target: { closest: () => card }, bounds: { top: 245, bottom: 900 },
    catalogToolbar: { getBoundingClientRect: () => ({ bottom: 224 }), position: "sticky" },
  });
  mounted.settle();
  assert.deepEqual(mounted.calls.filter(([event]) => event === "reveal-focus"), [["reveal-focus", 13, "instant"]]);
});

test("the restored action is also revealed when a changed card height pushes it below the viewport", () => {
  const card = { querySelector: () => ({ focus() {} }), scrollIntoView() {} };
  const mounted = mountReturnFocus({ bounds: { top: 780, bottom: 824 }, target: { closest: () => card } });
  mounted.settle();
  assert.deepEqual(mounted.calls.filter(([event]) => event === "reveal-focus"), [["reveal-focus", 48, "instant"]]);
});

test("Back to a newly rendered result scope retries after an earlier missing-anchor lookup", () => {
  const operations = [];
  const mounted = mountReturnFocus({ contentKey: "q=missing" });
  mounted.settle();
  assert.equal(mounted.calls.some(([name]) => name === "restored"), false);
  mounted.setTarget({ closest: () => ({
    querySelector: () => ({ focus: () => operations.push("focus") }),
    scrollIntoView: () => operations.push("reveal"),
  }) });
  mounted.render("q=matching");
  mounted.settle();
  assert.deepEqual(operations, ["reveal", "focus"]);
  assert.equal(mounted.calls.filter(([name]) => name === "restored").length, 1);
  mounted.render("q=matching");
  mounted.settle();
  assert.equal(mounted.calls.filter(([name]) => name === "restored").length, 1, "ordinary rerenders must not pull focus back to the card");
});

test("unmarked existing placements retain their container fallback", () => {
  const operations = [];
  const card = {
    closest: () => null, querySelector: () => null,
    scrollIntoView: () => operations.push("scroll"), focus: () => operations.push("focus"),
  };
  const mounted = mountReturnFocus({ target: card });
  mounted.settle();
  assert.deepEqual(operations, ["scroll", "focus"]);
});

test("only a missing results card can request the opt-in fallback, without interrupting active input", () => {
  let count = 0;
  const onMissingResult = () => { count++; };
  for (const options of [{ hash: "#course-learning-previous" }, { activeElement: { id: "query" } }]) {
    mountReturnFocus({ ...options, onMissingResult }).settle();
  }
  assert.equal(count, 0);
  mountReturnFocus({ onMissingResult, activeElement: { id: "main-content" } }).settle();
  assert.equal(count, 1);
});

test("missing course anchors and non-course hashes do not steal focus or announce restoration", () => {
  for (const hash of ["#course-results-missing", "#materials", ""]) {
    const mounted = mountReturnFocus({ hash });
    mounted.settle();
    assert.equal(mounted.calls.some(([event]) => event === "restored"), false);
    if (!hash.startsWith("#course-")) assert.equal(mounted.calls.length, 0);
  }
});

for (const emitsPopstate of [true, false]) {
  test(`a pending return does not pull focus back after the anchor changes (${emitsPopstate ? "Back/Forward" : "history update"})`, () => {
    const card = {
      querySelector: () => ({ focus: () => assert.fail("A stale card must not receive focus.") }),
      scrollIntoView: () => assert.fail("A stale card must not scroll into view."),
    };
    const mounted = mountReturnFocus({ target: { closest: () => card }, previousTop: 420 });
    const [firstFrame, callback] = mounted.frames.entries().next().value;
    mounted.frames.delete(firstFrame);
    callback();
    assert.equal(mounted.frames.size, 1, "The final restoration frame is queued.");

    mounted.setHash("#overview");
    if (emitsPopstate) mounted.listeners.get("popstate")();
    mounted.settle();

    assert.deepEqual(mounted.calls, [], "Do not look up, scroll, or announce the previous card.");
    mounted.cleanup();
  });
}

test("not-ready libraries and unmounted effects never restore stale focus", () => {
  const waiting = mountReturnFocus({ ready: false });
  waiting.settle();
  assert.equal(waiting.calls.length, 0);
  assert.equal(waiting.listeners.size, 0);
  const unmounted = mountReturnFocus();
  unmounted.cleanup();
  unmounted.settle();
  assert.equal(unmounted.calls.length, 0);
});

test("the search card's actionable link declares the explicit restoration target", () => {
  const card = readFileSync(new URL("../src/components/discovery/catalog-course-card.tsx", import.meta.url), "utf8");
  assert.match(card, /<Link\s+className="editorial-course-art"\s+data-course-return-focus/);
});

test("detail tab styles cannot override the scroll and ARIA state with a stale target hash", () => {
  const styles = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  assert.doesNotMatch(styles, /\.detail-experience:has\([^}]*:target/);
  assert.match(styles, /\.detail-tabs a\.is-active\s*\{/);
});

function mountDetailSectionTracking() {
  const detailSource = readFileSync(new URL("../src/components/course/course-detail.tsx", import.meta.url), "utf8");
  const start = detailSource.indexOf("useEffect(() => {\n    const sections = detailSectionIds");
  assert.ok(start > 0, "Run the actual section tracking effect from CourseDetail.");
  const end = detailSource.indexOf("}, []);", start) + "}, []);".length;
  const frames = new Map();
  const timers = new Map();
  const listeners = new Map();
  const active = [];
  const positions = { overview: -600, syllabus: -200, materials: 180, source: 800 };
  let now = 0;
  let nextHandle = 0;
  let cleanup;
  const context = vm.createContext({
    detailSectionIds: Object.keys(positions),
    manualSectionNavigationUntil: { current: 600 },
    isDetailSectionId: (id) => id in positions,
    setActiveSection: (id) => active.push(id),
    performance: { now: () => now },
    document: { getElementById: (id) => ({ id, getBoundingClientRect: () => ({ top: positions[id] }) }) },
    useEffect: (effect) => { cleanup = effect(); },
    window: {
      innerHeight: 1000,
      location: { hash: "#syllabus" },
      requestAnimationFrame: (callback) => { frames.set(++nextHandle, callback); return nextHandle; },
      cancelAnimationFrame: (id) => frames.delete(id),
      setTimeout: (callback, delay) => { timers.set(++nextHandle, { callback, at: now + delay }); return nextHandle; },
      clearTimeout: (id) => timers.delete(id),
      addEventListener: (event, callback) => listeners.set(event, callback),
      removeEventListener: (event) => listeners.delete(event),
    },
  });
  vm.runInContext(ts.transpileModule(detailSource.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, context);
  const flushFrames = () => {
    for (const [id, callback] of frames) { frames.delete(id); callback(); }
  };
  return {
    active, timers, frames, listeners,
    cleanup: () => cleanup(),
    flushFrames,
    advance: (time) => {
      now = time;
      for (const [id, timer] of timers) {
        if (timer.at <= now) { timers.delete(id); timer.callback(); }
      }
      flushFrames();
    },
  };
}

test("detail tabs re-evaluate the visible section after the manual-navigation hold without another scroll", () => {
  const tracker = mountDetailSectionTracking();
  tracker.listeners.get("hashchange")();
  tracker.flushFrames();
  assert.deepEqual(tracker.active, ["syllabus"]);
  assert.equal(tracker.timers.size, 1);
  tracker.advance(400);
  tracker.listeners.get("scroll")();
  tracker.flushFrames();
  assert.equal(tracker.timers.size, 1);
  tracker.advance(601);
  assert.deepEqual(tracker.active, ["syllabus", "materials"]);
  assert.equal(tracker.timers.size, 0);
});

test("unmount cancels the held section re-evaluation and its listeners", () => {
  const tracker = mountDetailSectionTracking();
  tracker.flushFrames();
  assert.equal(tracker.timers.size, 1);
  tracker.cleanup();
  assert.equal(tracker.timers.size, 0);
  assert.equal(tracker.frames.size, 0);
  assert.equal(tracker.listeners.size, 0);
  tracker.advance(800);
  assert.deepEqual(tracker.active, []);
});
