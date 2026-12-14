import assert from "node:assert/strict";
import { withLocalOutlineReview } from "../src/data/local-outline-review.ts";

import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as catalogData from "../src/data/catalog.ts";
import * as courseLocalization from "../src/data/course-localization.ts";
import * as catalogNavigation from "../src/data/catalog-navigation.ts";
import * as courseOutline from "../src/data/course-outline.ts";
import * as courseEntryContext from "../src/data/course-entry-context.ts";
import * as savedComparison from "../src/data/saved-course-comparison.ts";
import * as learningProgressModel from "../src/lib/learning/learning-progress-model.ts";
import * as courseNoteSearch from "../src/lib/learning/course-note-search.ts";

// Exercise the actual TSX component and its callbacks with deterministic hook
// values. Browser layout and persistence remain separate integration checks.
const catalog = catalogData.getLocalHomeCatalog();
const componentSource = ts.transpileModule(readFileSync(new URL(
  "../src/components/learning/my-learning-experience.tsx", import.meta.url,
), "utf8"), {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
  },
}).outputText;
const designSystemSource = readFileSync(new URL(
  "../src/styles/design-system-v2.css", import.meta.url,
), "utf8");
const jsx = (type, props, key) => ({ type, props, key });
const placeholder = (name) => ({ [name]: () => null })[name];
const emptySnapshot = () => ({ inProgress: [], saved: [], completed: [] });
const guest = { configured: true, user: null };
const unconfiguredGuest = { configured: false, user: null };
const account = {
  configured: true,
  user: { id: "hierarchy-test-account", email: null, displayName: null },
};

function learningItem(courseId, state = "saved") {
  const course = catalog.courses.find((item) => item.id === courseId);
  assert.ok(course, `Fixture must include ${courseId}`);
  return {
    course,
    state,
    lessonId: course.syllabus[0]?.id ?? "lesson-1",
    lessonTitle: course.syllabus[0]?.title ?? "First lesson",
    activityAt: "2026-10-23T01:00:00Z",
    completedCount: 0,
    progressPercent: 0,
    positionSeconds: 0,
    notesCount: 0,
    noteLessons: [],
    hasNotesOutsideSyllabus: false,
    storageScope: "device",
  };
}

function createHarness({
  params = {},
  snapshot = emptySnapshot(),
  status = "ready",
  viewer = guest,
  hash = "",
  deviceRecordsProtected = false,
  catalogSource = "supabase",
  currentCourses = catalog.courses,
  accountReadFailed = false,
  removeSaved = async () => true,
  removingSavedIds,
  restoreSaved = async () => true,
} = {}) {
  let currentParams = new URLSearchParams(params);
  let currentCatalog = { ...catalog, courses: currentCourses, source: catalogSource };
  let currentViewer = viewer;
  let currentSnapshot = snapshot;
  let catalogSourceProjected = true;
  let libraryScope = {};
  const hookValues = [];
  let hookIndex = 0;
  const replacements = [];
  let retries = 0;
  const effects = [];
  const frames = new Map();
  const listeners = new Map();
  const focusCalls = [];
  let frameId = 0;
  const browserWindow = {
    location: { hash },
    requestAnimationFrame(callback) { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame(id) { frames.delete(id); },
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name) { listeners.delete(name); },
  };
  const componentModule = { exports: {} };
  vm.runInNewContext(componentSource, {
    module: componentModule,
    exports: componentModule.exports,
    URLSearchParams,
    window: browserWindow,
    require(name) {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "react") return {
        useEffect(callback) { effects.push(callback); },
        useRef(initial) {
          const index = hookIndex++;
          if (!Object.hasOwn(hookValues, index)) hookValues[index] = { current: initial };
          return hookValues[index];
        },
        useState(initial) {
          const index = hookIndex++;
          if (!Object.hasOwn(hookValues, index)) {
            hookValues[index] = typeof initial === "function" ? initial() : initial;
          }
          return [hookValues[index], (value) => {
            hookValues[index] = typeof value === "function" ? value(hookValues[index]) : value;
          }];
        },
      };
      if (name === "next/link") return { __esModule: true, default: placeholder("Link") };
      if (name === "next/navigation") return {
        usePathname: () => "/my-learning",
        useSearchParams: () => currentParams,
        useRouter: () => ({
          replace(href, options) {
            replacements.push({ href, options });
            currentParams = new URLSearchParams(href.split("?")[1] ?? "");
          },
        }),
      };
      if (name === "@/data/catalog") return catalogData;
      if (name === "@/data/course-localization") return courseLocalization;
      if (name === "@/data/catalog-navigation") return catalogNavigation;
      if (name === "@/data/course-outline") return courseOutline;
      if (name === "@/data/course-entry-context") return courseEntryContext;
      if (name === "@/data/saved-course-comparison") return savedComparison;
      if (name === "@/lib/learning/learning-progress-model") return learningProgressModel;
      if (name === "@/lib/learning/course-note-search") return courseNoteSearch;
      if (name === "@/lib/learning/use-my-learning") return {
        useMyLearning: () => ({
          snapshot: currentSnapshot, status, deviceRecordsProtected, catalogSourceProjected, accountReadFailed, libraryScope,
          retry() { retries += 1; },
          removeSaved, removingSavedIds,
          restoreSaved,
        }),
      };
      if (name === "@/components/navigation/use-course-return-focus") return {
        useCourseReturnFocus(...args) { focusCalls.push(args); },
      };
      return new Proxy({}, { get: (_, key) => placeholder(String(key)) });
    },
  });
  return {
    render() {
      hookIndex = 0;
      return componentModule.exports.MyLearningExperience({ viewer: currentViewer, catalog: currentCatalog });
    },
    recoverCatalog() {
      currentCatalog = { ...catalog, source: "supabase" };
      catalogSourceProjected = false;
      libraryScope = {};
    },
    changeLibraryScope(nextViewer = currentViewer) {
      currentViewer = nextViewer;
      catalogSourceProjected = false;
      libraryScope = {};
    },
    resolveProjection(nextSnapshot) {
      currentSnapshot = nextSnapshot;
      catalogSourceProjected = true;
    },
    get params() { return currentParams; },
    get replacements() { return replacements; },
    get retries() { return retries; },
    get focusCalls() { return focusCalls; },
    readReturnAnchor() {
      // Run the production effects and their scheduled hash read, not a copy
      // of the component's return-course matching or recovery callbacks.
      effects.splice(0).forEach((effect) => effect());
      for (const [id, callback] of frames) { frames.delete(id); callback(); }
    },
    changeHash(hash) {
      browserWindow.location.hash = hash;
      listeners.get("hashchange")?.();
      for (const [id, callback] of frames) { frames.delete(id); callback(); }
    },
  };
}

function findElements(tree, predicate) {
  if (!tree || typeof tree !== "object") return [];
  return [
    ...(predicate(tree) ? [tree] : []),
    ...[tree.props?.children].flat(Infinity).flatMap((child) => findElements(child, predicate)),
  ];
}

function findOne(tree, predicate, description) {
  const matches = findElements(tree, predicate);
  assert.equal(matches.length, 1, description);
  return matches[0];
}

function textContent(tree) {
  if (tree === null || tree === undefined || typeof tree === "boolean") return "";
  if (Array.isArray(tree)) return tree.map(textContent).join(" ");
  if (typeof tree !== "object") return String(tree);
  return textContent(tree.props?.children);
}

function guestNotice(tree) {
  return findElements(tree, (item) => item.props?.["aria-label"] === "기기 학습 기록 안내");
}

function visibleCourseIds(tree) {
  return findElements(tree, (item) => item.type?.name === "LearningCard")
    .map((item) => item.props.item.course.id);
}

