import assert from "node:assert/strict";
import * as searchIndexing from "../src/lib/search-indexing.ts";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { getLessonById, getLocalHomeCatalog } from "../src/data/catalog.ts";
import * as catalogNavigation from "../src/data/catalog-navigation.ts";
import * as coverage from "../src/data/course-coverage.ts";
import * as studyFacts from "../src/data/course-study-facts.ts";
import * as learnerMaterials from "../src/data/learner-materials.ts";
import * as studyTiming from "../src/data/course-study-timing.ts";
import * as entry from "../src/data/course-entry-context.ts";
import * as localization from "../src/data/course-localization.ts";
import * as courseOutline from "../src/data/course-outline.ts";
import * as savedComparison from "../src/data/saved-course-comparison.ts";
import * as resumeState from "../src/components/course/course-resume-state.ts";
import * as history from "../src/lib/learning/learning-history.ts";
import * as progressModel from "../src/lib/learning/learning-progress-model.ts";
import * as courseNoteSearch from "../src/lib/learning/course-note-search.ts";
import * as noteScope from "../src/lib/learning/note-mutation-scope.ts";

const origin = "https://openbound.invalid";
const jsx = (type, props, key) => ({ type, props, key });
const noop = () => {};
const placeholder = (name) => ({ [name]: () => null })[name];

function loadModule(path, imports, globals = {}) {
  const source = readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports, URL, URLSearchParams, ...globals,
    require(name) {
      assert.ok(Object.hasOwn(imports, name), `Unmocked import in ${path}: ${name}`);
      return imports[name];
    },
  }, { filename: path });
  return exports;
}

// Run both components' actual load effects over the fixture. No dependence on
// particular hook slot numbers or injected "ready"/"resume target" state.
function mount(path, name, props, location, imports) {
  const slots = [];
  let cursor, changed, layouts, effects;
  function state(initial) {
    const slot = slots[cursor++] ??= { value: typeof initial === "function" ? initial() : initial };
    return [slot.value, (next) => {
      const value = typeof next === "function" ? next(slot.value) : next;
      if (!Object.is(value, slot.value)) {
        slot.value = value;
        changed = true;
      }
    }];
  }
  const sameDeps = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  function memo(create, deps) {
    const index = cursor++;
    if (!sameDeps(slots[index]?.deps, deps)) slots[index] = { deps, value: create() };
    return slots[index].value;
  }
  function effect(queue, run, deps) {
    const slot = slots[cursor++] ??= {};
    if (sameDeps(slot.deps, deps)) return;
    slot.deps = deps;
    queue.push(() => { slot.cleanup?.(); slot.cleanup = run(); });
  }
  const react = {
    useState: state, useReducer: (reduce, initial) => {
      const [value, update] = state(initial);
      return [value, (action) => update((current) => reduce(current, action))];
    },
    useRef: (current) => memo(() => ({ current }), []), useMemo: memo,
    useCallback: (fn, deps) => memo(() => fn, deps),
    useLayoutEffect: (run, deps) => effect(layouts, run, deps),
    useEffect: (run, deps) => effect(effects, run, deps),
  };
  const window = {
    location, addEventListener: noop, removeEventListener: noop,
    requestAnimationFrame: () => 1, cancelAnimationFrame: noop,
    setInterval: () => 1, clearInterval: noop, setTimeout: () => 1, clearTimeout: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  };
  const document = { getElementById: () => null, addEventListener: noop, removeEventListener: noop };
  const component = loadModule(path, { ...imports, react }, { window, document })[name];
  return {
    render() {
      for (let pass = 0; pass < 12; pass++) {
        cursor = 0; changed = false; layouts = []; effects = [];
        const tree = component(props);
        for (const commit of [...layouts, ...effects]) commit();
        if (!changed) return tree;
      }
      assert.fail(`${name} hook harness did not settle`);
    },
    unmount() { for (const slot of slots) slot.cleanup?.(); },
  };
}

