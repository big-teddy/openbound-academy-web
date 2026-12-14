import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as courseOutline from "../src/data/course-outline.ts";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import * as learnerMaterials from "../src/data/learner-materials.ts";
import { getLearningOutlineScrollTop } from "../src/components/learning/learning-rail-scroll.ts";

const geometry = { scrollTop: 100, scrollHeight: 1000, viewportHeight: 300, viewportTop: 50 };
test("returning to a visible current lesson does not jump the outline", () => {
  assert.equal(getLearningOutlineScrollTop({ ...geometry, itemTop: 100, itemBottom: 180 }), 100);
});

test("resizing the learning room preserves the selected tool and explicit closed state", () => {
  const source = readFileSync(new URL("../src/components/learning/learning-playback.tsx", import.meta.url), "utf8");
  const start = source.indexOf('  useEffect(() => {\n    const query = window.matchMedia');
  const end = source.indexOf('  useEffect(() => {\n    document.title', start);
  assert.ok(start > 0 && end > start);
  const effect = source.slice(start, end);
  let mode = null, compact = false, resize, frame, cleanup;
  const query = {
    matches: false,
    addEventListener(_event, callback) { resize = callback; },
    removeEventListener(_event, callback) { assert.equal(callback, resize); resize = null; },
  };
  vm.runInNewContext(ts.transpileModule(effect, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, {
    useEffect(callback) { cleanup = callback(); },
    setCompactRailModal(value) { compact = value; }, setRailMode(value) { mode = value; },
    window: { matchMedia: () => query, requestAnimationFrame(callback) { frame = callback; return 1; }, cancelAnimationFrame() {} },
  });
  frame();
  assert.equal(mode, "outline");
  mode = "notes";
  query.matches = true; resize();
  assert.equal(compact, true);
  assert.equal(mode, "notes");
  query.matches = false; resize();
  assert.equal(compact, false);
  assert.equal(mode, "notes");
  mode = null;
  query.matches = true; resize(); query.matches = false; resize();
  assert.equal(mode, null);
  cleanup();
  assert.equal(resize, null);
});
test("an off-screen lesson is revealed with the smallest panel-only scroll", () => {
  assert.equal(getLearningOutlineScrollTop({ ...geometry, itemTop: 360, itemBottom: 420 }), 182);
  assert.equal(getLearningOutlineScrollTop({ ...geometry, itemTop: 20, itemBottom: 90 }), 58);
});
test("outline recovery handles short panels, long titles and scroll boundaries", () => {
  assert.equal(getLearningOutlineScrollTop({ ...geometry, itemTop: 70, itemBottom: 500 }), 108);
  assert.equal(getLearningOutlineScrollTop({ ...geometry, itemTop: -200, itemBottom: -100 }), 0);
  assert.equal(getLearningOutlineScrollTop({ ...geometry, itemTop: 1500, itemBottom: 1580 }), 700);
  assert.equal(getLearningOutlineScrollTop({ ...geometry, scrollHeight: 200, itemTop: 100, itemBottom: 180 }), 0);
});

const jsx = (type, props) => ({ type, props });
function find(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap(child => find(child, predicate));
  if (!tree || typeof tree !== "object") return [];
  return [...(predicate(tree) ? [tree] : []), ...find(tree.props?.children, predicate)];
}
function text(tree) {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (Array.isArray(tree)) return tree.map(text).join("");
  return tree && typeof tree === "object" ? text(tree.props?.children) : "";
}
function railHarness() {
  let cursor = 0;
  let effects = [];
  let scrollTop = 0;
  const scrolls = [], modes = [], focused = [];
  const item = { top: 500, bottom: 568 };
  const container = {
    clientTop: 0, clientHeight: 300, scrollHeight: 900,
    get scrollTop() { return scrollTop; },
    querySelector: () => ({ getBoundingClientRect: () => item }),
    getBoundingClientRect: () => ({ top: 50 }),
    scrollTo(options) { scrolls.push(options); scrollTop = options.top; },
  };
  const slots = [];
  const browserDocument = { body: {}, activeElement: null };
  const react = {
    forwardRef: callback => callback,
    useCallback: callback => callback,
    useRef(initial) { const i = cursor++; return slots[i] ??= { current: i === 0 ? container : initial }; },
    useState(initial) { return [initial, () => {}]; },
    useEffect() {}, useLayoutEffect(callback) { effects.push(callback); },
    useImperativeHandle(ref, callback) { ref.current = callback(); },
  };
  const source = readFileSync(new URL("../src/components/learning/learning-rail.tsx", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, document: browserDocument, window: { requestAnimationFrame: callback => callback() }, require(name) {
    if (name === "react") return react;
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    if (name === "@phosphor-icons/react") return new Proxy({}, { get: (_, key) => String(key) });
    if (name === "@/components/ui/use-accessible-dialog") return { useAccessibleDialog: () => ({ dialogRef: { current: null } }) };
    if (name === "@/components/ui/navigation-selection-indicator") return { NavigationSelectionIndicator: "selection-indicator" };
    if (name === "@/components/learning/learning-rail-scroll") return { getLearningOutlineScrollTop };
    if (name === "@/data/learner-materials") return learnerMaterials;
    if (name === "@/data/course-outline") return courseOutline;
    if (name === "@/lib/learning/local-note-schema") return { MAX_LEARNING_NOTE_LENGTH: 10000 };
    throw new Error(name);
  } });
  const course = getLocalHomeCatalog().courses.find(course => course.id === "mit-8-01sc");
  const ref = {};
  return {
    ref, scrolls, modes, focused, item, document: browserDocument,
    render(mode = "outline", patch = {}) {
      cursor = 0; effects = [];
      const tree = exports.LearningRail({
        activeLesson: course.syllabus[0], activeMode: mode, course,
        completedLessonIds: new Set([course.syllabus[1].id]),
        completedCount: 1, requiredCount: 6, progressPercent: 17,
        captureTimestamp: false, currentPlaybackTime: null,
        noteDraft: "", noteEditDraft: null, noteState: "idle", notes: [],
        onSelectMode: value => modes.push(value), modal: false, ...patch,
      }, ref);
      for (const tab of find(tree, node => node.props?.role === "tab")) {
        tab.props.ref({ focus: () => focused.push(tab.props.id) });
      }
      effects.forEach(effect => effect());
      return tree;
    },
  };
}

test("the actual rail restores the current lesson on mount and when returning from notes", () => {
  const h = railHarness();
  h.render();
  assert.equal(h.scrolls[0].top, 230);
  assert.equal(h.scrolls[0].behavior, "instant");
  h.render("notes");
  assert.equal(h.scrolls.at(-1).top, 0);
  h.render("outline");
  assert.equal(h.scrolls.at(-1).top, 230);
  h.item.top = 100; h.item.bottom = 168;
  const count = h.scrolls.length;
  h.ref.current.resetScroll();
  assert.equal(h.scrolls.length, count, "an already visible lesson stays put");
});

test("learning tabs preserve roving focus, arrow/Home/End keys and named panels", () => {
  const h = railHarness();
  for (const [key, expected] of [["ArrowRight", "notes"], ["ArrowLeft", "resources"], ["Home", "outline"], ["End", "resources"]]) {
    const tree = h.render();
    const [tab] = find(tree, node => node.props?.role === "tab");
    let prevented = false;
    tab.props.onKeyDown({ key, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(h.modes.at(-1), expected);
    assert.equal(h.focused.at(-1), `learning-rail-tab-${expected}`);
  }
  for (const mode of ["outline", "notes", "resources"]) {
    const tree = h.render(mode);
    const tabs = find(tree, node => node.props?.role === "tab");
    assert.equal(tabs.filter(tab => tab.props.tabIndex === 0).length, 1);
    const panelComponent = find(tree, node => typeof node.type === "function")[0];
    const panel = panelComponent.type(panelComponent.props);
    assert.equal(panel.props.role, "tabpanel");
    assert.equal(panel.props.tabIndex, 0);
    assert.equal(panel.props["aria-labelledby"], `learning-rail-tab-${mode}`);
  }
});

test("outline state is understandable without color, and a blank note never claims to be a draft", () => {
  const h = railHarness();
  let tree = h.render();
  let component = find(tree, node => typeof node.type === "function")[0];
  const outline = component.type(component.props);
  assert.match(text(outline), /현재 회차/);
  assert.match(text(outline), /완료/);
  const completedCurrent = component.type({ ...component.props, completedLessonIds: new Set([component.props.activeLesson.id]) });
  assert.match(text(completedCurrent), /현재 회차 · 완료/);
  tree = h.render("notes");
  component = find(tree, node => typeof node.type === "function")[0];
  const notes = component.type(component.props);
  assert.doesNotMatch(text(notes), /초안/);
  assert.match(text(notes), /노트 0개/);
  assert.ok(text(notes).includes(component.props.activeLesson.title));
});

test("detail reading hierarchy uses a compact semantic list and readable status tokens", () => {
  const detail = readFileSync(new URL("../src/components/course/course-detail.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/styles/design-system-v2.css", import.meta.url), "utf8");
  assert.match(detail, /<ul className="course-outcomes">/);
  assert.doesNotMatch(detail, /outcome-grid|padStart/);
  assert.match(css, /\.syllabus-row \.syllabus-resume-label\s*\{[^}]*color: var\(--accent-ink\)/);
  assert.match(css, /\.detail-experience \.provenance-label\.is-official\s*\{[^}]*color: var\(--accent-ink\)/);
  assert.match(css, /\.learning-rail-close\s*\{\s*width: 44px;\s*height: 44px;/);
  assert.match(css, /\.note-row-meta > button\s*\{\s*min-width: 44px;\s*min-height: 44px;/);
  assert.match(css, /\.note-row-actions button\s*\{\s*width: 44px;\s*height: 44px;/);
});

for (const result of ["saved", "failed", "stale", "ignored"]) {
  test(`note submission ${result} restores only successful same-panel keyboard focus`, async () => {
    const h = railHarness();
    const tree = h.render("notes", { noteDraft: "QA draft", onAddNote: async () => ({ kind: result }) });
    const component = find(tree, node => typeof node.type === "function")[0];
    const notes = component.type(component.props);
    const [textarea] = find(notes, node => node.props?.id === "lesson-note");
    const focuses = [];
    textarea.props.ref.current = { focus: options => focuses.push(options) };
    const [submit] = find(notes, node => node.type === "button" && text(node) === "노트 추가");
    const invoker = {};
    h.document.activeElement = invoker;
    submit.props.onClick({ currentTarget: invoker });
    await Promise.resolve();
    assert.equal(focuses.length, result === "saved" ? 1 : 0);
    if (result === "saved") assert.equal(focuses[0].preventScroll, true);
  });
}

for (const moved of ["focus", "unmount"]) {
  test(`a completed note save never steals focus after ${moved}`, async () => {
    const h = railHarness();
    let resolve;
    const result = new Promise(done => { resolve = done; });
    const tree = h.render("notes", { noteDraft: "QA draft", onAddNote: () => result });
    const component = find(tree, node => typeof node.type === "function")[0];
    const notes = component.type(component.props);
    const [textarea] = find(notes, node => node.props?.id === "lesson-note");
    let focused = false;
    textarea.props.ref.current = { focus: () => { focused = true; } };
    const [submit] = find(notes, node => node.type === "button" && text(node) === "노트 추가");
    const invoker = {};
    h.document.activeElement = invoker;
    submit.props.onClick({ currentTarget: invoker });
    if (moved === "focus") h.document.activeElement = {};
    else textarea.props.ref.current = null;
    resolve({ kind: "saved" });
    await Promise.resolve();
    assert.equal(focused, false);
  });
}
