import assert from "node:assert/strict";
import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";
import test from "node:test";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import { isCompleteCourse, getCourseCardMeta, hasFullCatalogPlayback, courseMatchesQuery } from "../src/data/catalog-navigation.ts";
import { getCourseStudyFacts } from "../src/data/course-study-facts.ts";
import { getHomeSpotlightDeck } from "../src/data/home-spotlight.ts";
import { getNewContentEntries } from "../src/data/new-content.ts";
import { localRollingCourse, localRollingLatestRelease } from "../src/data/local-rolling-content.ts";
import { getDeviceCourseResume, getDevicePlaybackPosition, summarizeCourseCompletion } from "../src/lib/learning/learning-progress-model.ts";

const id = localRollingCourse.id;
const before = getLocalQaCatalog("previous");
const after = getLocalQaCatalog("current");
const oldCourse = before.courses.find(course => course.id === id);
const currentCourse = after.courses.find(course => course.id === id);

test("official rolling course is an opt-in local candidate and does not claim full coverage", () => {
  assert.equal(getLocalHomeCatalog().courses.some(course => course.id === id), false);
  assert.equal(getLocalQaCatalog().courses.some(course => course.id === id), false);
  assert.ok(courseMatchesQuery(currentCourse, "대학 교육의 목적"));
  assert.ok(courseMatchesQuery(currentCourse, "DEVN 1150"));
  for (const [course, count] of [[oldCourse, 17], [currentCourse, 18]]) {
    assert.equal(course.releaseStatus, "ongoing");
    assert.equal(isCompleteCourse(course), false);
    assert.equal(hasFullCatalogPlayback(course), false);
    assert.equal(getCourseStudyFacts(course).coverageLabel, `공개 진행 중 · 현재 ${count}강`);
    assert.equal(getCourseStudyFacts(course).audioLabel, "영어 음성");
    assert.equal(getCourseStudyFacts(course).captionsLabel, "영어 자막(공식 안내)");
    assert.match(getCourseCardMeta(course), new RegExp(`공개 진행 중 · 현재 ${count}강`));
  }
  assert.notEqual(getHomeSpotlightDeck(after)[0]?.id, id);
});

test("the real 18th lecture appends once; existing IDs and media objects stay unchanged", () => {
  assert.deepEqual(currentCourse.syllabus.map(lesson => lesson.id), Array.from({ length: 18 }, (_, index) => `lecture-${index + 1}`));
  oldCourse.syllabus.forEach((lesson, index) => assert.equal(lesson, currentCourse.syllabus[index]));
  assert.equal(currentCourse.syllabus[17], localRollingLatestRelease.lesson);
  assert.equal(new Set(currentCourse.syllabus.map(lesson => lesson.playback.videoId)).size, 18);
  assert.deepEqual(getLocalQaCatalog("current").courses.find(course => course.id === id), currentCourse);
  assert.equal(getNewContentEntries(before).some(({ event }) => event.targetLessonId === "lecture-18"), false);
  const newest = getNewContentEntries(after).filter(({ event, course }) => course.id === id && event.eventType === "new_session");
  assert.equal(newest.length, 1);
  assert.equal(newest[0].event.targetLessonId, "lecture-18");
  assert.equal(newest[0].event.sourcePublishedAt, "2026-11-18T20:15:30.000Z");
});

test("new release does not change the outstanding resume target or completed IDs", () => {
  const targets = {
    lessonId: "lecture-2",
    youtubePositionsByLesson: { "lecture-2": { vBc5EMR_ZK4: 37 } },
  };
  const completed = new Set(["lecture-1"]);
  for (const [course, requiredCount] of [[oldCourse, 17], [currentCourse, 18]]) {
    const { lesson } = getDeviceCourseResume(course, targets, completed);
    assert.equal(lesson.id, "lecture-2");
    assert.equal(getDevicePlaybackPosition(lesson, targets), 37);
    const summary = summarizeCourseCompletion(course, completed);
    assert.equal(summary.completedCount, 1);
    assert.equal(summary.requiredCount, requiredCount);
  }
  const caughtUp = new Set(oldCourse.syllabus.map(lesson => lesson.id));
  assert.equal(summarizeCourseCompletion(oldCourse, caughtUp).complete, true);
  assert.equal(summarizeCourseCompletion(currentCourse, caughtUp).completedCount, 17);
  assert.equal(getDeviceCourseResume(currentCourse, { lessonId: "lecture-17" }, caughtUp).lesson.id, "lecture-18");
});
