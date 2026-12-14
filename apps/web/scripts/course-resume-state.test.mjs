import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { createClient as createFixtureClient } from "@supabase/supabase-js";
import { courses, getLocalHomeCatalog } from "../src/data/catalog.ts";
import { withLocalOutlineReview } from "../src/data/local-outline-review.ts";
import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";
import * as courseCoverage from "../src/data/course-coverage.ts";
import * as courseEntryContext from "../src/data/course-entry-context.ts";
import * as courseLocalization from "../src/data/course-localization.ts";
import * as courseStudyFacts from "../src/data/course-study-facts.ts";
import * as courseOutline from "../src/data/course-outline.ts";
import * as learnerMaterials from "../src/data/learner-materials.ts";
import * as learningProgressModel from "../src/lib/learning/learning-progress-model.ts";
import {
  LOCAL_LEARNER_OWNER_KEY,
  LOCAL_NOTES_KEY_PREFIX,
  LOCAL_PROGRESS_KEY,
  LOCAL_SAVED_COURSES_KEY,
  inspectLearnerDeviceSnapshotValue,
  isLearnerDeviceSnapshotAccessible,
  readAvailableLearnerDeviceSnapshot,
} from "../src/lib/learning/local-learner-data.ts";
import {
  createCourseResumeLoadingState,
  getCourseResumeScopeKey,
  reduceCourseResumeState,
  selectCourseResumeState,
} from "../src/components/course/course-resume-state.ts";

function deferred() {
  let resolve;
  const promise = new Promise((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

const jsx = (type, props, key) => ({ type, props, key });
const component = (name) => ({ [name]: () => null })[name];
const Fragment = Symbol("Fragment");

function findElements(tree, predicate) {
  if (Array.isArray(tree)) {
    return tree.flatMap((child) => findElements(child, predicate));
  }
  if (!tree || typeof tree !== "object") return [];
  return [
    ...(predicate(tree) ? [tree] : []),
    ...findElements(tree.props?.children, predicate),
  ];
}

function textContent(tree) {
  if (typeof tree === "string" || typeof tree === "number") {
    return String(tree);
  }
  if (Array.isArray(tree)) return tree.map(textContent).join("");
  if (!tree || typeof tree !== "object") return "";
  return textContent(tree.props?.children);
}

function createHookRuntime() {
  const slots = [];
  let cursor = 0;
  let pendingEffects = [];
  let needsRender = false;
  let renderComponent;
  let currentTree;

  const schedule = () => {
    needsRender = true;
  };
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) {
        slots[index] = {
          kind: "state",
          value: typeof initial === "function" ? initial() : initial,
        };
      }
      const setState = (next) => {
        const previous = slots[index].value;
        const value = typeof next === "function" ? next(previous) : next;
        if (Object.is(previous, value)) return;
        slots[index].value = value;
        schedule();
      };
      return [slots[index].value, setState];
    },
    useReducer(reducer, initialArg, initializer) {
      const index = cursor++;
      if (!slots[index]) {
        slots[index] = {
          kind: "reducer",
          value: initializer ? initializer(initialArg) : initialArg,
        };
      }
      const dispatch = (action) => {
        const previous = slots[index].value;
        const value = reducer(previous, action);
        if (Object.is(previous, value)) return;
        slots[index].value = value;
        schedule();
      };
      return [slots[index].value, dispatch];
    },
    useRef(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { kind: "ref", value: { current: initial } };
      return slots[index].value;
    },
    useEffect(effect, dependencies) {
      const index = cursor++;
      const previous = slots[index];
      const changed = !previous ||
        dependencies === undefined ||
        previous.dependencies === undefined ||
        dependencies.length !== previous.dependencies.length ||
        dependencies.some(
          (dependency, dependencyIndex) =>
            !Object.is(dependency, previous.dependencies[dependencyIndex]),
        );
      if (!previous) {
        slots[index] = {
          kind: "effect",
          dependencies,
          cleanup: null,
        };
      } else {
        previous.dependencies = dependencies;
      }
      if (changed) pendingEffects.push({ index, effect });
    },
  };

  const renderOnce = () => {
    cursor = 0;
    pendingEffects = [];
    currentTree = renderComponent();
    for (const { index, effect } of pendingEffects) {
      slots[index].cleanup?.();
      const cleanup = effect();
      slots[index].cleanup = typeof cleanup === "function" ? cleanup : null;
    }
  };

  return {
    react,
    unmount() {
      for (const slot of slots) slot?.cleanup?.();
    },
    setRenderComponent(render) {
      renderComponent = render;
    },
    async flush() {
      let passes = 0;
      do {
        needsRender = false;
        renderOnce();
        for (let microtask = 0; microtask < 6; microtask += 1) {
          await Promise.resolve();
        }
        passes += 1;
        assert.ok(passes < 20, "CourseDetail hook harness did not settle");
      } while (needsRender);
      return currentTree;
    },
  };
}

const courseDetailSource = ts.transpileModule(
  readFileSync(
    new URL("../src/components/course/course-detail.tsx", import.meta.url),
    "utf8",
  ),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  },
).outputText;

const deviceLifecycleSource = ts.transpileModule(
  readFileSync(new URL("../src/lib/learning/device-learning-events.ts", import.meta.url), "utf8"),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
).outputText;

const testCourse = {
  id: "course-a",
  title: "테스트 과정",
  university: "Openbound University",
  courseCode: "OB-101",
  subject: "컴퓨터과학",
  academicStage: "undergraduate",
  catalogFormat: "course",
  source: "Official source",
  sourceUrl: "https://example.test/course",
  image: "/course.jpg",
  imagePosition: "center",
  edition: "2026",
  level: "입문",
  description: "통합 테스트 과정 설명",
  instructors: ["Test Instructor"],
  lessons: 2,
  completeness: "2강 전체",
  totalDuration: "2시간",
  materials: ["강의 영상"],
  lastVerified: "2026-10-11",
  learningOutcomes: ["첫 번째 학습 목표"],
  audience: "입문 학습자",
  prerequisites: "없음",
  syllabus: [
    { id: "lesson-1", sourceLabel: "1강", title: "첫 강의", duration: "10:00" },
    { id: "lesson-2", sourceLabel: "2강", title: "둘째 강의", duration: "12:00" },
  ],
};

