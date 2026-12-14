import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as catalogNavigation from "../src/data/catalog-navigation.ts";
import * as courseLocalization from "../src/data/course-localization.ts";
import * as courseCoverage from "../src/data/course-coverage.ts";
import * as learningProgressModel from "../src/lib/learning/learning-progress-model.ts";
import * as courseEntryContext from "../src/data/course-entry-context.ts";
import * as courseResumeState from "../src/components/course/course-resume-state.ts";

import {
  buildCatalogChangeHref,
  buildCourseDetailHref,
  courseReturnAnchorId,
  getCourseEntryGlobalSection,
  isCourseEntryContextCompatibleWithStage,
  isSameTabCourseNavigation,
  placementReturnAnchorId,
  prepareCourseEntryNavigation,
  withCourseReturnAnchor,
  withPlacementReturnAnchor,
} from "../src/data/course-entry-context.ts";
import { courses, getCourseCoverageLabel, getLocalHomeCatalog } from "../src/data/catalog.ts";
import { firstSixOxfordRows, oxford2018Id } from "./fixtures/oxford-2018-inventory.mjs";
import * as courseStudyFacts from "../src/data/course-study-facts.ts";
import * as courseOutline from "../src/data/course-outline.ts";
import * as learnerMaterials from "../src/data/learner-materials.ts";
import {
  ALL_COURSES_HREF,
  RECENTLY_VERIFIED_COURSES_HREF,
  buildCatalogScopeHref,
  getCourseCardMeta,
  isAcademicEvent,
  isAcademicEventFormat,
} from "../src/data/catalog-navigation.ts";
import {
  selectPublishedEditions,
  selectUniquePrimarySubjects,
} from "../src/data/catalog-publication-selection.ts";
import {
  COURSE_SEARCH_QUERY_LIMIT,
  clearRecentCourseSearches,
  readRecentCourseSearches,
  rememberRecentCourseSearch,
} from "../src/lib/recent-course-searches.ts";
import {
  getLocalNotesKey,
  parseLocalNotes,
} from "../src/lib/learning/local-note-schema.ts";
import {
  getCourseProgressLessons,
  summarizeCourseCompletion,
} from "../src/lib/learning/learning-progress-model.ts";
import {
  hasRecentAuthentication,
  isSameOriginAccountRequest,
} from "../src/lib/account/account-action-security.ts";
import {
  MAGIC_LINK_ATTEMPT_TTL_MS,
  MAGIC_LINK_RESEND_DELAY_MS,
  PENDING_MAGIC_LINK_KEY,
  clearPendingMagicLinkAttempt,
  createPendingMagicLinkAttempt,
  getMagicLinkResendDelay,
  parsePendingMagicLinkAttempt,
  readPendingMagicLinkAttempt,
  writePendingMagicLinkAttempt,
} from "../src/lib/auth/pending-magic-link.ts";
import {
  LOCAL_LEARNER_OWNER_KEY,
  LOCAL_PROGRESS_KEY,
  canAccessLocalLearnerData,
  claimLocalLearnerData,
  claimLocalLearnerDataSafely,
  discardLocalLearnerDeviceData,
  getLocalLearnerMigrationOutcome,
  getLocalLearnerOwnership,
  hasPendingLocalLearnerData,
  readLearnerDeviceValue,
  withLocalLearnerMigrationLock,
  writeLearnerDeviceValue,
} from "../src/lib/learning/local-learner-data.ts";

test("discovery cards distinguish course era, recording era and playable coverage", () => {
  const linearAlgebra = courses.find((course) => course.id === "mit-18-06");
  assert.equal(getCourseCardMeta(linearAlgebra), "2010 과정 · 1999 촬영 · 6/35강 연결");
  const mechanics = courses.find((course) => course.id === "mit-8-01sc");
  assert.equal(getCourseCardMeta(mechanics), "2016 과정 · 소개 영상만 연결");
  assert.equal(
    getCourseCardMeta({ ...mechanics, lastVerified: "2035-01-01" }),
    getCourseCardMeta(mechanics),
  );
  const machineLearning = courses.find((course) => course.id === "stanford-cs229");
  assert.equal(getCourseCardMeta(machineLearning), "강의 시기 미표기 · 6/20강 연결");
  const symposium = courses.find((course) => course.id === "cambridge-sfx-symposium-2025");
  assert.equal(getCourseCardMeta(symposium), "2025 프로그램 · 13강 전체");
  const philosophy = courses.find((course) => course.id === oxford2018Id);
  const [partial] = firstSixOxfordRows([philosophy]);
  assert.equal(getCourseCardMeta(partial), "2018 강의 · 6/8강 연결");
  assert.equal(getCourseCardMeta(philosophy), "2018 강의 · 8강 전체");
  assert.equal(
    getCourseCardMeta({ ...mechanics, edition: "2024–2025" }),
    "2024–2025 · 소개 영상만 연결",
  );
});

test("Yale PHYS 200 counts source inventory items, not exams as lectures", () => {
  const sourceInventory = JSON.parse(readFileSync(new URL(
    "../../../docs/fixtures/collection-onboarding-wave-1-2026-07-31.json", import.meta.url,
  ), "utf8"));
  const collection = sourceInventory.collections.find((item) => item.collectionId === "yale-phys-200-2006f");
  const physics = courses.find((course) => course.id === "yale-phys-200");
  assert.equal(collection.items.filter((item) => item.unitKind === "lecture").length, 22);
  assert.equal(collection.items.filter((item) => item.unitKind === "exam").length, 2);
  // Keep the dated July extract unchanged. The official Fall 2006 Sessions
  // index now confirms both missing entries, 7 and 19, plus two separate exams.
  assert.equal(physics.lessons, 24);
  assert.deepEqual(physics.resources.map(r => r.resourceType), ["exams", "exams"]);
  assert.equal(physics.syllabus.length, 6);
  assert.equal(getCourseCardMeta(physics), "2006 과정 · 6/24강 연결");
  assert.equal(getCourseCoverageLabel(physics), "6개 학습 가능 · 원본 24개");
});

test("home separates semester courses from events and keeps a public first visit", () => {
  const source = readFileSync(new URL("../src/components/home/home-experience.tsx", import.meta.url), "utf8");
  const shell = readFileSync(new URL("../src/components/navigation/discovery-top-shell.tsx", import.meta.url), "utf8");
  assert.match(shell, /<strong>Openbound Academy<\/strong>/);
  assert.doesNotMatch(source, /recentCourses|RECENTLY_VERIFIED_COURSES_HREF/);
  assert.match(source, /getHomeCourseCollections\(catalog, reserved\)/);
  assert.doesNotMatch(source, /home-introduction|getHomeStarterEntry/);
  assert.match(source, /title="더 살펴볼 공개 강연"/);
  assert.match(source, /allHref="\/seminars"/);
  assert.match(source, /allHref="\/undergraduate"/);
  assert.match(source, /allHref="\/graduate"/);
  assert.match(source, /가입 없이 들을 수 있어요/);
});

