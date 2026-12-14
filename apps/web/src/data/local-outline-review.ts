import { createHash } from "node:crypto";
import type { Course, HomeCatalog, LearningResource, Lesson } from "./catalog.ts";
import { getFullCourseRecordings, hasPlatformRecordingLink } from "./course-coverage.ts";
import { localOfficialOutlines, type OfficialOutline } from "./local-official-roster.ts";

// Each pin covers the ordered old lesson IDs, titles and media, plus the entire
// ordered proposal and its edition. A source change requires another review.
// These are local integrity checks, never authorization to approve or publish.
const reviewed: Readonly<Record<string, string>> = {
  "mit-8-01sc": "9234e6f272b607fc57ccc786015f98ecf70a2211c40dddf95811fa8c82b133e2",
  "mit-6-006": "a3c3b787df5ec380631b7a64f704d8c6976f444bcfcd59bb7c585884a97fe85d",
  "oxford-general-philosophy": "47e82218ac009fc3faa689bd28d524cb810fed6c7a4a125d3e3600c4809d10c4",
  "mit-18-06": "8b26b0ea206ae740d39558f45786631a0ffcdebfafcc2fe0d8f8db85661a9566",
  "yale-econ-252": "70a7115668e4db22296e7c8a74c78870f1180e341f30509f0f783a1f17b9323b",
  "stanford-cs229": "d80487f63142f59bd6a49c5336bb373e008d56a6b95cb3565df30b18bd54eb80",
  "mit-14-310x": "74529ffa01306ef19ad3d26c08efb5c136f0923464203e002ef7aefc631409e9",
  "mit-6-s897": "e9e7d80c92d3a6bc5ac5033dcb8e4d8cc15414fae4fdb3693ff9b6a6d73a174b",
  "mit-8-701": "7f2fe41d4c33a17c120c47d29af632ea6d1af4e148ab7b5734b55f852ddd3d49",
};

function existingIdentity(lesson: Lesson) {
  const media = lesson.playback;
  if (!hasPlatformRecordingLink(lesson) || lesson.catalogBinding || lesson.optional) return null;
  return [lesson.id, lesson.sourceLabel, lesson.title, media.kind,
    media.kind === "youtube" ? media.videoId : media.kind === "video" ? media.mediaUrl : null,
    media.sourceUrl];
}

function requireReview(condition: unknown, courseId: string): asserts condition {
  if (!condition) throw new Error("Review the official outline again: " + courseId);
}