function createCourseDetailHarness({
  course = testCourse,
  remoteLoad,
  migrateProgress = async () => true,
  remoteBindings = true,
  viewer = { id: "viewer-1", email: null, displayName: null },
  localInspection = { kind: "missing", progress: {} },
  localOwnership = { kind: "empty" },
  saveReady = true,
  saveCourse = async () => ({ ok: true, synced: false }),
  preserveEntryContext = false,
  geometry,
  entryContext = { kind: "search", label: "테스트 검색", href: "/search?q=test#course-a" },
} = {}) {
  const hooks = createHookRuntime();
  const detailModule = { exports: {} };
  let animationFrame = 0;
  let snapshotReads = 0;
  let currentLocalInspection = localInspection;
  const events = new Map();
  const frames = new Map();
  const browserWindow = {
    location: {
      search: "",
      hash: "",
      href: "https://openbound.test/courses/course-a",
    },
    history: { replaceState() {} },
    innerHeight: 900,
    get scrollY() { return geometry?.scrollY ?? 0; },
    addEventListener(name, callback) {
      const listeners = events.get(name) ?? new Set();
      listeners.add(callback);
      events.set(name, listeners);
    },
    removeEventListener(name, callback) { events.get(name)?.delete(callback); },
    requestAnimationFrame(callback) {
      animationFrame += 1;
      frames.set(animationFrame, callback);
      return animationFrame;
    },
    cancelAnimationFrame(id) { frames.delete(id); },
    setTimeout() {
      return 1;
    },
    clearTimeout() {},
  };
  const context = vm.createContext({
    module: detailModule,
    exports: detailModule.exports,
    URL,
    URLSearchParams,
    window: browserWindow,
    document: {
      getElementById: (id) => geometry && Object.hasOwn(geometry.tops, id)
        ? { id, getBoundingClientRect: () => ({ top: geometry.tops[id] - geometry.scrollY }) } : null,
      documentElement: { scrollHeight: geometry?.height ?? 0 },
      visibilityState: "visible", addEventListener() {}, removeEventListener() {},
    },
    performance: { now: () => 0 },
  });
  context.require = (name) => {
    if (name === "react/jsx-runtime") return { Fragment, jsx, jsxs: jsx };
    if (name === "react") return hooks.react;
    if (name === "next/image") {
      return { __esModule: true, default: component("Image") };
    }
    if (name === "next/link") {
      return { __esModule: true, default: component("Link") };
    }
    if (name === "@phosphor-icons/react") {
      return new Proxy({}, { get: (_, key) => component(String(key)) });
    }
    if (name === "@/data/course-localization") return courseLocalization;
    if (name === "@/data/course-coverage") return courseCoverage;
    if (name === "@/data/course-study-facts") return courseStudyFacts;
    if (name === "@/data/course-outline") return courseOutline;
    if (name === "@/data/learner-materials") return learnerMaterials;
    if (name === "@/components/course/course-resume-state") {
      return {
        createCourseResumeLoadingState,
        getCourseResumeScopeKey,
        reduceCourseResumeState,
        selectCourseResumeState,
      };
    }
    if (name === "@/data/catalog-navigation") {
      return {
        getCatalogFormatLabel: () => "강의",
        getCourseEditionLabel: (edition) => edition,
        getSubjectEntryByName: () => null,
      };
    }
    if (name === "@/data/course-entry-context") {
      if (preserveEntryContext) return courseEntryContext;
      return {
        ...courseEntryContext,
        buildCourseDetailHref: (courseId) => `/courses/${courseId}`,
        buildLearningHref: (courseId, lessonId) =>
          `/learn/${courseId}/${lessonId}`,
        getCourseEntryGlobalSection: () => "search",
        isCourseEntryContextCompatibleWithStage: () => true,
      };
    }
    if (name === "@/lib/learning/local-progress") {
      return {
        inspectLearningProgress: () => currentLocalInspection,
        LEARNING_PROGRESS_KEY: LOCAL_PROGRESS_KEY,
      };
    }
    if (name === "@/lib/learning/device-learning-events") {
      return vm.runInContext(`(function (exports, require) { ${deviceLifecycleSource}\nreturn exports; })`, context)({}, (dependency) => {
        assert.equal(dependency, "./local-learner-data.ts");
        return { LOCAL_LEARNER_OWNER_KEY, LOCAL_NOTES_KEY_PREFIX, LOCAL_PROGRESS_KEY, LOCAL_SAVED_COURSES_KEY };
      });
    }
    if (name === "@/lib/learning/local-learner-data") {
      return {
        readAvailableLearnerDeviceSnapshot: () => {
          snapshotReads += 1;
          return { key: "openbound.learning:v1", scopes: [] };
        },
        getLocalLearnerOwnership: () => localOwnership,
        inspectLearnerDeviceSnapshotValue: () => ({ kind: "available", value: null }),
        isLearnerDeviceSnapshotAccessible: () => true,
      };
    }
    if (name === "@/lib/learning/remote-learning") {
      return {
        hasRemoteLearningBindings: () => remoteBindings,
        loadRemoteCourseProgress: (...args) => remoteLoad?.(...args),
        migrateLocalCourseProgress: migrateProgress,
      };
    }
    if (name === "@/lib/learning/learning-progress-model") {
      return learningProgressModel;
    }
    if (name === "@/lib/learning/use-saved-courses") {
      return {
        useSavedCourses: () => ({
          savedIds: new Set(),
          ready: saveReady,
          setCourseSaved: saveCourse,
        }),
      };
    }
    if (name === "@/components/navigation/use-global-search-shortcut") {
      return { useGlobalSearchShortcut: () => {} };
    }
    const namedComponents = {
      "@/components/course/course-outline-finder": "CourseOutlineFinder",
      "@/components/navigation/discovery-top-shell": "DiscoveryTopShell",
      "@/components/auth/auth-sheet": "AuthSheet",
      "@/components/discovery/global-course-search": "GlobalCourseSearch",
      "@/components/discovery/catalog-connection-notice": "CatalogConnectionNotice",
      "@/components/media/course-thumbnail-image": "CourseThumbnailImage",
      "@/components/ui/course-save-button": "CourseSaveButton",
      "@/components/ui/navigation-selection-indicator": "NavigationSelectionIndicator",
    };
    if (name in namedComponents) {
      return { [namedComponents[name]]: component(namedComponents[name]) };
    }
    throw new Error(`Unexpected CourseDetail test import: ${name}`);
  };
  vm.runInContext(courseDetailSource, context);
  hooks.setRenderComponent(() => detailModule.exports.CourseDetail({
    course,
    catalog: { source: "published" },
    relatedCourses: [],
    entryContext,
    viewer,
    authConfigured: true,
  }));
  return {
    ...hooks,
    getSnapshotReads: () => snapshotReads,
    setLocalInspection: (inspection) => { currentLocalInspection = inspection; },
    fireBrowserEvent(name, event) {
      for (const listener of events.get(name) ?? []) listener(event);
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback();
    },
  };
}

function primaryLearningLinks(tree) {
  return findElements(
    tree,
    (element) =>
      element.type?.name === "Link" &&
      element.props?.className === "primary-action" &&
      element.props.href?.startsWith("/learn/"),
  );
}

test("the active section reaches the last source block at the scroll limit and follows scrolling back to materials", async () => {
  const geometry = { scrollY: 510, height: 1850, tops: { overview: 300, syllabus: 590, materials: 1020, source: 1350 } };
  const harness = createCourseDetailHarness({ viewer: null, remoteBindings: false, geometry });
  await harness.flush();
  const current = async (y) => {
    geometry.scrollY = y;
    harness.fireBrowserEvent("scroll");
    const [active] = findElements(await harness.flush(), node => node.props?.["aria-current"] === "location");
    return active?.props.href;
  };
  assert.equal(await current(510), "#syllabus");
  assert.equal(await current(800), "#materials");
  assert.equal(await current(950), "#source");
  assert.equal(await current(800), "#materials");
  harness.unmount();
});

test("course detail keeps source items, linked rows and completion count separate", async () => {
  const course = courses.find((item) => item.id === "yale-phys-200");
  const harness = createCourseDetailHarness({ course, viewer: null, remoteBindings: false });
  const tree = await harness.flush();
  const [summary] = findElements(tree, (item) => item.props?.id === "course-start-facts");
  const [source] = findElements(tree, (item) => item.props?.id === "source");
  assert.equal(findElements(tree, (item) => item.props?.className === "course-fact-strip").length, 0);
  assert.ok(textContent(source).includes(course.lastVerified));
  assert.ok(!textContent(summary).includes(course.lastVerified));
  const [syllabus] = findElements(tree, (item) => item.props?.id === "syllabus");
  const rows = findElements(syllabus, (item) => item.props?.className?.startsWith("syllabus-row"));
  assert.equal(rows.length, 6);
  assert.match(textContent(summary), /일부 연결 · 6\/24회차/);
  const time = findElements(summary, (item) => item.type === "div")
    .find((item) => textContent(item).includes("영상 시간"));
  assert.ok(time);
  assert.match(textContent(time), /미확인/);
  assert.doesNotMatch(textContent(time), /24강/);
  const completion = learningProgressModel.summarizeCourseCompletion(course, new Set(rows.map((row) => row.key)));
  assert.equal(completion.complete, true);
  assert.match(textContent(syllabus), new RegExp(`완료 기준은 목차의 필수 ${completion.requiredCount}회차`));
});