test("pending removal keeps its card and focusable control without sending a second action", () => {
  const item = learningItem("mit-18-06");
  let calls = 0;
  const harness = createHarness({ viewer: account, params: { tab: "saved" },
    snapshot: { ...emptySnapshot(), saved: [item] }, removingSavedIds: new Set([item.course.id]),
    removeSaved: async () => { calls++; return true; } });
  const card = findOne(harness.render(), (node) => node.type?.name === "LearningCard", "pending card");
  const cardTree = card.type(card.props);
  assert.match(textContent(cardTree), /저장 해제 확인 중/);
  const button = findOne(cardTree, (node) => node.props?.className === "learning-remove-action", "pending remove control");
  assert.equal(button.props["aria-disabled"], true);
  assert.equal(button.props.disabled, undefined);
  button.props.onClick();
  assert.equal(calls, 0);
});

test("only a confirmed removal shows success and undo; ignored actions stay silent", async () => {
  const item = learningItem("mit-18-06");
  for (const outcome of [false, null, true]) {
    const harness = createHarness({ viewer: account, params: { tab: "saved" },
      snapshot: { ...emptySnapshot(), saved: [item] }, removeSaved: async () => outcome });
    const card = findOne(harness.render(), (node) => node.type?.name === "LearningCard", "saved card");
    card.props.onRemoveSaved(item);
    await Promise.resolve();
    const toasts = findElements(harness.render(), (node) => node.props?.className === "toast learning-toast");
    if (outcome === null) {
      assert.equal(toasts.length, 0);
    } else {
      assert.equal(toasts.length, 1);
      assert.match(textContent(toasts[0]), outcome ? /저장 목록에서 제거했습니다.*실행 취소/s : /저장 해제 결과를 확인하지 못했습니다/);
      assert.equal(findElements(toasts[0], (node) => node.type === "button").length, outcome ? 1 : 0);
    }
  }
});

test("an ignored Undo receipt does not announce a failed restore", async () => {
  const item = learningItem("mit-18-06");
  const harness = createHarness({ viewer: account, params: { tab: "saved" },
    snapshot: { ...emptySnapshot(), saved: [item] }, restoreSaved: async () => null });
  const card = findOne(harness.render(), (node) => node.type?.name === "LearningCard", "saved card");
  card.props.onRemoveSaved(item);
  await Promise.resolve();
  const toast = findOne(harness.render(), (node) => node.props?.className === "toast learning-toast", "removal toast");
  findOne(toast, (node) => node.type === "button", "undo action").props.onClick();
  await Promise.resolve();
  const next = findOne(harness.render(), (node) => node.props?.className === "toast learning-toast", "existing toast");
  assert.match(textContent(next), /저장 목록에서 제거했습니다/);
  assert.doesNotMatch(textContent(next), /복원하지 못했습니다|실행 취소/);
});

test("a prior library's removal notice and Undo disappear before the next scope's read", async () => {
  const item = { ...learningItem("mit-18-06"), storageScope: "account" };
  const snapshot = { ...emptySnapshot(), saved: [item] };
  const otherAccount = { ...account, user: { ...account.user, id: "other-hierarchy-test-account" } };
  for (const [reason, nextViewer] of [["viewer change", otherAccount], ["catalog revision change", account]]) {
    const harness = createHarness({ viewer: account, params: { tab: "saved" }, snapshot });
    const card = findOne(harness.render(), (node) => node.type?.name === "LearningCard", "saved card");
    card.props.onRemoveSaved(item);
    await Promise.resolve();
    const isToast = (node) => node.props?.className === "toast learning-toast";
    const toast = findOne(harness.render(), isToast, "confirmed removal in the original scope");
    assert.match(textContent(toast), /저장 목록에서 제거했습니다.*실행 취소/s);

    harness.changeLibraryScope(nextViewer);
    const beforeRead = harness.render();
    assert.equal(findElements(beforeRead, isToast).length, 0, reason);
    assert.doesNotMatch(textContent(beforeRead), /저장 목록에서 제거했습니다|실행 취소/, reason);
    harness.resolveProjection(emptySnapshot());
    assert.equal(findElements(harness.render(), isToast).length, 0, `${reason}: old feedback must not return after the read`);
  }
});

test("an incomplete catalog never presents any learning tab as definitively empty", () => {
  for (const tab of ["in-progress", "saved", "completed"]) {
    for (const query of ["", "선형대수"]) {
      const harness = createHarness({ viewer: account, catalogSource: "local-fixture",
        params: { tab, query, subject: "수학", sort: "title" } });
      const tree = harness.render();
      const notice = findOne(tree, (item) => item.type?.name === "CatalogConnectionNotice", "one catalog retry boundary");
      assert.equal(notice.props.source, "local-fixture");
      assert.equal(notice.props.context, "learning");
      assert.equal(findElements(tree, (item) => item.type?.name === "EmptyLearningState").length, 0);
      assert.equal(findElements(tree, (item) => item.type === "em").length, 0, "do not show partial tab totals");
      assert.doesNotMatch(textContent(tree), /0개/);
      assert.deepEqual([...harness.params], [["tab", tab], ["query", query], ["subject", "수학"], ["sort", "title"]]);
      assert.deepEqual(harness.replacements, []);
    }
  }
});

test("the comparison opens only in the verified saved scope and does not survive a change of learner", () => {
  const snapshot = { ...emptySnapshot(), saved: [learningItem("mit-18-06"), learningItem("oxford-general-philosophy")] };
  const toggle = tree => findElements(tree, node => node.props?.className === "saved-compare-toggle");
  const panels = tree => findElements(tree, node => node.type?.name === "SavedCourseComparison");
  for (const options of [
    { params: {tab:"completed"} }, { accountReadFailed:true }, { deviceRecordsProtected:true },
    { catalogSource:"local-fixture" }, { status:"loading" }, { snapshot:emptySnapshot() },
  ]) assert.equal(toggle(createHarness({params:{tab:"saved"},snapshot,...options}).render()).length, 0);
  const h = createHarness({params:{tab:"saved",university:"MIT"},snapshot});
  toggle(h.render())[0].props.onClick();
  let panel=panels(h.render())[0];
  assert.ok(panel.props.filtered);
  assert.deepEqual(panel.props.options.map(row=>row.course.id),["mit-18-06","oxford-general-philosophy"]);
  h.changeLibraryScope(account);
  assert.equal(panels(h.render()).length,0);
  h.resolveProjection(snapshot);
  assert.equal(panels(h.render()).length,0,"new owner must open their own comparison");
  assert.equal(toggle(h.render())[0].props["aria-expanded"],false);
});

test("known saved cards stay usable and unconfigured device mode is not labelled an outage", () => {
  const snapshot = { ...emptySnapshot(), saved: [learningItem("mit-18-06")] };
  const fallback = createHarness({ params: { tab: "saved" }, snapshot, catalogSource: "local-fixture" }).render();
  assert.deepEqual(visibleCourseIds(fallback), ["mit-18-06"]);
  assert.equal(findElements(fallback, (item) => item.type?.name === "CatalogConnectionNotice").length, 1);
  const local = createHarness({ viewer: unconfiguredGuest, catalogSource: "local-fixture" }).render();
  assert.equal(findElements(local, (item) => item.type?.name === "CatalogConnectionNotice").length, 0);
  assert.equal(findElements(local, (item) => item.type?.name === "EmptyLearningState").length, 1);
});