function find(tree, matches) {
  if (Array.isArray(tree)) return tree.flatMap((child) => find(child, matches));
  if (tree === null || typeof tree !== "object") return [];
  return [...(matches(tree) ? [tree] : []), ...find(tree.props?.children, matches)];
}

function one(tree, matches, label) {
  const hits = find(tree, matches);
  assert.equal(hits.length, 1, label);
  return hits[0];
}

function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join("");
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  return tree?.props ? text(tree.props.children) : "";
}

function recoveryFixture(t) {
  const mit = getLocalHomeCatalog().courses.find(({ id }) => id === "mit-8-01sc");
  assert.ok(mit);
  // Only Week 2 is playable in this synthetic catalog revision. The saved
  // session is Week 1; after opening Week 2, the room's Week 3 Next is blocked.
  const course = { ...mit, syllabus: mit.syllabus.map((lesson, index) =>
    index === 1 ? lesson : { ...lesson, availability: "temporarily-unavailable" }),
  };
  const [saved, available, next] = course.syllabus;
  assert.equal(available.availability, "official-source");
  const savedPosition = { [saved.id]: 82 };
  let deviceProgress = {
    lessonId: saved.id, positionSecondsByLesson: savedPosition,
    updatedAt: "2026-11-12T00:00:00Z", completedLessonIds: [],
  };
  const selections = [];
  const checkpoints = [];
  const draftWrites = [];
  const storedDrafts = new Map();
  let draftStorageWritable = true;
  const viewer = { configured: false, user: null };
  const catalog = { source: "supabase", courses: [course] };
  const widgets = (names) => Object.fromEntries(names.map((name) => [name, placeholder(name)]));
  const shared = {
    "@/data/course-outline": courseOutline,
    "react/jsx-runtime": { Fragment: Symbol("Fragment"), jsx, jsxs: jsx },
    "next/link": { __esModule: true, default: placeholder("Link") },
    "@phosphor-icons/react": new Proxy({}, { get: (_, key) => placeholder(String(key)) }),
    "@/components/auth/auth-sheet": widgets(["AuthSheet"]),
    "@/data/course-entry-context": entry,
    "@/data/course-localization": localization,
    "@/lib/learning/learning-progress-model": progressModel,
    "@/lib/learning/course-note-search": courseNoteSearch,
    "@/lib/learning/local-learner-data": {
      getLocalLearnerOwnership: () => ({ kind: "empty" }),
      readAvailableLearnerDeviceSnapshot: () => ({ progress: deviceProgress }),
      isLearnerDeviceSnapshotAccessible: () => true,
      inspectLearnerDeviceSnapshotValue: (snapshot) => ({ kind: "available", value: JSON.stringify({ [course.id]: snapshot.progress }) }),
      canAccessLocalLearnerData: () => true,
      readLearnerDeviceValue: (key) => storedDrafts.get(key) ?? null,
      writeLearnerDeviceValue(key, value) {
        draftWrites.push({ key, value });
        if (!draftStorageWritable) return false;
        storedDrafts.set(key, value);
        return true;
      },
    },
    "@/lib/learning/remote-learning": {}, // Guest fixture: any remote call fails.
  };
  const localProgress = loadModule("lib/learning/local-progress.ts", shared);
  const writeDeviceCheckpoint = (id, lessonId, seconds) => {
    assert.equal(id, course.id);
    checkpoints.push({ lessonId, seconds });
    deviceProgress = { ...deviceProgress,
      positionSecondsByLesson: { ...deviceProgress.positionSecondsByLesson, [lessonId]: seconds },
    };
    return true;
  };
  const device = {
    ...localProgress,
    readCourseProgress: (id) => id === course.id ? deviceProgress : null,
    writeCourseProgress(id, lessonId, completedLessonIds) {
      assert.equal(id, course.id);
      selections.push(lessonId);
      deviceProgress = { ...deviceProgress, lessonId, completedLessonIds };
      return true;
    },
    readDeviceVideoCheckpoint: () => ({ kind: "available", seconds: null }),
    writeCoursePlaybackPosition: writeDeviceCheckpoint,
    writeCoursePlaybackPositionIfCurrent(id, lessonId, seconds, _completed, _viewer, options) {
      assert.equal(options.expectedPositionSeconds, null);
      writeDeviceCheckpoint(id, lessonId, seconds);
      return "saved";
    },
  };
  const tabDrafts = loadModule("lib/learning/volatile-note-drafts.ts", {}, { window: {} });
  const detailPath = "components/course/course-detail.tsx";
  const roomPath = "components/learning/learning-playback.tsx";

  async function route(path, location, params, componentName, componentPath) {
    const routeModule = loadModule(path, {
      ...shared,
      "next/navigation": { notFound: () => assert.fail(`Unexpected 404 for ${location.pathname}`) },
      "@/components/discovery/discovery-shell": widgets(["DiscoveryShell"]),
      [`@/${componentPath.replace(/\.tsx$/, "")}`]: widgets([componentName]),
      "@/data/catalog": { getLessonById },
      "@/data/course-study-timing": studyTiming,
      "@/lib/observability/deployment-fingerprint": { getDeploymentFingerprint: () => "local-build" },
      "@/lib/search-indexing": searchIndexing,
      "@/data/catalog-server": {
        getPublishedCourse: async (id) => ({ catalog, course: id === course.id ? course : null }),
        getRelatedPublishedCourses: () => [],
      },
      "@/lib/supabase/server": { getViewer: async () => viewer },
    });
    const page = await routeModule.default({
      params: Promise.resolve(params), searchParams: Promise.resolve(Object.fromEntries(location.searchParams)),
    });
    assert.equal(page.type.name, componentName);
    return page.props;
  }

  async function detail(location) {
    const props = await route("app/courses/[courseId]/page.tsx", location,
      { courseId: location.pathname.split("/").at(-1) }, "CourseDetail", detailPath);
    const view = mount(detailPath, "CourseDetail", props, location, {
      ...shared, "@/lib/learning/local-progress": device,
      "next/image": { __esModule: true, default: placeholder("Image") },
      "@/components/course/course-resume-state": resumeState,
      "@/data/catalog-navigation": catalogNavigation,
      "@/data/course-coverage": coverage,
      "@/data/course-study-facts": studyFacts,
      "@/components/course/course-outline-finder": widgets(["CourseOutlineFinder"]),
      "@/data/learner-materials": learnerMaterials,
      "@/components/navigation/discovery-top-shell": widgets(["DiscoveryTopShell"]),
      "@/components/discovery/global-course-search": widgets(["GlobalCourseSearch"]),
      "@/components/discovery/catalog-connection-notice": widgets(["CatalogConnectionNotice"]),
      "@/components/navigation/use-global-search-shortcut": { useGlobalSearchShortcut: noop },
      "@/components/media/course-thumbnail-image": widgets(["CourseThumbnailImage"]),
      "@/components/ui/course-save-button": widgets(["CourseSaveButton"]),
      "@/components/ui/navigation-selection-indicator": widgets(["NavigationSelectionIndicator"]),
      "@/lib/learning/device-learning-events": { subscribeToDeviceLearningChanges: () => noop },
      "@/lib/learning/use-saved-courses": { useSavedCourses: () => ({ savedIds: new Set(), ready: true }) },
    });
    t.after(() => view.unmount());
    return view.render();
  }

  function library(location, item) {
    const view = mount("components/learning/my-learning-experience.tsx", "MyLearningExperience", { viewer, catalog }, location, {
      ...shared,
      "next/navigation": { usePathname: () => location.pathname, useSearchParams: () => location.searchParams, useRouter: () => ({}) },
      "@/data/catalog": { getCourseCoverageLabel: () => assert.fail("Unexpected saved-card branch") },
      "@/data/catalog-navigation": catalogNavigation,
      "@/components/navigation/discovery-top-shell": widgets(["DiscoveryTopShell"]),
      "@/components/discovery/global-course-search": widgets(["GlobalCourseSearch"]),
      "@/components/discovery/catalog-connection-notice": widgets(["CatalogConnectionNotice"]),
      "@/components/navigation/use-global-search-shortcut": { useGlobalSearchShortcut: noop },
      "@/components/navigation/use-course-return-focus": { useCourseReturnFocus: noop },
      "@/components/media/course-thumbnail-image": widgets(["CourseThumbnailImage"]),
      "@/components/ui/navigation-selection-indicator": widgets(["NavigationSelectionIndicator"]),
      "@/components/learning/learning-note-review": widgets(["LearningNoteReview"]),
      "@/components/learning/saved-course-comparison": widgets(["SavedCourseComparison"]),
      "@/data/saved-course-comparison": savedComparison,
      "@/lib/learning/use-my-learning": { useMyLearning: () => ({
        snapshot: { inProgress: [item], saved: [], completed: [] }, status: "ready", catalogSourceProjected: true,
      }) },
    });
    t.after(() => view.unmount());
    const card = one(view.render(), (node) => node.type?.name === "LearningCard", "library card for the recorded course");
    return card.type(card.props);
  }

  const searchPath = catalogNavigation.buildSearchQueryHref("?subject=물리학&university=MIT&stage=undergraduate", "고전 역학");
  const context = entry.withCourseReturnAnchor({ kind: "search", label: "고전 역학", href: searchPath }, course.id, "results");
  const originalDetailUrl = new URL(entry.buildCourseDetailHref(course.id, context), origin);
  async function enterRoom(href) {
    // Use the actual href from CourseDetail, not a fabricated room URL.
    const roomUrl = new URL(href, origin);
    const [, , courseId, lessonId] = roomUrl.pathname.split("/");
    const roomProps = await route("app/learn/[courseId]/[lessonId]/page.tsx", roomUrl,
      { courseId, lessonId }, "LearningPlayback", roomPath);
    const room = mount(roomPath, "LearningPlayback", roomProps, roomUrl, {
      ...shared, "@/lib/learning/local-progress": device,
      "next/navigation": { usePathname: () => roomUrl.pathname, useRouter: () => ({ push: () => assert.fail("Unexpected automatic navigation") }) },
      "@/lib/learning/learning-history": history,
      "@/lib/learning/note-mutation-scope": noteScope,
      "@/lib/learning/local-notes": { getLocalNotesKey: () => "fixture-notes", readLocalNotes: () => [] },
      "@/lib/learning/local-note-edit-draft": { readLocalNoteEditDraft: () => null },
      "@/lib/learning/volatile-note-drafts": tabDrafts,
      "@/lib/learning/device-learning-events": { subscribeToDeviceLearningChanges: () => noop },
      "@/components/learning/learning-notice": loadModule("components/learning/learning-notice.tsx", shared),
      "@/components/learning/embedded-lecture-player": widgets(["EmbeddedLecturePlayer"]),
      "@/components/learning/learning-rail": widgets(["LearningRail"]),
      "@/components/learning/learning-storage-recovery": widgets(["LearningStorageRecovery"]),
      "@/lib/auth/learning-auth-error": {}, "@/lib/auth/learning-resume": {},
      "@/lib/learning/learning-request-deadline": {}, "@/lib/learning/playback-position-reconciliation": {},
      "@/lib/learning/pending-learning-writes": {}, "@/lib/learning/pending-write-recovery": {},
    });
    t.after(() => room.unmount());
    return { room, roomUrl, roomProps };
  }

  return {
    catalog, course, context, saved, available, next, originalDetailUrl, detail, enterRoom, library,
    selections, checkpoints, draftWrites, storedDrafts, tabDrafts,
    readProgress: () => deviceProgress,
    setDraftStorageWritable: (writable) => { draftStorageWritable = writable; },
  };
}

