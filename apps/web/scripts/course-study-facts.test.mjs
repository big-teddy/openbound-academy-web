import assert from "node:assert/strict";
import { classifySourceItem } from "../../../scripts/source-sync/classify-source-item.mjs";
import { getLocalQaCatalog } from "../src/data/local-qa-catalog.ts";
import test from "node:test";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import { withLocalOutlineReview } from "../src/data/local-outline-review.ts";
import { getCourseStudyFacts } from "../src/data/course-study-facts.ts";

const catalog = getLocalHomeCatalog();
const find = (id) => catalog.courses.find((course) => course.id === id);
const algorithms = find("mit-6-006");

test("reviewed prerequisites keep institutional enrollment and assumed skills separate", () => {
  const expected = {
    "mit-18-06": "18.02 다변수 미적분 (MIT 수강 요건)",
    "yale-econ-252": "입문 경제학 2학기 이수(예일) · 기초 대수·미적분 필요",
    "stanford-cs229": "프로그램 작성 경험 · 기초 확률·선형대수 필요",
  };
  for (const [id, prerequisite] of Object.entries(expected)) {
    const facts = getCourseStudyFacts(find(id));
    assert.equal(facts.prerequisite, prerequisite);
    assert.equal(facts.prerequisiteLabel, `선수 지식: ${prerequisite}`);
  }
});

test("catalog coverage and imports agree about misleading titles and runtime signals", () => {
  const lesson = algorithms.syllabus[0];
  const evaluate = (title, seconds) => {
    const videoRuntimeEvidence = { videoId: lesson.playback.videoId, seconds };
    const result = getCourseStudyFacts({
      ...algorithms, lessons: 1, syllabus: [{ ...lesson, title, videoRuntimeEvidence }],
    });
    const candidate = classifySourceItem({ itemKind: "video", title, durationSeconds: seconds, parentTitle: "Mathematics" });
    return [result.isFullyLinked, candidate.classification, candidate.publicationEligible];
  };
  for (const [title, sec, category] of [
    ["Lecture 1 | Trailer", 400, "promotional"],
    ["Lecture 1 — Preview", 900, "promotional"],
    ["강의 1: 맛보기", 181, "promotional"],
    ["Week 1 Introduction", 600, "review_required"],
    ["Lecture 1: Course Organization", 600, "review_required"],
    ["Lecture 1: Introductory material", 180, "review_required"],
    ["Lecture 1: Topic", 0, "review_required"],
  ]) assert.deepEqual(evaluate(title, sec), [false, category, false], title);
  for (const title of ["Lecture 1: Introduction and Course Overview", "Week 1: Introduction to Calculus"]) {
    assert.deepEqual(evaluate(title, 181), [true, "lecture_series", false], title);
  }

  const staleEvidence = { videoId: "other000001", seconds: 3600 };
  const stale = { ...lesson, duration: "60:00", videoRuntimeEvidence: staleEvidence };
  assert.equal(getCourseStudyFacts({ ...algorithms, lessons: 1, syllabus: [stale] }).isFullyLinked, false);
});

test("a remapped catalog edition or authority source cannot borrow reviewed prerequisite copy", () => {
  const course = find("mit-18-06");
  for (const diff of [
    { edition: "Spring 2010 · video recorded Fall 1998" },
    { sourceUrl: "https://ocw.mit.edu/courses/18-06sc-linear-algebra-fall-2011/" },
    { sourceUrl: `${course.sourceUrl}?term=another` },
    { courseCode: "18.06SC" },
    { university: "Yale" },
    { catalogFormat: "lecture_series" },
  ]) assert.equal(getCourseStudyFacts({ ...course, ...diff }).prerequisiteLabel, "선수 지식 미확인");
});