test("course-fit guidance precedes the long syllabus in detail DOM order and preserves official lesson order", () => {
  const jsx = (type, props, key) => ({ type, props, key });
  const detailModule = { exports: {} };
  const stubComponent = (name) => ({ [name]: () => null })[name];
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(
    "../src/components/course/course-detail.tsx", import.meta.url,
  ), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    module: detailModule, exports: detailModule.exports,
    require: (name) => {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "react") return {
        useEffect() {},
        useRef: (current) => ({ current }),
        useState: (initial) => [initial, () => undefined],
        useReducer: (_reducer, initial) => [initial, () => undefined],
      };
      if (name === "next/link") return { __esModule: true, default: stubComponent("Link") };
      if (name === "next/image") return { __esModule: true, default: stubComponent("Image") };
      if (name === "@/data/catalog-navigation") return catalogNavigation;
      if (name === "@/data/course-localization") return courseLocalization;
      if (name === "@/data/course-coverage") return courseCoverage;
      if (name === "@/data/course-study-facts") return courseStudyFacts;
      if (name === "@/data/course-outline") return courseOutline;
      if (name === "@/data/learner-materials") return learnerMaterials;
      if (name === "@/lib/learning/learning-progress-model") return learningProgressModel;
      if (name === "@/data/course-entry-context") return courseEntryContext;
      if (name === "@/components/course/course-resume-state") return courseResumeState;
      if (name === "@/lib/learning/use-saved-courses") return { useSavedCourses: () => ({ savedIds: new Set(), setCourseSaved() {} }) };
      return new Proxy({}, { get: (_, key) => stubComponent(String(key)) });
    },
  });
  const find = (tree, predicate) => {
    if (!tree || typeof tree !== "object") return [];
    return [...(predicate(tree) ? [tree] : []), ...[tree.props?.children].flat(Infinity).flatMap((child) => find(child, predicate))];
  };
  const text = (tree) => {
    if (typeof tree === "string" || typeof tree === "number") return String(tree);
    if (!tree || typeof tree !== "object") return "";
    return [tree.props?.children].flat(Infinity).map(text).join("");
  };
  for (const id of ["mit-18-06", "stanford-cs229"]) {
    const course = courses.find((item) => item.id === id);
    const tree = detailModule.exports.CourseDetail({
      course, catalog: getLocalHomeCatalog(), relatedCourses: [], entryContext: null, viewer: null, authConfigured: false,
    });
    assert.equal(text(find(tree, (element) => element.type === "h1")[0]), courseLocalization.getCourseTitle(course));
    const originalTitle = find(tree, (element) => element.props?.className === "course-original-title")[0];
    assert.ok(originalTitle, "Translated detail titles retain source attribution");
    assert.equal(text(find(originalTitle, (element) => element.props?.lang === "en")[0]), course.title);
    const [credit] = find(originalTitle, (element) => element.props?.className === "course-title-credit");
    assert.ok(credit, "Keep the translation credit together without changing the original title");
    assert.match(text(credit), /Openbound 한국어 제목/);
    assert.doesNotMatch(text(originalTitle), /공식 번역/);
    const stageCopy = find(tree, (element) => element.props?.className === "detail-stage-copy")[0];
    const stageChildren = [stageCopy.props.children].flat(Infinity).filter(Boolean);
    const facts = stageChildren.find((element) => element.props?.id === "course-start-facts");
    const actions = stageChildren.find((element) => element.props?.className === "detail-actions");
    assert.equal(facts.type, "dl");
    assert.ok(stageChildren.indexOf(facts) < stageChildren.indexOf(actions), "Learners get decision facts before the start controls");
    const study = courseStudyFacts.getCourseStudyFacts(course);
    assert.deepEqual(find(facts, (element) => element.type === "dt").map(text), ["플랫폼 학습 분량", "선수 지식", "언어·자막"]);
    const [coverageDetail, prerequisiteDetail, languageDetail] = find(facts, (element) => element.type === "dd");
    assert.equal(text(find(coverageDetail, element => element.type === "span")[0]), study.coverageLabel);
    const shortcut = find(coverageDetail, element => element.type === "a")[0];
    assert.equal(shortcut.props.href, "#syllabus");
    assert.equal(text(shortcut), "목차 보기");
    assert.deepEqual([text(prerequisiteDetail), text(languageDetail)], [study.prerequisite, `${study.audioLabel} · ${study.captionsLabel}`]);
    const grid = find(tree, (element) => element.props?.className === "detail-content-grid")[0];
    assert.ok(grid, id);
    const children = [grid.props.children].flat(Infinity).filter(Boolean);
    assert.equal(children.length, 3, id);
    assert.equal(children[0].type, "section");
    assert.equal(children[0].props.id, "overview");
    assert.equal(children[1].type, "aside");
    assert.equal(children[1].props.className, "course-fit-card");
    assert.equal(children[1].props["aria-labelledby"], "course-fit-heading");
    assert.equal(children[2].type, "div");
    assert.equal(children[2].props.className, "detail-course-outline");
    assert.equal(find(children[2], (element) => element.props?.className === "course-fit-card").length, 0, "Guidance must not remain below the long outline");
    const terms = find(children[1], (element) => element.type === "dt").map(text);
    const values = find(children[1], (element) => element.type === "dd").map(text);
    assert.deepEqual(terms, ["대상"]);
    assert.equal(values[0], course.audience);
    assert.deepEqual(find(children[2], (element) => element.type === "section").map((element) => element.props.id), ["syllabus", "materials"]);
    const lessons = find(children[2], (element) => element.type?.name === "Link" && element.props.className.startsWith("syllabus-row"));
    assert.equal(lessons.length, course.syllabus.length);
    for (const [index, link] of lessons.entries()) {
      const href = new URL(link.props.href, "https://openbound.test");
      assert.equal(href.pathname, `/learn/${course.id}/${course.syllabus[index].id}`);
      assert.ok(text(link).includes(course.syllabus[index].title));
    }
  }
});