test("the launch entry identifies only a published first required recording, independent of resume state", async (t) => {
  const { catalog, course, detail, originalDetailUrl, selections, checkpoints } = recoveryFixture(t);
  const render = () => detail(originalDetailUrl);
  const entries = (tree) => find(tree, node => Boolean(node.props?.["data-openbound-entry-lesson"]));
  const [first, second] = course.syllabus;
  course.catalogBinding = { learningObjectId: 1, courseEditionId: 7, courseRevisionId: 73 };
  const recording = getLocalHomeCatalog().courses.find(c => c.id === "oxford-general-philosophy").syllabus[0];
  course.syllabus[1] = { ...second, playback: recording.playback };
  assert.equal(entries(await render()).length, 0, "unavailable first lesson cannot skip to a later recording");
  course.syllabus[0] = { ...first, availability: "official-source" };
  assert.equal(entries(await render()).length, 0, "a weekly intro is not the lecture");
  course.syllabus[0] = { ...first, availability: "official-source", playback: { kind: "external", reason: "age-restricted" } };
  assert.equal(entries(await render()).length, 0, "external recovery does not count");
  course.syllabus[0].optional = true;
  const published = await render();
  const main = one(published, n => n.type === "main", "course main").props;
  assert.equal(main["data-openbound-published-course"], course.id);
  assert.equal(main["data-openbound-revision"], 73);
  assert.equal(main["data-openbound-deployment"], "local-build");
  assert.deepEqual(entries(published).map(row => row.props["data-openbound-entry-lesson"]), [second.id]);
  catalog.source = "local-fixture";
  const local = await render();
  assert.equal(entries(local).length, 0);
  assert.equal(one(local, n => n.type === "main", "local main").props["data-openbound-published-course"], undefined);
  assert.deepEqual([selections, checkpoints], [[], []]);
});