export function reviewLocalCourse<T extends Course>(course: T, outline: OfficialOutline): T {
  const { id } = course;
  const original = course.syllabus.map(existingIdentity);
  const signature = createHash("sha256").update(JSON.stringify([id, original, outline])).digest("hex");
  requireReview(signature === reviewed[id] && !course.catalogBinding &&
    !course.releaseStatus && course.completenessStatus === "complete" &&
    course.lessons === outline.officialUnits && course.edition === outline.edition &&
    course.sourceUrl === outline.courseUrl, id);
  const mechanics = id === "mit-8-01sc";
  const oldById = new Map(course.syllabus.map((item) => [item.id, item]));
  const syllabus: Lesson[] = [];
  const readings: LearningResource[] = [];
  for (const [number, page, media, title, role] of outline.rows) {
    const suffix = number.replaceAll(".", "-");
    if (role === "reading") {
      const previous = syllabus.at(-1);
      requireReview(mechanics && !media && title && previous &&
        previous.sourceLabel.startsWith("Lesson " + number.split(".")[0] + "."), id);
      const material: LearningResource = {
        id: "reading-" + suffix, title: number + " " + title, officialUrl: page,
        resourceType: "readings", scope: "lecture", fileType: "웹", availability: "available",
      };
      previous.resources = [...(previous.resources ?? []), material];
      readings.push({ ...material, scope: "course" });
      continue;
    }
    const itemId = (mechanics ? "lesson-" : "lecture-") + suffix;
    const existing = oldById.get(itemId);
    if (existing) {
      requireReview(!title && role === "class", id);
      syllabus.push({ ...existing });
      oldById.delete(itemId);
      continue;
    }
    requireReview(title && media && /^[\w-]{11}$/u.test(media), id);
    syllabus.push({
      id: itemId, sourceLabel: (mechanics ? "Lesson " : "Lecture ") + number,
      ...(mechanics && (number === "3.5a" || number === "3.5b") ? { sourceGroupLabel: "Lesson 3.5" } : {}),
      title, kind: "강의", duration: null, availability: "official-source",
      ...(role === "orientation" ? { optional: true } : {}),
      playback: {
        kind: "youtube", providerLabel: "YouTube", videoId: media, sourceUrl: page,
        watchUrl: "https://www.youtube.com/watch?v=" + media, verifiedAt: "2026-12-13",
      },
    });
  }
  // Keep old links and their progress keys reachable. Introductions are not
  // substitutes for lessons; the readings are available both here and in class.
  if (mechanics) {
    for (const intro of oldById.values()) syllabus.push({ ...intro, optional: true });
    requireReview(oldById.size === 6 && readings.length === 8, id);
  } else requireReview(oldById.size === 0, id);
  const physics = id === "mit-8-701";
  const studyCount = mechanics ? 168 : physics ? 63 : outline.officialUnits;
  const summary = mechanics
    ? "공식 수업 38개에 포함된 영상 168편입니다. 주차 소개 6편은 선택 사항이며 읽기 자료 8건은 수업 자료에 있습니다."
    : physics ? "공식 영상 67편 중 0.1~0.4는 선택 안내입니다. 본강 63편은 0.5부터 시작합니다." : null;
  const segmentReview = mechanics || physics ? {
    courseId: id, edition: course.edition, sourceUrl: course.sourceUrl,
    ...(mechanics ? { teachingUnits: outline.officialUnits } : {}),
    byLesson: Object.fromEntries(syllabus.filter(item => !item.optional).map((item, position) => {
      requireReview(item.playback.kind === "youtube", id);
      return [item.id, {
        position, videoId: item.playback.videoId,
        sourceLabel: item.sourceLabel, sourceUrl: item.playback.sourceUrl,
      }];
    })),
  } : undefined;
  const proposal = {
    ...course, syllabus, lessons: studyCount,
    ...(segmentReview ? { segmentReview } : {}),
    ...(summary ? { description: course.description + " " + summary, completeness: summary } : {}),
    ...(readings.length ? { resources: [...(course.resources ?? []), ...readings] } : {}),
  };
  requireReview(getFullCourseRecordings(proposal)?.length === studyCount, id);
  return proposal;
}

export function withLocalOutlineReview(baseline: HomeCatalog): HomeCatalog {
  requireReview(baseline.source === "local-fixture" && !baseline.localPreview, "catalog");
  const subjectIds = new Set(Object.keys(reviewed));
  const expand = <T extends Course>(course: T): T => {
    if (!Object.hasOwn(reviewed, course.id)) return course;
    return reviewLocalCourse(course, localOfficialOutlines[course.id]);
  };
  const courses = baseline.courses.map((course) => {
    if (Object.hasOwn(reviewed, course.id)) requireReview(subjectIds.delete(course.id), course.id);
    return expand(course);
  });
  requireReview(!subjectIds.size, "inventory");
  return { ...baseline, localPreview: true, courses, spotlights: baseline.spotlights.map(expand) };
}

// The frozen QA comparison used six entries per course. Oxford's presentation
// already contains recordings seven and eight; do not confuse it with that cut.
// This path is never used to shorten the learner catalog.
export function getOutlineComparisonBase(baseline: HomeCatalog): HomeCatalog {
  requireReview(baseline.source === "local-fixture" && !baseline.localPreview, "catalog");
  const comparison = <T extends Course>(course: T): T => {
    if (!Object.hasOwn(reviewed, course.id)) return course;
    requireReview(course.syllabus.length === (course.id === "oxford-general-philosophy" ? 8 : 6), course.id);
    return { ...course, syllabus: course.syllabus.slice(0, 6) };
  };
  return { ...baseline, courses: baseline.courses.map(comparison), spotlights: baseline.spotlights.map(comparison) };
}