test("detail fit guidance occupies the wide right column and returns to reading order on narrow desktops", () => {
  const baseCss = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/styles/design-system-v2.css", import.meta.url), "utf8");
  const narrowDesktopBlocks = (source) => Array.from(source.matchAll(/@media\s*\(max-width:\s*1024px\)\s*\{/g), (match) => {
    const start = match.index + match[0].length;
    let depth = 1;
    let end = start;
    for (; end < source.length && depth > 0; end += 1) {
      if (source[end] === "{") depth += 1;
      if (source[end] === "}") depth -= 1;
    }
    return source.slice(start, end - 1);
  });
  assert.match(baseCss, /\.detail-content-grid\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*minmax\(290px,\s*350px\)/);
  assert.ok(narrowDesktopBlocks(baseCss).some((block) => /\.detail-content-grid\s*\{\s*grid-template-columns:\s*1fr;/.test(block)), "Single-column detail must be inside the 1024px media block");
  assert.match(css, /\.detail-course-outline\s*\{\s*grid-column:\s*1;\s*min-width:\s*0;/);
  assert.match(css, /\.detail-content-grid\s*>\s*\.course-fit-card\s*\{\s*grid-column:\s*2;\s*grid-row:\s*1\s*\/\s*span\s*2;/);
  assert.ok(narrowDesktopBlocks(css).some((block) => /html\[data-design-system="v2"\]\s*\.detail-content-grid\s*>\s*\.course-fit-card\s*\{\s*grid-column:\s*auto;\s*grid-row:\s*auto;\s*margin-bottom:\s*42px;/.test(block)), "Narrow desktop must reset explicit sidebar placement to DOM reading order");
});

class MemoryStorage {
  #values = new Map();

  get length() {
    return this.#values.size;
  }

  key(index) {
    return [...this.#values.keys()][index] ?? null;
  }

  getItem(key) {
    return this.#values.get(key) ?? null;
  }

  setItem(key, value) {
    this.#values.set(key, String(value));
  }

  removeItem(key) {
    this.#values.delete(key);
  }
}

test("published catalog selection is deterministic and duplicate primary subjects fail closed", () => {
  const editions = selectPublishedEditions([
    { id: 11, course_id: 1, published_revision_id: 101, recommended: false, year: 2025 },
    { id: 12, course_id: 1, published_revision_id: 102, recommended: true, year: 2020 },
    { id: 21, course_id: 2, published_revision_id: 201, recommended: false, year: 2024 },
    { id: 22, course_id: 2, published_revision_id: 202, recommended: false, year: 2024 },
    { id: 31, course_id: 3, published_revision_id: null, recommended: true, year: 2026 },
  ]);
  assert.equal(editions.get(1)?.id, 12);
  assert.equal(editions.get(2)?.id, 22);
  assert.equal(editions.has(3), false);

  const subjects = selectUniquePrimarySubjects([
    { learning_object_id: 1, subject_id: 10, is_primary: true },
    { learning_object_id: 2, subject_id: 20, is_primary: true },
    { learning_object_id: 2, subject_id: 21, is_primary: true },
    { learning_object_id: 3, subject_id: 30, is_primary: false },
  ]);
  assert.equal(subjects.get(1)?.subject_id, 10);
  assert.equal(subjects.has(2), false);
  assert.equal(subjects.has(3), false);
});

test("course return anchors distinguish placements for the same course", () => {
  const courseId = "mit-8-01sc";
  const featured = courseReturnAnchorId(courseId, "featured-undergraduate");
  const recentRail = courseReturnAnchorId(courseId, "rail-undergraduate-recent");

  assert.notEqual(featured, recentRail);
  assert.equal(featured, "course-featured-undergraduate-mit-8-01sc");
  assert.equal(
    withCourseReturnAnchor(
      { kind: "undergraduate", label: "학부과정", href: "/undergraduate?level=introductory#old" },
      courseId,
      "featured-undergraduate",
    ).href,
    `/undergraduate?level=introductory#${featured}`,
  );

  assert.notEqual(
    courseReturnAnchorId(courseId, "rail-home-처음 만나는 대학 강의"),
    courseReturnAnchorId(courseId, "rail-home-이번 주 새 강의"),
  );

  const featuredPlacement = placementReturnAnchorId("featured-home");
  assert.equal(featuredPlacement, "course-featured-home-placement");
  assert.equal(
    withPlacementReturnAnchor(
      { kind: "home", label: "홈 추천", href: "/#old" },
      "featured-home",
    ).href,
    `/#${featuredPlacement}`,
  );
});

test("same-tab course entry anchors browser Back without rewriting modified clicks", () => {
  const originalWindow = globalThis.window;
  const replacements = [];
  globalThis.window = {
    location: { origin: "https://openbound.example" },
    history: {
      state: { openbound: true },
      replaceState(state, _title, href) {
        replacements.push({ state, href });
      },
    },
  };

  try {
    const context = withPlacementReturnAnchor(
      { kind: "home", label: "홈 추천", href: "/" },
      "featured-home",
    );
    const href = buildCourseDetailHref("mit-8-01sc", context);

    assert.equal(prepareCourseEntryNavigation(href), true);
    assert.equal(replacements.at(-1)?.href, "/#course-featured-home-placement");

    assert.equal(
      prepareCourseEntryNavigation(href, { button: 0, metaKey: true }),
      false,
    );
    assert.equal(isSameTabCourseNavigation({ button: 0, metaKey: true }), false);
    assert.equal(
      prepareCourseEntryNavigation(href, {
        button: 0,
        currentTarget: { target: "_blank" },
      }),
      false,
    );
    assert.equal(replacements.length, 1);
  } finally {
    globalThis.window = originalWindow;
  }
});

test("course coverage separates connected lessons from the official total", () => {
  const mechanics = courses.find((course) => course.id === "mit-8-01sc");

  assert.ok(mechanics, "MIT 8.01SC fixture must remain available");
  assert.equal(
    getCourseCoverageLabel(mechanics),
    "소개 영상만 연결 · 본강 미연결",
  );
});

test("graduate discovery has a verified multi-subject launch inventory", () => {
  const graduateCourses = courses.filter(
    (course) => course.academicStage === "graduate",
  );
  const expectedGraduateIds = new Set([
    "stanford-cs229",
    "stanford-gsb-leadership-divisive-times-2026",
    "mit-14-310x",
    "mit-6-s897",
    "mit-8-701",
    "berkeley-cultural-analytics-workshop-week-2026",
  ]);

  assert.equal(graduateCourses.length, expectedGraduateIds.size);
  assert.deepEqual(
    new Set(graduateCourses.map((course) => course.id)),
    expectedGraduateIds,
  );
  assert.equal(
    new Set(graduateCourses.map((course) => course.subject)).size,
    5,
  );

  for (const course of graduateCourses) {
    assert.equal(course.normalizedLevel, "advanced");
    assert.equal(course.completenessStatus, "complete");
    assert.ok(course.sourceUrl.startsWith("https://"));
    assert.ok(course.syllabus.length >= 6);
    assert.ok(course.lessons >= course.syllabus.length);
    assert.ok(course.syllabus.every((lesson) => lesson.playback.kind === "youtube"));
  }
});

test("reviewed academic-event wave keeps exact inventory and seminar routing", () => {
  const expectedItems = new Map([
    ["cambridge-sfx-symposium-2025", [13, "complete"]],
    ["harvard-gsd-public-programs-spring-2026", [19, "representative"]],
    ["berkeley-cultural-analytics-workshop-week-2026", [7, "complete"]],
  ]);

  for (const [courseId, [itemCount, completeness]] of expectedItems) {
    const course = courses.find((candidate) => candidate.id === courseId);
    assert.ok(course, `${courseId} must remain in the reviewed catalog`);
    assert.equal(course.syllabus.length, itemCount);
    assert.equal(course.lessons, itemCount);
    assert.equal(course.completenessStatus, completeness);
    assert.equal(isAcademicEvent(course), true);
    assert.ok(course.syllabus.every((lesson) => lesson.playback.kind === "youtube"));
  }

  assert.equal(isAcademicEventFormat("course"), false);
  assert.equal(isAcademicEventFormat("lecture_series"), false);
  assert.equal(courses.find((course) => course.id === "harvard-gsd-public-programs-spring-2026").lectureSeriesContext, "public-program");
});

test("Oxford's regular academic series is never inferred to be a public event", () => {
  const oxford = courses.find((course) => course.id === "oxford-general-philosophy");
  assert.equal(oxford.catalogFormat, "lecture_series");
  assert.equal(oxford.academicStage, "undergraduate");
  assert.equal(oxford.lectureSeriesContext, "academic-course");
  assert.equal(isAcademicEvent(oxford), false);
});

test("course detail keeps one coherent global owner for discovery contexts", () => {
  for (const kind of ["courses", "search", "subject", "university"]) {
    assert.equal(getCourseEntryGlobalSection(kind), "search");
  }
  assert.equal(getCourseEntryGlobalSection("home"), "home");
  assert.equal(
    getCourseEntryGlobalSection("undergraduate"),
    "undergraduate",
  );
  assert.equal(getCourseEntryGlobalSection("graduate"), "graduate");
  assert.equal(getCourseEntryGlobalSection("seminars"), "seminars");
  assert.equal(getCourseEntryGlobalSection("new"), "new");
  assert.equal(getCourseEntryGlobalSection("learning"), "learning");
});

test("scoped collection detail keeps its academic owner without leaking it to unrelated courses", () => {
  for (const [kind, path] of [["subject", "/subjects/physics"], ["university", "/universities/mit"]]) {
    for (const stage of ["undergraduate", "graduate"]) {
      const context = { kind, label: "Scoped collection", href: `${path}?stage=${stage}&view=all#course-results` };
      assert.equal(getCourseEntryGlobalSection(kind, context.href), stage);
      assert.equal(isCourseEntryContextCompatibleWithStage(context, stage), true);
      assert.equal(isCourseEntryContextCompatibleWithStage(context, stage === "graduate" ? "undergraduate" : "graduate"), false);
    }
    assert.equal(getCourseEntryGlobalSection(kind, `${path}?stage=unknown`), "search");
    assert.equal(getCourseEntryGlobalSection(kind, "//other.test?stage=graduate"), "search");
    assert.equal(getCourseEntryGlobalSection(kind, "/search?stage=graduate"), "search");
  }
  assert.equal(getCourseEntryGlobalSection("search", "/search?stage=graduate"), "search");
});

test("new-session events open the reviewed lesson while other changes open course detail", () => {
  const context = {
    kind: "new",
    label: "새로 추가됨",
    href: "/new?scope=sessions",
  };
  const sessionHref = buildCatalogChangeHref(
    "mit-6-006",
    { eventType: "new_session", targetLessonId: "lecture-7" },
    context,
  );
  const updateHref = buildCatalogChangeHref(
    "mit-6-006",
    { eventType: "major_update", targetLessonId: null },
    context,
  );

  assert.equal(
    sessionHref,
    "/learn/mit-6-006/lecture-7?from=new&context=%EC%83%88%EB%A1%9C+%EC%B6%94%EA%B0%80%EB%90%A8&returnTo=%2Fnew%3Fscope%3Dsessions",
  );
  assert.equal(
    updateHref,
    "/courses/mit-6-006?from=new&context=%EC%83%88%EB%A1%9C+%EC%B6%94%EA%B0%80%EB%90%A8&returnTo=%2Fnew%3Fscope%3Dsessions",
  );
});

test("academic-channel context cannot mislabel a course from another stage", () => {
  const undergraduateContext = {
    kind: "undergraduate",
    label: "학부과정",
    href: "/undergraduate",
  };
  const graduateContext = {
    kind: "graduate",
    label: "대학원과정",
    href: "/graduate",
  };

  assert.equal(
    isCourseEntryContextCompatibleWithStage(
      undergraduateContext,
      "undergraduate",
    ),
    true,
  );
  assert.equal(
    isCourseEntryContextCompatibleWithStage(graduateContext, "undergraduate"),
    false,
  );
  assert.equal(
    isCourseEntryContextCompatibleWithStage(graduateContext, "graduate"),
    true,
  );
});

test("stage-scoped catalog links retain stage through detail and comparison", () => {
  assert.equal(
    buildCatalogScopeHref("/subjects/computer-science", {
      stage: "undergraduate",
    }),
    "/subjects/computer-science?stage=undergraduate",
  );
  assert.equal(
    buildCatalogScopeHref("/universities/mit", {
      stage: "graduate",
      view: "all",
      completeness: "complete",
    }),
    "/universities/mit?stage=graduate&view=all&completeness=complete",
  );
});

test("recent search history stays usable when localStorage throws", () => {
  const originalWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem() {
        throw new Error("storage denied");
      },
      setItem() {
        throw new Error("storage denied");
      },
      removeItem() {
        throw new Error("storage denied");
      },
    },
    dispatchEvent() {},
  };

  try {
    assert.doesNotThrow(() => rememberRecentCourseSearch("  Yale  "));
    assert.deepEqual(readRecentCourseSearches(), ["Yale"]);
    assert.doesNotThrow(() => clearRecentCourseSearches());
    assert.deepEqual(readRecentCourseSearches(), []);
  } finally {
    globalThis.window = originalWindow;
  }
});

test("search history and server queries share a bounded input contract", () => {
  const originalWindow = globalThis.window;
  globalThis.window = {
    localStorage: new MemoryStorage(),
    dispatchEvent() {},
  };

  try {
    const oversized = "강".repeat(COURSE_SEARCH_QUERY_LIMIT + 25);
    assert.equal(
      rememberRecentCourseSearch(oversized)[0].length,
      COURSE_SEARCH_QUERY_LIMIT,
    );
  } finally {
    globalThis.window = originalWindow;
  }
});

test("anonymous note payloads are validated before account migration", () => {
  assert.equal(
    getLocalNotesKey("mit-8-01sc", "week-1"),
    "openbound.notes:v2:mit-8-01sc:week-1",
  );
  assert.deepEqual(parseLocalNotes("not json"), []);
  assert.deepEqual(parseLocalNotes(JSON.stringify([{ body: 42 }])), []);

  const [note] = parseLocalNotes(JSON.stringify([
    {
      id: "local-1",
      body: "Free-body diagram",
      timestampSeconds: 84,
      createdAt: "2026-08-13T00:00:00.000Z",
      updatedAt: "2026-08-13T00:01:00.000Z",
    },
  ]));
  assert.deepEqual(note, {
    id: "local-1",
    body: "Free-body diagram",
    timestampSeconds: 84,
    createdAt: "2026-08-13T00:00:00.000Z",
    updatedAt: "2026-08-13T00:01:00.000Z",
  });
});

test("canonical catalog destinations do not overstate newly published courses", () => {
  assert.equal(ALL_COURSES_HREF, "/browse?view=all");
  assert.equal(
    RECENTLY_VERIFIED_COURSES_HREF,
    "/browse?view=all&sort=recently-verified",
  );
});

test("academic channel hubs enter the same stage-scoped editorial lens as directories", () => {
  assert.equal(
    buildCatalogScopeHref("/subjects/computer-science", {
      stage: "graduate",
    }),
    "/subjects/computer-science?stage=graduate",
  );
  assert.equal(
    buildCatalogScopeHref("/universities/stanford", {
      stage: "graduate",
    }),
    "/universities/stanford?stage=graduate",
  );
});

test("related course links can preserve their discovery owner and return path", () => {
  const context = {
    kind: "undergraduate",
    label: "학부과정",
    href: "/undergraduate#course-results-mit-8-01sc",
  };
  const href = buildCourseDetailHref("mit-18-06", context);
  const parsed = new URL(href, "https://openbound.example");

  assert.equal(parsed.searchParams.get("from"), context.kind);
  assert.equal(parsed.searchParams.get("context"), context.label);
  assert.equal(parsed.searchParams.get("returnTo"), context.href);
});

test("account lifecycle actions require same-origin requests and recent auth", () => {
  assert.equal(
    isSameOriginAccountRequest(new Request("https://openbound.example/api/account/export", {
      method: "POST",
      headers: { Origin: "https://openbound.example" },
    })),
    true,
  );
  assert.equal(
    isSameOriginAccountRequest(new Request("https://openbound.example/api/account/delete", {
      method: "POST",
      headers: { Origin: "https://malicious.example" },
    })),
    false,
  );
  assert.equal(
    hasRecentAuthentication("2026-08-13T12:00:00.000Z", Date.parse("2026-08-13T12:14:59.000Z")),
    true,
  );
  assert.equal(
    hasRecentAuthentication("2026-08-13T12:00:00.000Z", Date.parse("2026-08-13T12:15:01.000Z")),
    false,
  );
});

test("magic-link attempts survive sheet closure without allowing accidental overlap", () => {
  const originalWindow = globalThis.window;
  const now = Date.parse("2026-08-22T10:00:00.000Z");
  const sessionStorage = new MemoryStorage();
  globalThis.window = { sessionStorage };

  try {
    const attempt = createPendingMagicLinkAttempt(now);
    assert.equal(writePendingMagicLinkAttempt(attempt), true);
    assert.equal(
      sessionStorage.getItem(PENDING_MAGIC_LINK_KEY),
      JSON.stringify(attempt),
    );
    assert.deepEqual(readPendingMagicLinkAttempt(now + 10_000), attempt);
    assert.equal(
      getMagicLinkResendDelay(attempt, now + 10_000),
      MAGIC_LINK_RESEND_DELAY_MS - 10_000,
    );
    assert.equal(
      getMagicLinkResendDelay(attempt, now + MAGIC_LINK_RESEND_DELAY_MS),
      0,
    );
    assert.equal(
      parsePendingMagicLinkAttempt(
        JSON.stringify(attempt),
        now + MAGIC_LINK_ATTEMPT_TTL_MS,
      ),
      null,
    );
    assert.equal(
      parsePendingMagicLinkAttempt(
        JSON.stringify({ version: 1, sentAt: now + MAGIC_LINK_RESEND_DELAY_MS + 1 }),
        now,
      ),
      null,
    );
    assert.equal(clearPendingMagicLinkAttempt(), true);
    assert.equal(readPendingMagicLinkAttempt(now), null);
  } finally {
    globalThis.window = originalWindow;
  }
});

test("anonymous learner data is claimed once and never migrates to another account", () => {
  const originalWindow = globalThis.window;
  const localStorage = new MemoryStorage();
  const sessionStorage = new MemoryStorage();
  localStorage.setItem(LOCAL_PROGRESS_KEY, JSON.stringify({
    "mit-8-01sc": {
      lessonId: "week-1",
      completedLessonIds: [],
      updatedAt: "2026-08-13T00:00:00.000Z",
    },
  }));
  globalThis.window = { localStorage, sessionStorage };

  try {
    assert.equal(getLocalLearnerMigrationOutcome("user-a"), "pending");
    assert.equal(claimLocalLearnerData("user-a"), "claimed");
    assert.equal(getLocalLearnerMigrationOutcome("user-a"), "pending");
    assert.equal(getLocalLearnerMigrationOutcome("user-b"), "blocked");
    assert.equal(claimLocalLearnerData("user-a"), "owned");
    assert.equal(claimLocalLearnerData("user-b"), "foreign");
    assert.equal(canAccessLocalLearnerData("user-a"), true);
    assert.equal(canAccessLocalLearnerData("user-b"), false);
    assert.equal(hasPendingLocalLearnerData("user-a"), true);
    assert.equal(hasPendingLocalLearnerData("user-b"), false);
    assert.deepEqual(getLocalLearnerOwnership("user-b"), {
      kind: "owned",
      ownerId: "user-a",
      ownedByViewer: false,
    });
    assert.ok(localStorage.getItem(LOCAL_LEARNER_OWNER_KEY));
    assert.ok(sessionStorage.getItem(LOCAL_LEARNER_OWNER_KEY));
  } finally {
    globalThis.window = originalWindow;
  }
});

test("learner ownership checks never block logout when storage access throws", () => {
  const originalWindow = globalThis.window;
  const deniedStorage = {
    get length() { throw new Error("storage denied"); },
    key() { throw new Error("storage denied"); },
    getItem() { throw new Error("storage denied"); },
    setItem() { throw new Error("storage denied"); },
    removeItem() { throw new Error("storage denied"); },
  };
  globalThis.window = {
    localStorage: deniedStorage,
    sessionStorage: deniedStorage,
  };

  try {
    assert.deepEqual(getLocalLearnerOwnership("user-a"), { kind: "unavailable" });
    assert.equal(getLocalLearnerMigrationOutcome("user-a"), "unknown");
    assert.equal(claimLocalLearnerData("user-a"), "unavailable");
    assert.equal(hasPendingLocalLearnerData("user-a"), false);
  } finally {
    globalThis.window = originalWindow;
  }
});

test("session storage remains a safe learner-data fallback and can be reset explicitly", () => {
  const originalWindow = globalThis.window;
  const deniedStorage = {
    get length() { throw new Error("storage denied"); },
    key() { throw new Error("storage denied"); },
    getItem() { throw new Error("storage denied"); },
    setItem() { throw new Error("storage denied"); },
    removeItem() { throw new Error("storage denied"); },
  };
  const sessionStorage = new MemoryStorage();
  globalThis.window = { localStorage: deniedStorage, sessionStorage };

  try {
    assert.equal(writeLearnerDeviceValue(LOCAL_PROGRESS_KEY, "{}"), true);
    assert.equal(readLearnerDeviceValue(LOCAL_PROGRESS_KEY), "{}");
    sessionStorage.setItem(LOCAL_PROGRESS_KEY, JSON.stringify({
      course: { lessonId: "one", completedLessonIds: [], updatedAt: "now" },
    }));
    assert.equal(claimLocalLearnerData("user-a"), "claimed");
    assert.equal(hasPendingLocalLearnerData("user-a"), true);
    assert.equal(discardLocalLearnerDeviceData(), true);
    assert.equal(readLearnerDeviceValue(LOCAL_PROGRESS_KEY), null);
    assert.deepEqual(getLocalLearnerOwnership("user-a"), { kind: "empty" });
    assert.equal(getLocalLearnerMigrationOutcome("user-a"), "settled");
  } finally {
    globalThis.window = originalWindow;
  }
});

test("first-account learner claims use an exclusive browser lock when available", async () => {
  const originalWindow = globalThis.window;
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const localStorage = new MemoryStorage();
  const sessionStorage = new MemoryStorage();
  const lockCalls = [];
  localStorage.setItem(LOCAL_PROGRESS_KEY, JSON.stringify({
    course: { lessonId: "one", completedLessonIds: [], updatedAt: "now" },
  }));
  globalThis.window = { localStorage, sessionStorage };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      locks: {
        async request(name, options, callback) {
          lockCalls.push({ name, options });
          return callback();
        },
      },
    },
  });

  try {
    assert.equal(await claimLocalLearnerDataSafely("user-a"), "claimed");
    assert.deepEqual(lockCalls, [{
      name: "openbound-learner-owner",
      options: { mode: "exclusive" },
    }]);
  } finally {
    globalThis.window = originalWindow;
    if (navigatorDescriptor) {
      Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    } else {
      delete globalThis.navigator;
    }
  }
});

test("complete learner migrations are serialized and failed operations are never replayed", async () => {
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const calls = [];
  let tail = Promise.resolve();
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      locks: {
        request(name, options, callback) {
          calls.push({ name, options });
          const current = tail.then(callback);
          tail = current.catch(() => undefined);
          return current;
        },
      },
    },
  });

  try {
    const order = [];
    await Promise.all([
      withLocalLearnerMigrationLock(async () => {
        order.push("saved:start");
        await Promise.resolve();
        order.push("saved:end");
      }),
      withLocalLearnerMigrationLock(async () => {
        order.push("progress:start");
        order.push("progress:end");
      }),
    ]);
    assert.deepEqual(order, [
      "saved:start",
      "saved:end",
      "progress:start",
      "progress:end",
    ]);
    assert.equal(calls.every((call) =>
      call.name === "openbound-learner-migration" &&
      call.options.mode === "exclusive"
    ), true);

    let attempts = 0;
    await assert.rejects(
      withLocalLearnerMigrationLock(async () => {
        attempts += 1;
        throw new Error("remote mutation failed");
      }),
      /remote mutation failed/,
    );
    assert.equal(attempts, 1);
  } finally {
    if (navigatorDescriptor) {
      Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    } else {
      delete globalThis.navigator;
    }
  }
});