const recoveryAction = (tree) => one(tree, (node) => node.props?.className === "primary-action", "explicit recovery action");
const courseSourceLink = (tree) => one(tree, (node) => node.props?.className === "learning-recovery-source", "official course source action");

function missingLessonRouteFixture() {
  const mit = getLocalHomeCatalog().courses.find(({ id }) => id === "mit-8-01sc");
  assert.ok(mit);
  const [removed, ...syllabus] = mit.syllabus;
  const course = { ...mit, syllabus };
  const notFoundSignal = new Error("NEXT_NOT_FOUND");
  const viewer = { configured: false, user: null };
  let viewerReads = 0;
  const route = loadModule("app/learn/[courseId]/[lessonId]/page.tsx", {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "next/link": { __esModule: true, default: placeholder("Link") },
    "next/navigation": { notFound: () => { throw notFoundSignal; } },
    "@/components/learning/learning-playback": { LearningPlayback: placeholder("LearningPlayback") },
    "@/data/catalog": { getLessonById },
    "@/components/discovery/discovery-shell": { DiscoveryShell: placeholder("DiscoveryShell") },
    "@/data/catalog-server": { getPublishedCourse: async (id) => ({ catalog: { source: "supabase", courses: [course] }, course: id === course.id ? course : undefined }) },
    "@/data/course-entry-context": entry,
    "@/data/course-localization": localization,
    "@/lib/supabase/server": { getViewer: async () => { viewerReads++; return viewer; } },
  });
  return { route, course, removed, viewer, notFoundSignal, get viewerReads() { return viewerReads; } };
}