test("catalog recovery waits for the current learner projection before reporting zero or showing saved results", () => {
  const harness = createHarness({ viewer: account, catalogSource: "local-fixture",
    params: { tab: "saved", query: "선형대수", sort: "title" } });
  harness.recoverCatalog();
  const pending = harness.render();
  assert.equal(findElements(pending, (item) => item.type?.name === "EmptyLearningState").length, 0);
  assert.equal(findElements(pending, (item) => item.type?.name === "LoadingCards").length, 1);
  assert.doesNotMatch(textContent(pending), /0개/);
  harness.resolveProjection({ ...emptySnapshot(), saved: [learningItem("mit-18-06")] });
  assert.deepEqual(visibleCourseIds(harness.render()), ["mit-18-06"]);
  harness.resolveProjection(emptySnapshot());
  assert.equal(findElements(harness.render(), (item) => item.type?.name === "EmptyLearningState").length, 1);
  assert.deepEqual(harness.replacements, []);
});

test("an incomplete account read still shows available records without certifying other tabs as empty", () => {
  const snapshot = { ...emptySnapshot(), inProgress: [learningItem("mit-18-06", "in-progress")] };
  for (const tab of ["in-progress", "saved"]) {
    const tree = createHarness({ viewer: account, status: "degraded", accountReadFailed: true,
      params: { tab }, snapshot }).render();
    assert.deepEqual(visibleCourseIds(tree), tab === "in-progress" ? ["mit-18-06"] : []);
    assert.equal(findElements(tree, (item) => item.type?.name === "EmptyLearningState").length, 0);
    assert.equal(findElements(tree, (item) => item.props?.["aria-label"] === "계정 학습 기록 연결 안내").length, 1);
    assert.doesNotMatch(textContent(tree), /0개/);
  }
});