test("introduction-only links do not become the course start or a completion promise", async () => {
  const course = courses.find(item => item.id === "mit-8-01sc");
  const tree = await createCourseDetailHarness({ course, viewer: null, remoteBindings: false }).flush();
  const primary = detailPrimary(tree);
  assert.equal(primary.props.href, "#syllabus");
  assert.match(textContent(primary), /소개 영상 목록/);
  const [outline] = findElements(tree, item => item.props?.id === "syllabus");
  assert.match(textContent(outline), /본강 미연결/);
  assert.doesNotMatch(textContent(outline), /완료 기준|공식 회차 목록/);
  assert.equal(detailSyllabusRows(tree).length, 6);
});

test("optional rows are distinguished from the completion denominator even when all source lectures are connected", async () => {
  const original = courses.find((item) => item.id === "mit-6-006");
  const course = { ...original, lessons: original.syllabus.length,
    syllabus: original.syllabus.map((item, index) => ({ ...item, optional: index === 1 })) };
  const harness = createCourseDetailHarness({ course, viewer: null, remoteBindings: false });
  const tree = await harness.flush();
  const [syllabus] = findElements(tree, (item) => item.props?.id === "syllabus");
  const rows = findElements(syllabus, (item) => item.props?.className?.startsWith("syllabus-row"));
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.map((row) => /선택 회차/.test(textContent(row))), [false, true, false, false, false, false]);
  const required = learningProgressModel.getCourseProgressLessons(course).map((item) => item.id);
  assert.equal(learningProgressModel.summarizeCourseCompletion(course, new Set(required)).progressPercent, 100);
  assert.match(textContent(syllabus), /완료 기준은 목차의 필수 5회차/);
});

test("a fully connected required-only program keeps its reviewed description", async () => {
  const course = courses.find((item) => item.id === "stanford-gsb-leadership-divisive-times-2026");
  const harness = createCourseDetailHarness({ course, viewer: null, remoteBindings: false });
  const tree = await harness.flush();
  const [summary] = findElements(tree, (item) => item.props?.id === "course-start-facts");
  const [source] = findElements(tree, (item) => item.props?.id === "source");
  assert.match(textContent(source), /6개 공개 대화 · 전체 시리즈/);
  assert.match(textContent(summary), /전편 연결 · 6회차/);
  assert.match(textContent(summary), /약 3시간 26분/);
});

test("lecture source artwork uses the reviewed thumbnail and its failure treatment beside the copy", async () => {
  const sourceImage = "https://i.ytimg.com/vi/HtSuA80QTyo/maxresdefault.jpg";
  const thumbnail = { kind: "youtube-original", url: "https://i.ytimg.com/vi/HtSuA80QTyo/hqdefault.jpg", attribution: "MIT OpenCourseWare", providerLabel: "YouTube" };
  const harness = createCourseDetailHarness({
    course: { ...testCourse, image: sourceImage, thumbnail },
    viewer: null,
    remoteBindings: false,
  });
  const tree = await harness.flush();
  const [stage] = findElements(tree, (element) => element.props?.className === "detail-stage has-source-art");
  assert.ok(stage);
  const [frame] = findElements(stage, (element) => element.props?.className === "detail-stage-source-image");
  assert.ok(frame);
  const [image] = findElements(frame, (element) => element.type?.name === "CourseThumbnailImage");
  assert.ok(image);
  assert.equal(image.props.thumbnail, thumbnail);
  assert.equal(image.props.style.objectFit, "contain");
  assert.equal(image.props.fetchPriority, "high");
  assert.equal(findElements(frame, (element) => element.type?.name === "Image").length, 0);
  assert.equal(findElements(stage, (element) => element.props?.className === "detail-stage-scrim").length, 0);
  assert.equal(findElements(stage, (element) => element.props?.className === "detail-stage-copy").length, 1);
});

test("editorial detail artwork retains the approved overlay composition", async () => {
  for (const image of ["/images/mechanics-spotlight.png", "https://i.ytimg.com.example.test/vi/HtSuA80QTyo/frame.jpg"]) {
    const harness = createCourseDetailHarness({ course: { ...testCourse, image }, viewer: null, remoteBindings: false });
    const tree = await harness.flush();
    const [stage] = findElements(tree, (element) => element.props?.className === "detail-stage");
    assert.ok(stage);
    assert.equal(findElements(stage, (element) => element.props?.className === "detail-stage-source-image").length, 0);
    assert.equal(findElements(stage, (element) => element.props?.className === "detail-stage-scrim").length, 1);
    const [artwork] = findElements(stage, (element) => element.type?.name === "Image");
    assert.equal(artwork.props.src, image);
    assert.equal(artwork.props.sizes, "100vw");
  }
});

test("display-only learner snapshot preserves a readable session fallback", () => {
  const progressKey = "openbound.learning:v1";
  const progressRaw = JSON.stringify({
    "course-a": {
      lessonId: "lesson-2",
      completedLessonIds: ["lesson-1"],
      updatedAt: "2026-10-11T00:00:00.000Z",
    },
  });
  const ownerMarker = JSON.stringify({ ownerId: "viewer-1" });
  const deniedStorage = {
    getItem() {
      throw new Error("storage denied");
    },
  };
  const sessionValues = new Map([
    [progressKey, progressRaw],
    [LOCAL_LEARNER_OWNER_KEY, ownerMarker],
  ]);
  const sessionStorage = {
    getItem(key) {
      return sessionValues.get(key) ?? null;
    },
    setItem() {
      assert.fail("display-only reads must not promote or normalize data");
    },
    removeItem() {
      assert.fail("display-only reads must not retire session data");
    },
  };
  const originalWindow = globalThis.window;

  try {
    globalThis.window = { localStorage: deniedStorage, sessionStorage };
    const snapshot = readAvailableLearnerDeviceSnapshot(progressKey);

    assert.deepEqual(snapshot, {
      key: progressKey,
      scopes: [{ storage: "sessionStorage", value: progressRaw, ownerMarker }],
    });
    assert.equal(
      isLearnerDeviceSnapshotAccessible(snapshot, "viewer-1"),
      true,
    );
    assert.deepEqual(inspectLearnerDeviceSnapshotValue(snapshot), {
      kind: "available",
      value: progressRaw,
    });
    assert.equal(JSON.parse(progressRaw)["course-a"].lessonId, "lesson-2");

    globalThis.window = {
      localStorage: deniedStorage,
      sessionStorage: deniedStorage,
    };
    assert.equal(readAvailableLearnerDeviceSnapshot(progressKey), null);
  } finally {
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  }
});

test("a delayed resume lookup stays loading until its exact request resolves", async () => {
  const scopeKey = getCourseResumeScopeKey("course-a", null);
  let state = createCourseResumeLoadingState(scopeKey, 0);
  const result = deferred();
  const pending = result.promise.then((target) => {
    state = reduceCourseResumeState(state, {
      type: "resolved",
      scopeKey,
      requestVersion: 0,
      target,
    });
  });

  assert.equal(selectCourseResumeState(state, scopeKey, 0).status, "loading");
  assert.equal("target" in selectCourseResumeState(state, scopeKey, 0), false);

  result.resolve({ lessonId: "lesson-4", mode: "in-progress", completedLessonIds: new Set() });
  await pending;

  assert.deepEqual(selectCourseResumeState(state, scopeKey, 0), {
    status: "ready",
    scopeKey,
    requestVersion: 0,
    target: { lessonId: "lesson-4", mode: "in-progress", completedLessonIds: new Set() },
  });
});