function requestLesson(courseId, lessonId, searchParams = {}) {
  return { params: Promise.resolve({ courseId, lessonId }), searchParams: Promise.resolve(searchParams) };
}

test("a removed lesson opens recovery, not another lesson, while preserving the original search or library card", async () => {
  const fixture = missingLessonRouteFixture();
  const { route, course, removed } = fixture;
  for (const context of [
    { kind: "search", label: "고전 역학", href: `/search?q=%EA%B3%A0%EC%A0%84&university=MIT#course-results-${course.id}` },
    { kind: "learning", label: "내 학습", href: `/my-learning?tab=in-progress&university=MIT#course-learning-${course.id}` },
  ]) {
    const oldUrl = new URL(entry.buildLearningHref(course.id, removed.id, context), origin);
    const tree = await route.default(requestLesson(course.id, removed.id, Object.fromEntries(oldUrl.searchParams)));
    const heading = one(tree, (node) => node.type === "h1", "one accessible recovery heading");
    assert.match(text(heading), /현재 목차에 없습니다/);
    assert.ok(text(tree).includes(localization.getCourseTitle(course)));
    assert.equal(find(tree, (node) => node.type?.name === "LearningPlayback" || node.type === "iframe" || node.type === "video").length, 0);
    const hrefs = find(tree, (node) => typeof node.props?.href === "string").map((node) => node.props.href);
    assert.deepEqual(hrefs, [`${entry.buildCourseDetailHref(course.id, context)}#syllabus`, context.href]);
    assert.deepEqual(entry.readCourseEntryContext(Object.fromEntries(new URL(hrefs[0], origin).searchParams)), context);
  }
  assert.equal(fixture.viewerReads, 0, "recovery does not initialize the viewer-dependent learning branch");
  const metadata = await route.generateMetadata(requestLesson(course.id, removed.id));
  assert.equal(metadata.robots.index, false);
  assert.ok(metadata.title.includes(localization.getCourseTitle(course)));
});

