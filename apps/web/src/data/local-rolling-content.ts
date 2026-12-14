import type { CatalogChangeEvent, Course } from "./catalog.ts";
import type { ReviewedRollingLesson } from "./rolling-course-syllabus.ts";

const OFFICIAL_COURSE = "https://online.yale.edu/courses/devane-lectures-purposes-college-education";
const VERIFIED_ON = "2026-11-23";
const LOCAL_REVIEWED_AT = "2026-11-23T03:26:47.326Z";

export const localRollingPlaylistId = "PLT6PhOaIbJAA";

type YaleRelease = readonly [
  position: number,
  title: string,
  videoId: string,
  duration: string,
  publishedAt: string,
  playlistIndex: number | null,
];

// Course order is YaleCourses' explicit lecture number, checked against
// the Fall 2026 Yale syllabus. The playlist independently binds 16 videos;
// lectures 15 and 16 are linked to that same official Yale syllabus in their
// own YaleCourses descriptions, but neither was a rendered playlist member.
// Upcoming syllabus dates are class meetings, not YouTube release dates.
const releases = [
  [1, "What is College For?", "g7qnMgWmLfs", "41:54", "2026-09-16T18:58:08.000Z", 0],
  [2, "What is Happiness?", "vBc5EMR_ZK4", "44:54", "2026-09-21T19:40:33.000Z", 1],
  [3, "Introduction to Plato", "u82skUEkl0Q", "48:30", "2026-09-23T20:02:52.000Z", 2],
  [4, "Why Be Just?", "8boSYNCN3_k", "47:33", "2026-09-28T19:17:57.000Z", 3],
  [5, "The Founding of Yale College", "_7UCB_s-sIs", "52:17", "2026-10-01T14:53:49.000Z", 4],
  [6, "Yale and the American Revolution", "X1p60_okDVU", "47:36", "2026-10-05T19:10:32.000Z", 5],
  [7, "The Noble Lie", "dWvNG6t0upY", "50:26", "2026-10-07T19:03:04.000Z", 6],
  [8, "The Tripartite Soul", "sODTr4VQ2ZQ", "46:35", "2026-10-12T19:36:38.000Z", 7],
  [9, "Community and Injustice", "JLNCMOZPUAM", "46:54", "2026-10-14T19:02:43.000Z", 8],
  [10, "Education of the Guardians", "MYZQUKBA8Ds", "44:54", "2026-10-19T19:02:08.000Z", 9],
  [11, "The History of Yale College Admissions", "r9OTaABkevs", "49:54", "2026-10-21T19:09:52.000Z", 10],
  [12, "College and Citizenship", "w22AkhqK_YE", "53:03", "2026-10-26T19:03:29.000Z", 11],
  [13, "The Ship of State", "55ygKnN0DwY", "43:26", "2026-10-28T19:05:50.000Z", 12],
  [14, "Democracy, Ancient and Modern", "UZZ1r-VVAMc", "47:40", "2026-11-04T18:56:24.000Z", 13],
  [15, "Education as Conversation", "L3x4FsnDRy4", "48:49", "2026-11-09T20:08:11.000Z", null],
  [16, "Allegory of the Cave", "k1o49miuKXM", "47:05", "2026-11-12T00:57:55.000Z", null],
  [17, "The Types of Regime", "Nomfxnh4cuA", "47:45", "2026-11-16T20:14:39.000Z", 14],
  [18, "The Yale Curriculum", "N_qno8u4K9I", "45:21", "2026-11-18T20:15:30.000Z", 15],
] as const satisfies readonly YaleRelease[];

function reviewedLesson([position, title, videoId, duration]: YaleRelease): ReviewedRollingLesson {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  return {
    officialPosition: position,
    lesson: {
      id: `lecture-${position}`,
      sourceLabel: `Lecture ${position}`,
      title,
      duration,
      kind: "강의",
      availability: "official-source",
      playback: {
        kind: "youtube",
        videoId,
        sourceUrl: watchUrl,
        watchUrl,
        providerLabel: "YouTube",
        verifiedAt: VERIFIED_ON,
      },
    },
  };
}

