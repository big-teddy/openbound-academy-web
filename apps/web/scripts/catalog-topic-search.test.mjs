import assert from "node:assert/strict";
import test from "node:test";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import {
  courseMatchesCatalogState,
  courseMatchesQuery,
  isAcademicEvent,
  readCatalogQueryState,
  scoreCourseForQuery,
  universityMatchesQuery,
} from "../src/data/catalog-navigation.ts";

const catalog = getLocalHomeCatalog();
const course = (id) => {
  const found = catalog.courses.find((item) => item.id === id);
  assert.ok(found, `Fixture must include ${id}`);
  return found;
};
const results = (query) => catalog.courses
  .filter((item) => courseMatchesQuery(item, query)).map((item) => item.id);
const isolated = (overrides = {}) => ({
  ...course("mit-6-s897"),
  title: "Unrelated course",
  description: "An unrelated overview.",
  courseCode: "ZX100",
  university: "Example University",
  source: "Official teaching program",
  subject: "철학",
  instructors: ["Example Lecturer"],
  ...overrides,
});

test("reviewed machine-learning spellings find both existing official courses", () => {
  const expected = ["stanford-cs229", "mit-6-s897"];
  for (const query of [
    "머신러닝", "머신 러닝", "기계학습", "기계 학습", "machine learning",
    "Machine-Learning", "machine–learning", "ＭＬ", "ML", "ml",
  ]) {
    assert.deepEqual(results(query), expected, query);
  }
  assert.deepEqual(results("MIT 머신러닝"), ["mit-6-s897"]);
  assert.deepEqual(results("스탠퍼드 기계 학습"), ["stanford-cs229"]);
  assert.deepEqual(results("머신러닝 Healthcare"), ["mit-6-s897"]);
});

test("the topic vocabulary works in either language without changing source metadata", () => {
  for (const [title, queries] of [
    ["Machine Learning", ["기계학습", "머신 러닝", "ML"]],
    ["머신러닝 개론", ["machine learning", "기계 학습", "ML"]],
    ["기계 학습 입문", ["machine-learning", "머신러닝"]],
    ["Linear Algebra", ["선형대수", "선형 대수학", "선형대수학"]],
    ["선형대수학", ["linear algebra", "선형 대수"]],
    ["Data Analysis", ["데이터 분석", "데이터분석"]],
    ["데이터 분석", ["data analysis"]],
    ["Artificial Intelligence", ["인공지능", "인공 지능", "AI"]],
    ["인공 지능", ["artificial intelligence", "AI"]],
  ]) {
    const fixture = isolated({ title });
    const before = JSON.stringify(fixture);
    for (const query of queries) assert.equal(courseMatchesQuery(fixture, query), true, `${title}: ${query}`);
    assert.equal(JSON.stringify(fixture), before, "Search must not edit the course metadata");
  }
  assert.deepEqual(results("데이터분석"), ["mit-14-310x"]);
});

test("literal partial words stay searchable beside the reviewed concepts", () => {
  for (const query of ["linear", "algebra", "Linear A"]) {
    assert.deepEqual(results(query), ["mit-18-06"], query);
  }
  for (const query of ["machine", "learning", "Machine L"]) {
    assert.deepEqual(results(query), ["stanford-cs229", "mit-6-s897"], query);
  }
  assert.equal(scoreCourseForQuery(course("mit-18-06"), "Linear"), 60);
  const ambiguousCode = isolated({ courseCode: "ML" });
  assert.equal(courseMatchesQuery(ambiguousCode, "ML"), true, "An exact code remains searchable");
  assert.equal(scoreCourseForQuery(ambiguousCode, "ML"), 100);
  assert.equal(courseMatchesQuery(ambiguousCode, "머신러닝"), false, "A code does not infer a topic");
});