test("a removed lesson with no valid return context offers only its course syllabus", async () => {
  const { route, course, removed } = missingLessonRouteFixture();
  for (const query of [
    {},
    ...["//outside.invalid", "/\\outside.invalid", "/.//outside.invalid"].map((returnTo) => ({
      from: "search", context: "검색", returnTo,
    })),
  ]) {
    const tree = await route.default(requestLesson(course.id, removed.id, query));
    const link = one(tree, (node) => typeof node.props?.href === "string", "one explicit internal recovery action");
    assert.equal(link.props.href, `/courses/${course.id}#syllabus`);
  }
});

test("a known lesson keeps its exact learning route and an unknown course still returns 404", async () => {
  const fixture = missingLessonRouteFixture();
  const { course, route, notFoundSignal, viewer } = fixture;
  const [current] = course.syllabus;
  const exact = await route.default(requestLesson(course.id, current.id));
  assert.equal(exact.type.name, "LearningPlayback");
  assert.equal(exact.props.initialLessonId, current.id);
  assert.equal(exact.props.viewerState, viewer);
  await assert.rejects(route.default(requestLesson("unknown-course", current.id)), (error) => error === notFoundSignal);
  assert.equal(fixture.viewerReads, 1);
});

test("a library resume link opens the actual unavailable-lecture recovery and returns to the same card without selecting a lesson", async (t) => {
  const fixture = recoveryFixture(t);
  const { course, saved, available, library, detail } = fixture;
  const progress = fixture.readProgress();
  const item = Object.freeze({ course, state: "in-progress", lessonId: progress.lessonId,
    lessonTitle: saved.title, positionSeconds: progress.positionSecondsByLesson[saved.id], activityAt: progress.updatedAt,
    completedCount: progress.completedLessonIds.length, progressPercent: 0, storageScope: "device",
    notesCount: 1, noteLessons: [{ lessonId: saved.id, count: 1 }],
  });
  const listing = new URL("/my-learning?tab=in-progress&university=MIT&sort=title", origin);
  const actionOf = (card) => one(card, (node) => node.props?.["data-course-return-focus"], "card action and restoration target");
  const libraryCard = library(listing, item);
  const details = await detail(new URL(actionOf(libraryCard).props.href, origin));
  const warning = one(details, (node) => node.props?.id === "detail-unavailable-resume", "unavailable session recovery notice");
  assert.ok(text(warning).includes(saved.title));
  const originalCardPath = `${listing.pathname}${listing.search}#${libraryCard.props.id}`;
  const nextUrl = new URL(recoveryAction(details).props.href, origin);
  assert.equal(nextUrl.pathname, `/learn/${course.id}/${available.id}`);
  assert.equal(nextUrl.searchParams.get("returnTo"), originalCardPath);
  const breadcrumb = one(details, (node) => node.props?.["aria-label"] === "현재 위치", "detail breadcrumb");
  const back = one(breadcrumb, (node) => node.props?.href === originalCardPath, "return to the same filtered library card");
  const returned = library(new URL(back.props.href, origin), item);
  assert.equal(returned.props.id, libraryCard.props.id);
  assert.equal(actionOf(returned).props.href, actionOf(libraryCard).props.href);
  assert.deepEqual(fixture.selections, []);
  assert.deepEqual(fixture.checkpoints, []);
  assert.deepEqual(fixture.draftWrites, []);
  assert.equal(fixture.readProgress(), progress);
  assert.equal(fixture.readProgress().positionSecondsByLesson[saved.id], 82);
});