const firstThumbnail = "https://i.ytimg.com/vi/g7qnMgWmLfs/hqdefault.jpg";
const latest = releases[17];

export const localRollingNewestPosition = latest[0];
export const localRollingLatestRelease = reviewedLesson(latest);

export const localRollingCourse: Course = {
  id: "yale-devn-1150-fall-2026",
  title: "Purposes of College Education",
  reviewedFixtureTitle: {
    courseId: "yale-devn-1150-fall-2026",
    originalTitle: "Purposes of College Education",
    koreanTitle: "대학 교육의 목적",
  },
  courseCode: "DEVN 1150",
  university: "Yale",
  source: "YaleCourses",
  sourceUrl: OFFICIAL_COURSE,
  subject: "철학",
  catalogFormat: "course",
  academicStage: "undergraduate",
  normalizedLevel: "unknown",
  completenessStatus: "partial",
  // The exact Fall 2026 Yale Online page lists English and English subtitles.
  officialLanguage: { audio: "en", captions: "en" },
  level: "학부과정",
  lessons: localRollingNewestPosition - 1,
  duration: "2026년 가을학기",
  totalDuration: "전체 분량 미확정",
  image: firstThumbnail,
  thumbnail: {
    kind: "youtube-original",
    url: firstThumbnail,
    sourceId: "g7qnMgWmLfs",
    attribution: "YaleCourses",
    providerLabel: "YouTube",
    width: 480,
    height: 360,
    fetchedAt: LOCAL_REVIEWED_AT,
    refreshDueAt: "2026-12-23T03:26:47.326Z",
  },
  description: "플라톤의 『국가』와 예일의 역사를 함께 읽으며, 대학 교육이 개인의 성장과 공동체, 시민의 삶에 어떤 역할을 하는지 살펴봅니다.",
  instructors: ["Pericles Lewis"],
  edition: "Fall 2026",
  completeness: "현재 공개된 회차부터 연결",
  audience: "대학 교육의 목적을 철학과 역사에서 살펴보고 싶은 학습자",
  prerequisites: "공식 강의계획서에 별도 선수 과목 미기재",
  materials: ["강의 영상"],
  learningOutcomes: [
    "플라톤이 교육과 정의를 어떻게 연결하는지 살펴봅니다.",
    "대학이 시민과 공동체의 형성에 어떤 역할을 하는지 비교합니다.",
    "예일의 역사 속에서 대학 교육에 관한 생각이 어떻게 달라졌는지 이해합니다.",
  ],
  syllabus: releases.slice(0, -1).map((record) => reviewedLesson(record).lesson),
  lastVerified: VERIFIED_ON,
  playbackCapability: "embedded",
};

export const localRollingAddedEvent: CatalogChangeEvent = {
  id: "local-rolling-yale-devn-1150-added",
  courseId: localRollingCourse.id,
  courseEditionId: null,
  lectureId: null,
  targetLessonId: null,
  eventType: "new_to_openbound",
  title: localRollingCourse.title,
  summary: "예일의 대학 교육의 목적을 로컬 검증 목록에 추가했습니다.",
  learnerImpact: "공개된 강의를 예일의 회차 순서로 살펴볼 수 있습니다.",
  occurredAt: LOCAL_REVIEWED_AT,
  sourcePublishedAt: null,
  verifiedAt: LOCAL_REVIEWED_AT,
};

export const localRollingSessionEvent: CatalogChangeEvent = {
  id: "local-rolling-yale-devn-1150-lecture-18",
  courseId: localRollingCourse.id,
  courseEditionId: null,
  lectureId: null,
  targetLessonId: localRollingLatestRelease.lesson.id,
  eventType: "new_session",
  title: localRollingLatestRelease.lesson.title,
  summary: "예일 공식 영상의 18강 공개를 확인했습니다.",
  learnerImpact: "기존 학습 기록을 유지한 채 18강을 열 수 있습니다.",
  occurredAt: latest[4],
  sourcePublishedAt: latest[4],
  verifiedAt: LOCAL_REVIEWED_AT,
};