test("course and account changes immediately hide the previous resume target", () => {
  const anonymousCourseA = getCourseResumeScopeKey("course-a", null);
  const anonymousCourseB = getCourseResumeScopeKey("course-b", null);
  const accountCourseA = getCourseResumeScopeKey("course-a", "viewer-1");
  let state = reduceCourseResumeState(
    createCourseResumeLoadingState(anonymousCourseA, 0),
    {
      type: "resolved",
      scopeKey: anonymousCourseA,
      requestVersion: 0,
      target: { lessonId: "anonymous-lesson", mode: "in-progress", completedLessonIds: new Set() },
    },
  );

  assert.equal(
    selectCourseResumeState(state, anonymousCourseB, 0).status,
    "loading",
  );
  assert.equal(
    selectCourseResumeState(state, accountCourseA, 0).status,
    "loading",
  );
  assert.notEqual(anonymousCourseA, accountCourseA);
});

test("late resolution from an earlier course cannot replace the active request", () => {
  const courseA = getCourseResumeScopeKey("course-a", "viewer-1");
  const courseB = getCourseResumeScopeKey("course-b", "viewer-1");
  let state = reduceCourseResumeState(
    createCourseResumeLoadingState(courseA, 0),
    { type: "started", scopeKey: courseB, requestVersion: 0 },
  );

  state = reduceCourseResumeState(state, {
    type: "resolved",
    scopeKey: courseA,
    requestVersion: 0,
    target: { lessonId: "stale-lesson", mode: "completed", completedLessonIds: new Set(["stale-lesson"]) },
  });

  assert.deepEqual(state, {
    status: "loading",
    scopeKey: courseB,
    requestVersion: 0,
  });
});

test("a stale failure cannot overwrite a retry or another scoped success", () => {
  const courseA = getCourseResumeScopeKey("course-a", "viewer-1");
  const courseB = getCourseResumeScopeKey("course-b", "viewer-1");
  let state = reduceCourseResumeState(
    createCourseResumeLoadingState(courseA, 0),
    { type: "started", scopeKey: courseA, requestVersion: 1 },
  );

  state = reduceCourseResumeState(state, {
    type: "failed",
    scopeKey: courseA,
    requestVersion: 0,
  });
  assert.equal(state.status, "loading");
  assert.equal(state.requestVersion, 1);

  state = reduceCourseResumeState(state, {
    type: "started",
    scopeKey: courseB,
    requestVersion: 1,
  });
  state = reduceCourseResumeState(state, {
    type: "resolved",
    scopeKey: courseB,
    requestVersion: 1,
    target: { lessonId: "current-lesson", mode: "in-progress", completedLessonIds: new Set() },
  });
  state = reduceCourseResumeState(state, {
    type: "failed",
    scopeKey: courseA,
    requestVersion: 1,
  });

  assert.deepEqual(state, {
    status: "ready",
    scopeKey: courseB,
    requestVersion: 1,
    target: { lessonId: "current-lesson", mode: "in-progress", completedLessonIds: new Set() },
  });
});

test("CourseDetail withholds its resume link until deferred remote progress resolves", async () => {
  const remote = deferred();
  const harness = createCourseDetailHarness({
    remoteLoad: () => remote.promise,
  });

  let tree = await harness.flush();
  assert.equal(primaryLearningLinks(tree).length, 0);
  assert.match(textContent(tree), /학습 기록 확인 중/);

  remote.resolve({
    completedLessonIds: [],
    lastLessonId: "lesson-2",
    positionSecondsByLesson: { "lesson-2": 30 },
  });
  tree = await harness.flush();

  const [resumeLink] = primaryLearningLinks(tree);
  assert.equal(resumeLink?.props.href, "/learn/course-a/lesson-2");
  assert.match(textContent(resumeLink), /2강 이어서 학습/);
  const [resumeRow] = findElements(tree, element => element.props?.className?.includes("syllabus-row") && element.props.className.includes("is-resume"));
  assert.equal(resumeRow.props.href, "/learn/course-a/lesson-2");
  assert.match(textContent(resumeRow), /이어서 학습/);
});

test("course detail does not continue the old account's resume lookup after unmount", async () => {
  const migration = deferred();
  let current;
  let reads = 0;
  const harness = createCourseDetailHarness({
    migrateProgress(_viewer, _course, isCurrent) { current = isCurrent; return migration.promise; },
    remoteLoad() { reads += 1; throw new Error("Obsolete lookup must not start"); },
  });
  await harness.flush();
  assert.equal(current(), true);
  harness.unmount();
  assert.equal(current(), false);
  migration.resolve(true);
  await new Promise(setImmediate);
  assert.equal(reads, 0);
});

test("CourseDetail returns to the next unfinished lecture consistently for device and account progress", async () => {
  for (const remote of [false, true]) {
    const harness = createCourseDetailHarness(remote ? {
      remoteLoad: async () => ({ completedLessonIds: ["lesson-1"], lastLessonId: "lesson-1", positionSecondsByLesson: { "lesson-1": 90 } }),
    } : {
      viewer: null, remoteBindings: false,
      localInspection: { kind: "valid", progress: { "course-a": {
        lessonId: "lesson-1", completedLessonIds: ["lesson-1"], updatedAt: "2026-10-31T00:00:00Z",
      } } },
    });
    const [link] = primaryLearningLinks(await harness.flush());
    assert.equal(link.props.href, "/learn/course-a/lesson-2", String(remote));
    assert.match(textContent(link), /2강 이어서 학습/);
  }
});

test("an open guest CourseDetail refreshes resume on cross-tab completion and persisted page restoration", async () => {
  const harness = createCourseDetailHarness({ viewer: null, preserveEntryContext: true,
    migrateProgress: async () => assert.fail("guest refresh must not migrate learning records"),
    saveCourse: async () => assert.fail("guest refresh must not save the course"),
  });
  const setProgress = (lessonId, completedLessonIds) => harness.setLocalInspection({
    kind: "valid", progress: { [testCourse.id]: { lessonId, completedLessonIds, updatedAt: "2026-11-17T00:00:00Z" } },
  });
  const getPrimary = async () => primaryLearningLinks(await harness.flush())[0];
  const path = (link) => new URL(link.props.href, "https://openbound.test");
  assert.equal(path(await getPrimary()).pathname, `/learn/${testCourse.id}/lesson-1`);

  setProgress("lesson-1", ["lesson-1"]);
  harness.fireBrowserEvent("storage", { key: LOCAL_PROGRESS_KEY });
  const resumed = await getPrimary();
  assert.equal(path(resumed).pathname, `/learn/${testCourse.id}/lesson-2`);
  assert.equal(courseEntryContext.readCourseEntryContext(Object.fromEntries(path(resumed).searchParams))?.href, "/search?q=test#course-a");

  setProgress("lesson-2", ["lesson-1", "lesson-2"]);
  harness.fireBrowserEvent("pageshow", { persisted: true });
  assert.match(textContent(await getPrimary()), /2강 다시 보기/);

  const readsBeforeUnmount = harness.getSnapshotReads();
  harness.unmount();
  harness.fireBrowserEvent("storage", { key: LOCAL_PROGRESS_KEY });
  assert.equal(harness.getSnapshotReads(), readsBeforeUnmount);
});

test("CourseDetail resumes the remaining required lesson and revisits it after completion without requiring optional lessons", async () => {
  const [first, second] = testCourse.syllabus;
  const course = { ...testCourse, syllabus: [first, { ...second, id: "bonus", optional: true }, second,
    { ...second, id: "tail", optional: true }] };
  for (const complete of [false, true]) {
    const harness = createCourseDetailHarness({ course, viewer: null, remoteBindings: false,
      localInspection: { kind: "valid", progress: { [course.id]: {
        lessonId: complete ? second.id : first.id,
        completedLessonIds: complete ? [first.id, second.id] : [first.id],
        updatedAt: "2026-10-31T00:00:00Z",
      } } },
    });
    const [link] = primaryLearningLinks(await harness.flush());
    assert.equal(link.props.href, `/learn/${course.id}/${second.id}`);
    // The inserted optional item is third-party ordering, not an official renumbering of lesson 2.
    assert.match(textContent(link), complete ? /2강 다시 보기/ : /2강 이어서 학습/);
  }
});