test("an official set of introductions is not shown as six complete mechanics lectures", () => {
  const facts = getCourseStudyFacts(find("mit-8-01sc"));
  assert.equal(facts.coverageLabel, "소개 영상만 6개 연결");
  assert.equal(facts.introductionOnly, true);
  assert.equal(facts.prerequisiteLabel, "선수 지식: 없음 · 18.01SC 단변수 미적분 병행");
  assert.equal(facts.audioLabel, "영어 음성");
  assert.equal(facts.captionsLabel, "영어 자막 4/6개 영상 확인");
});

test("only required recordings support class language claims when the syllabus includes optional material", () => {
  const expanded = withLocalOutlineReview(catalog).courses;
  const mechanics = expanded.find(c => c.id === "mit-8-01sc");
  const facts = getCourseStudyFacts(mechanics);
  assert.equal(facts.coverageLabel, "전편 연결 · 수업 38개 · 분할 영상 168편");
  assert.equal(facts.audioLabel, "본강 언어 미확인");
  assert.equal(facts.captionsLabel, "자막 미확인");
  const physics = expanded.find(c => c.id === "mit-8-701");
  assert.equal(getCourseStudyFacts(physics).coverageLabel, "전편 연결 · 분할 영상 63편");
  const first = mechanics.syllabus[0];
  const reviewed = { ...first, videoLanguageEvidence: { videoId: first.playback.videoId, audio: "en", captions: "en" } };
  const some = getCourseStudyFacts({ ...mechanics, syllabus: [reviewed, ...mechanics.syllabus.slice(1)] });
  assert.equal(some.captionsLabel, "영어 자막 1/168개 영상 확인");
  const unavailable = { ...first, availability: "temporarily-unavailable" };
  const gap = getCourseStudyFacts({ ...mechanics, syllabus: [unavailable, ...mechanics.syllabus.filter(x=>x.optional)] });
  assert.equal(gap.captionsLabel,"자막 미확인");
  assert.equal(gap.audioLabel,"본강 언어 미확인");
  assert.equal(gap.isFullyLinked,false);
});

test("full source status cannot hide missing, external or unavailable in-platform rows", () => {
  assert.equal(getCourseStudyFacts(algorithms).coverageLabel, "일부 연결 · 6/24회차");
  const [first, second, third] = algorithms.syllabus;
  const three = { ...algorithms, lessons: 3, syllabus: [first, second, third] };
  assert.equal(getCourseStudyFacts(three).coverageLabel, "전편 연결 · 3회차");
  const limited = {
    ...three, syllabus: [
      first,
      { ...second, availability: "temporarily-unavailable" },
      { ...third, playback: { kind: "external" } },
    ],
  };
  assert.equal(getCourseStudyFacts(limited).coverageLabel, "일부 연결 · 1/3회차");
  assert.equal(getCourseStudyFacts({ ...limited, syllabus: limited.syllabus.slice(1) }).coverageLabel, "플랫폼 재생 연결 없음");
});

test("unknown counts, mixed source inventories, duplicate bindings and partially released originals never promise a full course", () => {
  const first = algorithms.syllabus[0];
  const one = { ...algorithms, lessons: 1, syllabus: [first] };
  assert.equal(getCourseStudyFacts({ ...one, lessons: 0 }).coverageLabel, "플랫폼 1회차 연결 · 전편 여부 미확인");
  assert.equal(getCourseStudyFacts({ ...one, sourceCountUnit: "item" }).coverageLabel, "플랫폼 1회차 연결 · 전편 여부 미확인");
  assert.equal(getCourseStudyFacts({ ...one, lessons: 2, syllabus: [first, first] }).coverageLabel, "플랫폼 2회차 연결 · 전편 여부 미확인");
  assert.equal(getCourseStudyFacts({ ...one, lessons: 2, syllabus: [first, { ...first, id: "another-row" }] }).coverageLabel,
    "플랫폼 2회차 연결 · 전편 여부 미확인");
  assert.equal(getCourseStudyFacts({ ...one, completenessStatus: "partial" }).coverageLabel, "원본 일부 공개 · 1회차 연결");
});