function declarationsForSelector(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...designSystemSource.matchAll(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^{}]*)\\}`, "g"))]
    .map((match) => Object.fromEntries(match[1].split(";").flatMap((entry) => {
      const separator = entry.indexOf(":");
      return separator < 0 ? [] : [[entry.slice(0, separator).trim(), entry.slice(separator + 1).trim()]];
    })));
}

test("guest loading and failure states do not imply a successful local save", () => {
  const snapshot = { ...emptySnapshot(), saved: [learningItem("mit-18-06")] };
  for (const status of ["idle", "loading", "error"]) {
    const tree = createHarness({ status, snapshot }).render();
    assert.equal(guestNotice(tree).length, 0, status);
    assert.doesNotMatch(textContent(tree), /안전하게 저장 중|이 브라우저에 보관된 학습 기록/, status);
  }
});

test("a truly empty guest library has no redundant sync banner or required account step", () => {
  for (const status of ["ready", "degraded"]) {
    const tree = createHarness({ status }).render();
    assert.equal(guestNotice(tree).length, 0, status);
    const header = findOne(tree, (item) => item.type === "header", "single My Learning header");
    assert.match(textContent(header), /내 학습/, status);
    assert.equal(findElements(tree, (item) => item.props?.["aria-label"] === "로그인해 학습 기록 동기화하기").length, 0);
  }
});

test("only a confirmed, unfiltered empty library replaces search, zero-count tabs and list tools with discovery", () => {
  const toggle = (tree) => findElements(tree, item => item.props?.["aria-controls"] === "my-learning-filter-panel");
  const search = tree => findElements(tree, node => node.type?.name === "LearningSearch");
  const tabs = tree => findElements(tree, node => node.props?.className === "my-learning-tabs");
  for (const viewer of [account, guest, unconfiguredGuest]) {
    for (const tab of ["in-progress", "saved", "completed"]) {
      const empty = createHarness({ viewer, params: { tab } }).render();
      assert.equal(toggle(empty).length, 0);
      assert.equal(search(empty).length, 0);
      assert.equal(tabs(empty).length, 0);
      assert.doesNotMatch(textContent(empty), /0개/);
      const slot = findOne(empty, item => item.type?.name === "EmptyLearningState", "empty library");
      const contents = slot.type(slot.props);
      assert.match(textContent(contents), /강의를 시작하면 여기서 이어볼 수 있어요/);
      assert.match(textContent(contents), /북마크/);
      assert.equal(findOne(contents, item => item.props?.className === "learning-empty-primary", "discovery action").props.href, "/search");
    }
  }
  for (const variant of [{ params: { university: "MIT" } }, { params: { query: "수학" } },
    { params: { sort: "title" } }, { status: "degraded" }, { accountReadFailed: true }, { deviceRecordsProtected: true }]) {
    const tree = createHarness(variant).render();
    assert.equal(toggle(tree).length, 1);
    assert.equal(search(tree).length, 1);
    assert.equal(tabs(tree).length, 1);
    assert.equal(findElements(tree, node => node.props?.emptyLibrary).length, 0);
  }
});

test("clearing the last criterion in an empty library focuses the persistent title before removing search", () => {
  for (const clearAll of [true, false]) {
    const harness = createHarness({ params: { tab: "saved", query: "수학" } });
    const tree = harness.render();
    const title = findOne(tree, node => node.type === "h1", "page heading");
    let focused = 0;
    title.props.ref.current = { focus() { focused++; } };
    assert.equal(title.props.tabIndex, -1);
    const action = findOne(tree, node => node.type?.name === (clearAll ? "EmptyLearningState" : "LearningSearch"), "reset");
    action.props.onClear();
    assert.equal(focused, 1);
    assert.equal(harness.params.get("tab"), "saved");
    const next = harness.render();
    assert.equal(findOne(next, node => node.type === "h1", "same heading").props.ref, title.props.ref);
    assert.equal(findElements(next, node => node.type?.name === "LearningSearch").length, 0);
  }
});

for (const tab of ["in-progress", "saved", "completed"]) {
  test(`a signed-out protected ${tab} view explains recovery instead of claiming the records are gone`, () => {
    const harness = createHarness({ params: { tab }, deviceRecordsProtected: true });
    const tree = harness.render();
    const empty = findOne(tree, (item) => item.type?.name === "EmptyLearningState", "protected view");
    const protectedView = empty.type(empty.props);
    assert.match(textContent(protectedView), /로그인하면 학습 기록을 다시 볼 수 있습니다/);
    assert.match(textContent(protectedView), /삭제되지 않았습니다/);
    assert.doesNotMatch(textContent(protectedView), /학습이 없습니다|콘텐츠가 없습니다/);
    const signIn = findOne(protectedView, (item) => item.type === "button", "recovery sign-in");
    signIn.props.onClick();
    const sheet = findOne(harness.render(), (item) => item.type?.name === "AuthSheet", "auth sheet");
    assert.equal(sheet.props.open, true);
  });
}

test("confirmed local records keep a compact sync notice even when another tab is empty", () => {
  for (const status of ["ready", "degraded"]) {
    for (const state of ["in-progress", "saved", "completed"]) {
      const key = state === "in-progress" ? "inProgress" : state;
      const snapshot = { ...emptySnapshot(), [key]: [learningItem("mit-18-06", state)] };
      const tab = state === "saved" ? "completed" : "saved";
      const harness = createHarness({ params: { tab }, snapshot, status });
      const tree = harness.render();
      const notice = guestNotice(tree);
      assert.equal(notice.length, 1, `${status}: ${state} records, empty ${tab} tab`);
      assert.match(textContent(notice[0]), /이 브라우저에 보관된 학습 기록/);
      assert.equal(findElements(notice[0], (item) => item.type === "h2").length, 0, "optional status is not another content heading");
      assert.deepEqual(visibleCourseIds(tree), []);
      const sync = findOne(notice[0], (item) => item.type === "button", "one explicit sync action");
      sync.props.onClick();
      const auth = findOne(harness.render(), (item) => item.type?.name === "AuthSheet", "auth sheet");
      assert.equal(auth.props.open, true);
      auth.props.onClose();
      assert.equal(findOne(harness.render(), (item) => item.type?.name === "AuthSheet", "closed auth sheet").props.open, false);
    }
  }
});

test("an unconfigured guest sees local scope honestly without an unavailable sync action", () => {
  const snapshot = { ...emptySnapshot(), saved: [learningItem("mit-18-06")] };
  const tree = createHarness({ params: { tab: "saved" }, snapshot, viewer: unconfiguredGuest }).render();
  const notice = guestNotice(tree);
  assert.equal(notice.length, 1);
  assert.match(textContent(notice[0]), /현재 기록은 이 브라우저에서만 볼 수 있습니다/);
  assert.equal(findElements(notice[0], (item) => item.type === "button").length, 0);
  assert.deepEqual(visibleCourseIds(tree), ["mit-18-06"]);
});

test("zero query matches do not hide known saved records or their optional sync action", () => {
  const snapshot = { ...emptySnapshot(), saved: [learningItem("mit-18-06")] };
  const tree = createHarness({ params: { tab: "saved", query: "not-a-course" }, snapshot }).render();
  assert.deepEqual(visibleCourseIds(tree), []);
  assert.equal(guestNotice(tree).length, 1);
  const empty = findOne(tree, (item) => item.type?.name === "EmptyLearningState", "filtered empty state");
  assert.equal(empty.props.filtered, true);
});

test("signed-in degraded state offers an explicit retry without promising an automatic retry", () => {
  const harness = createHarness({ viewer: account, status: "degraded" });
  const tree = harness.render();
  assert.equal(guestNotice(tree).length, 0);
  const notice = findOne(tree, (item) => item.props?.["aria-label"] === "계정 학습 기록 연결 안내", "account connection notice");
  assert.doesNotMatch(textContent(notice), /복구되면|자동|다시 시도합니다|안전한 사본/);
  const retry = findOne(notice, (item) => item.type === "button", "manual retry action");
  assert.match(textContent(retry), /동기화 다시 시도/);
  retry.props.onClick();
  assert.equal(harness.retries, 1);
});

test("signed-in ready state keeps the library primary without guest or connection warnings", () => {
  const tree = createHarness({ viewer: account }).render();
  assert.equal(guestNotice(tree).length, 0);
  assert.equal(findElements(tree, (item) => item.props?.["aria-label"] === "계정 학습 기록 연결 안내").length, 0);
});

test("failed loading retains its explicit retry action without changing learner criteria", () => {
  const harness = createHarness({ params: { tab: "saved", query: "선형대수" }, status: "error" });
  const error = findOne(harness.render(), (item) => item.props?.className === "learning-empty-state is-error", "load error");
  const retry = findOne(error, (item) => item.type === "button", "load retry action");
  retry.props.onClick();
  assert.equal(harness.retries, 1);
  assert.equal(harness.params.get("tab"), "saved");
  assert.equal(harness.params.get("query"), "선형대수");
  assert.deepEqual(harness.replacements, []);
});

test("title sorting is reflected in the result summary rather than a recent-activity claim", () => {
  for (const tab of ["in-progress", "saved", "completed"]) {
    const tree = createHarness({ params: { tab, sort: "title" } }).render();
    const heading = findOne(tree, (item) => item.props?.className === "my-learning-section-heading", "content heading");
    assert.match(textContent(heading), /제목순/);
    assert.doesNotMatch(textContent(heading), /최근 저장 순|최근 완료 순|최근 학습 순/);
  }
});

test("filter disclosure stays attached to the content heading and preserves selected criteria", () => {
  const harness = createHarness({ params: {
    tab: "saved", university: "MIT", subject: "수학", sort: "title", query: "선형대수",
  } });
  let tree = harness.render();
  const getToggle = (value) => findOne(value,
    (item) => item.type === "button" && item.props?.["aria-controls"] === "my-learning-filter-panel",
    "one filter disclosure control");
  assert.equal(getToggle(tree).props.className, "my-learning-filter-toggle");
  assert.equal(getToggle(tree).props["aria-expanded"], false);
  getToggle(tree).props.onClick();
  tree = harness.render();
  assert.equal(getToggle(tree).props["aria-expanded"], true);
  const heading = findOne(tree, (item) => item.props?.className === "my-learning-section-heading", "content heading");
  assert.equal(getToggle(heading).props["aria-expanded"], true);
  const panel = findOne(tree, (item) => item.props?.id === "my-learning-filter-panel", "controlled filter panel");
  assert.match(panel.props.className, /\bis-open\b/);
  for (const [label, name, expected] of [["대학 필터", "university", "MIT"], ["전공 필터", "subject", "수학"], ["정렬", "sort", "title"]]) {
    const field = findOne(panel, (item) => item.type === "select" && item.props?.["aria-label"] === label, label);
    assert.equal(field.props.name, name);
    assert.equal(field.props.value, expected);
  }
  getToggle(tree).props.onClick();
  tree = harness.render();
  assert.equal(getToggle(tree).props["aria-expanded"], false);
  assert.doesNotMatch(findOne(tree, (item) => item.props?.id === "my-learning-filter-panel", "collapsed filter panel").props.className, /\bis-open\b/);
  assert.equal(harness.params.get("query"), "선형대수");
  assert.equal(harness.params.get("university"), "MIT");
  assert.equal(harness.params.get("subject"), "수학");
  assert.equal(harness.params.get("sort"), "title");
  assert.deepEqual(harness.replacements, []);
});

test("compact device-login action retains its 44px minimum target", () => {
  const base = declarationsForSelector('html[data-design-system="v2"] .my-learning-device-notice > button');
  assert.ok(base.length > 0, "scoped device-action rule exists");
  assert.equal(base[0]["min-height"], "44px");
  const guest = declarationsForSelector('html[data-design-system="v2"] .my-learning-device-notice.is-guest > button');
  assert.ok(guest.length > 0, "compact guest override exists");
  for (const declarations of [...base, ...guest]) {
    if (declarations["min-height"] !== undefined) {
      assert.ok(Number.parseFloat(declarations["min-height"]) >= 44, "no device-action override shrinks its minimum height");
    }
    assert.notEqual(declarations.display, "none", "login action remains reachable");
  }
});

test("neutral learning-filter rules preserve a 44px disclosure and explicitly opened panel", () => {
  const toggle = declarationsForSelector('html[data-design-system="v2"] .my-learning-filter-toggle');
  assert.ok(toggle.length > 0, "neutral filter-control rule exists");
  assert.equal(toggle[0]["min-height"], "44px");
  const panel = declarationsForSelector('html[data-design-system="v2"] .my-learning-toolbar');
  assert.ok(panel.some((declarations) => declarations.display === "none"), "collapsed panel is hidden");
  const openPanel = declarationsForSelector('html[data-design-system="v2"] .my-learning-toolbar.is-open');
  assert.ok(openPanel.length > 0, "open modifier has a scoped rule");
  assert.equal(openPanel[0]["margin-bottom"], "14px", "the panel stays separated from the first card");
  const sort = declarationsForSelector('html[data-design-system="v2"] .my-learning-toolbar .my-learning-sort');
  assert.ok(sort.some(rule => rule["grid-column"] === "1 / -1"));
  for (const declarations of openPanel) assert.ok(["flex", "grid"].includes(declarations.display));
});

test("learning-view tabs stay in normal flow rather than overlapping floating global navigation", () => {
  const rules = declarationsForSelector('html[data-design-system="v2"] .my-learning-tabs');
  const positions = rules.filter((declarations) => declarations.position !== undefined);
  assert.ok(positions.length > 0, "v2 overrides inherited sticky tabs");
  assert.ok(["static", "relative"].includes(positions.at(-1).position), "Selection decoration may be positioned, but the tab row remains in normal flow");
  assert.equal(positions.at(-1).top, "auto");
  assert.equal(positions.at(-1)["margin-top"], "24px");
});

test("clearing only search preserves tabs, school, subject, sort and future URL criteria", () => {
  const harness = createHarness({ params: [
    ["tab", "saved"], ["university", "MIT"], ["subject", "수학"],
    ["sort", "title"], ["query", "선형대수"], ["future", "first"], ["future", "second"],
  ] });
  const search = findOne(harness.render(), (item) => item.type?.name === "LearningSearch", "local search");
  search.props.onClear();
  assert.equal(harness.params.has("query"), false);
  for (const [key, value] of [["tab", "saved"], ["university", "MIT"], ["subject", "수학"], ["sort", "title"]]) {
    assert.equal(harness.params.get(key), value);
  }
  assert.deepEqual(harness.params.getAll("future"), ["first", "second"]);
  assert.equal(harness.replacements[0].options.scroll, false);
});

test("clearing all learning conditions preserves the selected tab and unrelated URL criteria", () => {
  const harness = createHarness({ snapshot: { ...emptySnapshot(), saved: [learningItem("mit-18-06")] }, params: {
    tab: "saved", university: "MIT", subject: "수학", sort: "title", query: "선형대수", future: "keep",
  } });
  const tree = harness.render();
  const search = findOne(tree, (item) => item.type?.name === "LearningSearch", "surviving search input");
  let focused = 0;
  search.props.inputRef.current = { focus() { focused += 1; } };
  const clear = findOne(tree, (item) => item.type === "button" && item.props?.className === "my-learning-clear", "clear all learning conditions");
  clear.props.onClick();
  assert.equal(focused, 1);
  for (const key of ["query", "university", "subject", "sort"]) assert.equal(harness.params.has(key), false, key);
  assert.equal(harness.params.get("tab"), "saved");
  assert.equal(harness.params.get("future"), "keep");
  assert.equal(harness.replacements[0].options.scroll, false);
});

test("changing a filter or submitting a query retains every unrelated learning criterion", () => {
  const harness = createHarness({ params: {
    tab: "saved", university: "MIT", subject: "수학", sort: "title", query: "선형대수", future: "keep",
  } });
  const university = findOne(harness.render(), (item) => item.type === "select" && item.props?.["aria-label"] === "대학 필터", "university filter");
  university.props.onChange({ target: { value: "Oxford" } });
  assert.equal(harness.params.get("university"), "Oxford");
  for (const [key, value] of [["tab", "saved"], ["subject", "수학"], ["sort", "title"], ["query", "선형대수"], ["future", "keep"]]) {
    assert.equal(harness.params.get(key), value);
  }
  const search = findOne(harness.render(), (item) => item.type?.name === "LearningSearch", "local search");
  search.props.onSubmit("옥스퍼드 철학");
  assert.equal(harness.params.get("query"), "옥스퍼드 철학");
  assert.equal(harness.params.get("university"), "Oxford");
  assert.equal(harness.params.get("subject"), "수학");
  assert.equal(harness.params.get("sort"), "title");
  assert.equal(harness.params.get("future"), "keep");
});

test("filtered zero-state clear uses the same explicit all-condition reset", () => {
  const harness = createHarness({ snapshot: { ...emptySnapshot(), saved: [learningItem("mit-18-06")] }, params: {
    tab: "completed", university: "MIT", subject: "수학", sort: "title", query: "not-a-course", future: "keep",
  } });
  const empty = findOne(harness.render(), (item) => item.type?.name === "EmptyLearningState", "filtered empty state");
  assert.equal(empty.props.filtered, true);
  const search = findOne(harness.render(), (item) => item.type?.name === "LearningSearch", "surviving search input");
  let focused = 0;
  search.props.inputRef.current = { focus() { focused += 1; } };
  empty.props.onClear();
  assert.equal(focused, 1);
  for (const key of ["query", "university", "subject", "sort"]) assert.equal(harness.params.has(key), false, key);
  assert.equal(harness.params.get("tab"), "completed");
  assert.equal(harness.params.get("future"), "keep");
});

test("return from a saved course keeps the chosen tab and explicitly hands off to its new progress state", () => {
  const snapshot = { ...emptySnapshot(), inProgress: [learningItem("stanford-cs229", "in-progress")] };
  const harness = createHarness({ params: { tab: "saved", sort: "title", future: "keep" }, snapshot,
    hash: "#course-learning-stanford-cs229" });
  harness.render();
  harness.readReturnAnchor();
  const tree = harness.render();
  const notice = findOne(tree, (item) => item.props?.["aria-label"] === "방금 본 강의 위치 안내", "return-state handoff");
  assert.match(textContent(notice), /머신러닝.*진행 중.*학습을 시작하면 저장 목록에서 진행 중으로 이동합니다/s);
  assert.equal(notice.props.id, "course-learning-stanford-cs229");
  const action = findOne(notice, (item) => item.props?.["data-course-return-focus"] !== undefined, "named handoff link");
  const destination = new URL(action.props.href, "https://example.test");
  assert.equal(destination.searchParams.get("tab"), "in-progress");
  assert.equal(destination.searchParams.get("sort"), "title");
  assert.equal(destination.searchParams.get("future"), "keep");
  assert.equal(destination.hash, "#course-learning-stanford-cs229");
  assert.equal(harness.params.get("tab"), "saved", "do not silently switch the selected view");
  assert.deepEqual(harness.replacements, []);
  assert.equal(findElements(tree, (item) => item.type?.name === "EmptyLearningState").length, 0, "do not contradict the handoff with a generic empty-library state");
  assert.match(harness.focusCalls.at(-1)[2], /course-learning-stanford-cs229/);
});

test("return to a course hidden by filters relaxes only the mismatched conditions", () => {
  const item = learningItem("stanford-cs229", "in-progress");
  const snapshot = { ...emptySnapshot(), inProgress: [item] };
  const harness = createHarness({ params: {
    tab: "in-progress", university: "MIT", subject: item.course.subject,
    query: "not-a-course", sort: "title", future: "keep",
  }, snapshot, hash: "#course-learning-stanford-cs229" });
  harness.render();
  harness.readReturnAnchor();
  const notice = findOne(harness.render(), (item) => item.props?.["aria-label"] === "방금 본 강의 위치 안내", "filter recovery");
  assert.match(textContent(notice), /가린 조건만 해제/);
  const action = findOne(notice, (item) => item.type?.name === "Link", "course recovery action");
  assert.match(textContent(action), /조건을 풀고 강의 보기/);
  const target = new URL(action.props.href, "https://example.test");
  assert.equal(target.searchParams.has("university"), false);
  assert.equal(target.searchParams.has("query"), false);
  assert.equal(target.searchParams.get("subject"), item.course.subject);
  assert.equal(target.searchParams.get("sort"), "title");
  assert.equal(target.searchParams.get("future"), "keep");
  assert.equal(target.hash, "#course-learning-stanford-cs229");
});

test("a known course's completion handoff works even with other courses in the original view", () => {
  const snapshot = { ...emptySnapshot(),
    inProgress: [learningItem("mit-18-06", "in-progress")],
    completed: [learningItem("stanford-cs229", "completed")],
  };
  const harness = createHarness({ snapshot, hash: "#course-learning-stanford-cs229" });
  harness.render(); harness.readReturnAnchor();
  const tree = harness.render();
  assert.deepEqual(visibleCourseIds(tree), ["mit-18-06"]);
  const notice = findOne(tree, (item) => item.props?.["aria-label"] === "방금 본 강의 위치 안내", "completion handoff");
  const action = findOne(notice, (item) => item.type?.name === "Link", "completed view action");
  assert.equal(new URL(action.props.href, "https://example.test").searchParams.get("tab"), "completed");
});

test("visible courses, unrelated hashes, and unknown course anchors do not invent recovery notices", () => {
  for (const hash of ["#course-learning-stanford-cs229", "#course-learning-unknown", "#source", ""]) {
    const snapshot = { ...emptySnapshot(), inProgress: [learningItem("stanford-cs229", "in-progress")] };
    const harness = createHarness({ snapshot, hash });
    harness.render(); harness.readReturnAnchor();
    assert.equal(findElements(harness.render(), (item) => item.props?.["aria-label"] === "방금 본 강의 위치 안내").length, 0, hash);
  }
});

test("hash navigation dismisses a stale return notice without changing the library criteria", () => {
  const snapshot = { ...emptySnapshot(), inProgress: [learningItem("stanford-cs229", "in-progress")] };
  const harness = createHarness({ params: { tab: "saved" }, snapshot, hash: "#course-learning-stanford-cs229" });
  harness.render(); harness.readReturnAnchor();
  assert.equal(findElements(harness.render(), (item) => item.props?.["aria-label"] === "방금 본 강의 위치 안내").length, 1);
  harness.changeHash("#source");
  assert.equal(findElements(harness.render(), (item) => item.props?.["aria-label"] === "방금 본 강의 위치 안내").length, 0);
});

test("an empty learning view offers matching courses in another own-library tab", () => {
  const snapshot = { ...emptySnapshot(), saved: [learningItem("stanford-cs229")],
    completed: [learningItem("mit-18-06", "completed")] };
  const harness = createHarness({ params: { tab: "in-progress", query: "머신러닝", future: "keep" }, snapshot });
  const empty = findOne(harness.render(), (item) => item.type?.name === "EmptyLearningState", "empty view");
  assert.equal(empty.props.alternateView.label, "저장됨에서 1개 보기");
  const href = new URL(empty.props.alternateView.href, "https://example.test");
  assert.equal(href.searchParams.get("tab"), "saved");
  assert.equal(href.searchParams.get("query"), "머신러닝");
  assert.equal(href.searchParams.get("future"), "keep");
  const rendered = empty.type(empty.props);
  assert.match(textContent(rendered), /저장됨에서 1개 보기/);
  assert.equal(harness.replacements.length, 0);
});

test("alternate-view recovery does not advertise courses that fail the active query or school", () => {
  const snapshot = { ...emptySnapshot(), saved: [learningItem("stanford-cs229")] };
  for (const criteria of [{ query: "not-a-course" }, { university: "MIT" }]) {
    const empty = findOne(createHarness({ params: { tab: "in-progress", ...criteria }, snapshot }).render(),
      (item) => item.type?.name === "EmptyLearningState", "no matching alternate view");
    assert.equal(empty.props.alternateView, undefined);
  }
});

test("library cards put a named restore-focus learning action ahead of secondary progress metadata", () => {
  const tree = createHarness({ snapshot: { ...emptySnapshot(), inProgress: [learningItem("stanford-cs229", "in-progress")] } }).render();
  const card = findOne(tree, (item) => item.type?.name === "LearningCard", "learning card");
  const rendered = card.type(card.props);
  const action = findOne(rendered, (item) => item.props?.className === "learning-primary-action", "primary action");
  assert.equal(action.props["data-course-return-focus"], true);
  assert.match(action.props["aria-label"], /머신러닝.*이어서 학습/);
  const copy = findOne(rendered, (item) => item.props?.className === "learning-card-copy", "card content");
  const children = copy.props.children.flat(Infinity).filter(Boolean);
  assert.ok(children.findIndex((item) => item.props?.className === "learning-card-actions")
    < children.findIndex((item) => item.props?.className === "learning-progress-block"));
});

test("a completed course keeps its replay target separate from its earlier note and return context", () => {
  const item = learningItem("mit-18-06", "completed");
  const [annotated, last] = item.course.syllabus;
  item.lessonId = last.id;
  item.lessonTitle = last.title;
  item.notesCount = 1;
  item.noteLessons = [{ lessonId: annotated.id, count: 1 }];
  const tree = createHarness({ params: { tab: "completed", sort: "title" },
    snapshot: { ...emptySnapshot(), completed: [item] } }).render();
  const card = findOne(tree, (node) => node.type?.name === "LearningCard", "learning card");
  const rendered = card.type(card.props);
  const replay = findOne(rendered, (node) => node.props?.["data-course-return-focus"], "replay remains the return focus");
  assert.equal(new URL(replay.props.href, "https://openbound.invalid").pathname, `/learn/${item.course.id}/${last.id}`);
  const review = findOne(rendered, (node) => node.type?.name === "LearningNoteReview", "completed note disclosure");
  assert.equal(review.props.item.noteLessons[0].lessonId, annotated.id);
  assert.equal(review.props.currentCourse.id, item.course.id);
  assert.equal(review.props.viewerId, null);
  assert.equal(review.props.entryContext.href, `/my-learning?tab=completed&sort=title#course-learning-${item.course.id}`);
});

