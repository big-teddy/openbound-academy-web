import type { Course, Lesson } from "./catalog.ts";
import { getFullCourseRecordings, getOngoingCourseLabel, hasPlatformRecordingLink, isReviewedCourseIntroduction, needsLectureReview } from "./course-coverage.ts";
import { parseMediaDurationSeconds } from "./media-duration.ts";
import { getReviewedNativeRecording } from "./reviewed-native-recordings.ts";

type Language = "en";
type MediaReview = { audio: Language; captions?: Language; originalCaptions?: Language; introduction?: true };

// See docs/catalog-study-timing-review.md for the prerequisite citations and
// their scope. Course data can combine saved presentation copy with another
// published edition, so review copy must not inherit by slug alone.
const reviewedPrerequisites = new Map<string, Pick<Course, "university" | "courseCode" | "edition" | "sourceUrl"> & { text: string }>([
  ["mit-18-06", {
    university: "MIT",
    courseCode: "18.06",
    edition: "Spring 2010 · video recorded Fall 1999",
    sourceUrl: "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010",
    text: "18.02 다변수 미적분 (MIT 수강 요건)",
  }],
  ["yale-econ-252", {
    university: "Yale",
    courseCode: "ECON 252",
    edition: "Spring 2011",
    sourceUrl: "https://oyc.yale.edu/economics/econ-252",
    text: "입문 경제학 2학기 이수(예일) · 기초 대수·미적분 필요",
  }],
  ["stanford-cs229", {
    university: "Stanford",
    courseCode: "CS229",
    edition: "Edition date not listed",
    sourceUrl: "https://see.stanford.edu/Course/CS229",
    text: "프로그램 작성 경험 · 기초 확률·선형대수 필요",
  }],
]);

function getReviewedPrerequisiteSource(course: Course) {
  const proof = course.prerequisiteReview;
  if (!proof || proof.requirement !== "none" || course.catalogFormat !== "course" ||
      proof.courseId !== course.id || proof.university !== course.university ||
      proof.courseCode !== course.courseCode || proof.edition !== course.edition ||
      typeof proof.courseUrl !== "string" || typeof proof.citationUrl !== "string" ||
      // Don't silently erase a separate co-requisite or conflicting catalog condition.
      Boolean(course.prerequisites.trim()) ||
      proof.courseUrl.replace(/\/$/u, "") !== course.sourceUrl.replace(/\/$/u, "") ||
      (proof.sourceKind !== "syllabus" && proof.sourceKind !== "instructor-transcript")) return null;
  try {
    const base = new URL(proof.courseUrl), citation = new URL(proof.citationUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash ||
        citation.username || citation.password || citation.origin !== base.origin ||
        !citation.pathname.startsWith(base.pathname.replace(/\/$/u, "") + "/")) return null;
    return { label: proof.sourceKind === "instructor-transcript" ? "교수자 설명" : "공식 수강 요건", href: citation.href };
  } catch {
    return null;
  }
}

function getCatalogPrerequisite(course: Course) {
  const review = reviewedPrerequisites.get(course.id);
  if (!review) return course.prerequisites.trim().replace(/^선수 (?:지식|과목)\s*:?\s*/u, "") || "미확인";
  const matches = course.catalogFormat === "course" && course.university === review.university &&
    course.courseCode === review.courseCode && course.edition === review.edition &&
    course.sourceUrl.replace(/\/$/u, "") === review.sourceUrl;
  return matches ? review.text : "미확인";
}

