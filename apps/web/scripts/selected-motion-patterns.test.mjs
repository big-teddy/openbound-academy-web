import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import * as catalogCollections from "../src/data/catalog-collections.ts";
import * as courseCoverage from "../src/data/course-coverage.ts";
import * as catalogNavigation from "../src/data/catalog-navigation.ts";
import * as courseLocalization from "../src/data/course-localization.ts";
import * as courseEntryContext from "../src/data/course-entry-context.ts";

const jsx = (type, props) => ({ type, props });
function hookRuntime() {
  const slots = [];
  let cursor = 0;
  let effects = [];
  const react = {
    useCallback: callback => callback,
    useMemo: callback => callback(),
    useRef(initial) { const i = cursor++; return slots[i] ??= { current: initial }; },
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [slots[i], value => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }];
    },
    useId() { const i = cursor++; return slots[i] ??= `test-id-${i}`; },
    useLayoutEffect(callback, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!deps || !old || deps.some((value, index) => value !== old.deps[index])) {
        effects.push(() => { old?.cleanup?.(); slots[i] = { deps, cleanup: callback(), effect: true }; });
      }
    },
  };
  react.useEffect = react.useLayoutEffect;
  return {
    react,
    render(component, props, attach = () => {}) {
      cursor = 0; effects = [];
      const tree = component(props);
      attach(tree);
      effects.forEach(run => run());
      return tree;
    },
    unmount() { slots.filter(slot => slot?.effect).forEach(slot => slot.cleanup?.()); },
  };
}
function compile(path, hooks, dependencies = {}, globals = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, ...globals, require(name) {
    if (name === "react") return hooks.react;
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    assert.ok(Object.hasOwn(dependencies, name), name);
    return dependencies[name];
  } });
  return exports;
}

function saveHarness(props = {}) {
  const hooks = hookRuntime();
  const component = compile("../src/components/ui/course-save-button.tsx", hooks, {
    "@phosphor-icons/react": { BookmarkSimple: "svg", Check: "svg", DotsThree: "svg", WarningCircle: "svg" },
  }).CourseSaveButton;
  let current = { label: "고전역학", className: "editorial-course-save", saved: false, onToggle() {}, ...props };
  return { render(patch = {}) { current = { ...current, ...patch }; return hooks.render(component, current); } };
}

test("save feedback is controlled by the caller, with no first-load choreography or button replacement", () => {
  const h = saveHarness({ saved: true });
  const tree = h.render();
  assert.equal(tree.type, "button");
  assert.equal(tree.key, undefined);
  assert.equal(tree.props["data-save-state"], "saved");
  assert.equal(tree.props["data-interacted"], "false");
  assert.equal(tree.props["aria-pressed"], true);
  assert.equal(tree.props["aria-label"], "고전역학 저장 취소");
  assert.equal(tree.props.children[0].props["aria-hidden"], "true");
});

test("an in-flight save blocks duplicate actions without disabling or replacing the focused button", async () => {
  let complete;
  const pending = new Promise(resolve => { complete = resolve; });
  let calls = 0;
  const h = saveHarness({ onToggle: () => { calls++; return pending; } });
  const first = h.render();
  first.props.onClick(); first.props.onClick();
  assert.equal(calls, 1);
  const busy = h.render();
  assert.equal(busy.type, first.type);
  assert.equal(busy.props.disabled, false, "aria-disabled keeps keyboard focus during the request");
  assert.equal(busy.props["aria-disabled"], true);
  assert.equal(busy.props["aria-busy"], true);
  assert.equal(busy.props["data-save-state"], "pending");
  assert.equal(busy.props["aria-pressed"], false, "the component never invents a successful saved state");
  busy.props.onClick(); assert.equal(calls, 1);
  complete(); await pending; await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.render().props["data-save-state"], "idle");
  assert.equal(h.render({ saved: true }).props["data-save-state"], "saved");
});