test("a completed card without notes or without its account does not offer a note disclosure", () => {
  for (const item of [learningItem("mit-18-06", "completed"), {
    ...learningItem("mit-18-06", "completed"), storageScope: "account", notesCount: 1,
  }]) {
    const tree = createHarness({ params: { tab: "completed" },
      snapshot: { ...emptySnapshot(), completed: [item] } }).render();
    const card = findOne(tree, (node) => node.type?.name === "LearningCard", "learning card");
    assert.equal(findElements(card.type(card.props), (node) => node.type?.name === "LearningNoteReview").length, 0);
  }
});

function renderedLearningCard(tree, courseId) {
  const card = findOne(tree, (node) => node.type?.name === "LearningCard" && node.props.item.course.id === courseId, "learning card");
  return card.type(card.props);
}

test("saved cards distinguish introductions, partial recordings and full courses before entering", () => {
  for (const [id, action, scope] of [
    ["mit-8-01sc", "목차에서 확인", "소개 영상만 6개 연결"],
    ["yale-phys-200", "학습 시작", "일부 연결 · 6/24회차"],
    ["oxford-general-philosophy", "학습 시작", "전편 연결 · 8회차"],
  ]) {
    const item = learningItem(id);
    const tree = createHarness({ params: { tab: "saved" }, snapshot: { ...emptySnapshot(), saved: [item] } }).render();
    const card = renderedLearningCard(tree, id);
    const primary = primaryLearningAction(card);
    assert.ok(primary.props["aria-label"].endsWith(" " + action));
    const target = new URL(primary.props.href, "https://example.invalid");
    if (id === "mit-8-01sc") {
      assert.equal(target.pathname, "/courses/" + id);
      assert.equal(target.hash, "#syllabus");
    } else assert.equal(target.pathname, "/learn/" + id + "/" + item.lessonId);
    assert.equal(target.searchParams.get("returnTo"), "/my-learning?tab=saved#course-learning-" + id);
    assert.ok(textContent(card).includes(scope));
  }
});