// Source review, 2026-11-21: MIT OCW's linked 8.01SC week introductions and
// 6.006 lecture resources match these media IDs. YouTube's original English CC
// was confirmed for these tracks. Auto-translation is not a reviewed caption.
// See OCW's /courses/8-01sc-classical-mechanics-fall-2016/pages/ and
// /courses/6-006-introduction-to-algorithms-fall-2011/video_galleries/lecture-videos/.
const reviewedEnglish: MediaReview = { audio: "en", captions: "en" };
const reviewedIntro: MediaReview = { ...reviewedEnglish, introduction: true };
const reviewedNativeEnglish: MediaReview = { audio: "en", originalCaptions: "en" };
const reviewedNativeIntro: MediaReview = { ...reviewedNativeEnglish, introduction: true };
const youtubeReview = new Map<string, MediaReview>([
  ...["HtSuA80QTyo", "Zc54gFhdpLA", "Kg4bqzAqRBM", "B7hVxCmfPtM", "9Jry5-82I68", "FNeL18KsWPc"].map((id) => [id, reviewedEnglish] as const),
  // https://oyc.yale.edu/psychology/psyc-110/lecture-1 (and lectures 2–6).
  ...["P3FKHH2RzjI", "vg01Q1BI4WM", "7emS3ye3cVU", "rCKK6r15fro", "eznq75eBy2o", "Uf9tlbMckS0"].map((id) => [id, reviewedEnglish] as const),
]);

function getMediaReview(lesson: Lesson): MediaReview | undefined {
  const { playback, videoLanguageEvidence: evidence } = lesson;
  if (playback.kind === "youtube") {
    return isReviewedCourseIntroduction(lesson) ? reviewedIntro
      : youtubeReview.get(playback.videoId) ??
        (evidence?.videoId === playback.videoId ? evidence : undefined);
  }
  // Verified English subtitles belong to the official source; the native
  // Openbound player does not yet expose those caption files.
  const native = playback.kind === "video" ? getReviewedNativeRecording(playback) : null;
  return native ? native.introduction ? reviewedNativeIntro : reviewedNativeEnglish : undefined;
}

export function isRegularStudyCourse(course: Pick<Course, "catalogFormat" | "lectureSeriesContext">) {
  return course.catalogFormat === "course" ||
    (course.catalogFormat === "lecture_series" && course.lectureSeriesContext === "academic-course");
}

function getDurationLabel(course: Course) {
  if (course.catalogFormat !== "special_lecture" || course.syllabus.length !== 1) return null;
  const seconds = parseMediaDurationSeconds(course.syllabus[0].duration);
  return seconds !== null ? `약 ${Math.max(1, Math.round(seconds / 60))}분` : null;
}

function describeFullVideoRuntime(lessons: Lesson[]) {
  let totalSeconds = 0;
  for (const { playback, duration, videoRuntimeEvidence: evidence } of lessons) {
    const native = playback.kind === "video" ? getReviewedNativeRecording(playback) : null;
    // A known URL alone cannot fill gaps in a partial or older listing.
    const seconds = native && native.seconds === parseMediaDurationSeconds(duration) ? native.seconds
      : playback.kind === "youtube" && evidence?.videoId === playback.videoId ? evidence.seconds : undefined;
    if (seconds === undefined || !Number.isSafeInteger(seconds) || seconds <= 0) return null;
    totalSeconds += seconds;
  }
  if (!Number.isSafeInteger(totalSeconds) || totalSeconds <= 0) return null;
  if (totalSeconds < 60) return "1분 미만";
  const minutes = Math.round(totalSeconds / 60);
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return `약 ${hours ? `${hours}시간` : ""}${hours && remaining ? " " : ""}${remaining ? `${remaining}분` : ""}`;
}

