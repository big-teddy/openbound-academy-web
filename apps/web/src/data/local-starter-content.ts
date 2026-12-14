import type { CatalogChangeEvent, Course, CourseThumbnail, Lesson } from "./catalog.ts";
import { parseMediaDurationSeconds } from "./media-duration.ts";
import { getVerifiedStarterTranscript } from "./starter-media-evidence.ts";

// Local validation only. Sources: MIT OCW's Fall 2022 lecture gallery, Open
// Yale Courses' Spring 2010 / Spring 2007 session outlines, and their exact
// official YouTube media bindings. These records do not publish a catalog row.
type ReviewedLecture = readonly [
  number: number, title: string, videoId: string, officialUrl: string, duration: string,
];

const VERIFIED_AT = "2026-11-23";
const THUMBNAIL_OBSERVED_AT = "2026-11-22T17:56:04.746Z";
const THUMBNAIL_REFRESH_DUE_AT = "2026-12-22T17:56:04.746Z";

const mitPythonLectures: readonly ReviewedLecture[] = [
  [1, "Introduction to CS and Programming Using Python", "xAcTmDO6NTI", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-1-version-2_mp4/", "1:03:30"],
  [2, "Strings, Input/Output, and Branching", "UdEX0E9lIQM", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-2-multi-version-4_1_mp4/", "1:18:58"],
  [3, "Iteration", "lzYrMcI92kw", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-3-multi_mp4/", "46:42"],
  [4, "Loops over Strings, Guess-and-Check, and Binary", "fWNZAw5Bmco", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-4-multi_mp4/", "1:13:16"],
  [5, "Floats and Approximation Methods", "OF2sr5e7PrY", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-5-multi_mp4/", "47:11"],
  [6, "Bisection Search", "PJ_5VNvJGtA", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-6-multi-version-3_mp4/", "1:14:27"],
  [7, "Decomposition, Abstraction, and Functions", "Qf6OVR8MLnU", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-7-multi_mp4/", "45:54"],
  [8, "Functions as Objects", "0fEJFRKJN4U", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-8-version-2_mp4/", "1:17:46"],
  [9, "Lambda Functions, Tuples, and Lists", "h5abkZ_Ch6c", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-9-version-2_mp4/", "45:26"],
  [10, "Lists and Mutability", "Z4bm7xzYpKM", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-10-version-3_1_mp4/", "1:15:13"],
  [11, "Aliasing and Cloning", "hpsp-LQurco", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-11-version-2_mp4/", "46:17"],
  [12, "List Comprehension, Functions as Objects, Testing, and Debugging", "AZBxs3OvFrY", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-12-multi-version-4_mp4/", "1:15:46"],
  [13, "Exceptions and Assertions", "qT3_7FMuv-U", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-13-version-2_mp4/", "42:56"],
  [14, "Dictionaries", "lTgLOuaQsvk", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-14-multi_mp4/", "1:18:06"],
  [15, "Recursion", "Bbyp4VRbmyY", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-15-version-2_mp4/", "45:19"],
  [16, "Recursion on Non-numerics", "2XxGplWqXVQ", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-16-multi-version-2_mp4/", "1:17:53"],
  [17, "Python Classes", "tsMrUdynbQQ", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-17-version-2_mp4/", "47:48"],
  [18, "More Python Class Methods", "gLnCmUkgUQk", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-18-multi-version-2_mp4/", "1:17:26"],
  [19, "Inheritance", "rgM7Z9BNm1s", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-19-multi-version-2_mp4/", "1:16:55"],
  [20, "Fitness Tracker Object-Oriented Programming Example", "-wyc5FwzkcM", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-20-version-2_mp4/", "1:19:04"],
  [21, "Timing Programs and Counting Operations", "lvp4NfED6K4", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-21-version-2_mp4/", "32:12"],
  [22, "Big Oh and Theta", "RJhoT5PEf_0", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-22-version-2_mp4/", "1:20:36"],
  [23, "Complexity Classes Examples", "loX34ct0hxs", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-23-version-2_mp4/", "1:21:18"],
  [24, "Sorting Algorithms", "R8Rw9mIa7JQ", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-24-version-2_mp4/", "47:39"],
  [25, "Plotting", "Jov7G7IpuLo", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-25-multi_mp4/", "1:17:54"],
  [26, "List Access, Hashing, Simulations, and Wrap-Up", "4H0GXzQ41t0", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/6100l-lecture-26-multi_mp4/", "1:12:32"],
];

const yaleEnvironmentalLectures: readonly ReviewedLecture[] = [
  [1, "Introduction to the Course", "3DyRdQ_Nih0", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-1", "45:02"],
  [2, "Principles and Strategies in Environmental Law", "R8BG-MJErSM", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-2", "50:21"],
  [3, "Nuclear Experiments", "CRuZa_kJlew", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-3", "46:42"],
  [4, "Nuclear Secrecy and Ecology", "iUaJB7z2yJ0", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-4", "42:49"],
  [5, "Preparing for Nuclear War: NEPA", "xm6xTAbMXck", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-5", "51:40"],
  [6, "Marine Food-Chains: Mercury", "zKS3Ul-kuaw", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-6", "48:23"],
  [7, "Site Restoration Law", "FMlxKKtd3zE", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-7", "48:16"],
  [8, "Chemically Dependent Agriculture", "LqcN3bk54mc", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-8", "49:00"],
  [9, "Risk and Law: Pesticide Paradigm", "gSrHJKUYNxo", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-9", "49:35"],
  [10, "Safe Drinking Water: Science and Law", "kRDLZQiZz0E", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-10", "48:11"],
  [11, "Safety Claims and Free Speech: Preemption and Defamation", "22VZxGnAnKk", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-11", "45:49"],
  [12, "Air Quality Law: Margins of Safety", "XswiS8KN7dw", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-12", "45:14"],
  [13, "Vehicle Emissions and Public Transit", "q4AJ5McDhIE", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-13", "47:04"],
  [14, "The Quiet Revolution in Plastics", "lIeWf8Oki2A", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-14", "52:03"],
  [15, "The Tobacco Paradigm", "CTMDkjd2u9c", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-15", "43:41"],
  [16, "Evolution of Tobacco Law", "tJz7UEMvrBc", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-16", "47:20"],
  [17, "Land Use and Conservation Law: The Adirondack History", "8mObWsofBXY", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-17", "47:41"],
  [18, "Property Rights and Public Lands Management", "Jpxa_41hiX0", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-18", "43:15"],
  [19, "Land Use Law and Property Rights", "Q5VGZL3xqDI", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-19", "50:24"],
  [20, "Managing Coastal Resources in an Era of Climate Change", "VQJPzq8aLvU", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-20", "43:43"],
  [21, "Certification: Design and Green Architecture", "nMF2Sd0rS4w", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-21", "49:58"],
  [22, "Past and Future of Nuclear Power", "wpDodpl8se4", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-22", "45:36"],
  [23, "Renewable Energy Policies", "wT_q2YACfwI", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-23", "49:34"],
  [24, "Reflection and Lessons", "fvbHwDujydM", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-24", "50:02"],
];

const yalePsychologyNewLectures: readonly ReviewedLecture[] = [
  [7, "Conscious of the Present; Conscious of the Past: Language (cont.); Vision and Memory", "DmWrOUK2zgA", "https://oyc.yale.edu/psychology/psyc-110/lecture-7", "59:43"],
  [8, "Conscious of the Present; Conscious of the Past: Vision and Memory (cont.)", "Yuwqr5o58Z0", "https://oyc.yale.edu/psychology/psyc-110/lecture-8", "59:43"],
  [9, "Evolution, Emotion, and Reason: Love (Guest Lecture by Professor Peter Salovey)", "kZoBgX8rScg", "https://oyc.yale.edu/psychology/psyc-110/lecture-9", "1:09:33"],
  [10, "Evolution, Emotion, and Reason: Evolution and Rationality", "AMsQfgV07vU", "https://oyc.yale.edu/psychology/psyc-110/lecture-10", "59:49"],
  [11, "Evolution, Emotion, and Reason: Emotions, Part I", "8UySWKNjw5Y", "https://oyc.yale.edu/psychology/psyc-110/lecture-11", "53:15"],
  [12, "Evolution, Emotion, and Reason: Emotions, Part II", "i5IrSEIPdwk", "https://oyc.yale.edu/psychology/psyc-110/lecture-12", "56:07"],
  [13, "Why Are People Different?: Differences", "piDznzrNymE", "https://oyc.yale.edu/psychology/psyc-110/lecture-13", "1:05:50"],
  [14, "What Motivates Us: Sex", "RCNgknc7Qv8", "https://oyc.yale.edu/psychology/psyc-110/lecture-14", "52:48"],
  [15, "A Person in the World of People: Morality", "xpmESnTeZP8", "https://oyc.yale.edu/psychology/psyc-110/lecture-15", "1:01:17"],
  [16, "A Person in the World of People: Self and Other, Part I", "jsrB5m3mL-A", "https://oyc.yale.edu/psychology/psyc-110/lecture-16", "58:15"],
  [17, "A Person in the World of People: Self and Other, Part II; Some Mysteries: Sleep, Dreams, and Laughter", "S6OfFaBWtx4", "https://oyc.yale.edu/psychology/psyc-110/lecture-17", "1:04:53"],
  [18, "What Happens When Things Go Wrong: Mental Illness, Part I (Guest Lecture by Professor Susan Nolen-Hoeksema)", "rW79ZwDPKsY", "https://oyc.yale.edu/psychology/psyc-110/lecture-18", "54:27"],
  [19, "What Happens When Things Go Wrong: Mental Illness, Part II", "4wtl3q87Rn8", "https://oyc.yale.edu/psychology/psyc-110/lecture-19", "56:48"],
  [20, "The Good Life: Happiness", "7dep9KPWp3g", "https://oyc.yale.edu/psychology/psyc-110/lecture-20", "47:36"],
];

function makeLecture([number, title, videoId, sourceUrl, duration]: ReviewedLecture): Lesson {
  return {
    id: `lecture-${number}`,
    sourceLabel: `Lecture ${number}`,
    title,
    duration,
    kind: "강의",
    availability: "official-source",
    playback: {
      kind: "youtube",
      videoId,
      sourceUrl,
      watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
      providerLabel: "YouTube",
      verifiedAt: VERIFIED_AT,
    },
  };
}

function makeStarterLecture(row: ReviewedLecture): Lesson {
  const lecture = makeLecture(row);
  const transcript = getVerifiedStarterTranscript(row[2]);
  if (transcript) lecture.videoLanguageEvidence = { videoId: row[2], audio: "en", captions: "en" };
  const seconds = parseMediaDurationSeconds(row[4]);
  if (seconds !== null) lecture.videoRuntimeEvidence = { videoId: row[2], seconds };
  return !transcript ? lecture : {
    ...lecture,
    resources: [{
      id: `${lecture.id}-english-transcript`,
      title: "공식 영어 대본",
      officialUrl: transcript.href,
      resourceType: "transcript",
      scope: "lecture",
      fileType: transcript.fileType,
      availability: "available",
    }],
  };
}

export const localPsychologyAdditionalLessons = yalePsychologyNewLectures.map((row): Lesson => {
  const lecture = makeLecture(row);
  if (row[0] !== 18) return lecture;
  // Official transcript remains available; the official video requires
  // YouTube sign-in/age verification. Keep the required syllabus position.
  return {
    ...lecture,
    playback: {
      kind: "external",
      sourceUrl: row[3],
      providerLabel: "Open Yale Courses",
      reason: "age-restricted",
      verifiedAt: VERIFIED_AT,
    },
  };
});

const mitPythonThumbnail: CourseThumbnail = { kind: "youtube-original", url: "https://i.ytimg.com/vi/xAcTmDO6NTI/hqdefault.jpg", attribution: "MIT OpenCourseWare", providerLabel: "YouTube", sourceId: "xAcTmDO6NTI", width: 480, height: 360, fetchedAt: THUMBNAIL_OBSERVED_AT, refreshDueAt: THUMBNAIL_REFRESH_DUE_AT };
const yaleEnvironmentalThumbnail: CourseThumbnail = { kind: "youtube-original", url: "https://i.ytimg.com/vi/3DyRdQ_Nih0/hqdefault.jpg", attribution: "YaleCourses", providerLabel: "YouTube", sourceId: "3DyRdQ_Nih0", width: 480, height: 360, fetchedAt: THUMBNAIL_OBSERVED_AT, refreshDueAt: THUMBNAIL_REFRESH_DUE_AT };

const localMitPython: Course = {
  id: "mit-6-100l",
  title: "Introduction to CS and Programming using Python",
  reviewedFixtureTitle: {
    courseId: "mit-6-100l",
    originalTitle: "Introduction to CS and Programming using Python",
    koreanTitle: "파이썬으로 배우는 컴퓨터과학 입문",
  },
  courseCode: "6.100L",
  university: "MIT",
  source: "MIT OpenCourseWare",
  sourceUrl: "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/",
  subject: "컴퓨터과학",
  catalogFormat: "course",
  academicStage: "undergraduate",
  normalizedLevel: "introductory",
  completenessStatus: "complete",
  level: "학부 입문",
  lessons: 26,
  duration: "학기 전체 강의",
  totalDuration: "27시간 48분",
  image: mitPythonThumbnail.url,
  thumbnail: mitPythonThumbnail,
  description: "프로그래밍이 처음인 학습자를 위한 MIT 학부 과정입니다. Python으로 문제를 나누고, 데이터를 다루고, 알고리즘의 효율을 비교합니다.",
  instructors: ["Ana Bell"],
  edition: "Fall 2022",
  completeness: "공식 강의 26회 전편 연결",
  audience: "프로그래밍 경험이 없거나 적은 학습자",
  prerequisites: "",
  prerequisiteReview: {
    courseId: "mit-6-100l", university: "MIT", courseCode: "6.100L", edition: "Fall 2022",
    courseUrl: "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/",
    requirement: "none", sourceKind: "syllabus",
    citationUrl: "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/pages/syllabus/",
  },
  materials: ["강의 영상"],
  resources: [{
    id: "mit-6-100l-transcript-index",
    title: "회차별 공식 영어 자막·대본",
    officialUrl: "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/resources/lecture-videos/",
    resourceType: "transcript",
    scope: "course",
    fileType: "웹",
    availability: "available",
  }],
  learningOutcomes: [
    "조건문, 반복문, 함수로 문제를 해결합니다.",
    "리스트와 딕셔너리를 사용해 데이터를 다룹니다.",
    "알고리즘의 실행 시간과 복잡도를 비교합니다.",
  ],
  syllabus: mitPythonLectures.map(makeStarterLecture),
  lastVerified: VERIFIED_AT,
  playbackCapability: "embedded",
};

const localYaleEnvironmental: Course = {
  id: "yale-evst-255",
  title: "Environmental Politics and Law",
  reviewedFixtureTitle: {
    courseId: "yale-evst-255",
    originalTitle: "Environmental Politics and Law",
    koreanTitle: "환경정치와 법",
  },
  courseCode: "EVST 255",
  university: "Yale",
  source: "Open Yale Courses",
  sourceUrl: "https://oyc.yale.edu/environmental-studies/evst-255",
  subject: "환경·정책",
  catalogFormat: "course",
  academicStage: "undergraduate",
  normalizedLevel: "introductory",
  completenessStatus: "complete",
  level: "학부 입문",
  lessons: 24,
  duration: "학기 전체 강의",
  totalDuration: "19시간 1분",
  image: yaleEnvironmentalThumbnail.url,
  thumbnail: yaleEnvironmentalThumbnail,
  description: "환경 문제에 법과 정책이 어떻게 대응하는지 사례로 살펴봅니다. 수질과 대기오염, 토지 이용, 플라스틱과 에너지 정책을 다룹니다.",
  instructors: ["John Wargo"],
  edition: "Spring 2010",
  completeness: "공식 강의 24회 전편 연결",
  audience: "환경 문제를 법과 공공정책의 관점에서 처음 살펴보려는 학습자",
  prerequisites: "",
  prerequisiteReview: {
    courseId: "yale-evst-255", university: "Yale", courseCode: "EVST 255", edition: "Spring 2010",
    courseUrl: "https://oyc.yale.edu/environmental-studies/evst-255",
    requirement: "none", sourceKind: "instructor-transcript",
    citationUrl: "https://oyc.yale.edu/environmental-studies/evst-255/lecture-2#transcript-top",
  },
  materials: ["강의 영상"],
  resources: [{
    id: "yale-evst-255-first-transcript",
    title: "1강 공식 영어 대본",
    officialUrl: "https://oyc.yale.edu/environmental-studies/evst-255/lecture-1#transcript-top",
    resourceType: "transcript",
    scope: "course",
    fileType: "웹",
    availability: "available",
  }],
  learningOutcomes: [
    "환경 위험에 대응하는 법과 정책의 원리를 설명합니다.",
    "식수·대기오염·토지 이용 사례에서 규제의 역할을 비교합니다.",
    "환경법과 정책 수단의 강점과 한계를 평가합니다.",
  ],
  syllabus: yaleEnvironmentalLectures.map(makeStarterLecture),
  lastVerified: VERIFIED_AT,
  playbackCapability: "embedded",
};

export const localStarterCourses = [localMitPython, localYaleEnvironmental];

export const localStarterChangeEvents: CatalogChangeEvent[] = [
  {
    id: "local-pilot-mit-6-100l",
    courseId: localMitPython.id,
    courseEditionId: null,
    lectureId: null,
    targetLessonId: null,
    eventType: "new_to_openbound",
    title: localMitPython.title,
    summary: "MIT의 Python 입문 전체 학기를 로컬 검증 목록에 추가했습니다.",
    learnerImpact: "공식 강의 26회를 MIT 목차 순서대로 볼 수 있습니다.",
    occurredAt: "2026-11-23T02:07:00+09:00",
    sourcePublishedAt: null,
    verifiedAt: "2026-11-23T02:07:00+09:00",
  },
  {
    id: "local-pilot-yale-evst-255",
    courseId: localYaleEnvironmental.id,
    courseEditionId: null,
    lectureId: null,
    targetLessonId: null,
    eventType: "new_to_openbound",
    title: localYaleEnvironmental.title,
    summary: "예일의 환경정치와 법 전체 학기를 로컬 검증 목록에 추가했습니다.",
    learnerImpact: "공식 강의 24회를 예일 목차 순서대로 볼 수 있습니다.",
    occurredAt: "2026-11-23T02:07:00+09:00",
    sourcePublishedAt: null,
    verifiedAt: "2026-11-23T02:07:00+09:00",
  },
];