function primaryLearningAction(tree) {
  return findOne(tree, (node) => node.props?.["data-course-return-focus"] === true, "primary action restores library focus");
}

const rollingId = "yale-devn-1150-fall-2026";
const rollingCourse = getLocalQaCatalog("current").courses.find((course) => course.id === rollingId);
const rollingItem = {
  ...learningItem("yale-psyc-110", "in-progress"),
  course: rollingCourse,
  lessonId: "lecture-18",
  lessonTitle: "The Yale Curriculum",
  completedCount: 17,
  progressPercent: 94,
  rollingArrival: { lessonId: "lecture-18", previousCompletedCount: 17, lectureNumber: 18 },
  notesCount: 1,
  noteLessons: [{ lessonId: "lecture-2", count: 1 }],
};

test("verified new episode keeps a named direct action and read-only prior notes on the active card", () => {
  const harness = createHarness({ viewer: unconfiguredGuest, currentCourses: [rollingCourse],
    snapshot: { ...emptySnapshot(), inProgress: [rollingItem] } });
  const card = renderedLearningCard(harness.render(), rollingId);
  const action = primaryLearningAction(card);
  assert.match(action.props["aria-label"], /대학 교육의 목적 18강 열기/);
  assert.match(action.props.href, new RegExp(`^/learn/${rollingId}/lecture-18\\?`));
  assert.match(textContent(card), /새 회차 추가 · 18강 The Yale Curriculum/);
  assert.match(textContent(card), /현재 공개분.*17.*18.*완료/);
  const review = findOne(card, (node) => node.type?.name === "LearningNoteReview", "old note review is still an action");
  assert.deepEqual(review.props.item.noteLessons, [{ lessonId: "lecture-2", count: 1 }]);
});