test("rejected saves stay truthful, expose retry help and allow a subsequent attempt", async () => {
  let calls = 0;
  const h = saveHarness({ onToggle: () => { calls++; return Promise.reject(new Error("unavailable")); } });
  h.render().props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  const error = h.render();
  assert.equal(error.props["data-save-state"], "error");
  assert.equal(error.props["aria-pressed"], false);
  assert.match(error.props.title, /다시 시도/);
  assert.equal(error.props["aria-describedby"], error.props.children[1].props.id);
  h.render({ onToggle: () => { calls++; } }).props.onClick();
  await Promise.resolve();
  assert.equal(calls, 2);
  assert.equal(h.render().props["data-save-state"], "idle");
});

test("unready and externally pending controls cannot initiate a save", () => {
  let calls = 0;
  for (const props of [{ disabled: true }, { pending: true }]) {
    const tree = saveHarness({ ...props, onToggle: () => { calls++; } }).render();
    tree.props.onClick();
    assert.equal(tree.props["aria-disabled"], true);
  }
  assert.equal(calls, 0);
});

test("catalog saves guard shared-course races, show failure rather than success, and replace stale notice timers", async () => {
  const hooks = hookRuntime();
  const catalog = getLocalHomeCatalog();
  const timers = new Map();
  let timerId = 0, calls = 0, complete;
  let response = new Promise(resolve => { complete = resolve; });
  let ready = true;
  const component = compile("../src/components/discovery/catalog-browser.tsx", hooks, {
    "next/link": { __esModule: true, default: "a" },
    "next/navigation": { useRouter: () => ({ push() {} }), useSearchParams: () => new URLSearchParams("view=all") },
    "@phosphor-icons/react": new Proxy({}, { get: (_, name) => String(name) }),
    "@/components/discovery/catalog-course-card": { CatalogCourseCard: "course-card" },
    "@/components/discovery/course-search-field": { CourseSearchField: "search-field" },
    "@/components/discovery/catalog-editorial": {},
    "@/components/discovery/discovery-shell": { DiscoveryShell: "shell" },
    "@/components/ui/navigation-selection-indicator": { NavigationSelectionIndicator: "selection" },
    "@/components/navigation/use-course-return-focus": { useCourseReturnFocus() {} },
    "@/lib/course-return-position": { readCourseReturnFiltersOpen: () => null },
    "@/data/catalog-navigation": catalogNavigation,
    "@/data/catalog-collections": catalogCollections,
    "@/data/course-coverage": courseCoverage,
    "@/data/course-localization": courseLocalization,
    "@/data/course-entry-context": courseEntryContext,
    "@/lib/learning/use-saved-courses": { useSavedCourses: () => ({ savedIds: new Set(), ready,
      setCourseSaved: () => { calls++; return response; } }) },
  }, { URLSearchParams, window: {
    requestAnimationFrame(callback) { callback(); return 0; },
    cancelAnimationFrame() {},
    setTimeout(callback, duration) { timers.set(++timerId, { callback, duration }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
  } }).CatalogBrowser;
  const render = () => hooks.render(component, {
    mode: "browse", path: "/browse", title: "전체 강의", description: "", catalog,
    viewer: { configured: false, user: null }, state: catalogNavigation.readCatalogQueryState({ view: "all" }),
  });
  const find = (tree, predicate) => {
    if (Array.isArray(tree)) return tree.flatMap(child => find(child, predicate));
    if (!tree || typeof tree !== "object") return [];
    return [...(predicate(tree) ? [tree] : []), ...find(tree.props?.children, predicate)];
  };
  const card = find(render(), element => element.type === "course-card")[0];
  const first = card.props.onToggleSaved(card.props.course);
  await card.props.onToggleSaved(card.props.course);
  assert.equal(calls, 1);
  complete({ ok: false, synced: false, saved: true }); await first;
  const failed = find(render(), element => element.props?.className === "toast")[0];
  assert.equal(failed.props.children[0].type, "WarningCircle");
  assert.match(failed.props.children[1], /반영하지 못했습니다/);
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].duration, 6000);
  response = Promise.resolve({ ok: true, synced: false, saved: true });
  await card.props.onToggleSaved(card.props.course);
  const succeeded = find(render(), element => element.props?.className === "toast")[0];
  assert.equal(succeeded.props.children[0].type, "Check");
  assert.equal(timers.size, 1, "a previous notice cannot clear the replacement notice early");
  ready = false;
  const unready = find(render(), element => element.type === "course-card")[0];
  assert.equal(unready.props.saveReady, false);
  await unready.props.onToggleSaved(unready.props.course);
  assert.equal(calls, 2);
  hooks.unmount();
  assert.equal(timers.size, 0);
});