for (const [sourceLabel, expectedLabel] of [
  ["Lecture 12", "12강 다시 보기"],
  ["Week 3", "3주차 다시 보기"],
  ["Closing discussion", "회차 다시 보기"],
]) {
  test(`completed CourseDetail reopens the selected lesson with its source unit: ${sourceLabel}`, async () => {
    const [first, second] = testCourse.syllabus;
    const selected = { ...second, id: "selected-recording", sourceLabel };
    const syllabus = [first, selected, { ...second, id: "final-recording", sourceLabel: "Final session" }];
    const course = { ...testCourse, lessons: syllabus.length, syllabus };
    const entryContext = { kind: "learning", label: "내 학습", href: "/my-learning?tab=completed#course-learning-course-a" };
    const harness = createCourseDetailHarness({
      course, viewer: null, remoteBindings: false, preserveEntryContext: true, entryContext,
      localInspection: { kind: "valid", progress: { [course.id]: {
        lessonId: selected.id, completedLessonIds: syllabus.map((lesson) => lesson.id).reverse(),
        updatedAt: "2026-11-29T08:00:00Z",
      } } },
    });
    const links = primaryLearningLinks(await harness.flush());
    assert.equal(links.length, 1);
    const [cta] = links;
    // The review target is neither end of the syllabus. Numbered labels also
    // differ from its array position; an unnumbered source must stay unnumbered.
    assert.equal(textContent(cta).trim(), expectedLabel);
    const destination = new URL(cta.props.href, "https://openbound.test");
    assert.equal(destination.pathname, `/learn/${course.id}/${selected.id}`);
    assert.deepEqual(courseEntryContext.readCourseEntryContext(Object.fromEntries(destination.searchParams)), entryContext);
  });
}

for (const scope of ["device", "account fallback"]) {
  test(`CourseDetail uses surviving completion when the last lecture is gone (${scope})`, async () => {
    const account = scope === "account fallback";
    const harness = createCourseDetailHarness({
      viewer: account ? { id: "viewer-1", email: null, displayName: null } : null,
      remoteBindings: account,
      remoteLoad: async () => { throw new Error("remote unavailable"); },
      localOwnership: account
        ? { kind: "owned", ownerId: "viewer-1", ownedByViewer: true }
        : { kind: "empty" },
      localInspection: { kind: "valid", progress: { "course-a": {
        lessonId: "removed-lecture",
        completedLessonIds: ["removed-lecture", "lesson-1"],
        updatedAt: "2026-10-31T00:00:00Z",
      } } },
    });

    const tree = await harness.flush();
    const [link] = primaryLearningLinks(tree);
    assert.equal(link?.props.href, "/learn/course-a/lesson-2");
    assert.match(textContent(link), /2강 이어서 학습/);
    const [row] = findElements(tree, (element) =>
      element.props?.className?.includes("syllabus-row") && element.props.className.includes("is-resume"),
    );
    assert.equal(row?.props.href, link.props.href);
  });
}

test("CourseDetail does not offer a resume link based only on removed lectures", async () => {
  const harness = createCourseDetailHarness({
    viewer: null,
    remoteBindings: false,
    localInspection: { kind: "valid", progress: { "course-a": {
      lessonId: "removed-lecture",
      completedLessonIds: ["removed-lecture"],
      updatedAt: "2026-10-31T00:00:00Z",
    } } },
  });

  const [link] = primaryLearningLinks(await harness.flush());
  assert.equal(link?.props.href, "/learn/course-a/lesson-1");
  assert.match(textContent(link), /1강 열기/);
});

test("guest CourseDetail resumes a surviving playback checkpoint when the last lecture was removed", async () => {
  const harness = createCourseDetailHarness({
    viewer: null,
    preserveEntryContext: true,
    localInspection: { kind: "valid", progress: { [testCourse.id]: {
      lessonId: "removed-lecture",
      completedLessonIds: ["removed-lecture"],
      positionSecondsByLesson: { "removed-lecture": 95, "lesson-1": 0, "lesson-2": 42 },
      updatedAt: "2026-11-17T00:00:00Z",
    } } },
  });

  const tree = await harness.flush();
  const [link] = primaryLearningLinks(tree);
  const destination = new URL(link.props.href, "https://openbound.test");
  assert.equal(destination.pathname, `/learn/${testCourse.id}/lesson-2`);
  assert.match(textContent(link), /2강 이어서 학습/);
  assert.equal(courseEntryContext.readCourseEntryContext(Object.fromEntries(destination.searchParams))?.href, "/search?q=test#course-a");
  const [resumeRow] = findElements(tree, (node) => hasClass(node, "syllabus-row") && hasClass(node, "is-resume"));
  assert.equal(resumeRow.props.href, link.props.href);
});

const mitCourse = courses.find((item) => item.id === "mit-8-01sc");
test("Oxford counts only study documents and exposes the author's licence in official sources", async () => {
  const course = courses.find(item => item.id === "oxford-general-philosophy");
  const tree = await createCourseDetailHarness({ course, viewer: null, remoteBindings: false }).flush();
  const materials = findElements(tree, node => node.props?.id === "materials")[0];
  const source = findElements(tree, node => node.props?.id === "source")[0];
  const stage = findElements(tree, node => hasClass(node, "detail-stage-copy"))[0];
  assert.equal(textContent(tree).split(course.courseCode).length, 2, "course code appears once");
  assert.ok(textContent(stage).includes(course.learningOutcomes[0]));
  assert.ok(!textContent(stage).includes("Openbound 한국어 제목"));
  assert.match(textContent(source), /원제:.*General Philosophy.*Openbound 한국어 제목/s);
  const licence = course.resources.find(learnerMaterials.isMediaLicence);
  assert.match(textContent(materials), /2개 링크 확인/);
  const links = node => findElements(node, item => item.type === "a");
  for (const doc of course.resources.filter(learnerMaterials.isLearnerResource)) {
    assert.ok(links(materials).some(a => a.props.href === doc.officialUrl));
  }
  assert.ok(!links(materials).some(a => a.props.href === licence.officialUrl));
  const attribution = links(source).filter(a => a.props.href === licence.officialUrl);
  assert.equal(attribution.length, 1);
  assert.match(textContent(attribution[0]), /Peter Millican.*CC BY-NC-SA 2.0 UK.*새 탭/);
  assert.ok(links(source).some(a => a.props.href === course.sourceUrl));
  assert.match(textContent(findElements(tree, node => node.props?.id === "syllabus")[0]), /공식 회차 목록/);
});
const stanfordSeminar = courses.find((item) => item.id === "stanford-gsb-leadership-divisive-times-2026");
const cambridgeConference = courses.find((item) => item.id === "cambridge-sfx-symposium-2025");
const blocked = (lesson) => ({ ...lesson, availability: "temporarily-unavailable" });

function unavailableDetailFixture(course, lesson, { completedLessonIds = [], ...overrides } = {}) {
  const progress = lesson && Object.freeze({
    lessonId: lesson.id,
    completedLessonIds: Object.freeze(completedLessonIds),
    positionSecondsByLesson: Object.freeze({ [lesson.id]: 82 }),
    updatedAt: "2026-10-31T00:00:00Z",
  });
  return createCourseDetailHarness({
    course, viewer: null, remoteBindings: false, preserveEntryContext: true,
    ...(progress ? { localInspection: Object.freeze({ kind: "valid", progress: Object.freeze({ [course.id]: progress }) }) } : {}),
    ...overrides,
  });
}

function hasClass(node, name) {
  return node.props?.className?.split(/\s+/).includes(name) ?? false;
}

function detailPrimary(tree) {
  return findElements(tree, (node) => hasClass(node, "primary-action") && Boolean(node.props?.href))[0];
}

function detailSyllabusRows(tree) {
  const [syllabus] = findElements(tree, (node) => node.props?.id === "syllabus");
  return findElements(syllabus, (node) => hasClass(node, "syllabus-row"));
}

