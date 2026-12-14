import assert from "node:assert/strict";
import test from "node:test";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import {
  getNewContentEntries,
  getVisibleNewContentScopes,
  matchesNewContentScope,
  isNewCourseEntry,
  groupNewContentByMonth,
  getNewContentEventMonth,
  getNewContentEventLabel,
  getNewContentActionLabel,
  getNewContentCollectionTitle,
} from "../src/data/new-content.ts";
import { buildCatalogChangeHref } from "../src/data/course-entry-context.ts";

test("new content is ordered by addition, without changing the input or pretending production is recent", () => {
  const catalog = getLocalHomeCatalog();
  const original = [...catalog.changeEvents];
  catalog.changeEvents.reverse();
  const entries = getNewContentEntries(catalog);
  assert.deepEqual(entries.map(({ event }) => event.id), original.map((event) => event.id));
  assert.equal(catalog.changeEvents[0].id, original.at(-1).id);
  assert.equal(entries[2].course.edition, "2025");
  assert.equal(entries[2].event.sourcePublishedAt, "2025-08-19T00:00:00Z");
});

test("only real categories appear and a single category needs no navigation", () => {
  const entries = getNewContentEntries(getLocalHomeCatalog());
  assert.deepEqual(getVisibleNewContentScopes(entries, "all"), []);
  assert.deepEqual(getVisibleNewContentScopes(entries, "sessions").map((scope) => scope.value), ["all", "courses", "sessions"]);
  const session = { ...entries[0], event: { ...entries[0].event, id: "a-new-session", eventType: "new_session", targetLessonId: "workshop-1" } };
  assert.deepEqual(getVisibleNewContentScopes([...entries, session], "all").map((scope) => scope.value), ["all", "courses", "sessions"]);
});

test("orphaned, malformed and duplicate events do not become empty or repeated cards", () => {
  const catalog = getLocalHomeCatalog();
  const [first] = catalog.changeEvents;
  catalog.changeEvents.push(first, { ...first, id: "missing", courseId: "missing" }, { ...first, id: "bad-date", occurredAt: "invalid" });
  assert.equal(getNewContentEntries(catalog).length, 4);
  assert.deepEqual(getNewContentEntries({ courses: [], changeEvents: catalog.changeEvents }), []);
});

test("new episodes and editions keep their own discovery semantics", () => {
  const [event] = getLocalHomeCatalog().changeEvents;
  for (const type of ["new_learning_object", "new_to_openbound"]) {
    assert.equal(matchesNewContentScope({ ...event, eventType: type }, "courses"), true);
    assert.equal(isNewCourseEntry({ ...event, eventType: type }), true);
  }
  for (const type of ["new_edition", "major_update"]) {
    assert.equal(matchesNewContentScope({ ...event, eventType: type }, "updates"), true);
    assert.equal(isNewCourseEntry({ ...event, eventType: type }), false);
  }
  const session = { ...event, eventType: "new_session", targetLessonId: "workshop-1" };
  assert.equal(matchesNewContentScope(session, "sessions"), true);
  assert.equal(matchesNewContentScope(session, "courses"), false);
  const href = buildCatalogChangeHref(event.courseId, session, { kind: "new", label: "새 콘텐츠", href: "/new?scope=sessions" });
  assert.equal(new URL(href, "https://openbound.test").pathname, `/learn/${event.courseId}/workshop-1`);
  assert.equal(new URL(href, "https://openbound.test").searchParams.get("returnTo"), "/new?scope=sessions");
});

test("review retries do not create new announcements and blocked or introduction-only recordings stay out", () => {
  const catalog = getLocalHomeCatalog();
  const [event] = catalog.changeEvents;
  const course = catalog.courses.find((item) => item.id === event.courseId);
  const [first, second, ...rest] = course.syllabus;
  const entries = getNewContentEntries({
    courses: [{ ...course, syllabus: [{ ...first, availability: "temporarily-unavailable" }, second, ...rest] },
      catalog.courses.find((item) => item.id === "mit-8-01sc")],
    changeEvents: [event, { ...event, id: "retry", verifiedAt: "2026-12-01" },
      { ...event, id: "trailer", courseId: "mit-8-01sc" },
      { ...event, id: "blocked", eventType: "new_session", targetLessonId: first.id },
      { ...event, id: "available", eventType: "new_session", targetLessonId: second.id },
      { ...event, id: "retry-session", eventType: "new_session", targetLessonId: second.id }],
  });
  assert.deepEqual(entries.map(({ event }) => event.id), ["available", event.id]);
});