test("an old Completed filter keeps its URL view and hands off to the one active arrival", () => {
  const params = { tab: "completed", university: "Yale", query: "대학 교육", sort: "title" };
  const harness = createHarness({ params, viewer: unconfiguredGuest, currentCourses: [rollingCourse],
    snapshot: { ...emptySnapshot(), inProgress: [rollingItem] } });
  const tree = harness.render();
  const notice = findOne(tree, (node) => node.props?.["aria-label"] === "새 회차가 추가된 과정", "completion arrival notice");
  assert.match(textContent(notice), /대학 교육의 목적 · 18강 추가/);
  assert.match(textContent(notice), /기존 공개분 17강 완료 기록은 그대로/);
  assert.deepEqual(visibleCourseIds(tree), [], "do not repeat the course as a completed card");
  assert.equal(harness.params.get("tab"), "completed");
  const link = findOne(notice, (node) => typeof node.props?.href === "string", "in-progress handoff");
  const href = new URL(link.props.href, "http://localhost");
  assert.equal(href.searchParams.get("tab"), "in-progress");
  assert.equal(href.searchParams.get("university"), "Yale");
  assert.equal(href.searchParams.get("query"), "대학 교육");
  assert.equal(href.hash, `#course-learning-${rollingId}`);
});

test("a rolling course with a saved position uses the ordinary continue action", () => {
  const progress = { ...rollingItem, positionSeconds: 37, rollingArrival: undefined };
  const snapshot = { ...emptySnapshot(), inProgress: [progress] };
  const card = renderedLearningCard(createHarness({ snapshot, currentCourses: [rollingCourse] }).render(), rollingId);
  assert.match(primaryLearningAction(card).props["aria-label"], /0:37부터 이어보기/);
  assert.doesNotMatch(textContent(card), /새 회차 추가/);
});

test("a current unavailable resume opens recovery and preserves the exact filtered card and recorded progress", () => {
  const item = learningItem("mit-8-01sc", "in-progress");
  const [savedLesson, alternative] = item.course.syllabus;
  assert.equal(savedLesson.availability, "official-source", "the retained projection predates the availability change");
  assert.equal(alternative.availability, "official-source");
  Object.assign(item, { positionSeconds: 82, completedCount: 2, progressPercent: 33,
    notesCount: 1, noteLessons: [{ lessonId: savedLesson.id, count: 1 }] });
  Object.freeze(item);
  const original = structuredClone(item);
  const current = { ...item.course, syllabus: [{ ...savedLesson, availability: "temporarily-unavailable" }, ...item.course.syllabus.slice(1)] };
  const params = { tab: "in-progress", university: "MIT", subject: "물리학", sort: "title", query: "고전역학", future: "keep" };
  const snapshot = { ...emptySnapshot(), inProgress: [item] };
  const harness = createHarness({ params, snapshot, currentCourses: [current] });
  const card = findOne(harness.render(), (node) => node.type?.name === "LearningCard", "existing card");
  const rendered = card.type(card.props);
  const action = primaryLearningAction(rendered);
  const href = new URL(action.props.href, "https://openbound.invalid");
  assert.equal(href.pathname, `/courses/${current.id}`);
  assert.equal(href.hash, "", "open the existing recovery hero, not an automatic alternative or anchored scroll past it");
  const context = courseEntryContext.readCourseEntryContext(Object.fromEntries(href.searchParams));
  const returnTo = `/my-learning?${new URLSearchParams(params)}#${rendered.props.id}`;
  assert.deepEqual(context, { kind: "learning", label: "내 학습", href: returnTo });
  assert.ok(action.props["aria-label"].endsWith("과정 정보 보기"));
  const message = findOne(rendered, (node) => node.props?.id === action.props["aria-describedby"], "named blocked status");
  assert.ok(textContent(message).includes(savedLesson.title));
  assert.match(textContent(message), /현재 재생 불가.*저장 위치 1:22/);
  assert.equal(findOne(rendered, (node) => node.props?.role === "progressbar", "progress remains").props["aria-valuenow"], 33);
  const review = findOne(rendered, (node) => node.type?.name === "LearningNoteReview", "the unavailable lecture keeps its notebook");
  assert.deepEqual(review.props.item.noteLessons, [{ lessonId: savedLesson.id, count: 1 }]);
  assert.equal(review.props.currentCourse.syllabus[0].availability, "temporarily-unavailable");
  assert.equal(findElements(rendered, (node) => node.props?.href?.startsWith("/learn/")).length, 0);

  const returned = new URL(context.href, href.origin);
  const returnHarness = createHarness({ params: returned.searchParams, hash: returned.hash, snapshot, currentCourses: [current] });
  returnHarness.render();
  returnHarness.readReturnAnchor();
  const returnedCard = findOne(returnHarness.render(), (node) => node.type?.name === "LearningCard", "returned card");
  const returnedRender = returnedCard.type(returnedCard.props);
  assert.equal(returnedRender.props.id, rendered.props.id);
  assert.equal(primaryLearningAction(returnedRender).props.href, action.props.href);
  assert.ok(returnHarness.focusCalls.at(-1)[2].endsWith(`:${rendered.props.id}`));
  assert.equal(returnHarness.replacements.length, 0, "no filter or tab rewrite required");
  assert.deepEqual(item, original);
  assert.equal(harness.replacements.length, 0);

  const playable = createHarness({ params, snapshot, currentCourses: [item.course] });
  const restored = findOne(playable.render(), (node) => node.type?.name === "LearningCard", "same record when playable");
  const restoredAction = primaryLearningAction(restored.type(restored.props));
  assert.equal(restoredAction.props.href, courseEntryContext.buildLearningHref(current.id, savedLesson.id, context));
  assert.match(textContent(restoredAction), /1:22부터 이어보기/);
});

test("unavailable replay keeps the completed note disclosure and its original lesson references", () => {
  const item = learningItem("mit-18-06", "completed");
  item.notesCount = 1;
  item.noteLessons = [{ lessonId: item.lessonId, count: 1 }];
  item.completedCount = item.course.syllabus.length;
  const current = { ...item.course, syllabus: item.course.syllabus.map((lesson) => lesson.id === item.lessonId
    ? { ...lesson, availability: "temporarily-unavailable" } : lesson) };
  const tree = createHarness({ params: { tab: "completed" }, snapshot: { ...emptySnapshot(), completed: [item] }, currentCourses: [current] }).render();
  const card = findOne(tree, (node) => node.type?.name === "LearningCard", "completed card");
  const rendered = card.type(card.props);
  const action = primaryLearningAction(rendered);
  assert.equal(new URL(action.props.href, "https://openbound.invalid").pathname, `/courses/${current.id}`);
  const review = findOne(rendered, (node) => node.type?.name === "LearningNoteReview", "note disclosure remains available");
  assert.equal(review.props.item, item);
  assert.equal(review.props.currentCourse, current);
  assert.equal(review.props.item.noteLessons[0].lessonId, item.lessonId);
  assert.equal(review.props.viewerId, null);
  assert.match(textContent(rendered), new RegExp(`필수 회차\\s+${item.completedCount}\\s*개 완료`));
});