function selectionHarness({ reduced = false, resizeSupported = true, animationSupported = true } = {}) {
  const hooks = hookRuntime();
  const frames = new Map(), animations = [], observers = [], selectors = [];
  let frameId = 0;
  let visual = null;
  const bounds = { left: 100, top: 200 };
  const links = [{ left: 120, top: 206, width: 80, height: 40 }, { left: 215, top: 206, width: 110, height: 40 }];
  let selected = 0;
  const nav = {
    dataset: {}, scrollLeft: 0, scrollTop: 0, clientLeft: 1, clientTop: 1,
    getBoundingClientRect: () => bounds,
    querySelector: (selector) => { selectors.push(selector); return selected === null ? null : { getBoundingClientRect: () => links[selected] }; },
    querySelectorAll: () => links,
  };
  const marker = {
    parentElement: nav, style: {},
    getBoundingClientRect: () => visual ?? ({
      left: bounds.left + nav.clientLeft + parseFloat(marker.style.left) - nav.scrollLeft,
      top: bounds.top + nav.clientTop + parseFloat(marker.style.top) - nav.scrollTop,
      width: parseFloat(marker.style.width), height: parseFloat(marker.style.height),
    }),
  };
  if (animationSupported) marker.animate = (keyframes, options) => {
    const animation = { keyframes: JSON.parse(JSON.stringify(keyframes)), options: JSON.parse(JSON.stringify(options)),
      cancelled: false, cancel() { this.cancelled = true; visual = null; } };
    animations.push(animation); return animation;
  };
  const component = compile("../src/components/ui/navigation-selection-indicator.tsx", hooks, {
    "@/lib/motion-preferences": { prefersReducedMotion: () => reduced },
  }, {
    window: { cancelAnimationFrame: id => frames.delete(id), requestAnimationFrame: callback => { frames.set(++frameId, callback); return frameId; } },
    ResizeObserver: resizeSupported ? class {
      constructor(callback) { this.callback = callback; this.disconnected = false; observers.push(this); }
      observe() {} disconnect() { this.disconnected = true; }
    } : undefined,
  }).NavigationSelectionIndicator;
  return {
    nav, marker, links, animations, observers, selectors,
    render(key = String(selected), variant = "background", selection = "page") {
      return hooks.render(component, { activeKey: key, variant, selection }, tree => { tree.props.ref.current = marker; });
    },
    select(index) { selected = index; },
    setVisual(rect) { visual = rect; },
    resize() { observers.forEach(observer => observer.callback()); const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback()); },
    unmount: hooks.unmount,
  };
}

test("selection decoration measures the native active link with no mount animation and no input interception", () => {
  const h = selectionHarness();
  const tree = h.render();
  assert.equal(tree.props["aria-hidden"], "true");
  assert.equal(h.nav.dataset.selectionReady, "true");
  assert.equal(h.marker.style.left, "19px");
  assert.equal(h.marker.style.top, "5px");
  assert.equal(h.marker.style.width, "80px");
  assert.equal(h.animations.length, 0);
  assert.equal(tree.props.onClick, undefined);
  assert.equal(tree.props.onKeyDown, undefined);
});