test("a new or unreviewed media binding does not inherit the previous language and caption review", () => {
  const first = algorithms.syllabus[0];
  const replaced = { ...first, playback: { ...first.playback, videoId: "qaOther0001" } };
  const some = getCourseStudyFacts({ ...algorithms, syllabus: [replaced, ...algorithms.syllabus.slice(1)] });
  assert.equal(some.audioLabel, "영어 음성 일부 확인");
  assert.equal(some.captionsLabel, "영어 자막 5/6개 영상 확인");
  const unknown = getCourseStudyFacts({ ...algorithms, prerequisites: " ", syllabus: [replaced] });
  assert.equal(unknown.prerequisiteLabel, "선수 지식 미확인");
  assert.equal(unknown.audioLabel, "강의 언어 미확인");
  assert.equal(unknown.captionsLabel, "자막 미확인");
});

test("source-only captions are not advertised as playable in the native player", () => {
  const oxford = getCourseStudyFacts(find("oxford-general-philosophy"));
  assert.equal(oxford.audioLabel, "영어 음성");
  assert.equal(oxford.captionsLabel, "영어 자막은 원본에서");
  assert.equal(getCourseStudyFacts(find("yale-psyc-110")).captionsLabel, "영어 자막 확인");
});

test("special lectures can show one readable duration without making missing data up", () => {
  const first = algorithms.syllabus[0];
  const talk = { ...algorithms, catalogFormat: "special_lecture", lessons: 1, syllabus: [{ ...first, duration: "01:12:56" }] };
  assert.equal(getCourseStudyFacts(talk).coverageLabel, "전편 연결 · 1편");
  assert.equal(getCourseStudyFacts(talk).durationLabel, "약 73분");
  assert.equal(getCourseStudyFacts({ ...talk, syllabus: [{ ...first, duration: "1:xx" }] }).durationLabel, null);
  assert.equal(getCourseStudyFacts(algorithms).durationLabel, null);
});

const pilot = getLocalQaCatalog("current");
const pilotCourse = (id) => pilot.courses.find((course) => course.id === id);
const starter = pilotCourse("mit-6-100l");

test("no-prerequisite decisions point to the evidence for that specific reviewed edition", () => {
  for (const [id, label, href] of [
    ["mit-6-100l", "공식 수강 요건", "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/pages/syllabus/"],
    ["yale-evst-255", "교수자 설명", "https://oyc.yale.edu/environmental-studies/evst-255/lecture-2#transcript-top"],
  ]) {
    const course = pilotCourse(id);
    const facts = getCourseStudyFacts(course);
    assert.equal(facts.prerequisiteLabel, "선수 지식: 없음");
    assert.deepEqual(facts.prerequisiteSource, { label, href });
    for (const changed of [
      { id: "different-course" }, { edition:"another term" }, { university:"another school" },
      { courseCode:"another code" }, { sourceUrl:course.sourceUrl + "?edition=other" },
      { catalogFormat:"seminar_series" }, { prerequisiteReview:undefined },
      { prerequisites: "미적분 병행" },
      { prerequisiteReview: { ...course.prerequisiteReview, courseUrl: undefined } },
      { prerequisiteReview: { ...course.prerequisiteReview, citationUrl:"https://example.org/not-the-provider" } },
      { prerequisiteReview: { ...course.prerequisiteReview, citationUrl:course.sourceUrl.replace(/\/$/, "") + "-other/lecture-2" } },
    ]) {
      const mismatch = getCourseStudyFacts({ ...course, ...changed });
      assert.equal(mismatch.prerequisiteLabel, "선수 지식 미확인", JSON.stringify(changed));
      assert.equal(mismatch.prerequisiteSource, null);
    }
  }
  assert.equal(getCourseStudyFacts(find("oxford-general-philosophy")).prerequisiteSource, null);
  assert.equal(getCourseStudyFacts(find("oxford-general-philosophy")).prerequisite, "공식 소개에 별도 명시 없음");
});