// These programs have an aggregate, not individual timecodes. Pin the original
// program and exact video order here like caption evidence above. Importing the
// catalog at runtime ships every unrelated fixture in learner JS and would make
// a changed roster silently certify itself.
type ProgramReview = Pick<Course, "university" | "edition" | "sourceUrl" | "courseCode" | "catalogFormat" | "totalDuration"> & {
  order: readonly string[];
};
const reviewedPrograms = new Map<string, ProgramReview>([
  ["stanford-gsb-leadership-divisive-times-2026", {
    university: "Stanford",
    edition: "2026",
    sourceUrl: "https://www.gsb.stanford.edu/experience/learning/leadership/leadership-society-program",
    courseCode: "Leadership for Society",
    catalogFormat: "seminar_series",
    totalDuration: "약 3시간 26분",
    order: [
      "4J79Avr1RqI", "ZfV9U_HKSNs", "Z9ifHPA2aaw", "PpJ5cF1wfc8", "0jJZF_-vUNc",
      "7DxZnJBRASQ",
    ],
  }],
  ["cambridge-sfx-symposium-2025", {
    university: "Cambridge",
    edition: "2025",
    sourceUrl: "https://www.jbs.cam.ac.uk/events/symposium-on-foreign-exchange-markets/",
    courseCode: "Cambridge SFX 2025",
    catalogFormat: "conference",
    totalDuration: "약 8시간 38분",
    order: [
      "QhDPbpgf-SE", "cGhvF697wUU", "d3KBJHrLdrg", "ScMQKBZbLrg", "vL9yZ1-i7us",
      "UyJ0hUmo5r0", "A1RqfNVTb-I", "qAoWZ3hHeo8", "yVyYrGvusgc", "TYRauMMAmPc",
      "h2DDQYpRNeE", "j6AfRsrgPTY", "MJIYKShjfpU",
    ],
  }],
  ["berkeley-cultural-analytics-workshop-week-2026", {
    university: "UC Berkeley",
    edition: "Spring 2026",
    sourceUrl: "https://www.ischool.berkeley.edu/events/cultural-analytics/workshop-week",
    courseCode: "INFO 230 · Workshop Week",
    catalogFormat: "workshop",
    totalDuration: "약 6시간 35분",
    order: [
      "QrLoF3nIg4I", "o8q-Aiwgta4", "R2-gcIWTFUs", "BbNDHgMTYMY", "qp9qukhX97g",
      "Z2gposQa9TM", "v4X0x4p59Lw",
    ],
  }],
]);

function reviewedProgramDuration(course: Course, required: readonly Lesson[]) {
  const review = reviewedPrograms.get(course.id);
  if (!review || review.edition !== course.edition || review.sourceUrl !== course.sourceUrl ||
      review.university !== course.university || review.courseCode !== course.courseCode ||
      review.catalogFormat !== course.catalogFormat || review.totalDuration !== course.totalDuration ||
      required.length !== course.syllabus.length || required.length !== review.order.length) return null;
  return required.every(({ playback }, index) =>
    playback.kind === "youtube" && playback.videoId === review.order[index])
    ? review.totalDuration : null;
}

/** Decision information for an unsigned learner. This is distinct from the
 * curriculum's completion denominator and makes no live playback promise. */