test("saved seminars retain course and playback links without a separate watch-history surface", () => {
  const item = learningItem("stanford-gsb-leadership-divisive-times-2026", "saved");
  assert.equal(item.course.catalogFormat, "seminar_series");
  const snapshot = { ...emptySnapshot(), saved: [item] };
  const saved = createHarness({ params: { tab: "saved" }, snapshot }).render();
  const card = renderedLearningCard(saved, item.course.id);
  const action = primaryLearningAction(card);
  assert.equal(new URL(action.props.href, "https://openbound.invalid").pathname, `/learn/${item.course.id}/${item.lessonId}`);
  assert.ok(findElements(card, (node) => node.props?.href?.startsWith(`/courses/${item.course.id}`)).length > 0);
  assert.doesNotMatch(textContent(card), /시청 이력|시청 기록|시청한 회차/);
  const completed = createHarness({ params: { tab: "completed" }, snapshot }).render();
  assert.deepEqual(visibleCourseIds(completed), []);
});

test("mixed outline: the next required class is distinct from the reviewed intro, a checkpoint and the rest of the course", () => {
  const baseline = learningItem("mit-8-01sc", "in-progress");
  const course = withLocalOutlineReview(catalog).courses.find(item => item.id === baseline.course.id);
  for (const [id, seconds, expected] of [
    ["lesson-0-1", 0, "본강 시작 · 0.1강"], ["week-2", 43, "0:43부터 이어보기"],
    ["lesson-0-1", 12, "0:12부터 이어보기"], ["lesson-0-2", 0, "이어서 학습"],
  ]) {
    const item = { ...baseline, course, completedCount: 0, lessonId: id, positionSeconds: seconds };
    const view = createHarness({currentCourses:[course],snapshot:{...emptySnapshot(),inProgress:[item]}}).render();
    const card = renderedLearningCard(view, course.id);
    const action = primaryLearningAction(card);
    assert.equal(textContent(action).trim(), expected);
    assert.ok(new URL(action.props.href, "https://openbound.invalid").pathname.endsWith("/"+id));
    if (id === "week-2") assert.match(textContent(card), /2주차 소개 · 선택/);
  }
});

test("resume cards follow official source labels, never the revised outline index", () => {
  const baseline = learningItem("mit-8-701", "in-progress");
  const [first, second] = baseline.course.syllabus;
  for (const [sourceLabel, label, optional] of [
    ["Lecture 1.4", "1.4강", false], ["Lecture 4.10", "4.10강", false],
    ["Lecture 24b", "24b강", false], ["Lesson 3.5b", "3.5b강", false],
    ["Week 2", "2주차", true], ["Overview", "", false],
  ]) {
    const changed = { ...first, sourceLabel, optional, title: "Updated label" };
    const current = { ...baseline.course, syllabus: [second, changed] };
    const item = { ...baseline, completedCount: 1, lessonId: first.id, positionSeconds: 0 };
    const view = createHarness({ currentCourses: [current], snapshot: { ...emptySnapshot(), inProgress: [item] } }).render();
    const card = renderedLearningCard(view, item.course.id);
    const action = primaryLearningAction(card);
    assert.equal(textContent(action).trim(), label ? label + " 이어서 학습" : "이어서 학습");
    assert.equal(new URL(action.props.href, "https://openbound.invalid").pathname, "/learn/" + current.id + "/" + first.id);
    const state = findOne(card, node => node.props?.className === "learning-state-line", "resume line");
    assert.ok(textContent(state).includes([label, optional && "선택", changed.title, "이 기기"].filter(Boolean).join(" · ")));
    assert.doesNotMatch(textContent(state), /번째 회차/);
  }
});

test("regular course cards do not promise an unsupported checkpoint or external playback", () => {
  const baseline = learningItem("mit-8-01sc", "in-progress");
  const [lesson, other] = baseline.course.syllabus;
  const changeLesson = (playback) => ({
    ...baseline.course, syllabus: [{ ...lesson, playback }, ...baseline.course.syllabus.slice(1)],
  });
  const externalCourse = changeLesson({
    kind: "external", sourceUrl: lesson.playback.sourceUrl,
    providerLabel: lesson.playback.providerLabel, verifiedAt: lesson.playback.verifiedAt, reason: "embed-disabled",
  });
  const changedVideoCourse = changeLesson(other.playback);
  const checks = [
    { current: baseline.course, seconds: 4, expected: "1주차 이어서 학습" },
    { current: baseline.course, seconds: 5, expected: "0:05부터 이어보기" },
    { current: baseline.course, seconds: Infinity, expected: "1주차 이어서 학습" },
    { current: changedVideoCourse, seconds: 51, expected: "1주차 이어서 학습" },
    { current: externalCourse, seconds: 51, expected: "공식 출처 안내 보기" },
  ];
  for (const { current, seconds, expected } of checks) {
    const item = Object.freeze({ ...baseline, positionSeconds: seconds, completedCount: 1, progressPercent: 17,
      notesCount: 1, noteLessons: [{ lessonId: lesson.id, count: 1 }] });
    const tree = createHarness({ currentCourses: [current], snapshot: { ...emptySnapshot(), inProgress: [item] } }).render();
    const rendered = renderedLearningCard(tree, item.course.id);
    const action = primaryLearningAction(rendered);
    assert.equal(action.props["aria-label"], `고전역학 ${expected}`);
    assert.equal(new URL(action.props.href, "https://openbound.invalid").pathname, `/learn/${current.id}/${lesson.id}`);
    const review = findOne(rendered, (node) => node.type?.name === "LearningNoteReview", "ordinary in-progress courses have a searchable notebook");
    assert.deepEqual(review.props.item.noteLessons, [{ lessonId: lesson.id, count: 1 }]);
    assert.equal(review.props.currentCourse, current);
    assert.equal(item.positionSeconds, seconds);
  }
});

test("clearing library search returns focus to the same input without remounting it on a URL query update", () => {
  const harness = createHarness({ snapshot: { ...emptySnapshot(), saved: [learningItem("mit-18-06")] },
    params: { tab: "saved", query: "심리학", future: "keep" } });
  const search = findOne(harness.render(), (item) => item.type?.name === "LearningSearch", "search component");
  assert.equal(search.key, undefined, "URL updates must not replace the focused input DOM node");
  const rendered = search.type(search.props);
  const input = findOne(rendered, (item) => item.type === "input", "search input");
  let focused = 0;
  input.props.ref.current = { focus() { focused += 1; } };
  const clear = findOne(rendered, (item) => item.props?.["aria-label"] === "검색어 지우기", "clear input action");
  clear.props.onClick();
  assert.equal(focused, 1);
  assert.equal(harness.params.has("query"), false);
  assert.equal(harness.params.get("tab"), "saved");
  assert.equal(harness.params.get("future"), "keep");
  const updatedSearch = findOne(harness.render(), (item) => item.type?.name === "LearningSearch", "same search component");
  const updatedInput = findOne(updatedSearch.type(updatedSearch.props), (item) => item.type === "input", "cleared search input");
  assert.equal(updatedInput.props.value, "");
  assert.equal(updatedInput.props.ref, input.props.ref, "the input ref survives clearing the URL criteria");
});