test("month groups use stable publication months, not verification or recording dates", () => {
  const [entry] = getNewContentEntries(getLocalHomeCatalog());
  const entries = [
    { ...entry, event: { ...entry.event, id: "old", occurredAt: "2025-12-31T23:59:59Z" } },
    { ...entry, event: { ...entry.event, id: "new", occurredAt: "2026-01-01T00:00:00Z" } },
    { ...entry, event: { ...entry.event, id: "bad", occurredAt: "invalid" } },
  ];
  assert.deepEqual(groupNewContentByMonth(entries).map((group) => [group.key, group.label, group.entries.map(({ event }) => event.id)]), [
    ["2026-01", "2026년 1월", ["new"]], ["2025-12", "2025년 12월", ["old"]],
  ]);
  assert.deepEqual(entries.map(({ event }) => event.id), ["old", "new", "bad"]);
  assert.deepEqual(groupNewContentByMonth([]), []);
});

test("the featured month and shelves share UTC boundaries, never an edition or verification year", () => {
  assert.deepEqual(getNewContentEventMonth("2026-01-01T00:00:00+09:00"), { key: "2025-12", label: "2025년 12월" });
  assert.deepEqual(getNewContentEventMonth("2025-12-31T23:59:59-05:00"), { key: "2026-01", label: "2026년 1월" });
  assert.equal(getNewContentEventMonth("invalid"), null);
});

test("every change type has truthful event copy and a matching action", () => {
  const [event] = getLocalHomeCatalog().changeEvents;
  const expectations = [
    ["new_to_openbound", "Openbound에 새로 추가", "강의 살펴보기"],
    ["new_learning_object", "새로 공개된 강의", "강의 살펴보기"],
    ["new_session", "새 회차 공개", "추가된 회차 보기"],
    ["new_edition", "새 에디션 공개", "새 에디션 살펴보기"],
    ["major_update", "학습 콘텐츠 업데이트", "업데이트 살펴보기"],
  ];

  for (const [eventType, label, action] of expectations) {
    const change = { ...event, eventType };
    assert.equal(getNewContentEventLabel(change), label, eventType);
    assert.equal(getNewContentActionLabel(change), action, eventType);
  }
});

test("collection titles follow the real entries in each scope and mixed month", () => {
  const [entry] = getNewContentEntries(getLocalHomeCatalog());
  const entries = [
    "new_to_openbound", "new_learning_object", "new_session", "new_edition", "major_update",
  ].map((eventType) => ({
    ...entry,
    event: {
      ...entry.event, id: eventType, eventType,
      targetLessonId: eventType === "new_session" ? entry.course.syllabus[0].id : null,
    },
  }));
  const titles = [
    ["all", "새로 만나는 강의와 업데이트"],
    ["courses", "새로 만나는 강의"],
    ["sessions", "추가된 회차"],
    ["updates", "새 에디션과 업데이트"],
  ];

  for (const [scope, title] of titles) {
    const scopedEntries = entries.filter(({ event }) => matchesNewContentScope(event, scope));
    const [month] = groupNewContentByMonth(scopedEntries);
    assert.equal(getNewContentCollectionTitle(month.entries), title, scope);
    assert.equal(month.entries.length, scopedEntries.length);
  }
  assert.equal(getNewContentCollectionTitle([entries[0], entries[2]]), "새로 만나는 강의와 업데이트");
  assert.equal(getNewContentCollectionTitle([entries[2], entries[3]]), "새로 만나는 강의와 업데이트");
});

test("unreachable and orphan session arrivals never become current learning cards", () => {
  const catalog = getLocalHomeCatalog();
  const [event] = catalog.changeEvents;
  const course = catalog.courses.find((candidate) => candidate.id === event.courseId);
  const validLessonId = course.syllabus[0].id;
  const base = { ...event, eventType: "new_session", targetLessonId: validLessonId };
  const changeEvents = [
    { ...base, id: "missing-target", targetLessonId: null },
    { ...base, id: "removed-previous-edition-session", targetLessonId: "removed-previous-edition-lesson" },
    { ...base, id: "missing-course", courseId: "unpublished-or-missing-course" },
    { ...base, id: "reachable-session" },
  ];
  const entries = getNewContentEntries({ courses: [course], changeEvents });

  assert.deepEqual(entries.map(({ event: change }) => change.id), ["reachable-session"]);
  assert.equal(entries[0].event.targetLessonId, validLessonId);
  assert.equal(entries[0].course, course);
  const href = buildCatalogChangeHref(course.id, entries[0].event, {
    kind: "new", label: "새 콘텐츠", href: "/new?scope=sessions",
  });
  assert.equal(new URL(href, "https://openbound.test").pathname, `/learn/${course.id}/${validLessonId}`);
  assert.deepEqual(changeEvents.map((change) => change.id), [
    "missing-target", "removed-previous-edition-session", "missing-course", "reachable-session",
  ]);
});