test("detail anchors and learning tabs retain their own native selection semantics", () => {
  const locations = selectionHarness(); locations.render("overview", "background", "location");
  assert.equal(locations.selectors.at(-1), 'a[aria-current="location"]');
  const tabs = selectionHarness(); tabs.render("outline", "background", "tab");
  assert.equal(tabs.selectors.at(-1), '[role="tab"][aria-selected="true"]');
  tabs.select(1); tabs.render("notes", "background", "tab");
  assert.equal(tabs.animations.length, 1);
});

test("labeled save actions share the stable glyph and focused button contract", () => {
  const h = saveHarness({ children: "내 학습에 저장" });
  const tree = h.render();
  assert.equal(tree.type, "button");
  assert.equal(tree.props.children.at(-1), "내 학습에 저장");
  assert.equal(tree.props.children[0].props["aria-hidden"], "true");
});

test("selection moves once, ignores unchanged resize reports, and continues from an interrupted visual position", () => {
  const h = selectionHarness(); h.render();
  h.select(1); h.render();
  assert.equal(h.animations.length, 1);
  assert.equal(h.animations[0].options.duration, 220);
  h.resize();
  assert.equal(h.animations[0].cancelled, false, "a font/count resize notification must not stop identical geometry");
  h.setVisual({ left: 170, top: 206, width: 95, height: 40 });
  h.select(0); h.render();
  assert.equal(h.animations[0].cancelled, true);
  assert.equal(h.animations.length, 2);
  assert.match(h.animations[1].keyframes[0].transform, /translate\(50px, 0px\)/);
});

test("same-key reflow, scroll offsets and underline geometry are corrected without animating the layout", () => {
  const h = selectionHarness(); h.render("same", "underline");
  assert.equal(h.marker.style.height, "2px");
  assert.equal(h.marker.style.top, "43px");
  h.links[0].left += 35;
  h.nav.scrollLeft = 20;
  h.render("same", "underline");
  assert.equal(h.marker.style.left, "74px");
  assert.equal(h.animations.length, 0);
});

test("reduced motion and missing APIs keep an immediate, legible selection fallback", () => {
  const reduced = selectionHarness({ reduced: true }); reduced.render(); reduced.select(1); reduced.render();
  assert.equal(reduced.animations.length, 0);
  assert.equal(reduced.marker.style.left, "114px");
  const noAnimation = selectionHarness({ animationSupported: false }); noAnimation.render(); noAnimation.select(1); noAnimation.render();
  assert.equal(noAnimation.nav.dataset.selectionReady, "true");
  const noResize = selectionHarness({ resizeSupported: false }); noResize.render();
  assert.equal(noResize.nav.dataset.selectionReady, undefined, "existing CSS selection remains authoritative");
});

test("missing active links and unmount remove stale decoration and cancel all owned work", () => {
  const h = selectionHarness(); h.render(); h.select(1); h.render();
  h.select(null); h.render("none");
  assert.equal(h.nav.dataset.selectionReady, undefined);
  assert.equal(h.marker.style.visibility, "hidden");
  assert.equal(h.animations[0].cancelled, true);
  h.unmount();
  assert.ok(h.observers.every(observer => observer.disconnected));
});

test("new motion stays confined to selection/save UI and both reduced-motion paths", () => {
  const css = readFileSync(new URL("../src/styles/design-system-v2.css", import.meta.url), "utf8");
  const saved = readFileSync(new URL("../src/components/ui/course-save-button.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(saved, /<img|CourseThumbnailImage|setInterval|requestAnimationFrame/);
  const marker = css.indexOf("/* The account preference has the same scope as the system setting");
  for (const name of ["navigation-selection-indicator", "course-save-mark"]) {
    assert.ok(css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)", marker), marker).includes(`.${name}`));
    assert.ok(css.slice(marker, css.indexOf("@media (forced-colors: active)", marker)).includes(`.${name}`));
  }
  assert.match(css, /course-save-button\[data-interacted="true"\]/);
});