test("literal topic abbreviations also preserve exact and bounded-prefix course identities in compound queries", () => {
  for (const abbreviation of ["ML", "AI"]) {
    const translated = abbreviation === "ML" ? "기계학습" : "인공지능";
    const exact = isolated({ university: "MIT", courseCode: abbreviation });
    const prefixed = isolated({ university: "MIT", courseCode: `${abbreviation}101` });
    const separated = isolated({ university: "MIT", courseCode: `${abbreviation}-101` });
    for (const fixture of [exact, prefixed, separated]) {
      for (const query of [abbreviation, `MIT ${abbreviation}`, `${abbreviation} MIT`]) {
        assert.equal(courseMatchesQuery(fixture, query), true, `${fixture.courseCode}: ${query}`);
        assert.ok(scoreCourseForQuery(fixture, query) > 0, `${fixture.courseCode}: ${query}`);
      }
      assert.equal(courseMatchesQuery(fixture, translated), false, "Literal code identity must not infer a topical equivalence");
      assert.equal(courseMatchesQuery(fixture, `${abbreviation} ${translated}`), false, "Each meaning unit must independently match");
      assert.equal(courseMatchesQuery(fixture, `Yale ${abbreviation}`), false, "Institution requirements stay conjunctive");
      assert.equal(courseMatchesQuery(fixture, `MIT GSB ${abbreviation}`), false, "Program identity is not invented");
    }
    assert.equal(scoreCourseForQuery(exact, abbreviation), 100);
    assert.equal(scoreCourseForQuery(prefixed, abbreviation), 70);
    assert.equal(scoreCourseForQuery(separated, abbreviation), 70);
    for (const code of [`${abbreviation}language`, `HTML${abbreviation}`, `X${abbreviation}`]) {
      const fixture = isolated({ university: "MIT", courseCode: code });
      assert.equal(courseMatchesQuery(fixture, `MIT ${abbreviation}`), false, code);
      assert.equal(scoreCourseForQuery(fixture, abbreviation), 0, code);
    }
  }
});

test("literal aliases stay searchable in source, university and instructor identities without cross-language topic inference", () => {
  for (const [literal, translated] of [["ML", "기계학습"], ["AI", "인공지능"], ["Machine Learning", "머신러닝"]]) {
    for (const fields of [
      { source: `Official ${literal} Program` },
      { university: `${literal} University` },
      { instructors: [`${literal} Lecturer`] },
    ]) {
      const fixture = isolated(fields);
      assert.equal(courseMatchesQuery(fixture, literal), true, JSON.stringify(fields));
      assert.equal(courseMatchesQuery(fixture, translated), false, "A translated topic cannot be inferred from identity metadata");
      assert.equal(courseMatchesQuery(fixture, `GSB ${literal}`), false, "Unrelated program terms remain required");
    }
  }
  for (const fields of [
    { source: "HTML Program" }, { source: "ML101 Program" }, { source: "AI101 Program" },
    { university: "Financial University" }, { instructors: ["Daily Lecturer"] },
  ]) {
    for (const query of ["ML", "AI"]) {
      assert.equal(courseMatchesQuery(isolated(fields), query), false, `${JSON.stringify(fields)}: ${query}`);
    }
  }
  assert.equal(courseMatchesQuery(isolated({ source: "Machine", instructors: ["Learning"] }), "Machine Learning"), false);
});

test("short Latin abbreviations only match complete topic words", () => {
  const html = isolated({ title: "HTML and XML", description: "A financial email overview." });
  const healthcare = isolated({ title: "Healthcare planning", description: "Financial markets and details." });
  for (const fixture of [html, healthcare]) {
    for (const query of ["ML", "AI", "머신러닝", "인공지능"]) {
      assert.equal(courseMatchesQuery(fixture, query), false, `${fixture.title}: ${query}`);
      assert.equal(scoreCourseForQuery(fixture, query), 0, `Unmatched ${query} must not rank`);
    }
  }
  for (const title of ["ML101", "XAI", "AI_ML", "AI2", "preAI", "financial", "machine learnings"]) {
    assert.equal(courseMatchesQuery(isolated({ title }), "AI"), false, title);
    assert.equal(courseMatchesQuery(isolated({ title }), "ML"), false, title);
  }
  assert.equal(courseMatchesQuery(isolated({ title: "Applied (AI)" }), "인공지능"), true);
  assert.equal(courseMatchesQuery(isolated({ title: "ML: an introduction" }), "머신러닝"), true);
});