test("an unavailable saved lecture recovers through the room and its course source back to the same search result", async (t) => {
  const fixture = recoveryFixture(t);
  const { course, context, saved, available, next, originalDetailUrl, detail, selections } = fixture;
  const initialDetail = await detail(originalDetailUrl);
  const notice = one(initialDetail, (node) => node.props?.id === "detail-unavailable-resume", "saved unavailable lecture notice");
  assert.ok(text(notice).includes(saved.title));
  assert.ok(text(notice).includes("기존 학습 기록과 노트는 그대로 유지됩니다"));
  const alternative = recoveryAction(initialDetail);
  assert.equal(alternative.props["aria-label"], `2주차 열기: ${available.title}`);
  const descriptions = alternative.props["aria-describedby"].split(/\s+/);
  assert.ok(descriptions.includes(notice.props.id));
  assert.ok(descriptions.includes("course-start-facts"));
  assert.deepEqual(selections, [], "offering a recovery action does not select a lecture");

  const { room, roomUrl, roomProps } = await fixture.enterRoom(alternative.props.href);
  assert.equal(roomUrl.origin, origin);
  assert.equal(roomUrl.pathname, `/learn/${course.id}/${available.id}`);
  assert.equal(roomProps.initialLessonId, available.id);
  assert.deepEqual({ ...roomProps.entryContext }, context);
  const roomTree = room.render();
  const player = one(roomTree, (node) => node.type?.name === "EmbeddedLecturePlayer", "learning room player boundary");
  assert.equal(player.props.lesson, available);
  assert.equal(player.props.progressReady, true);
  assert.equal(player.props.nextLabel, "목차 보기");
  assert.equal(player.props.initialPositionSeconds, 0, "the unavailable lesson's clock must not move to the alternative");
  assert.deepEqual(selections, [available.id]);
  assert.deepEqual(fixture.readProgress().positionSecondsByLesson, { [saved.id]: 82 });
  const recovery = one(roomTree, (node) => node.props?.["aria-label"] === "다음 회차 안내", "blocked Next recovery");
  assert.ok(text(recovery).includes(next.title));
  const official = one(recovery, (node) => node.props?.href, "official course source action");
  const back = one(roomTree, (node) => node.props?.["aria-label"] === "과정 정보로 돌아가기", "in-room detail return");
  const officialUrl = new URL(official.props.href, origin);
  assert.equal(text(official), "과정 공식 출처");
  assert.equal(back.props.href, `${originalDetailUrl.pathname}${originalDetailUrl.search}`);
  assert.equal(officialUrl.href, `${originalDetailUrl.href}#source`);

  const sourceDetail = await detail(officialUrl);
  const sourceSection = one(sourceDetail, (node) => node.props?.id === officialUrl.hash.slice(1), "official link fragment resolves to the source section");
  const externalSource = one(sourceSection, (node) => node.type === "a", "published official course link");
  assert.equal(externalSource.props.href, course.sourceUrl);
  assert.equal(externalSource.props.target, "_blank");
  assert.equal(externalSource.props.rel, "noreferrer");
  const breadcrumb = one(sourceDetail, (node) => node.props?.["aria-label"] === "현재 위치", "course breadcrumbs");
  const searchBack = one(breadcrumb, (node) => node.props?.href && node.props.href !== "/", "search return link");
  assert.equal(searchBack.props.href, context.href);
  const returned = new URL(searchBack.props.href, origin);
  assert.equal(returned.pathname, "/search");
  assert.deepEqual(Object.fromEntries(returned.searchParams), { subject: "물리학", university: "MIT", stage: "undergraduate", q: "고전 역학" });
  assert.equal(returned.hash, `#course-results-${course.id}`);
  assert.deepEqual(selections, [available.id], "returning to detail does not select again");
});