test("mixed outline: an introduction is not the first class and a real checkpoint wins", async () => {
  const course = withLocalOutlineReview(getLocalHomeCatalog()).courses.find(item => item.id === mitCourse.id);
  const first = course.syllabus.find(item => !item.optional);
  const extras = course.syllabus.filter(item => item.optional);
  const former = extras.find(item => item.id === "week-2");
  assert.equal(first.id, "lesson-0-1");
  const start = await unavailableDetailFixture(course, former, { completedLessonIds: extras.map(item => item.id) }).flush();
  const action = detailPrimary(start);
  assert.equal(textContent(action).trim(), "본강 시작 · 0.1강");
  assert.equal(typeof action.props.onNavigate, "function", "remember the first-class button on navigation");
  const startUrl = new URL(action.props.href, "https://openbound.invalid");
  assert.equal(startUrl.pathname, "/learn/mit-8-01sc/lesson-0-1");
  assert.equal(startUrl.searchParams.get("returnTo"), "/search?q=test#course-a");
  assert.match(textContent(detailSyllabusRows(start).find(row => row.key === first.id)), /본강 시작/);
  for (const [lesson, expected] of [[first, "0.1강 · 0:43부터"], [former, "2주차 소개 · 0:43부터"]]) {
    const tree = await createCourseDetailHarness({
      course, viewer: null, remoteBindings: false, localInspection: { kind: "valid", progress: {
        [course.id]: { lessonId: lesson.id, completedLessonIds: [], updatedAt: "2026-11-17T00:00:00Z",
          youtubePositionsByLesson: { [lesson.id]: { [lesson.playback.videoId]: 43 } } },
      } },
    }).flush();
    assert.equal(textContent(detailPrimary(tree)).trim(), expected);
    assert.equal(typeof detailPrimary(tree).props.onNavigate, "function", "remember the resume button on navigation");
    const address = new URL(detailPrimary(tree).props.href, "https://openbound.invalid");
    assert.equal(address.pathname, "/learn/" + course.id + "/" + lesson.id);
  }
});

test("first visit opens the actual first lecture, never renumbers the first remaining row", async () => {
  const course = courses.find(item => item.id === "yale-psyc-110");
  const [first, second] = course.syllabus;
  const initial = await unavailableDetailFixture(course).flush();
  assert.match(textContent(detailPrimary(initial)), /1강 열기/);
  assert.ok(detailPrimary(initial).props["aria-label"].includes(first.title));
  assert.equal(detailPrimary(initial).props.href, detailSyllabusRows(initial)[0].props.href);
  const gap = await unavailableDetailFixture({ ...course, syllabus: course.syllabus.slice(1) }).flush();
  assert.equal(detailPrimary(gap).props.href, "#syllabus");
  assert.equal(primaryLearningLinks(gap).length, 0);
  assert.equal(detailSyllabusRows(gap)[0].key, second.id);
  assert.match(textContent(gap), /목차는\s*2강\s*부터 시작/);
});

test("detail discloses the QA edition's age restriction without treating its transcript as a video", async () => {
  const course = getLocalQaCatalog("current").courses.find(item => item.id === "yale-psyc-110");
  const tree = await unavailableDetailFixture(course).flush();
  const [facts] = findElements(tree, node => node.props?.id === "course-start-facts");
  assert.match(textContent(facts), /19\/20회차/);
  assert.match(textContent(facts), /연령 제한/);
  assert.doesNotMatch(textContent(facts), /전편 연결/);
  const restricted = detailSyllabusRows(tree).find(row => row.key === "lecture-18");
  assert.match(textContent(restricted), /YouTube 연령 제한 · 공식 대본 제공/);
  assert.doesNotMatch(textContent(restricted), /재생 가능/);
  const resume = await unavailableDetailFixture(course, course.syllabus.find(row => row.id === "lecture-18")).flush();
  assert.match(textContent(detailPrimary(resume)), /18강 공식 대본 보기/);
  assert.doesNotMatch(textContent(detailPrimary(resume)), /이어서|0:|다시 보기/);
});

test("detail names only media-matched checkpoints without modifying the normal learning route", async () => {
  const course = courses.find(item => item.id === "yale-psyc-110");
  const [first, second] = course.syllabus;
  const { videoId } = second.playback;
  const deviceProgress = (id, seconds) => ({ kind: "valid", progress: { [course.id]: {
    lessonId: second.id, completedLessonIds: [first.id], updatedAt: "2026-11-17T00:00:00Z",
    positionSecondsByLesson: { [second.id]: 99 },
    ...(id ? { youtubePositionsByLesson: { [second.id]: { [id]: seconds } } } : {}),
  } } });
  const device = createCourseDetailHarness({ course, viewer: null, remoteBindings: false, localInspection: deviceProgress(videoId, 43) });
  for (const [id, seconds, label] of [[videoId, 43, "2강 · 0:43부터"], [videoId, 65, "2강 · 1:05부터"],
    [first.playback.videoId, 65, "2강 이어서 학습"], [null, 65, "2강 이어서 학습"], [videoId, 1, "2강 이어서 학습"]]) {
    device.setLocalInspection(deviceProgress(id, seconds));
    device.fireBrowserEvent("storage", { key: LOCAL_PROGRESS_KEY });
    const action = detailPrimary(await device.flush());
    assert.equal(action.props.href, `/learn/${course.id}/${second.id}`);
    assert.equal(textContent(action).trim(), label);
  }
  device.unmount();
  for (const recorded of [second, first, null]) {
    const account = createCourseDetailHarness({ course, remoteLoad: async () => ({
      completedLessonIds: [first.id], lastLessonId: second.id, positionSecondsByLesson: { [second.id]: 43 },
      videoSourcesByLesson: recorded ? { [second.id]: learningProgressModel.getPlaybackCheckpointSource(recorded) } : {},
    }) });
    const action = detailPrimary(await account.flush());
    assert.equal(textContent(action).trim(), recorded === second ? "2강 · 0:43부터" : "2강 이어서 학습");
    assert.equal(action.props.href, `/learn/${course.id}/${second.id}`);
    account.unmount();
  }
});

test("a new MIT learner chooses from the outline without losing the blocked row or search context", async () => {
  const [first, second, third, fourth, ...rest] = mitCourse.syllabus;
  const course = { ...mitCourse, syllabus: [blocked(first), {
    ...second, playback: { ...second.playback, kind: "external", reason: "embed-disabled" },
  }, { ...third, optional: true }, fourth, ...rest] };
  const tree = await unavailableDetailFixture(course).flush();
  const primary = detailPrimary(tree);
  assert.equal(primary.props.href, "#syllabus");
  assert.match(textContent(primary), /가능한 회차 보기/);
  assert.equal(primaryLearningLinks(tree).length, 0);
  const destination = new URL(detailSyllabusRows(tree)[3].props.href, "https://openbound.test");
  assert.equal(destination.pathname, `/learn/${course.id}/${fourth.id}`);
  const descriptors = primary.props["aria-describedby"].split(/\s+/);
  assert.ok(descriptors.includes("course-start-facts"));
  assert.ok(descriptors.includes("detail-unavailable-resume"));
  const [notice] = findElements(tree, (node) => node.props?.id === "detail-unavailable-resume");
  assert.ok(textContent(notice).includes(first.title));
  assert.doesNotMatch(textContent(notice), /기존 학습 기록과 노트/);
  assert.deepEqual(courseEntryContext.readCourseEntryContext(Object.fromEntries(destination.searchParams)), {
    kind: "search", label: "테스트 검색", href: "/search?q=test#course-a",
  });
  const rows = detailSyllabusRows(tree);
  assert.equal(rows.length, course.syllabus.length);
  assert.equal(rows[0].key, first.id);
  assert.ok(textContent(rows[0]).startsWith("1"));
  assert.ok(textContent(rows[0]).includes(first.title));
  assert.match(textContent(rows[0]), /현재 재생 불가/);
  assert.equal(findElements(rows[0], (node) => node.props?.href?.startsWith("/learn/")).length, 0);
});