test("aggregate runtimes apply only to reviewed programs and precisely ordered, complete recordings", () => {
  const expected = new Map([
    ["stanford-gsb-leadership-divisive-times-2026", "약 3시간 26분"],
    ["cambridge-sfx-symposium-2025", "약 8시간 38분"],
    ["berkeley-cultural-analytics-workshop-week-2026", "약 6시간 35분"],
  ]);
  for (const course of catalog.courses) {
    assert.equal(getCourseStudyFacts(course).videoTime?.value ?? null, expected.get(course.id) ?? null);
  }
  for (const [id, total] of expected) {
    const course = find(id);
    const cloned = structuredClone(course);
    assert.equal(getCourseStudyFacts(cloned).videoTime.value, total);
    const [first, second, ...rest] = cloned.syllabus;
    for (const patch of [
      { courseCode: "other" }, { edition: "2027" }, { university: "other" },
      { sourceUrl: course.sourceUrl + "/archive" }, { totalDuration: "약 10시간" },
      { syllabus: [second, first, ...rest] },
      { syllabus: [{ ...first, playback: { ...first.playback, videoId: "wxyz9876543" } }, second, ...rest] },
      { syllabus: [first, ...rest], lessons: rest.length + 1 },
    ]) assert.equal(getCourseStudyFacts({ ...course, ...patch }).videoTime, null, id + ": " + Object.keys(patch)[0]);
  }
});

test("full-course comparison shows verified video time, not edition metadata or study workload", () => {
  assert.equal(getCourseStudyFacts({ ...starter, totalDuration: "500시간" }).videoRuntimeLabel, "영상 약 27시간 48분");
  assert.equal(getCourseStudyFacts(pilotCourse("yale-evst-255")).videoRuntimeLabel, "영상 약 19시간 1분");
  for (const id of ["yale-psyc-110", "mit-8-01sc", "yale-devn-1150-fall-2026"]) {
    assert.equal(getCourseStudyFacts(pilotCourse(id)).videoRuntimeLabel, null, id);
  }
  const [known] = starter.syllabus;
  const oneRecording = { ...starter, lessons: 1, syllabus: [known] };
  assert.equal(getCourseStudyFacts(oneRecording).videoRuntimeLabel, "영상 약 1시간 4분");
  const short = { ...known, videoRuntimeEvidence: { ...known.videoRuntimeEvidence, seconds: 45 } };
  const truncated = getCourseStudyFacts({ ...oneRecording, syllabus: [short] });
  assert.equal(truncated.videoRuntimeLabel, null);
  assert.equal(truncated.isFullyLinked, false);
  assert.equal(truncated.reviewCount, 1);
  const hour = { ...known, videoRuntimeEvidence: { ...known.videoRuntimeEvidence, seconds: 3600 } };
  assert.equal(getCourseStudyFacts({ ...oneRecording, syllabus: [hour] }).videoRuntimeLabel, "영상 약 1시간");
});

test("unknown, stale, unavailable and duplicate video durations cannot imply a complete runtime", () => {
  const [first, second, ...rest] = starter.syllabus;
  const label = (head) => getCourseStudyFacts({ ...starter, syllabus: [head, second, ...rest] }).videoRuntimeLabel;
  assert.equal(label({ ...first, videoRuntimeEvidence: undefined }), null, "display duration is not exact-media evidence");
  for (const seconds of [0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(label({ ...first, videoRuntimeEvidence: { ...first.videoRuntimeEvidence, seconds } }), null);
  }
  assert.equal(label({ ...first, playback: { ...first.playback, videoId: "qaOther0001" } }), null, "video replaced");
  assert.equal(label({ ...first, availability: "temporarily-unavailable" }), null);
  assert.equal(label({ ...second, id: first.id }), null, "duplicate video with distinct lesson ID");
  assert.equal(label({ ...first, playback: { kind: "external" } }), null);
  assert.equal(getCourseStudyFacts({ ...starter, releaseStatus: "ongoing" }).videoRuntimeLabel, null);
});