test("previous edition sessions cannot reuse a current lesson slug", () => {
  const catalog = getLocalHomeCatalog();
  const [event] = catalog.changeEvents;
  const reviewedCourse = catalog.courses.find((candidate) => candidate.id === event.courseId);
  const course = {
    ...reviewedCourse,
    catalogBinding: { learningObjectId: 10, courseEditionId: 2026, courseRevisionId: 30 },
  };
  const base = {
    ...event,
    eventType: "new_session",
    targetLessonId: course.syllabus[0].id,
    courseEditionId: 2026,
  };
  const entries = getNewContentEntries({
    courses: [course],
    changeEvents: [
      { ...base, id: "prior-edition-same-slug", courseEditionId: 2025 },
      { ...base, id: "current-edition-session" },
      { ...base, id: "reviewed-local-session", courseEditionId: null },
      { ...base, id: "edition-history-unreachable", eventType: "new_edition", courseEditionId: 2025, targetLessonId: null },
    ],
  });

  assert.deepEqual(entries.map(({ event: change }) => change.id), [
    "current-edition-session", "reviewed-local-session",
  ]);
});

test("only reachable edition and update events link to the current course; object events remain available", () => {
  const catalog = getLocalHomeCatalog();
  const [event] = catalog.changeEvents;
  const source = catalog.courses.find((item) => item.id === event.courseId);
  const current = { ...source, catalogBinding: { learningObjectId: 10, courseEditionId: 2026, courseRevisionId: 30 },
    syllabus: source.syllabus.map((lesson, i) => ({ ...lesson, catalogBinding: { lectureId: 54 + i } })),
  };
  const session = current.syllabus[0].id;
  const changeEvents = [
    { ...event, id: "object-addition" },
    { ...event, id: "course-update", eventType: "major_update" },
    { ...event, id: "current-edition", eventType: "new_edition", courseEditionId: 2026 },
    { ...event, id: "current-update", eventType: "major_update", courseEditionId: 2026 },
    { ...event, id: "reachable-lecture-update", eventType: "major_update", courseEditionId: 2026, lectureId: 54, targetLessonId: session },
    { ...event, id: "old-edition", eventType: "new_edition", courseEditionId: 2025 },
    { ...event, id: "old-update", eventType: "major_update", courseEditionId: 2025 },
    { ...event, id: "unbound-new-edition", eventType: "new_edition" },
    { ...event, id: "missing-lecture", eventType: "major_update", courseEditionId: 2026, lectureId: 55, targetLessonId: null },
    { ...event, id: "unbound-lecture-update", eventType: "major_update", lectureId: 54, targetLessonId: session },
  ];
  const ids = (course) => getNewContentEntries({ courses: [course], changeEvents }).map(({ event }) => event.id);
  assert.deepEqual(ids(current), ["course-update", "current-edition", "current-update", "object-addition", "reachable-lecture-update"]);
  assert.deepEqual(ids({ ...current, catalogBinding: undefined }), ["course-update", "object-addition"]);
  assert.equal(changeEvents.length, 10);
});

test("event chronology stays independent of verification and recording years", () => {
  const catalog = getLocalHomeCatalog();
  const [event] = catalog.changeEvents;
  const reviewedCourse = catalog.courses.find((candidate) => candidate.id === event.courseId);
  const course = { ...reviewedCourse, edition: "2009", lastVerified: "2026-09-01" };
  const changeEvents = [
    {
      ...event, id: "recent-registration-of-old-source", eventType: "new_to_openbound",
      occurredAt: "2026-08-31T23:59:59Z", sourcePublishedAt: "2009-01-01T00:00:00Z",
      verifiedAt: "2026-08-31T23:59:59Z",
    },
    {
      ...event, id: "source-publication-in-july", eventType: "new_learning_object",
      occurredAt: "2026-07-31T23:59:59Z", sourcePublishedAt: "2026-07-31T23:59:59Z",
      verifiedAt: "2026-09-01T00:00:00Z",
    },
    {
      ...event, id: "augmentation-in-august", eventType: "major_update",
      occurredAt: "2026-08-01T00:00:00Z", sourcePublishedAt: "2026-01-01T00:00:00Z",
      verifiedAt: "2026-08-01T00:00:00Z",
    },
  ];
  const entries = getNewContentEntries({ courses: [course], changeEvents });

  assert.deepEqual(entries.map(({ event: change }) => change.id), [
    "recent-registration-of-old-source", "augmentation-in-august", "source-publication-in-july",
  ]);
  assert.deepEqual(groupNewContentByMonth(entries).map((group) => [
    group.key, group.entries.map(({ event: change }) => change.id),
  ]), [
    ["2026-08", ["recent-registration-of-old-source", "augmentation-in-august"]],
    ["2026-07", ["source-publication-in-july"]],
  ]);
  assert.equal(entries[0].course.edition, "2009");
  assert.equal(entries[0].event.sourcePublishedAt, "2009-01-01T00:00:00Z");
  assert.deepEqual(changeEvents.map((change) => change.id), [
    "recent-registration-of-old-source", "source-publication-in-july", "augmentation-in-august",
  ]);
});