for (const withEmbedded of [true, false]) {
  test(`external-only first lecture offers selection without promising playback (later required recording: ${withEmbedded})`, async () => {
    const [first, second, third] = mitCourse.syllabus;
    const external = { ...first, playback: { kind: "external", providerLabel: "MIT OpenCourseWare",
      sourceUrl: first.playback.sourceUrl, reason: "embed-disabled", verifiedAt: first.playback.verifiedAt } };
    const course = { ...mitCourse, syllabus: [external, { ...second, optional: true }, ...(withEmbedded ? [third] : [])] };
    const entryContext = { kind: "search", label: "고전역학", href: "/search?q=%EA%B3%A0%EC%A0%84%EC%97%AD%ED%95%99&university=MIT&sort=title#course-mit-8-01sc" };
    const tree = await createCourseDetailHarness({ course, viewer: null, preserveEntryContext: true, entryContext }).flush();
    const primary = detailPrimary(tree);
    assert.ok(primary);

    assert.equal(primary.props.href, "#syllabus");
    assert.match(textContent(primary), /가능한 회차 보기/);
    assert.equal(primaryLearningLinks(tree).length, 0);
    if (withEmbedded) {
      const destination = new URL(detailSyllabusRows(tree)[2].props.href, "https://openbound.test");
      assert.equal(destination.pathname, `/learn/${course.id}/${third.id}`);
      assert.deepEqual(courseEntryContext.readCourseEntryContext(Object.fromEntries(destination.searchParams)), entryContext);
    }
    const descriptors = primary.props["aria-describedby"].split(/\s+/);
    assert.ok(descriptors.includes("course-start-facts"));
    assert.ok(descriptors.includes("detail-unavailable-resume"));
    const [notice] = findElements(tree, (node) => node.props?.id === "detail-unavailable-resume");
    assert.match(textContent(notice), /공식 출처에서만 재생/);
    assert.doesNotMatch(textContent(notice), /현재 재생할 수 없습니다/);
    const [firstRow] = detailSyllabusRows(tree);
    assert.match(textContent(firstRow), /공식 출처에서만 재생/);
    assert.equal(new URL(firstRow.props.href, "https://openbound.test").pathname, `/learn/${course.id}/${first.id}`);
  });
}

test("a blocked MIT resume remains in the outline with a preservation notice and no render writes", async () => {
  const [first, second, ...rest] = mitCourse.syllabus;
  const course = { ...mitCourse, syllabus: [blocked(first), second, ...rest] };
  let writes = 0;
  const tree = await unavailableDetailFixture(course, first, {
    saveCourse: async () => { writes++; return { ok: true }; },
    migrateProgress: async () => { writes++; return true; },
  }).flush();
  const primary = detailPrimary(tree);
  const destination = new URL(primary.props.href, "https://openbound.test");
  assert.equal(destination.pathname, `/learn/${course.id}/${second.id}`);
  assert.match(textContent(primary), /2주차 열기/);
  assert.doesNotMatch(textContent(primary), /이어서/);
  assert.match(textContent(tree), /기존 학습 기록과 노트는 그대로 유지됩니다/);
  const rows = detailSyllabusRows(tree);
  assert.equal(rows[0].key, first.id);
  assert.ok(textContent(rows[0]).includes(first.title));
  assert.match(textContent(rows[0]), /현재 재생 불가/);
  assert.equal(findElements(rows[0], (node) => node.props?.href?.startsWith("/learn/")).length, 0);
  assert.equal(writes, 0);
});

for (const hasUnfinishedAlternative of [true, false]) {
  test(`guest course recovery skips completed later lectures ${hasUnfinishedAlternative ? "and opens the next unfinished lecture" : "and offers the outline if none remain"}`, async () => {
    const [first, second, third, fourth] = mitCourse.syllabus;
    const course = { ...mitCourse, syllabus: [first, blocked(second), third, ...(hasUnfinishedAlternative ? [fourth] : [])] };
    const tree = await unavailableDetailFixture(course, first, { completedLessonIds: [first.id, third.id] }).flush();
    const primary = detailPrimary(tree);
    assert.ok(primary);
    assert.match(textContent(tree), /기존 학습 기록과 노트는 그대로 유지됩니다/);

    if (hasUnfinishedAlternative) {
      const destination = new URL(primary.props.href, "https://openbound.test");
      assert.equal(destination.pathname, `/learn/${course.id}/${fourth.id}`);
      assert.match(textContent(primary), /4주차 열기/);
      assert.equal(courseEntryContext.readCourseEntryContext(Object.fromEntries(destination.searchParams))?.href, "/search?q=test#course-a");
    } else {
      assert.equal(primary.props.href, "#syllabus");
      assert.match(textContent(primary), /회차 선택/);
    }

    const rows = detailSyllabusRows(tree);
    assert.equal(rows[1].key, second.id, "the unfinished blocked lecture stays in the outline");
    assert.match(textContent(rows[1]), /현재 재생 불가/);
    assert.ok(findElements(rows[2], (node) => node.props?.href?.startsWith(`/learn/${course.id}/${third.id}`)).length,
      "the completed lecture remains reachable for deliberate review");
  });
}

test("a blocked MIT target does not wrap and an entirely unavailable outline offers source status", async () => {
  const last = mitCourse.syllabus.at(-1);
  for (const hasEarlier of [true, false]) {
    const course = { ...mitCourse, syllabus: mitCourse.syllabus.map((lesson) => hasEarlier && lesson !== last ? lesson : blocked(lesson)) };
    const tree = await unavailableDetailFixture(course, last).flush();
    const primary = detailPrimary(tree);
    assert.equal(primary.props.href, hasEarlier ? "#syllabus" : "#source");
    assert.match(textContent(primary), hasEarlier ? /회차 선택/ : /공식 출처 확인/);
    const [target] = findElements(tree, (node) => node.props?.id === primary.props.href.slice(1));
    assert.equal(target.props.tabIndex, -1);
    assert.equal(findElements(target, (node) =>
      node.type === "h2" && node.props?.id === target.props["aria-labelledby"],
    ).length, 1);
    assert.equal(primaryLearningLinks(tree).length, 0);
  }
});

for (const [label, event, lessonId] of [
  ["Stanford seminar series", stanfordSeminar, "session-4"],
  ["Cambridge conference", cambridgeConference, "talk-2"],
]) {
  test(`a first visit to a ${label} offers the session list before choosing a talk`, async () => {
    const tree = await unavailableDetailFixture(event).flush();
    const primary = detailPrimary(tree);
    assert.equal(primary.props.href, "#syllabus");
    assert.match(textContent(primary), /회차 목록 보기/);
    assert.equal(primaryLearningLinks(tree).length, 0, "the event must not preselect its first talk");
    const session = detailSyllabusRows(tree).find((row) => row.key === lessonId);
    const expectedLesson = event.syllabus.find((lesson) => lesson.id === lessonId);
    assert.ok(textContent(session).includes(expectedLesson.title));
    const requested = new URL(session.props.href, "https://openbound.test");
    assert.equal(requested.pathname, `/learn/${event.id}/${lessonId}`);
    assert.equal(courseEntryContext.readCourseEntryContext(Object.fromEntries(requested.searchParams))?.href, "/search?q=test#course-a");
  });
}

test("an unavailable Stanford seminar session offers the session list, not another session as a progression step", async () => {
  const [first, ...rest] = stanfordSeminar.syllabus;
  const seminar = { ...stanfordSeminar, syllabus: [blocked(first), ...rest] };
  const tree = await unavailableDetailFixture(seminar, first).flush();
  const primary = detailPrimary(tree);
  assert.equal(primary.props.href, "#syllabus");
  assert.match(textContent(primary), /회차 선택/);
  assert.match(textContent(detailSyllabusRows(tree)[0]), /현재 재생 불가/);
});

