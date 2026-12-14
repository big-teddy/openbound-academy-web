import assert from "node:assert/strict";
import test from "node:test";
import { normalizeReturnPath } from "../src/lib/auth/return-path.ts";
import { getAcademicCollectionHref, readCatalogQueryState, courseMatchesCatalogState } from "../src/data/catalog-navigation.ts";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";

test("login returns to every current discovery tab and collection route", () => {
  for (const path of [
    "/search", "/browse", "/undergraduate", "/graduate", "/seminars", "/new",
    "/subjects", "/universities", "/subjects/computer-science", "/universities/mit",
  ]) {
    assert.equal(normalizeReturnPath(path), path);
  }
  assert.equal(normalizeReturnPath("/universities/mit?stage=graduate"),
    "/universities/mit?stage=graduate");
  assert.equal(normalizeReturnPath("/subjects?stage=undergraduate&next=https://evil.test"),
    "/subjects?stage=undergraduate");
  assert.equal(normalizeReturnPath("/new?scope=sessions"), "/new?scope=sessions");
});

test("catalog search and valid filters survive login without unknown query keys", () => {
  const input = "/search?q=machine+learning&university=MIT&subject=" +
    encodeURIComponent("컴퓨터과학") +
    "&stage=graduate&format=course&level=advanced&completeness=complete&sort=title&next=//evil.test&auth=success";
  const normalized = new URL(normalizeReturnPath(input), "https://openbound.test");
  assert.equal(normalized.pathname, "/search");
  assert.deepEqual(Object.fromEntries(normalized.searchParams), {
    q: "machine learning", subject: "컴퓨터과학", university: "MIT",
    stage: "graduate", format: "course", level: "advanced",
    completeness: "complete", sort: "title",
  });
});

test("only a single bounded featured course slug is retained on home", () => {
  assert.equal(normalizeReturnPath("/?featured=mit-6-006"), "/?featured=mit-6-006");
  assert.equal(normalizeReturnPath("/?featured=mit-6-006&auth=success&next=/account#account"),
    "/?featured=mit-6-006");
  for (const featured of ["https://evil.test", "../account", "a".repeat(129), "bad slug", "<script>"]) {
    assert.equal(normalizeReturnPath(`/?featured=${encodeURIComponent(featured)}`), "/");
  }
  assert.equal(normalizeReturnPath("/?featured=mit-6-006&featured=yale-psych"), "/");
});

test("login retains multi-level academic collections without broadening their results", () => {
  for (const [stage, collection] of [["undergraduate", "next-level"], ["graduate", "primary"]]) {
    const href = getAcademicCollectionHref(stage, collection);
    const normalized = normalizeReturnPath(href);
    const parse = (value) => readCatalogQueryState(Object.fromEntries(new URL(value, "https://openbound.test").searchParams));
    assert.deepEqual(parse(normalized), parse(href));
    const courses = getLocalHomeCatalog().courses.filter((course) => course.academicStage === stage);
    assert.deepEqual(courses.filter((course) => courseMatchesCatalogState(course, parse(normalized))),
      courses.filter((course) => courseMatchesCatalogState(course, parse(href))));
  }
  assert.equal(normalizeReturnPath("/undergraduate?level=intermediate,%20advanced,intermediate&format=course,lecture_series"),
    "/undergraduate?format=course%2Clecture_series&level=intermediate%2Cadvanced");
});

test("multi-value scopes reject unknown, empty, unbounded and repeated values", () => {
  for (const query of ["level=advanced,arbitrary", "level=advanced,", "level=advanced&level=mixed", "format=course,arbitrary", "format=course,,lecture_series", "level=advanced,advanced,advanced,advanced,advanced,advanced"]) {
    assert.equal(normalizeReturnPath(`/graduate?${query}`), "/graduate");
  }
  assert.equal(normalizeReturnPath("/graduate?stage=undergraduate,graduate&sort=title,recently-verified"), "/graduate");
});

test("invalid filter values and repeated query values are discarded", () => {
  assert.equal(normalizeReturnPath("/browse?stage=public&sort=random&view=grid&format=podcast&level=expert&completeness=done"), "/browse");
  assert.equal(normalizeReturnPath("/search?q=first&q=second&stage=graduate&stage=undergraduate"), "/search");
  assert.equal(normalizeReturnPath("/new?scope=unknown&stage=graduate"), "/new");
  assert.equal(normalizeReturnPath("/search?q=hello%00world"), "/search");
  const longQuery = "a".repeat(200);
  const normalized = new URL(normalizeReturnPath(`/search?q=${longQuery}`), "https://openbound.test");
  assert.equal(normalized.searchParams.get("q"), "a".repeat(160));
});

test("learning and account return context remains intact", () => {
  for (const path of [
    "/account?section=preferences", "/my-learning?tab=in-progress",
    "/courses/mit-6-006?from=home&context=Home&returnTo=%2F%3Ffeatured%3Dmit-6-006",
    "/learn/mit-6-006/lecture-7?from=new&returnTo=%2Fnew%3Fscope%3Dsessions",
  ]) {
    assert.equal(normalizeReturnPath(path), path);
  }
});

test("external addresses, traversal, encoded separators, and unknown routes fail closed", () => {
  for (const path of [
    "https://evil.test/search", "https://openbound.local/account", "//evil.test/search",
    "/\\evil.test/search", "account", "/auth/callback", "/api/account/delete",
    "/courses/../account", "/subjects/./computer-science", "/learn/a/../../account",
    "/courses/%2e%2e/account", "/courses/%252e%252e", "/subjects/%2f%2fevil.test",
    "/subjects/%5cmit", "/subjects/%00mit", "/courses/%zz", "/search\n",
    "/subjects/computer-science/extra", "/learn/mit-6-006", "/courses/",
  ]) {
    assert.equal(normalizeReturnPath(path), "/", path);
  }
  assert.equal(normalizeReturnPath(null), "/");
  assert.equal(normalizeReturnPath(undefined), "/");
});