test("anonymous notes enforce the same body and timestamp boundaries as the database", () => {
  const validBody = "x".repeat(10_000);
  assert.equal(parseLocalNotes(JSON.stringify([
    { id: "valid", body: validBody, timestampSeconds: 0 },
  ])).length, 1);
  assert.deepEqual(parseLocalNotes(JSON.stringify([
    { id: "empty", body: "   ", timestampSeconds: 0 },
  ])), []);
  assert.deepEqual(parseLocalNotes(JSON.stringify([
    { id: "long", body: `${validBody}x`, timestampSeconds: 0 },
  ])), []);
  assert.deepEqual(parseLocalNotes(JSON.stringify([
    { id: "negative", body: "note", timestampSeconds: -1 },
  ])), []);
});

test("responsive learning tools and async My Learning return use shared accessibility contracts", () => {
  const railSource = readFileSync(
    new URL("../src/components/learning/learning-rail.tsx", import.meta.url),
    "utf8",
  );
  const myLearningSource = readFileSync(
    new URL("../src/components/learning/my-learning-experience.tsx", import.meta.url),
    "utf8",
  );
  const playbackSource = readFileSync(
    new URL("../src/components/learning/learning-playback.tsx", import.meta.url),
    "utf8",
  );
  const localProgressSource = readFileSync(
    new URL("../src/lib/learning/local-progress.ts", import.meta.url),
    "utf8",
  );
  const dialogSource = readFileSync(
    new URL("../src/components/ui/use-accessible-dialog.ts", import.meta.url),
    "utf8",
  );
  const designSystemSource = readFileSync(
    new URL("../src/styles/design-system-v2.css", import.meta.url),
    "utf8",
  );
  const ownershipRuntimeSource = readFileSync(
    new URL(
      "../src/components/learning/learner-data-ownership-runtime.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(railSource, /useAccessibleDialog\(\{/);
  assert.match(railSource, /aria-modal=\{modal \? "true" : undefined\}/);
  assert.match(railSource, /className="learning-rail-close"/);
  assert.match(playbackSource, /data-tools-open=\{railMode \? "true" : undefined\}/);
  assert.doesNotMatch(
    designSystemSource,
    /\.learning-rail-close\s*\{\s*display:\s*none;/,
  );
  assert.match(
    designSystemSource,
    /\.embedded-player-copy > :where\(p, small\)/,
  );
  assert.match(
    designSystemSource,
    /\.learning-experience\[data-tools-open="true"\] \.context-tools/,
  );
  assert.match(
    myLearningSource,
    /useCourseReturnFocus\(\s*undefined,\s*status === "ready" \|\| status === "degraded"/,
  );
  assert.match(playbackSource, /writeLocalNotes\(course\.id, activeLesson\.id, localNotes, viewerId, expectedLocalNotes\)/);
  assert.doesNotMatch(playbackSource, /writeLearnerDeviceValue\(noteStorageKey/);
  assert.match(playbackSource, /removeLearnerDeviceValue\(noteDraftStorageKey\)/);
  assert.doesNotMatch(playbackSource, /window\.(?:localStorage|sessionStorage)/);
  assert.match(
    localProgressSource,
    /transitionLocalSavedCourseToProgress\(courseId\)/,
  );
  assert.match(localProgressSource, /positionSecondsByLesson\?: Record<string, number>/);
  assert.match(localProgressSource, /export function writeCoursePlaybackPosition\(/);
  assert.match(
    localProgressSource,
    /positionSecondsByLesson: previous\?\.positionSecondsByLesson/,
  );
  assert.match(dialogSource, /if \(parent === document\.body\) break/);
  assert.match(ownershipRuntimeSource, /resetCancelRef\.current\?\.focus\(\)/);
  assert.match(ownershipRuntimeSource, /resetTriggerRef\.current\?\.focus\(\)/);
});

test("note editing restores focus and deletion requires an explicit confirmation", () => {
  const source = readFileSync(
    new URL("../src/components/learning/learning-rail.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /editorRef\.current\?\.focus\(\)/);
  assert.match(source, /editButtonRefs\.current\.get\(previousEditingId\.current\) \?\? composerRef\.current/);
  assert.match(source, /deleteCancelRef\.current\?\.focus\(\)/);
  assert.match(source, /deleteButtonRefs\.current\.get\(previousDeletingId\.current\) \?\? composerRef\.current/);
  assert.match(source, /onClick=\{\(\) => setDeletingId\(note\.id\)\}/);
  assert.doesNotMatch(source, /onClick=\{\(\) => void onDeleteNote\(note\)\}/);
  assert.match(source, /className="note-delete-confirmation"/);
  assert.match(source, /삭제한 노트는 복구할 수 없습니다\./);
  const editor = source.match(/<textarea\s+id=\{`edit-note-\$\{note\.id\}`\}[\s\S]*?\/>/)?.[0];
  assert.ok(editor, "the edit control must exist");
  assert.match(editor, /value=\{editingBody\}/);
  assert.match(editor, /disabled=\{saving\}/);
});

test("desktop study player can shrink without pushing lesson actions below the viewport", () => {
  const source = readFileSync(
    new URL("../src/styles/design-system-v2.css", import.meta.url),
    "utf8",
  );
  assert.match(source, /@media \(min-width: 1180px\) and \(min-height: 640px\)/);
  assert.match(source, /\.embedded-lesson:not\(\[data-playback-fallback\]\) \{\s+display: flex;\s+flex-direction: column;\s+max-height: 100%;/);
  assert.match(source, /\.embedded-lesson:not\(\[data-playback-fallback\]\) > \.embedded-player-shell \{\s+flex: 0 1 auto;\s+min-height: 200px;/);
  const base = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  assert.match(base, /\.embedded-lesson\[data-playback-fallback\] > \.embedded-player-shell \{\s+display: grid;\s+grid-template-areas: "media";\s+aspect-ratio: auto;/);
  assert.match(source, /:is\(\.embedded-player-meta, \.player-connection-notice\) \{\s+flex-shrink: 0;/);
});

test("failure routes retain Openbound context and restore the interrupted task", () => {
  const notFoundSource = readFileSync(
    new URL("../src/app/not-found.tsx", import.meta.url),
    "utf8",
  );
  const notFoundActionsSource = readFileSync(
    new URL("../src/components/navigation/not-found-actions.tsx", import.meta.url),
    "utf8",
  );
  const routeErrorSource = readFileSync(
    new URL("../src/app/error.tsx", import.meta.url),
    "utf8",
  );
  const directorySource = readFileSync(
    new URL("../src/components/discovery/catalog-directory.tsx", import.meta.url),
    "utf8",
  );
  const designSystemSource = readFileSync(
    new URL("../src/styles/design-system-v2.css", import.meta.url),
    "utf8",
  );

  assert.match(notFoundSource, /<DiscoveryShell/);
  assert.match(notFoundSource, /<NotFoundActions \/>/);
  assert.match(notFoundSource, /요청한 학습 경로를 찾을 수 없습니다/);
  assert.match(notFoundActionsSource, /href="\/"[\s\S]{0,110}홈으로/);
  assert.match(notFoundActionsSource, /href="\/search"/);
  assert.match(notFoundActionsSource, /href="\/my-learning"/);
  assert.match(routeErrorSource, /href="\/">홈으로<\/Link>/);
  assert.match(routeErrorSource, /className="catalog-empty-actions"/);
  assert.match(routeErrorSource, /href="\/search"/);
  assert.match(routeErrorSource, /href="\/my-learning"/);
  assert.match(directorySource, /directory-empty-state/);
  assert.match(directorySource, />전체 단계 보기</);
  // A single match keeps the ordinary catalog scale instead of becoming a hero.
  assert.doesNotMatch(
    designSystemSource,
    /\.catalog-result-grid\.is-single \.catalog-result-card/,
  );
});

test("compact navigation and My Learning keep every primary task reachable before utilities", () => {
  const navigationSource = readFileSync(
    new URL(
      "../src/components/navigation/discovery-top-shell.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const myLearningSource = readFileSync(
    new URL(
      "../src/components/learning/my-learning-experience.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const designSystemSource = readFileSync(
    new URL("../src/styles/design-system-v2.css", import.meta.url),
    "utf8",
  );
  const discoveryShellSource = readFileSync(
    new URL("../src/components/discovery/discovery-shell.tsx", import.meta.url),
    "utf8",
  );

  assert.match(navigationSource, /className="top-shell-nav-viewport"/);
  assert.match(navigationSource, /top-shell-search/);
  assert.match(navigationSource, /top-shell-learning/);
  assert.match(navigationSource, /data-can-scroll-start=/);
  assert.match(navigationSource, /data-can-scroll-end=/);
  assert.match(navigationSource, /activeItem\.offsetLeft/);
  assert.match(designSystemSource, /\.top-shell-nav a \{[\s\S]*?flex: 0 0 clamp\(44px, 12\.4vw, 48px\)/);
  assert.match(designSystemSource, /scroll-snap-type: inline proximity/);
  assert.match(discoveryShellSource, /useGlobalSearchShortcut\(setSearchOpen\)/);
  const shortcutSource=readFileSync(new URL("../src/lib/search-shortcut.ts",import.meta.url),"utf8");
  assert.match(shortcutSource, /event\.metaKey \|\| event\.ctrlKey/);
  assert.match(shortcutSource, /event\.key\.toLowerCase\(\) === "k"/);
  assert.match(myLearningSource, /aria-expanded=\{filtersOpen\}/);
  assert.match(myLearningSource, /my-learning-result-status sr-only/);
  assert.match(myLearningSource, /이 브라우저에 보관된 학습 기록/);
  assert.match(
    designSystemSource,
    /\.my-learning-toolbar\.is-open \{\s*display: flex;/,
  );
});

test("Apple-style compact controls and contrast preferences retain accessible hit areas", () => {
  const designSystemSource = readFileSync(
    new URL("../src/styles/design-system-v2.css", import.meta.url),
    "utf8",
  );

  assert.match(
    designSystemSource,
    /data-theme="light"\]\[data-increase-contrast="true"\][\s\S]*?--ob-ink-3: #4b4c52/,
  );
  assert.match(
    designSystemSource,
    /data-theme="dark"\]\[data-increase-contrast="true"\][\s\S]*?--ob-ink-3: #b9bbc2/,
  );
  assert.match(
    designSystemSource,
    /data-theme="dark"\] \{[\s\S]*?--ob-accent-strong: #64afff/,
  );
  assert.match(
    designSystemSource,
    /\.embedded-player-actions \.next-lecture-action[\s\S]*?background: var\(--ob-accent-fill\)/,
  );
  assert.match(
    designSystemSource,
    /\.home-experience \.spotlight-controls > button \{\s*width: 44px;\s*height: 44px;/,
  );
  assert.match(
    designSystemSource,
    /\.editorial-rail-controls button \{\s*width: 44px;\s*height: 44px;/,
  );
  assert.match(
    designSystemSource,
    /:is\([\s\S]*?\.material-resource-link,[\s\S]*?\.my-learning-tabs a[\s\S]*?\) \{\s*min-height: 44px;/,
  );
  assert.match(
    designSystemSource,
    /\.learning-card-heading > a \{\s*min-height: 44px;/,
  );
});

test("academic destinations keep their identity and separate courses from events", () => {
  const source = readFileSync(new URL("../src/components/discovery/catalog-browser.tsx", import.meta.url), "utf8");
  assert.match(source, /<h1 ref=\{resultsTitle\} tabIndex=\{-1\}>\{title\}<\/h1>/);
  assert.match(source, /course\.academicStage !== "undergraduate" \|\| isAcademicEvent\(course\)/);
  assert.match(source, /course\.academicStage !== "graduate" \|\| isAcademicEvent\(course\)/);
  assert.match(source, /mode === "seminar" && !isAcademicEvent\(course\)/);
  assert.match(source, /<CatalogCourseCard/);
  assert.doesNotMatch(source, /AcademicChannelLanding|SeminarChannelLanding/);
});

test("desktop destination labels name learning intent without changing the approved top-level routes", () => {
  const source = readFileSync(new URL("../src/components/navigation/discovery-top-shell.tsx", import.meta.url), "utf8");
  for (const [href, label] of [["/undergraduate", "학부 강의"], ["/graduate", "대학원 강의"], ["/seminars", "세미나·특강"]]) {
    assert.match(source, new RegExp(`href: "${href}"[,]\\s+label: "${label}"[,]\\s+fullLabel: "${label}"`));
  }
  assert.match(source, /aria-current=\{[^}]*"page"/);
  assert.match(source, /<strong>Openbound Academy<\/strong>/);
});

test("search distinguishes subject navigation from actual course artwork", () => {
  const designSystemSource = readFileSync(
    new URL("../src/styles/design-system-v2.css", import.meta.url),
    "utf8",
  );

  const searchSource = readFileSync(new URL("../src/components/discovery/search-landing.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(searchSource, /CourseThumbnailImage|ranked\[/);
  assert.match(searchSource, /catalog\.courses\.some\(\(course\) => course\.subject === subject\.name\)/);
  assert.match(searchSource, /href=\{`\/subjects\/\$\{subject\.slug\}`\}/);
  assert.match(searchSource, /aria-label="더 둘러보기"/);
  assert.match(designSystemSource, /\.search-taxonomy-grid \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(
    designSystemSource,
    /\.discovery-experience:has\(\.search-destination-field:focus-within\)[\s\S]*?\.top-shell-search\.is-active[\s\S]*?background: color-mix\(in srgb, var\(--ob-ink-1\) 6%, transparent\)/,
  );
  assert.match(
    designSystemSource,
    /\.home-experience \.spotlight::after\s*\{\s*content: none;/,
  );
  assert.match(
    designSystemSource,
    /\.home-experience \.content-shell\s*\{[^}]*background: var\(--ob-canvas\);/,
  );
});

test("YouTube control failure preserves native playback and media errors offer recovery", () => {
  const playerSource = readFileSync(
    new URL(
      "../src/components/learning/embedded-lecture-player.tsx",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(playerSource, /youtube_iframe_api_timeout/);
  assert.match(playerSource, /script\.addEventListener\("error"/);
  assert.match(playerSource, /connectYouTubePlayer\(/);
  assert.match(playerSource, /onConnectionChange: setConnectionState/);
  assert.match(playerSource, /onMediaError: \(\) => setMediaFailed\(true\)/);
  assert.match(playerSource, /\[youtubeVideoId, showFallback, playbackAttempt, observePosition\]/);
  assert.doesNotMatch(playerSource, /영상은 직접 재생할 수 있습니다/);
  assert.match(playerSource, /다시 재생 시도/);
  assert.match(playerSource, /영상 연결 다시 시도/);
  assert.match(playerSource, /공식 회차 열기/);
});

test("signed-out learners retain a device library for saved and started courses", () => {
  const learningHookSource = readFileSync(
    new URL("../src/lib/learning/use-my-learning.ts", import.meta.url),
    "utf8",
  );
  const learningPageSource = readFileSync(
    new URL(
      "../src/components/learning/my-learning-experience.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const playbackSource = readFileSync(
    new URL(
      "../src/components/learning/learning-playback.tsx",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(learningHookSource, /projectDeviceCourses\(courses, null, changeEvents\)/);
  assert.match(learningHookSource, /readLearningProgress\(viewerId\)/);
  assert.match(learningHookSource, /readLocalSavedCourses\(\)/);
  assert.match(learningHookSource, /storageScope: "device"/);
  assert.match(learningPageSource, /my-learning-device-notice/);
  assert.match(learningPageSource, /로그인해 학습 기록 동기화하기/);
  assert.match(
    playbackSource,
    /writeCourseProgress\(course\.id, entryLesson\.id, completedIds, null, \{ preserveCompletion: true \}\)/,
  );
});

test("learning progress uses required lectures consistently and safely falls back", () => {
  const course = {
    syllabus: [
      { id: "required-1" },
      { id: "required-2", optional: false },
      { id: "optional-1", optional: true },
    ],
  };
  assert.deepEqual(
    getCourseProgressLessons(course).map((lesson) => lesson.id),
    ["required-1", "required-2"],
  );
  assert.deepEqual(
    summarizeCourseCompletion(
      course,
      new Set(["required-1", "required-2"]),
    ),
    {
      completedCount: 2,
      requiredCount: 2,
      complete: true,
      progressPercent: 100,
    },
  );

  const malformedAllOptional = {
    syllabus: [{ id: "one", optional: true }, { id: "two", optional: true }],
  };
  assert.equal(
    summarizeCourseCompletion(malformedAllOptional, new Set(["one"]))
      .progressPercent,
    50,
  );
});

test("login and browser history preserve one continuous learner journey", () => {
  const layoutSource = readFileSync(
    new URL("../src/app/layout.tsx", import.meta.url),
    "utf8",
  );
  const ownershipRuntimeSource = readFileSync(
    new URL(
      "../src/components/learning/learner-data-ownership-runtime.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const playbackSource = readFileSync(
    new URL(
      "../src/components/learning/learning-playback.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const homeSource = readFileSync(
    new URL("../src/components/home/home-experience.tsx", import.meta.url),
    "utf8",
  );
  const authSheetSource = readFileSync(
    new URL("../src/components/auth/auth-sheet.tsx", import.meta.url),
    "utf8",
  );
  const callbackSource = readFileSync(
    new URL("../src/app/auth/callback/route.ts", import.meta.url),
    "utf8",
  );

  assert.match(layoutSource, /getPublishedCatalog\(\)/);
  assert.match(layoutSource, /courses=\{learnerCourses\}/);
  assert.match(layoutSource, /state\.user \? \(await getPublishedCatalog\(\)\)\.courses : \[\]/);
  assert.match(ownershipRuntimeSource, /migrateLocalSavedCourses\(viewerId, isCurrent\)/);
  assert.match(ownershipRuntimeSource, /migrateLocalCourseProgress\(viewerId, course, isCurrent\)/);
  assert.match(ownershipRuntimeSource, /migrateLocalNotes\(viewerId, course, lesson, isCurrent\)/);
  assert.match(ownershipRuntimeSource, /getLocalLearnerMigrationOutcome\(viewerId\)/);
  assert.match(ownershipRuntimeSource, /outcome === "settled"/);
  assert.match(playbackSource, /selectLesson\(lessonId, false\)/);
  assert.match(playbackSource, /readCourseProgress\(\s*course\.id,\s*viewerState\.user\.id/);
  assert.match(
    ownershipRuntimeSource,
    /일부 기기 학습 기록은 아직 계정으로 옮기지 못했습니다/,
  );
  assert.match(authSheetSource, /readPendingMagicLinkAttempt\(\)/);
  assert.match(
    authSheetSource,
    /window\.setTimeout\(\(\) => \{\s*if \(!isCurrentAttempt\(\)\) return;\s*setResendReady\(true\)/,
  );
  assert.doesNotMatch(authSheetSource, /if \(delay <= 0\) return/);
  assert.match(authSheetSource, /학습을 시작한 브라우저에서 링크를 열어주세요/);
  assert.match(authSheetSource, /다시 요청했다면 가장 최근 이메일을 사용하세요/);
  assert.match(callbackSource, /else if \(!code\)/);
  assert.match(callbackSource, /flowId \? \{ flowId \} : undefined/);
  assert.match(homeSource, /title="이어 학습하기"/);
  assert.match(homeSource, /allHref="\/my-learning\?tab=in-progress"/);
  // The rendered course-detail replay label and its destination are exercised
  // together in course-resume-state.test.mjs, across different syllabus units.
  assert.match(playbackSource, /notesStorageScope === "account"/);
  assert.match(playbackSource, /setNotesStorageScope\("device"\)/);
  assert.match(playbackSource, /saveRemotePlaybackPosition\(/);
  assert.match(playbackSource, /window\.setInterval\(saveCurrentPosition, 15_000\)/);
  assert.match(playbackSource, /initialPositionSeconds=\{initialPositionSeconds\}/);
});

test("reviewed catalog fallback is disclosed on discovery and detail surfaces", () => {
  for (const path of [
    "../src/components/discovery/discovery-shell.tsx",
    "../src/components/home/home-experience.tsx",
    "../src/components/course/course-detail.tsx",
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(source, /<CatalogConnectionNotice source=\{catalog\.source\}/);
  }
  const notice = readFileSync(new URL("../src/components/discovery/catalog-connection-notice.tsx", import.meta.url), "utf8");
  assert.match(notice, /source === "local-fixture"/);
  assert.match(notice, /공개 강의 목록을 불러오지 못했습니다\. 검토된 기본 강의는 볼 수 있습니다\./);
  assert.match(notice, /로컬 검증용 목록입니다\. 실제 게시 목록이 아닙니다\./);
  assert.match(notice, /role="status"/);
});

test("published catalog server uses explicit edition priority and unique primary subjects", () => {
  const source = readFileSync(
    new URL("../src/data/catalog-server.ts", import.meta.url),
    "utf8",
  );
  const editionSelect = source.match(/\.from\("course_editions"\)\s*\.select\(\s*"([^"]+)"/);
  assert.ok(editionSelect, "Published editions must have an explicit projection");
  const selected = new Set(editionSelect[1].split(",").map((column) => column.trim()));
  for (const field of ["id", "course_id", "slug", "published_revision_id", "edition_label",
    "official_course_url", "lecture_count", "recommended", "year"]) {
    assert.ok(selected.has(field), `Missing edition selection or review evidence: ${field}`);
  }
  assert.match(source, /selectPublishedEditions\(editionResult\.data \?\? \[\]\)/);
  assert.match(source, /selectUniquePrimarySubjects\(/);
  assert.doesNotMatch(
    source,
    /new Map\(\s*\(editionResult\.data \?\? \[\]\)\.map/,
  );
});

test("remote course activity uses one transactional RPC per learner transition", () => {
  const remoteLearningSource = readFileSync(
    new URL("../src/lib/learning/remote-learning.ts", import.meta.url),
    "utf8",
  );
  const migrationSource = readFileSync(
    new URL(
      "../../../supabase/migrations/20260813122429_atomic_learner_progress_rpc.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(remoteLearningSource, /rpc\("record_course_activity"/);
  assert.match(remoteLearningSource, /rpc\("set_lecture_completion"/);
  assert.doesNotMatch(
    remoteLearningSource,
    /from\("course_enrollments"\)\.upsert/,
  );
  assert.equal((migrationSource.match(/^security definer$/gm) ?? []).length, 2);
  assert.equal((migrationSource.match(/^security invoker$/gm) ?? []).length, 1);
  assert.equal(
    (migrationSource.match(/not \(select private\.account_is_active\(current_user_id\)\)/g) ?? []).length,
    2,
  );
  assert.match(migrationSource, /for update;/);
  assert.match(migrationSource, /errcode = '40001'/);
  assert.match(
    migrationSource,
    /count\(\*\) filter \(where progress\.completion_status = 'completed'\) = count\(\*\)/,
  );
  assert.match(migrationSource, /when excluded\.status = 'completed'/);
  assert.match(
    migrationSource,
    /when excluded\.status = 'completed'\s+and enrollment\.course_revision_id = excluded\.course_revision_id\s+then coalesce\(enrollment\.completed_at, excluded\.completed_at\)/,
  );
  assert.match(
    migrationSource,
    /when excluded\.status = 'completed'\s+then excluded\.completed_at/,
  );
  assert.equal(
    (migrationSource.match(/edition\.published_revision_id = revision\.id/g) ?? []).length,
    2,
  );
  assert.equal(
    (migrationSource.match(/requested_user_id is distinct from current_user_id/g) ?? []).length,
    2,
  );
  assert.match(migrationSource, /message = 'invalid_completion_state'/);
  assert.match(
    migrationSource,
    /char_length\(btrim\(requested_source_item_id\)\) = 0/,
  );
  assert.match(
    migrationSource,
    /source_item_id_at_last_progress = btrim\(requested_source_item_id\)/,
  );
  assert.match(
    migrationSource,
    /when enrollment\.course_revision_id is distinct from excluded\.course_revision_id\s+then 'active'/,
  );
  assert.match(migrationSource, /else enrollment\.status/);
  assert.match(migrationSource, /else enrollment\.completed_at/);
  assert.equal(
    (migrationSource.match(/pg_catalog\.pg_advisory_xact_lock/g) ?? []).length,
    2,
  );
  assert.match(migrationSource, /revoke all on function public\.set_lecture_completion/);
  assert.match(migrationSource, /to authenticated;/);
  assert.match(
    migrationSource,
    /revoke insert, update, delete on table public\.course_enrollments\s+from authenticated;/,
  );
  assert.match(
    migrationSource,
    /revoke insert, update, delete on table public\.lecture_progress\s+from authenticated;/,
  );
  assert.match(
    migrationSource,
    /grant insert \(\s*user_id,\s*course_edition_id,\s*course_revision_id,\s*lecture_id,\s*position_seconds,\s*completion_status,\s*source_item_id_at_last_progress\s*\) on table public\.lecture_progress to authenticated;/,
  );
  assert.match(
    migrationSource,
    /grant update \(\s*position_seconds,\s*source_item_id_at_last_progress,\s*sync_version,\s*last_played_at\s*\) on table public\.lecture_progress to authenticated;/,
  );
  assert.doesNotMatch(
    migrationSource,
    /grant (?:insert|update) \([\s\S]*?\b(?:completed_at|completion_reason|duration_seconds)\b[\s\S]*?\) on table public\.lecture_progress to authenticated;/,
  );
  assert.match(
    migrationSource,
    /create policy lecture_progress_owner_insert[\s\S]*?sync_version = 1[\s\S]*?ce\.published_revision_id = cr\.id/,
  );
  assert.match(
    migrationSource,
    /char_length\(btrim\(source_item_id_at_last_progress\)\) > 0/,
  );
  assert.match(migrationSource, /position_seconds <= 1209600/);
  assert.match(
    migrationSource,
    /completion_status = case\s+when position_seconds > 0 then 'in_progress'\s+else 'not_started'\s+end/,
  );
  assert.equal(
    (migrationSource.match(/ce\.published_revision_id = cr\.id/g) ?? []).length,
    4,
  );
  assert.match(
    migrationSource,
    /create or replace function private\.enforce_lecture_progress_sync_version\(\)[\s\S]*?security invoker[\s\S]*?new\.sync_version is distinct from old\.sync_version \+ 1/,
  );
  assert.match(
    migrationSource,
    /create trigger lecture_progress_enforce_sync_version\s+before update on public\.lecture_progress/,
  );
});

test("concurrent learning edits reconcile the visible state with the account", () => {
  const playbackSource = readFileSync(
    new URL("../src/components/learning/learning-playback.tsx", import.meta.url),
    "utf8",
  );

  assert.match(playbackSource, /hasLearningConflict\(error, "progress"\)/);
  assert.match(playbackSource, /const latest = await withLearningRequestDeadline\([\s\S]*?return loadRemoteCourseProgress\(remoteUser\.id, course\)/);
  assert.match(playbackSource, /const confirmed = new Set\(latest\.completedLessonIds\);[\s\S]*?setCompletedLessonIds\(confirmed\);/);
  assert.match(playbackSource, /hasLearningConflict\(error, "note"\)/);
  assert.match(playbackSource, /await reloadActiveRemoteNotes\(token\)/);
  assert.match(playbackSource, /작성한 수정 내용은 유지했습니다/);
  assert.match(playbackSource, /return \{ kind: "conflict", latestAvailable: reload === "reloaded" \}/);
});

test("header logout warns about pending device learning data before ending the session", () => {
  const authSource = readFileSync(
    new URL("../src/components/auth/auth-sheet.tsx", import.meta.url),
    "utf8",
  );

  assert.match(authSource, /hasPendingLocalLearnerData\(viewer\.id\)/);
  assert.match(authSource, /signOutReview/);
  assert.match(authSource, /signOutCancelRef\.current\?\.focus\(\)/);
  assert.match(authSource, /signOutTriggerRef\.current\?\.focus\(\)/);
  assert.match(authSource, /아직 계정으로 옮겨지지 않은 이 기기의 학습 기록/);
  assert.match(authSource, /supabase\.auth\.signOut\(\{ scope: "local" \}\)/);
  assert.match(authSource, /로그인 상태는 유지됩니다/);
});

test("account logout reports failures inside the active modal and restores its invoker", () => {
  const accountSource = readFileSync(
    new URL("../src/components/account/account-experience.tsx", import.meta.url),
    "utf8",
  );
  const dialogSource = readFileSync(
    new URL("../src/components/ui/use-accessible-dialog.ts", import.meta.url),
    "utf8",
  );

  assert.match(accountSource, /useAccessibleDialog\(\{/);
  assert.match(accountSource, /setSignOutError\("세션을 종료하지 못했습니다/);
  assert.match(accountSource, /className="auth-error account-dialog-error" role="alert"/);
  assert.match(dialogSource, /else if \(previousFocus\?\.isConnected\) previousFocus\.focus\(\)/);
});

test("account deletion review moves focus in and restores its trigger on cancel", () => {
  const controlsSource = readFileSync(
    new URL("../src/components/account/account-data-controls.tsx", import.meta.url),
    "utf8",
  );

  assert.match(controlsSource, /deleteReviewRef\.current\?\.focus\(\)/);
  assert.match(controlsSource, /id="account-delete-review"\s+ref=\{deleteReviewRef\}[\s\S]{0,160}tabIndex=\{-1\}/);
  assert.match(controlsSource, /deleteTriggerRef\.current\?\.focus\(\)/);
  assert.match(controlsSource, /aria-controls="account-delete-review"/);
  assert.match(controlsSource, /aria-labelledby="account-delete-review-title"/);
  assert.match(controlsSource, /aria-describedby="account-delete-review-description"/);
});