function createRevisionResumeReader(enrollmentRevision, progressRevision = enrollmentRevision) {
  const course = {
    ...testCourse,
    catalogBinding: { courseEditionId: 10, courseRevisionId: 102 },
    syllabus: testCourse.syllabus.map((lesson, index) => ({
      ...lesson, catalogBinding: { lectureId: index + 11 },
    })),
  };
  const rows = {
    course_enrollments: [{ user_id: "viewer-1", course_edition_id: 10, course_revision_id: enrollmentRevision, last_lecture_id: 12 }],
    lecture_progress: [{ user_id: "viewer-1", course_revision_id: progressRevision, lecture_id: 12, completion_status: "in_progress", position_seconds: 42 }],
  };
  const requests = [];
  const client = createFixtureClient("https://openbound-fixture.invalid", "fixture-key", {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: async (url, init) => {
      const request = new URL(url);
      assert.equal(request.origin, "https://openbound-fixture.invalid");
      assert.equal(init.method, "GET");
      const table = request.pathname.split("/").at(-1);
      assert.ok(Object.hasOwn(rows, table));
      requests.push({ table, params: request.searchParams });
      const columns = request.searchParams.get("select").split(",");
      const filters = [...request.searchParams].filter(([column]) => column !== "select");
      return Response.json(rows[table]
        .filter((row) => filters.every(([column, value]) => value === `eq.${row[column]}`))
        .map((row) => Object.fromEntries(columns.map((column) => [column, row[column]]))));
    } },
  });
  const remote = { exports: {} };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/lib/learning/remote-learning.ts", import.meta.url), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, {
    module: remote, exports: remote.exports,
    require(name) {
      if (name === "@/lib/supabase/client") return { createClient: () => client };
      if (name === "./learning-progress-model.ts") return learningProgressModel;
      if (name.startsWith("@/lib/learning/") || name === "./course-activity-queue.ts" || name === "./local-note-request-id.ts") return {};
      throw new Error(`Unexpected progress reader module: ${name}`);
    },
  });
  return { course, requests, read: remote.exports.loadRemoteCourseProgress };
}

for (const [enrollmentRevision, progressRevision, resumes] of [[101, 101, false], [102, 102, true], [101, 102, true]]) {
  test(`course detail resumes only the published revision (enrollment ${enrollmentRevision}, progress ${progressRevision})`, async () => {
    const fixture = createRevisionResumeReader(enrollmentRevision, progressRevision);
    const harness = createCourseDetailHarness({ course: fixture.course, remoteLoad: fixture.read });
    await harness.flush();
    await new Promise(setImmediate);
    const [link] = primaryLearningLinks(await harness.flush());
    assert.equal(link?.props.href, resumes ? "/learn/course-a/lesson-2" : "/learn/course-a/lesson-1");
    assert.match(textContent(link), resumes ? /2강 이어서 학습/ : /1강 열기/);
    const request = fixture.requests.find(({ table }) => table === "course_enrollments");
    assert.equal(request?.params.get("course_revision_id"), "eq.102");
    assert.equal(request?.params.get("user_id"), "eq.viewer-1");
    assert.equal(request?.params.get("course_edition_id"), "eq.10");
  });
}

test("the default progress read retains the edition anchor used during device migration", async () => {
  const fixture = createRevisionResumeReader(101);
  const progress = await fixture.read("viewer-1", fixture.course);
  assert.equal(progress.lastLessonId, "lesson-2");
  assert.equal(Object.keys(progress.positionSecondsByLesson).length, 0);
  assert.equal(fixture.requests.find(({ table }) => table === "course_enrollments")?.params.get("course_revision_id"), null);
});

test("course detail uses the shared save control and waits until saved state is available", async () => {
  const harness = createCourseDetailHarness({ viewer: null, remoteBindings: false, saveReady: false });
  const tree = await harness.flush();
  const [button] = findElements(tree, element => element.type?.name === "CourseSaveButton");
  assert.equal(button.props.disabled, true);
  assert.equal(button.props.className, "secondary-action");
  assert.match(textContent(button), /내 학습에 저장/);
  const [indicator] = findElements(tree, element => element.type?.name === "NavigationSelectionIndicator");
  assert.equal(indicator.props.selection, "location");
});

for (const failure of ["result", "throw"]) {
  test(`course detail reports a ${failure} save failure with a warning, never a success check`, async () => {
    const harness = createCourseDetailHarness({
      viewer: null, remoteBindings: false,
      saveCourse: async () => {
        if (failure === "throw") throw new Error("unavailable");
        return { ok: false, synced: false };
      },
    });
    let tree = await harness.flush();
    const [button] = findElements(tree, element => element.type?.name === "CourseSaveButton");
    await button.props.onToggle();
    tree = await harness.flush();
    const [notice] = findElements(tree, element => element.props?.className === "toast is-error");
    assert.match(textContent(notice), /다시 시도/);
    assert.equal(notice.props.children[0].type.name, "WarningCircle");
  });
}

test("CourseDetail exposes recovery choices when remote progress and local fallback fail", async () => {
  const harness = createCourseDetailHarness({
    remoteLoad: async () => {
      throw new Error("remote unavailable");
    },
  });
  const tree = await harness.flush();

  assert.equal(primaryLearningLinks(tree).length, 0);
  assert.doesNotMatch(textContent(tree), /1강 열기/);
  assert.match(textContent(tree), /학습 기록을 확인하지 못했습니다/);
  assert.equal(
    findElements(
      tree,
      (element) =>
        element.type === "button" &&
        textContent(element).includes("학습 기록 다시 확인"),
    ).length,
    1,
  );
  assert.equal(
    findElements(
      tree,
      (element) =>
        element.type === "a" &&
        element.props?.href === "#syllabus" &&
        element.props?.className === "secondary-action",
    ).length,
    1,
  );
});

test("CourseDetail treats accessible malformed device progress as an error, not a new learner", async () => {
  const harness = createCourseDetailHarness({
    remoteBindings: false,
    viewer: null,
    localInspection: { kind: "invalid", progress: {} },
  });
  const tree = await harness.flush();

  assert.equal(primaryLearningLinks(tree).length, 0);
  assert.doesNotMatch(textContent(tree), /1강 열기/);
  assert.match(textContent(tree), /학습 기록을 확인하지 못했습니다/);
});

test("CourseDetail does not inspect another account's device progress", async () => {
  const harness = createCourseDetailHarness({
    remoteBindings: false,
    localOwnership: {
      kind: "owned",
      ownerId: "viewer-1",
      ownedByViewer: false,
    },
  });
  const tree = await harness.flush();

  assert.equal(harness.getSnapshotReads(), 0);
  assert.equal(primaryLearningLinks(tree)[0]?.props.href, "/learn/course-a/lesson-1");
  assert.match(textContent(primaryLearningLinks(tree)[0]), /1강 열기/);
});

test("course detail exposes no learning href while resume is loading or failed", () => {
  const source = readFileSync(
    new URL("../src/components/course/course-detail.tsx", import.meta.url),
    "utf8",
  );

  assert.match(source, /scopedResumeState\.status === "loading"/);
  assert.match(source, /disabled\s+aria-busy="true"/);
  assert.match(
    source,
    /scopedResumeState\.status === "ready" && resumeTarget[\s\S]*?buildLearningHref\(/,
  );
  assert.match(source, /학습 기록 다시 확인/);
  assert.match(source, /목차에서 회차 선택/);
  assert.match(
    source,
    /ownership\.kind === "unavailable" \|\| ownership\.kind === "corrupt"/,
  );
  assert.match(source, /readAvailableLearnerDeviceSnapshot\(LEARNING_PROGRESS_KEY\)/);
  assert.doesNotMatch(source, /useState\(course\.syllabus\[0\]\.id\)/);
});
