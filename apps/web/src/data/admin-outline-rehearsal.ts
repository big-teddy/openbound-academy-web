import type { Course, Lesson } from "./catalog.ts";
import { getAdminCourseImpact } from "./admin-course-impact.ts";
import { hasPlatformRecordingLink, isReviewedCourseIntroduction } from "./course-coverage.ts";
import {
  formatPlaybackPosition, getDeviceCourseResume, getDevicePlaybackPosition,
  getPlayableResumePosition, getYouTubePlaybackId, summarizeCourseCompletion,
} from "../lib/learning/learning-progress-model.ts";

function sameRecording(before: Lesson, after: Lesson) {
  const a = before.playback, b = after.playback;
  if (a.kind === "youtube" && b.kind === "youtube") return a.videoId === b.videoId;
  if (a.kind === "video" && b.kind === "video") return a.mediaUrl === b.mediaUrl;
  return a.kind === "external" && b.kind === "external" && a.sourceUrl === b.sourceUrl;
}

// A rehearsal projects one synthetic record. No user data or approval paths.
// The ordinary example stays prefix-only. Only the edition-pinned, local QA
// comparison allows insertions or moves reviewed introductions out of study.
export function rehearseOutlineExpansion(
  before: Course, proposed: Course, mode?: "offline-comparison",
) {
  const offline = mode === "offline-comparison";
  if (before.id !== proposed.id || before.edition !== proposed.edition ||
      before.courseCode !== proposed.courseCode || before.sourceUrl !== proposed.sourceUrl ||
      before.university !== proposed.university ||
      before.catalogBinding?.courseEditionId !== proposed.catalogBinding?.courseEditionId ||
      (offline ? before.catalogBinding || proposed.catalogBinding : before.lessons !== proposed.lessons)) return null;
  const base = getAdminCourseImpact(before);
  const next = getAdminCourseImpact(proposed);
  const oldRows = before.syllabus.filter(row => !row.optional);
  const rows = proposed.syllabus.filter(row => !row.optional);
  const oldIds = new Set(before.syllabus.map(row => row.id));
  const byId = new Map(proposed.syllabus.map(row => [row.id, row]));
  const existing = proposed.syllabus.filter(row => oldIds.has(row.id));
  const added = proposed.syllabus.filter(row => !oldIds.has(row.id));
  if (oldIds.size !== before.syllabus.length || byId.size !== proposed.syllabus.length ||
      oldRows.length < 2 || oldRows.length >= rows.length || rows.length > proposed.lessons ||
      existing.length !== before.syllabus.length || before.syllabus.some((row, i) =>
        existing[i].id !== row.id || existing[i].sourceLabel !== row.sourceLabel) ||
      (!offline && oldRows.some((row, i) => row.id !== rows[i].id))) return null;
  const toOptional = oldRows.filter(row => byId.get(row.id)?.optional);
  if (offline && (!next.facts.isFullyLinked || oldRows.length !== before.syllabus.length ||
      toOptional.some(row => !isReviewedCourseIntroduction(row)))) return null;
  const [first, second] = oldRows;
  const videoId = getYouTubePlaybackId(second);
  if (!hasPlatformRecordingLink(second) || next.firstIssue ||
      (base.firstIssue && !(offline && base.facts.introductionOnly))) return null;
  const done = new Set([first.id]);
  const record = {
    lessonId: second.id,
    ...(videoId ? { youtubePositionsByLesson: { [second.id]: { [videoId]: 43 } } }
      : { positionSecondsByLesson: { [second.id]: 43 } }),
  };
  function inspect(impact: ReturnType<typeof getAdminCourseImpact>) {
    const { course, facts } = impact;
    const progress = summarizeCourseCompletion(course, done);
    const { lesson } = getDeviceCourseResume(course, record, done);
    const seconds = getPlayableResumePosition(lesson, second, getDevicePlaybackPosition(lesson, record) ?? 0);
    return {
      coverage: facts.coverageLabel,
      first: impact.first?.sourceLabel ?? "미확인",
      completion: `${progress.completedCount}/${progress.requiredCount} (${progress.progressPercent}%)`,
      resume: `${lesson.sourceLabel} · ${seconds ? formatPlaybackPosition(seconds) : "위치 재확인"}`,
    };
  }
  return {
    courseId: before.id, offline, originalUnits: before.lessons,
    current: inspect(base), proposal: inspect(next),
    extra: added.length,
    addedLinks: added.filter(hasPlatformRecordingLink).length,
    additionalOptions: added.filter(row => row.optional).length,
    movedToOptional: toOptional.length,
    readings: (proposed.resources ?? []).filter(resource => resource.resourceType === "readings" &&
      !(before.resources ?? []).some(old => old.officialUrl === resource.officialUrl)).length,
    restricted: next.affected.map(({ lesson, reason }) => `${lesson.sourceLabel}: ${reason}`),
    changed: before.syllabus.some((row, i) => !sameRecording(row, existing[i])),
  };
}

export type OutlineRehearsal = NonNullable<ReturnType<typeof rehearseOutlineExpansion>>;