test("a failed note draft save blocks same-tab course source exit without losing the draft or progress", async (t) => {
  const fixture = recoveryFixture(t);
  const { course, available, saved, originalDetailUrl } = fixture;
  const alternative = recoveryAction(await fixture.detail(originalDetailUrl));
  const { room } = await fixture.enterRoom(alternative.props.href);
  const widget = (tree, name) => one(tree, (node) => node.type?.name === name, name).props;
  const rail = (tree) => widget(tree, "LearningRail");
  const player = (tree) => widget(tree, "EmbeddedLecturePlayer");
  const openTools = one(room.render(), (node) => node.props?.["aria-label"] === "학습 도구 열기", "tools toggle");
  openTools.props.onClick({ currentTarget: {} });
  rail(room.render()).onSelectMode("notes");

  const initialTree = room.render();
  assert.equal(rail(initialTree).activeMode, "notes");
  assert.equal(player(initialTree).lesson.id, available.id);
  assert.equal(rail(initialTree).noteDraft, "");
  player(initialTree).ref.current = { getCurrentTime: () => 37 };
  const beforeExit = structuredClone(fixture.readProgress());
  assert.deepEqual(beforeExit.positionSecondsByLesson, { [saved.id]: 82 });
  const value = "합성 학습 노트 초안";
  const key = `openbound.note-draft:v1:${course.id}:${available.id}`;
  const scope = JSON.stringify([null, course.id, available.id]);

  const sameTabClick = (link) => {
    const event = {
      button: 0, currentTarget: { target: "", hasAttribute: () => false },
      defaultPrevented: false, preventDefault() { this.defaultPrevented = true; },
    };
    link.props.onClick(event);
    return event.defaultPrevented;
  };

  fixture.setDraftStorageWritable(false);
  rail(initialTree).onDraftChange(value);
  const failed = room.render();
  assert.deepEqual(fixture.draftWrites, [{ key, value }]);
  assert.equal(fixture.storedDrafts.has(key), false);
  assert.equal(fixture.tabDrafts.readVolatileNoteDraft(scope), value);
  assert.equal(rail(failed).noteState, "error");
  const source = courseSourceLink(failed);
  assert.equal(source.props.href, `${originalDetailUrl.pathname}${originalDetailUrl.search}#source`);
  assert.equal(sameTabClick(source), true);
  const libraryLink = (tree) => one(tree, node => node.props?.className === "context-tool context-library-link", "in-room My Learning link");
  assert.equal(libraryLink(failed).props.href, `/my-learning?tab=in-progress#course-learning-${course.id}`);
  assert.equal(sameTabClick(libraryLink(failed)), true, "direct library navigation must not lose an unpersisted draft");
  const stayed = room.render();
  assert.equal(rail(stayed).noteDraft, value);
  assert.equal(player(stayed).lesson.id, available.id);
  assert.ok(widget(stayed, "LearningNoticeToast").notice.message.includes("보관하지 못한 노트 입력"));
  assert.deepEqual(fixture.selections, [available.id]);
  assert.deepEqual(fixture.checkpoints, []);
  assert.deepEqual(fixture.readProgress(), beforeExit);

  // The same non-empty input must not block exit once the device adapter
  // confirms the draft write. This is not a submitted learning note.
  fixture.setDraftStorageWritable(true);
  rail(stayed).onDraftChange(value);
  const stored = room.render();
  assert.deepEqual(fixture.draftWrites, [{ key, value }, { key, value }]);
  assert.equal(fixture.storedDrafts.get(key), value);
  assert.equal(fixture.tabDrafts.readVolatileNoteDraft(scope), undefined);
  assert.equal(rail(stored).noteDraft, value);
  assert.equal(sameTabClick(libraryLink(stored)), false, "direct library navigation checkpoints playback once the draft is safe");
  assert.deepEqual(fixture.selections, [available.id]);
  assert.deepEqual(fixture.checkpoints, [{ lessonId: available.id, seconds: 37 }]);
  assert.deepEqual(fixture.readProgress(), {
    ...beforeExit, positionSecondsByLesson: { [saved.id]: 82, [available.id]: 37 },
  });
});