export function getCourseStudyFacts(course: Course) {
  const linked = course.syllabus.filter(hasPlatformRecordingLink);
  const reviewed = linked.map(getMediaReview);
  const linkedCount = linked.length;
  const requiredLinkedCount = linked.filter(({ optional }) => optional !== true).length;
  const ageRestrictedCount = course.syllabus.filter(({ availability, playback }) =>
    availability === "official-source" && playback?.kind === "external" && playback.reason === "age-restricted").length;
  const originalCount = Number.isSafeInteger(course.lessons) && course.lessons > 0 ? course.lessons : null;
  const introductionCount = reviewed.filter((item) => item?.introduction).length;
  const introductionOnly = linkedCount > 0 && introductionCount === linkedCount;
  const countUnit = course.catalogFormat === "special_lecture" ? "편" : "회차";
  const itemInventory = course.sourceCountUnit === "item";
  const reviewCount = linked.filter(item => needsLectureReview(course, item)).length;
  const ongoingLabel = getOngoingCourseLabel(course);
  const fullRecordings = getFullCourseRecordings(course);
  const isFullyLinked = fullRecordings !== null;
  const mixedStudy = isRegularStudyCourse(course) && course.syllabus.some(item => item.optional) &&
    course.syllabus.some(item => !item.optional);
  let coverageLabel: string;

  if (reviewCount) coverageLabel = `본강 여부 확인 필요 · 영상 ${reviewCount}편`;
  else if (ongoingLabel) coverageLabel = ongoingLabel;
  else if (!linkedCount) coverageLabel = "플랫폼 재생 연결 없음";
  else if (course.segmentReview && !fullRecordings) coverageLabel = "분할 강의 목차 확인 필요";
  else if (fullRecordings && course.segmentReview) {
    const units = course.segmentReview.teachingUnits;
    coverageLabel = units
      ? `전편 연결 · 수업 ${units}개 · 분할 영상 ${fullRecordings.length}편`
      : `전편 연결 · 분할 영상 ${fullRecordings.length}편`;
  } else if (fullRecordings) coverageLabel = mixedStudy
    ? `전편 연결 · 본강 ${fullRecordings.length}개` : `전편 연결 · ${fullRecordings.length}${countUnit}`;
  else if (introductionOnly) coverageLabel = `소개 영상만 ${linkedCount}개 연결`;
  else if (introductionCount > 0) coverageLabel = `일부 연결 · 영상 ${linkedCount}개 중 소개 ${introductionCount}개`;
  else if (itemInventory || originalCount === null || requiredLinkedCount > originalCount) {
    coverageLabel = `플랫폼 ${linkedCount}${countUnit} 연결 · 전편 여부 미확인`;
  } else if (requiredLinkedCount < originalCount) {
    coverageLabel = `일부 연결 · ${requiredLinkedCount}/${originalCount}${countUnit}`;
  } else if (course.completenessStatus === "partial" || course.completenessStatus === "representative") {
    coverageLabel = `원본 일부 공개 · ${linkedCount}${countUnit} 연결`;
  } else coverageLabel = `플랫폼 ${linkedCount}${countUnit} 연결 · 전편 여부 미확인`;

  // Optional introductions can have well-documented CC even when none of
  // the main recordings do. They must not substantiate a class-level claim.
  const languageReviews = mixedStudy
    ? reviewed.filter((_, index) => !linked[index].optional)
    : reviewed;
  const languageCount = languageReviews.length;
  const englishAudio = languageReviews.filter((item) => item?.audio === "en").length;
  const englishCaptions = languageReviews.filter((item) => item?.captions === "en").length;
  const englishAtSource = languageReviews.filter((item) => item?.originalCaptions === "en").length;
  const unknownAudio = mixedStudy ? "본강 언어 미확인" : "강의 언어 미확인";
  const audioLabel = course.officialLanguage?.audio === "en" ? "영어 음성"
    : englishAudio === 0 ? unknownAudio
    : englishAudio === languageCount ? "영어 음성" : "영어 음성 일부 확인";
  const captionsLabel = englishCaptions === 0
    ? englishAtSource > 0 && englishAtSource === languageCount ? "영어 자막은 원본에서"
      : course.officialLanguage?.captions === "en" ? "영어 자막(공식 안내)" : "자막 미확인"
    : englishCaptions === languageCount ? "영어 자막 확인" : `영어 자막 ${englishCaptions}/${languageCount}개 영상 확인`;
  const prerequisiteSource = getReviewedPrerequisiteSource(course);
  // A failed attached review must not fall back to copy inherited from the old edition.
  const prerequisite = course.prerequisiteReview
    ? prerequisiteSource ? "없음" : "미확인"
    : getCatalogPrerequisite(course);
  const durationLabel = linkedCount === 1 ? getDurationLabel(course) : null;
  const requiredDuration = fullRecordings && isRegularStudyCourse(course) ? describeFullVideoRuntime(fullRecordings) : null;
  const duration = requiredDuration ?? durationLabel ?? (fullRecordings ? reviewedProgramDuration(course, fullRecordings) : null);
  const videoTime = duration ? { value: duration, requiredOnly: Boolean(requiredDuration && fullRecordings?.length !== course.syllabus.length) } : null;

  return {
    coverageLabel,
    ageRestrictedCount,
    reviewCount,
    isFullyLinked,
    introductionOnly,
    prerequisite,
    prerequisiteSource,
    prerequisiteLabel: prerequisite === "미확인" ? "선수 지식 미확인" : `선수 지식: ${prerequisite}`,
    audioLabel,
    captionsLabel,
    durationLabel,
    videoTime,
    videoRuntimeLabel: videoTime ? `${videoTime.requiredOnly ? "필수 영상" : "영상"} ${videoTime.value}` : null,
  };
}