test("topic phrases do not synthesize an equivalence from separate or unrelated words", () => {
  for (const fixture of [
    isolated({ title: "Machine design", description: "Learning about manufacturing." }),
    isolated({ title: "Machine", description: "Learning" }),
    isolated({ title: "Data structures", description: "Analysis of algorithms" }),
  ]) {
    assert.equal(courseMatchesQuery(fixture, "머신러닝"), false);
    assert.equal(courseMatchesQuery(fixture, "데이터분석"), false);
  }
  assert.equal(courseMatchesQuery(isolated({ title: "Machine Learning" }), "인공지능"), false, "Related topics are not synonyms");
  assert.equal(courseMatchesQuery(isolated({ title: "Artificial Intelligence" }), "머신러닝"), false);
});

test("topic synonyms remain conjunctive with university, program, instructor and unknown words", () => {
  assert.deepEqual(results("MIT Yale 머신러닝"), []);
  assert.deepEqual(results("스탠퍼드 GSB 머신러닝"), []);
  assert.deepEqual(results("MIT 머신러닝 missingword"), []);
  assert.deepEqual(results("Stanford 기계학습 Andrew Ng"), ["stanford-cs229"]);
  assert.deepEqual(results("MIT ML Peter Szolovits"), ["mit-6-s897"]);
  assert.equal(universityMatchesQuery({ shortName: "MIT", name: "MIT", source: "MIT OpenCourseWare" }, "머신러닝"), false);
});

test("topic inference is confined to topical course and additional lesson fields", () => {
  for (const fields of [
    { university: "AI" }, { source: "ML" }, { instructors: ["AI"] }, { courseCode: "ML" },
  ]) {
    const fixture = isolated(fields);
    assert.equal(courseMatchesQuery(fixture, "머신러닝"), false);
    assert.equal(courseMatchesQuery(fixture, "인공지능"), false);
  }
  assert.equal(courseMatchesQuery(isolated(), "머신러닝", ["Machine Learning: an introduction"]), true);
  assert.equal(courseMatchesQuery(isolated(), "ML", ["HTML introduction"]), false);
});

test("stage, format and subject restrictions stay exact after vocabulary expansion", () => {
  const query = readCatalogQueryState({ q: "머신러닝", stage: "graduate", format: "course" });
  assert.deepEqual(catalog.courses.filter((item) => courseMatchesCatalogState(item, query)).map((item) => item.id), ["stanford-cs229", "mit-6-s897"]);
  assert.equal(courseMatchesCatalogState(course("mit-6-s897"), { ...query, stage: "undergraduate" }), false);
  assert.equal(courseMatchesCatalogState(course("mit-6-s897"), { ...query, format: "special_lecture" }), false);
  assert.equal(courseMatchesCatalogState(course("mit-6-s897"), { ...query, subject: "수학" }), false);
  assert.equal(isAcademicEvent(course("mit-6-s897")), false);
});

test("ranking uses the same concept matching and preserves exact course-code priority", () => {
  const exact = isolated({ title: "Machine Learning" });
  const prefix = isolated({ title: "Machine Learning for Healthcare" });
  const incidental = isolated({ title: "Clinical applications", description: "An introduction to machine learning." });
  const absent = isolated({ title: "Financial Markets" });
  for (const query of ["머신러닝", "기계 학습", "machine learning", "ML"]) {
    assert.ok(scoreCourseForQuery(exact, query) > scoreCourseForQuery(prefix, query), query);
    assert.ok(scoreCourseForQuery(prefix, query) > scoreCourseForQuery(incidental, query), query);
    assert.equal(scoreCourseForQuery(absent, query), 0);
  }
  assert.equal(scoreCourseForQuery(course("stanford-cs229"), "CS229"), 100);
  assert.equal(scoreCourseForQuery(course("mit-6-s897"), "6.S897"), 100);
  assert.equal(scoreCourseForQuery(course("mit-6-s897"), "Yale ML"), 0);
});
