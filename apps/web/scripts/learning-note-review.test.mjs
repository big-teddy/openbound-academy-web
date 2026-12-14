import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import vm from "node:vm";
import ts from "typescript";
import * as courseOutline from "../src/data/course-outline.ts";
import * as entry from "../src/data/course-entry-context.ts";
import { withLearningRequestDeadline } from "../src/lib/learning/learning-request-deadline.ts";
import * as localNoteSchema from "../src/lib/learning/local-note-schema.ts";
import * as courseNoteSearch from "../src/lib/learning/course-note-search.ts";

const compile = (relativePath) => ts.transpileModule(readFileSync(new URL(relativePath, import.meta.url), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const panelSource = compile("../src/components/learning/learning-note-review.tsx");
const deviceSource = compile("../src/lib/learning/local-learner-data.ts");
const children = (node) => [node?.props?.children].flat(Infinity);
const nodes = (node) => !node || typeof node !== "object" ? [] : [node, ...children(node).flatMap(nodes)];
const text = (node) => node == null || typeof node === "boolean" ? "" : typeof node !== "object"
  ? String(node) : children(node).map(text).join("");
const jsx = (type, props, key) => ({ type, props, key });
const Link = () => null;
const origin = "https://openbound.test";
const user = "note-owner-a";
const course = {
  id: "course-note-review",
  catalogBinding: { learningObjectId: 1, courseEditionId: 2, courseRevisionId: 3 },
  syllabus: [11, 12].map((lectureId, index) => ({
    id: `lesson-${index + 1}`, title: `회차 ${index + 1}`, sourceLabel: `Lecture ${index + 1}`,
    availability: "official-source", catalogBinding: { lectureId },
  })),
};
const [earlier, latest] = course.syllabus;
const returnTo = `/my-learning?tab=completed&university=MIT#${entry.courseReturnAnchorId(course.id, "learning")}`;
const entryContext = { kind: "learning", label: "내 학습", href: returnTo };
const record = (body, seconds = 87) => ({
  id: "private-note-481", body, timestampSeconds: seconds,
  createdAt: "2026-11-13T08:00:00Z", updatedAt: "2026-11-13T08:00:00Z",
});
const noteKey = (lesson) => localNoteSchema.getLocalNotesKey(course.id, lesson.id);
const ownerKey = "openbound.learner-owner:v1";

function storageFixture(name, values, reads, writes, blocked) {
  const bytes = new Map(Object.entries(values));
  return {
    getItem(key) {
      reads.push([name, key]);
      if (blocked) throw new Error("fixture storage unavailable");
      return bytes.get(key) ?? null;
    },
    setItem(key, value) { writes.push([name, "set", key]); bytes.set(key, value); },
    removeItem(key) { writes.push([name, "remove", key]); bytes.delete(key); },
  };
}

/** Run the real disclosure, selected-lesson component, device readers and
 * callback wiring. Only React commits, storage, and remote transport are fakes. */
function mountReview({ itemOverrides = {}, currentCourse = course, viewerId = null,
  local = {}, session = {}, blockedScope, remoteRead = async () => [], } = {}) {
  const reads = [], writes = [], remoteCalls = [], lateUpdates = [], retryFocus = [];
  const window = {
    localStorage: storageFixture("local", local, reads, writes, blockedScope === "local"),
    sessionStorage: storageFixture("session", session, reads, writes, blockedScope === "session"),
  };
  const device = { exports: {} };
  vm.runInNewContext(deviceSource, { module: device, exports: device.exports, window, require(name) {
    if (name === "./volatile-note-drafts.ts") return { clearVolatileLearnerDrafts() { assert.fail("A review must not clear drafts"); } };
    throw new Error(`Unexpected device reader import: ${name}`);
  } });

  const item = {
    course, state: "completed", lessonId: latest.id, storageScope: "device",
    notesCount: 1, noteLessons: [{ lessonId: earlier.id, count: 1 }], hasNotesOutsideSyllabus: false, ...itemOverrides,
  };
  let props = { item, currentCourse, courseTitle: "노트 검토 과정", viewerId, entryContext };
  const output = { exports: {} };
  const createInstance = () => ({ hooks: [], mounted: true });
  const root = createInstance();
  let active, cursor, child, childKey, tree, detailTree, dirty = false;
  const commits = [];
  const react = {
    useMemo(create) { cursor++; return create(); },
    useRef(initial) { return active.hooks[cursor++] ??= { current: initial }; },
    useState(initial) {
      const instance = active;
      const index = cursor++;
      if (!Object.hasOwn(instance.hooks, index)) instance.hooks[index] = initial;
      return [instance.hooks[index], (value) => {
        if (!instance.mounted) { lateUpdates.push(index); return; }
        const old = instance.hooks[index];
        const next = typeof value === "function" ? value(old) : value;
        if (!Object.is(next, old)) { instance.hooks[index] = next; dirty = true; }
      }];
    },
    useEffect(effect, deps) {
      const hook = active.hooks[cursor++] ??= {};
      if (hook.deps?.length === deps.length && deps.every((value, index) => Object.is(value, hook.deps[index]))) return;
      hook.deps = deps;
      commits.push(() => { hook.cleanup?.(); hook.cleanup = effect(); });
    },
  };
  vm.runInNewContext(panelSource, { module: output, exports: output.exports, AbortController, AbortSignal, require(name) {
    if (name === "react") return react;
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    if (name === "next/link") return { __esModule: true, default: Link };
    if (name === "@phosphor-icons/react") return new Proxy({}, { get: (_, key) => String(key) });
    if (name === "@/data/course-entry-context") return entry;
    if (name === "@/data/course-outline") return courseOutline;
    if (name === "@/lib/learning/local-learner-data") return device.exports;
    if (name === "@/lib/learning/local-note-schema") return localNoteSchema;
    if (name === "@/lib/learning/course-note-search") return courseNoteSearch;
    if (name === "./course-note-results") return { CourseNoteResults() {} };
    if (name === "@/lib/learning/learning-request-deadline") return { withLearningRequestDeadline };
    if (name === "@/lib/learning/remote-learning") return {
      loadRemoteNotes(viewer, selectedCourse, lesson, signal) {
        remoteCalls.push({ viewer, course: selectedCourse.id, revision: selectedCourse.catalogBinding?.courseRevisionId, lesson: lesson.id, signal });
        return remoteRead(viewer, selectedCourse, lesson, signal);
      },
    };
    throw new Error(`Unexpected note review import: ${name}`);
  } });

  const renderNode = (instance, type, values) => {
    active = instance; cursor = 0;
    return type(values);
  };
  const unmountChild = () => {
    if (!child) return;
    child.mounted = false;
    for (const hook of child.hooks) hook?.cleanup?.();
    child = undefined; childKey = undefined;
  };
  function render() {
    dirty = false;
    tree = renderNode(root, output.exports.LearningNoteReview, props);
    const lessonNode = nodes(tree).find((node) => node.type?.name === "LessonNoteReview");
    if (!lessonNode || lessonNode.key !== childKey) unmountChild();
    if (lessonNode) {
      child ??= createInstance();
      childKey = lessonNode.key;
      detailTree = renderNode(child, lessonNode.type, lessonNode.props);
    } else detailTree = null;
    for (const commit of commits.splice(0)) commit();
  }
  const flush = () => {
    for (let remaining = 10; dirty && remaining > 0; remaining -= 1) render();
    assert.equal(dirty, false);
  };
  render();
  return {
    reads, writes, remoteCalls, lateUpdates, retryFocus,
    get content() { return `${text(tree)}${text(detailTree)}`; },
    get link() { return nodes(detailTree).find((node) => node.type === Link); },
    toggle(open) { tree.props.onToggle({ currentTarget: { open } }); flush(); },
    select(lessonId) {
      const select = nodes(tree).find((node) => node.type === "select");
      assert.ok(select);
      assert.equal(select.props.name, "noteLesson");
      assert.equal(nodes(tree).find(node => node.type === "input" && node.props.type === "search")?.props.name, "noteQuery");
      select.props.onChange({ target: { value: lessonId } }); flush();
    },
    retry() {
      const retry = nodes(detailTree).find((node) => node.type === "button" && text(node) === "노트 다시 불러오기");
      const status = nodes(detailTree).find((node) => node.props?.role === "status");
      assert.ok(retry && status);
      assert.equal(retry.props.className, "learning-note-review-action", "do not inherit the compact card action hide rule");
      status.props.ref.current = { focus: (options) => retryFocus.push(options.preventScroll) };
      retry.props.onClick(); flush();
    },
    update(next) { props = { ...props, ...next }; render(); flush(); },
    async settle() { await nextTurn(); flush(); },
  };
}

function activateLessonLink(link) {
  const original = globalThis.window;
  const history = [];
  globalThis.window = {
    location: new URL(returnTo, origin), scrollY: 48, innerWidth: 1440,
    history: { state: null, replaceState(_state, _title, href) { history.push(href); } },
    sessionStorage: { setItem() {} },
  };
  try {
    link.props.onClick({ button: 0, currentTarget: { href: new URL(link.props.href, origin).href } });
    return history;
  } finally {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  }
}

test("opening device notes lazily reads the earlier lesson and keeps the review URL public", async () => {
  const h = mountReview({ session: { [noteKey(earlier)]: JSON.stringify([record("private study body")]) } });
  assert.match(h.content, /노트 보기/);
  assert.deepEqual(h.reads, []);
  assert.deepEqual(h.remoteCalls, []);
  assert.equal(h.link, undefined);
  h.toggle(true);
  await h.settle();
  assert.match(h.content, /1강 · 회차 1.*private study body/s);
  assert.match(h.content, /1:27/);
  assert.ok(h.reads.some(([, key]) => key === noteKey(earlier)));
  assert.ok(h.reads.every(([, key]) => key === noteKey(earlier) || key === ownerKey));
  assert.deepEqual(h.writes, [], "reading a session note never promotes, claims or writes progress");
  assert.deepEqual(h.remoteCalls, []);
  const target = new URL(h.link.props.href, origin);
  assert.equal(h.link.props.className, "learning-note-review-action", "keep the lesson link at compact web widths");
  assert.equal(target.pathname, `/learn/${course.id}/${earlier.id}`);
  assert.deepEqual(Object.fromEntries(target.searchParams), { from: "learning", context: "내 학습", returnTo });
  assert.doesNotMatch(decodeURIComponent(target.href), /private study body|private-note-481|timestamp|1:27/);
  assert.deepEqual(activateLessonLink(h.link), [returnTo], "explicit lesson navigation retains completed tab, filter and card anchor");
});

test("unavailable media still exposes saved text but no lesson link", async () => {
  const unavailable = { ...course, syllabus: [{ ...earlier, availability: "temporarily-unavailable" }, latest] };
  const h = mountReview({ currentCourse: unavailable, local: { [noteKey(earlier)]: JSON.stringify([record("text survives unavailable video")]) } });
  h.toggle(true); await h.settle();
  assert.match(h.content, /이 회차는 현재 열 수 없습니다\./);
  assert.match(h.content, /text survives unavailable video/);
  assert.equal(h.link, undefined);
  assert.deepEqual(h.writes, []);
});

test("foreign or conflicting device notes show a read error, not private content or a false empty", async () => {
  for (const [local, session] of [[
    { [ownerKey]: JSON.stringify({ ownerId: "different-owner" }), [noteKey(earlier)]: JSON.stringify([record("private conflict")]) }, {},
  ], [
    { [noteKey(earlier)]: JSON.stringify([record("private conflict")]) },
    { [noteKey(earlier)]: JSON.stringify([record("other private conflict")]) },
  ]]) {
    const h = mountReview({ local, session });
    h.toggle(true); await h.settle();
    assert.match(h.content, /노트를 불러오지 못했습니다\./);
    assert.doesNotMatch(h.content, /private conflict|저장 노트가 없습니다/);
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.remoteCalls, []);
  }
  const missing = mountReview();
  missing.toggle(true); await missing.settle();
  assert.match(missing.content, /이 회차에 표시할 저장 노트가 없습니다\./);
  assert.deepEqual(missing.writes, []);
});

test("notes in a readable peer scope survive storage denial; an unknown absence is not empty", async () => {
  for (const [blockedScope, availableScope] of [["local", "session"], ["session", "local"]]) {
    const h = mountReview({ blockedScope, [availableScope]: {
      [noteKey(earlier)]: JSON.stringify([record("surviving device note")]),
    } });
    h.toggle(true); await h.settle();
    assert.match(h.content, /surviving device note/);
    assert.doesNotMatch(h.content, /저장 노트가 없습니다/);
    assert.deepEqual(h.writes, [], "display does not promote the remaining note into another scope");

    const unknown = mountReview({ blockedScope });
    unknown.toggle(true); await unknown.settle();
    assert.match(unknown.content, /노트를 불러오지 못했습니다\./);
    assert.doesNotMatch(unknown.content, /저장 노트가 없습니다/);
    assert.deepEqual(unknown.writes, []);
  }
});

test("obsolete note bindings or an absent current course do not trigger a body read", async () => {
  const revised = { ...course, catalogBinding: { ...course.catalogBinding, courseRevisionId: 4 } };
  for (const currentCourse of [revised, null, { ...course, syllabus: [latest] }]) {
    const h = mountReview({ currentCourse, viewerId: user, itemOverrides: { storageScope: "account" } });
    h.toggle(true); await h.settle();
    assert.match(h.content, /이전 개정판 또는 현재 목차에 없는 회차/);
    assert.equal(h.link, undefined);
    assert.deepEqual(h.remoteCalls, []);
    assert.deepEqual(h.reads, []);
    assert.deepEqual(h.writes, []);
  }
});

test("account retry reads only the selected scoped lesson and does not mix device records", async () => {
  let requests = 0;
  const h = mountReview({
    viewerId: user, local: { [noteKey(earlier)]: JSON.stringify([record("device-only note")]) },
    itemOverrides: { storageScope: "account", notesCount: 2, noteLessons: [{ lessonId: earlier.id, count: 1 }, { lessonId: latest.id, count: 1 }] },
    async remoteRead(_viewer, _course, lesson) {
      if (requests++ === 0) throw new Error("fixture connection failure");
      return [record(`account note ${lesson.id}`)];
    },
  });
  assert.deepEqual(h.remoteCalls, []);
  h.toggle(true); await h.settle();
  assert.match(h.content, /노트를 불러오지 못했습니다\./);
  h.retry(); await h.settle();
  assert.deepEqual(h.retryFocus, [true], "retry returns focus to the stable in-panel status");
  assert.match(h.content, /account note lesson-1/);
  assert.doesNotMatch(h.content, /device-only note/);
  h.select(latest.id);
  assert.doesNotMatch(h.content, /account note lesson-1/, "new lesson never shows the previous lesson's notes while loading");
  await h.settle();
  assert.match(h.content, /account note lesson-2/);
  assert.deepEqual(h.remoteCalls.map(({ viewer, revision, lesson }) => [viewer, revision, lesson]),
    [[user, 3, earlier.id], [user, 3, earlier.id], [user, 3, latest.id]]);
  assert.ok(h.remoteCalls.every(({ signal }) => signal instanceof AbortSignal));
  assert.deepEqual(h.reads, []);
  assert.deepEqual(h.writes, []);
});

test("a late private read cannot render after closing or switching the account key", async () => {
  for (const change of ["close", "switch"]) {
    let resolveOld;
    const oldRead = new Promise((resolve) => { resolveOld = resolve; });
    const h = mountReview({
      viewerId: user, itemOverrides: { storageScope: "account" },
      remoteRead(viewer) { return viewer === user ? oldRead : Promise.resolve([record("current account note")]); },
    });
    h.toggle(true);
    await h.settle();
    assert.equal(h.remoteCalls.length, 1);
    if (change === "close") h.toggle(false);
    else h.update({ viewerId: "note-owner-b" });
    assert.equal(h.remoteCalls[0].signal.aborted, true, "closed or superseded reads are aborted");
    resolveOld([record("late previous account note")]);
    await h.settle();
    assert.doesNotMatch(h.content, /late previous account note/);
    assert.deepEqual(h.lateUpdates, [], "cleanup ignored the stale private response");
    if (change === "switch") assert.match(h.content, /current account note/);
    else assert.equal(h.link, undefined);
    assert.deepEqual(h.writes, []);
  }
});
