import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as courseOutline from "../src/data/course-outline.ts";
import { getLocalHomeCatalog } from "../src/data/catalog.ts";
import * as learnerMaterials from "../src/data/learner-materials.ts";
import { summarizeCourseCompletion } from "../src/lib/learning/learning-progress-model.ts";
import { connectYouTubePlayer } from "../src/lib/learning/youtube-player-connection.ts";

const playback = readFileSync(new URL("../src/components/learning/learning-playback.tsx", import.meta.url), "utf8");
const seekSource = playback.slice(playback.indexOf("  const seekToTimestamp ="), playback.indexOf("  const completion = summarizeCourseCompletion"));
const compile = (source) => ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;

/** Execute the production action rather than a second copy of its logic. */
function seekHarness({ compact = true, mode = "notes", playbackKind = "youtube", seekTo = () => "seeked" } = {}) {
  const calls = [], previousRailMode = { current: "outline" }, railRestoreTargetRef = { current: "invoker" };
  const bindings = {
    compactRailModal: compact, railMode: mode, previousRailMode, railRestoreTargetRef,
    activeLesson: { availability: "official-source", playback: { kind: playbackKind } },
    playerRef: { current: {
      seekTo(seconds) { calls.push(["seek", seconds]); return seekTo(seconds); },
      focus() { calls.push(["focus"]); },
    } },
    setRailMode(value) { calls.push(["rail", value]); },
    setNotice(value) { calls.push(["notice", value]); },
    noteScopeKey: "qa-note-scope", formatTimestamp: () => "0:12",
  };
  const seek = vm.runInNewContext(compile(`(function(bindings) {
    const { ${Object.keys(bindings).join(",")} } = bindings;
    ${seekSource}
    return seekToTimestamp;
  })`))(bindings);
  return { seek, calls, previousRailMode, railRestoreTargetRef };
}

for (const mode of ["outline", "notes", "resources"]) {
  test(`compact ${mode} timestamp navigation defers player focus until modal cleanup`, () => {
    const h = seekHarness({ mode }); h.seek(12);
    assert.deepEqual(h.calls.filter(([kind]) => kind !== "notice"), [["seek", 12], ["rail", null]]);
    assert.equal(h.previousRailMode.current, mode);
    assert.equal(h.railRestoreTargetRef.current, "player");
    assert.equal(h.calls.at(-1)[1].message, "0:12 위치로 이동했습니다.");
  });
}

test("dialog Tab order excludes unselected tabs and other programmatic-only focus targets", () => {
  const source = readFileSync(new URL("../src/components/ui/use-accessible-dialog.ts", import.meta.url), "utf8");
  const focusableSource = source.slice(source.indexOf("const FOCUSABLE_SELECTOR"), source.indexOf("export function hasOpenModalDialog"));
  const getFocusable = vm.runInNewContext(compile(`${focusableSource}\ngetFocusableElements;`));
  const element = (id, tabIndex, visible = true, state = "") => ({ id, tabIndex,
    matches: (selector) => { assert.equal(selector, ":disabled"); return state === "disabled"; },
    closest: (selector) => { assert.equal(selector, "[hidden], [inert], [aria-hidden='true']"); return state === "inert-parent" ? {} : null; },
    getClientRects: () => visible ? [{}] : [] });
  const candidates = [element("outline", -1), element("notes", 0), element("resources", -1),
    element("close", 0), element("heading", -1), element("hidden", 0, false),
    element("fieldset-child", 0, true, "disabled"), element("hidden-branch", 0, true, "inert-parent")];
  const actual = getFocusable({ querySelectorAll: () => candidates });
  assert.deepEqual(Array.from(actual, ({ id }) => id), ["notes", "close"],
    "Shift+Tab must wrap from the selected Notes tab, not an unfocusable Outline tab");
});

test("wide timestamp navigation focuses the player while retaining the tools rail", () => {
  const h = seekHarness({ compact: false }); h.seek(12);
  assert.deepEqual(h.calls.filter(([kind]) => kind !== "notice"), [["seek", 12], ["focus"]]);
  assert.equal(h.railRestoreTargetRef.current, "invoker");
});

test("an unsupported timestamp keeps the tool and its keyboard context available", () => {
  const h = seekHarness({ playbackKind: "external", seekTo: () => "unavailable" }); h.seek(12);
  assert.deepEqual(h.calls.filter(([kind]) => kind !== "notice"), [["seek", 12]]);
  assert.equal(h.previousRailMode.current, "outline");
  assert.equal(h.railRestoreTargetRef.current, "invoker");
  assert.match(h.calls.at(-1)[1].message, /사용할 수 없습니다/);
});

test("a cued note directs the learner to Play without claiming the video already moved", () => {
  const h = seekHarness({ seekTo: () => "cued" });
  h.seek(12);
  assert.deepEqual(h.calls.filter(([kind]) => kind !== "notice"), [["seek", 12], ["rail", null]]);
  assert.equal(h.railRestoreTargetRef.current, "player");
  assert.match(h.calls.at(-1)[1].message, /시작 위치를 0:12로 지정했습니다.*재생 버튼/);
  assert.doesNotMatch(h.calls.at(-1)[1].message, /이동했습니다/);
});

test("a saved note time can be retried when the same YouTube player becomes ready", async (t) => {
  const requestedSeeks = [];
  let reportCreated;
  const created = new Promise((resolve) => { reportCreated = resolve; });
  const player = connectYouTubePlayer({
    videoId: "qa-note-video",
    loadApi: async () => undefined,
    createPlayer(events) {
      reportCreated(events);
      return {
        getCurrentTime: () => 0,
        getPlayerState: () => 2,
        cueVideoById() { assert.fail("a paused player should seek in place"); },
        seekTo(seconds) { requestedSeeks.push(seconds); },
        playVideo() { assert.fail("note review must not request autoplay"); },
        destroy() {},
      };
    },
    getResumePosition: () => 0, onConnectionChange() {}, onMediaError() { assert.fail("unexpected media failure"); },
  });
  t.after(() => player.dispose());
  const events = await created;
  const h = seekHarness({ seekTo: (seconds) => player.seekFromNote(seconds) });

  h.seek(12);
  assert.equal(h.calls.at(-1)[1].message, "지금은 시점을 옮길 수 없습니다. 영상이 준비되면 시간을 다시 선택해 주세요.");
  assert.deepEqual(h.calls.filter(([kind]) => kind !== "notice"), [["seek", 12]]);
  assert.deepEqual(requestedSeeks, []);

  events.onReady();
  assert.deepEqual(requestedSeeks, [], "readiness alone does not apply the old intent");
  h.seek(12);
  assert.deepEqual(requestedSeeks, [12]);
  assert.equal(h.calls.at(-1)[1].message, "0:12 위치로 이동했습니다.");
  assert.equal(h.railRestoreTargetRef.current, "player");
});

const railSource = readFileSync(new URL("../src/components/learning/learning-rail.tsx", import.meta.url), "utf8");
function railHarness(activeMode, { course = {}, activeLesson = { id: "qa-lesson" }, ...outlineProps } = {}) {
  let dialogOptions;
  const output = { exports: {} };
  const jsx = (type, props) => ({ type, props });
  vm.runInNewContext(compile(railSource), {
    module: output, exports: output.exports, URL,
    require(name) {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "react") return {
        forwardRef: (render) => render, useRef: (initial) => ({ current: initial }),
        useEffect() {}, useLayoutEffect() {}, useImperativeHandle() {},
        useCallback: (callback) => callback, useState: (value) => [value, () => {}],
      };
      if (name === "@phosphor-icons/react") return new Proxy({}, { get: () => () => null });
      if (name === "@/components/ui/use-accessible-dialog") return { useAccessibleDialog(options) {
        dialogOptions = options; return { dialogRef: { current: null } };
      } };
      if (name === "@/components/ui/navigation-selection-indicator") return { NavigationSelectionIndicator: () => null };
      if (name === "@/components/learning/learning-rail-scroll") return { getLearningOutlineScrollTop: () => 0 };
      if (name === "@/data/learner-materials") return learnerMaterials;
      if (name === "@/data/course-outline") return courseOutline;
      if (name === "@/lib/learning/local-note-schema") return { MAX_LEARNING_NOTE_LENGTH: 10000 };
      throw new Error(`Unexpected test import: ${name}`);
    },
  });
  const tree = output.exports.LearningRail({ activeMode, modal: true, activeLesson,
    course, notes: [], noteDraft: "", noteEditDraft: null, noteState: "idle", ...outlineProps }, null);
  const tabs = [];
  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (node.props?.role === "tab") tabs.push(node);
    for (const child of [node.props?.children].flat(Infinity)) walk(child);
  }
  walk(tree);
  return { tree, tabs, dialogOptions };
}

for (const mode of ["outline", "notes", "resources"]) {
  test(`modal ${mode} uses the selected tab as its explicit initial focus target`, () => {
    const h = railHarness(mode), nodes = new Map();
    for (const tab of h.tabs) {
      const node = { id: tab.props.id };
      nodes.set(tab.props.id, node); tab.props.ref(node);
    }
    assert.equal(h.dialogOptions.open, true);
    assert.equal(h.dialogOptions.initialFocusRef.current, nodes.get(`learning-rail-tab-${mode}`));
    const selected = h.tabs.find((tab) => tab.props["aria-selected"]);
    assert.equal(selected.props.tabIndex, 0);
    selected.props.ref(null);
    assert.equal(h.dialogOptions.initialFocusRef.current, null, "an unmounted tab must not remain a stale focus target");
  });
}

const catalog = getLocalHomeCatalog();
const stanford = catalog.courses.find((course) => course.id === "stanford-gsb-leadership-divisive-times-2026");
const mit = catalog.spotlights.find((course) => course.id === "mit-8-01sc");
const children = (node) => [node?.props?.children].flat(Infinity);
const elements = (node) => !node || typeof node !== "object" ? [] : [node, ...children(node).flatMap(elements)];
function text(node, visibleOnly = false) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  if (visibleOnly && (node.props?.["aria-hidden"] === "true" || /(?:^|\s)(?:visually-hidden|sr-only)(?:$|\s)/.test(node.props?.className ?? ""))) return "";
  return children(node).map((child) => text(child, visibleOnly)).join("");
}

test("optional material stays findable without changing the class progress denominator", () => {
  const [intro, activeLesson, last] = mit.syllabus;
  const course = { ...mit, syllabus: [{ ...intro, optional: true }, activeLesson, last] };
  const completedLessonIds = new Set([intro.id, activeLesson.id]);
  const completion = summarizeCourseCompletion(course, completedLessonIds);
  const { tree } = railHarness("outline", {
    course, activeLesson, completedLessonIds, completedCount: completion.completedCount,
    requiredCount: completion.requiredCount, progressPercent: completion.progressPercent,
    onSelectLesson: () => {},
  });
  const component = elements(tree).find(node => node.type?.name === "CourseOutline");
  const outline = component.type(component.props);
  const rows = elements(outline).filter(node => node.type === "button");
  assert.equal(rows.length, 3);
  assert.match(text(outline), /필수 회차 1\/2 완료 · 선택 1편 제외/);
  assert.match(text(rows[0]), /선택 영상/);
  assert.doesNotMatch(text(rows[1]), /선택 영상/);
});

test("the outline retains an unavailable required lecture in order without allowing selection", () => {
  const [activeLesson, second, nextPlayable] = mit.syllabus;
  const unavailable = { ...second, availability: "temporarily-unavailable" };
  const course = { ...mit, syllabus: mit.syllabus.map((lesson) => lesson.id === unavailable.id ? unavailable : lesson) };
  const completedLessonIds = new Set([activeLesson.id]);
  const completion = summarizeCourseCompletion(course, completedLessonIds);
  assert.equal(completion.requiredCount, summarizeCourseCompletion(mit, completedLessonIds).requiredCount);
  const selections = [];
  const { tree } = railHarness("outline", {
    course, activeLesson, completedLessonIds,
    completedCount: completion.completedCount, requiredCount: completion.requiredCount,
    progressPercent: completion.progressPercent,
    onSelectLesson: (id) => selections.push(id),
  });
  const component = elements(tree).find((node) => node.type?.name === "CourseOutline");
  assert.ok(component);
  const outline = component.type(component.props);
  const rows = elements(outline).filter((node) => node.type === "button");
  const titles = rows.map((row) => elements(row).find((node) => node.type === "strong")).map((title) => text(title));
  assert.deepEqual(titles, course.syllabus.map((lesson) => lesson.title));
  assert.ok(text(outline, true).includes(`필수 회차 ${completion.completedCount}/${completion.requiredCount} 완료`));
  assert.match(text(rows[1], true), /현재 재생 불가/);
  assert.equal(rows[1].props.disabled, true);
  rows[1].props.onClick?.();
  assert.deepEqual(selections, []);
  assert.notEqual(rows[2].props.disabled, true);
  rows[2].props.onClick();
  assert.deepEqual(selections, [nextPlayable.id]);
});

// Expand the actual rail's resource panel and its presentational children;
// no browser, network or fake duplicate resource policy is used.
function resourcePanel(course, activeLesson) {
  const { tree } = railHarness("resources", { course, activeLesson });
  const component = elements(tree).find((node) => node.type?.name === "LectureResources");
  assert.ok(component);
  function expand(node) {
    if (!node || typeof node !== "object") return node;
    if (typeof node.type === "function") return expand(node.type(node.props));
    return { ...node, props: { ...node.props, children: children(node).map(expand) } };
  }
  return expand(component);
}

const anchors = (panel) => elements(panel).filter((node) => node.type === "a");
function assertExternalResourceLink(panel, url) {
  const [link] = anchors(panel).filter((node) => node.props.href === url);
  assert.ok(link, `missing exact destination ${url}`);
  assert.match(text(link, true), new RegExp(new URL(url).host.replaceAll(".", "\\.")), "actual destination host is visible");
  const descriptions = (link.props["aria-describedby"] ?? "").split(/\s+/).filter(Boolean);
  const description = elements(panel).filter((node) => descriptions.includes(node.props?.id)).map((node) => text(node)).join(" ");
  assert.match(`${link.props["aria-label"] ?? text(link)} ${description}`, /새 탭/, "assistive text identifies the new tab");
  assert.equal(link.props.target, "_blank");
  const rel = new Set(link.props.rel?.split(/\s+/));
  assert.ok(rel.has("noreferrer"), "noreferrer also prevents window.opener access");
  assert.equal(rel.has("opener"), false);
  assert.equal(link.props.download, undefined);
  assert.equal(link.props.onClick, undefined, "resource links do not run a learner-record mutation");
  return link;
}

function assertGroupOrder(panel) {
  const headings = elements(panel).filter((node) => node.type === "h3").map((node) => text(node));
  assert.ok(headings.indexOf("현재 회차") >= 0);
  assert.ok(headings.indexOf("과정 자료") > headings.indexOf("현재 회차"));
}

function assertInactiveResource(panel, title, status) {
  const row = elements(panel).find((node) => node.props?.className?.split(/\s+/).includes("resource-link") &&
    elements(node).some((child) => child.type === "strong" && text(child) === title));
  assert.ok(row, `resource row remains visible: ${title}`);
  assert.ok(text(row, true).includes(status), `visible status for ${title}: ${status}`);
  assert.notEqual(row.type, "a", "an inactive row itself must not act like an available link");
}

test("Stanford resource rail identifies and opens the exact current session, even on the same date", () => {
  const [first, second, sameDayFirst, sameDaySecond] = stanford.syllabus;
  assert.notEqual(first.playback.sourceUrl, second.playback.sourceUrl);
  assert.equal(sameDayFirst.sourceLabel, sameDaySecond.sourceLabel);
  assert.notEqual(sameDayFirst.playback.sourceUrl, sameDaySecond.playback.sourceUrl);
  for (const [activeLesson, other] of [[first, second], [second, first], [sameDayFirst, sameDaySecond], [sameDaySecond, sameDayFirst]]) {
    const panel = resourcePanel(stanford, activeLesson);
    const sessionLink = assertExternalResourceLink(panel, activeLesson.playback.sourceUrl);
    if (activeLesson.sourceLabel === other.sourceLabel) {
      const title = elements(sessionLink).find((node) => node.type === "strong");
      assert.equal(text(title, true), activeLesson.title, "a date alone cannot identify this lecture");
      assert.ok(text(panel, true).includes(activeLesson.sourceLabel));
    }
    assertGroupOrder(panel);
    assert.equal(anchors(panel).some((node) => node.props.href === other.playback.sourceUrl), false);
    for (const resource of stanford.resources) assertExternalResourceLink(panel, resource.officialUrl);
    assert.doesNotMatch(text(panel), /공식 과정 페이지에서 확인/, "no recovery link is needed for healthy rows");
  }
});

test("MIT resource rail keeps exact official course materials with host and new-tab context", () => {
  const [lesson] = mit.syllabus;
  const panel = resourcePanel(mit, lesson);
  const sessionLink = assertExternalResourceLink(panel, lesson.playback.sourceUrl);
  assertGroupOrder(panel);
  for (const resource of mit.resources) {
    const link = assertExternalResourceLink(panel, resource.officialUrl);
    assert.match(text(link), new RegExp(resource.title));
    assert.ok(anchors(panel).indexOf(sessionLink) < anchors(panel).indexOf(link));
  }
  assert.doesNotMatch(text(panel), /공식 과정 페이지에서 확인/);
});

test("resource rail excludes standalone syllabi from course and lecture materials", () => {
  const [lesson] = mit.syllabus;
  const [base] = mit.resources;
  const courseSyllabus = { ...base, id: "course-syllabus", resourceType: "syllabus",
    title: "공식 강의계획서", officialUrl: "https://fixture.invalid/course-syllabus" };
  const lectureSyllabus = { ...base, id: "lecture-syllabus", scope: "lecture",
    title: "Course Syllabus (PDF)", officialUrl: "https://fixture.invalid/lecture-syllabus" };
  const panel = resourcePanel({ ...mit, resources: [base, courseSyllabus], materials: ["강의계획서", "과제"] },
    { ...lesson, resources: [lectureSyllabus] });
  assertExternalResourceLink(panel, base.officialUrl);
  assertExternalResourceLink(panel, lesson.playback.sourceUrl);
  assert.match(text(panel), /과제/);
  assert.doesNotMatch(text(panel), /강의계획서|Course Syllabus/);
  assert.ok(anchors(panel).every((link) => ![courseSyllabus.officialUrl, lectureSyllabus.officialUrl].includes(link.props.href)));
  assertExternalResourceLink(resourcePanel({ ...mit, resources: [courseSyllabus], materials: [] }, lesson), mit.sourceUrl);
  const unavailableParent = resourcePanel({ ...mit, materials: [], resources: [
    { ...courseSyllabus, officialUrl: mit.sourceUrl, availability: "unavailable" },
  ] }, lesson);
  assert.ok(anchors(unavailableParent).every((link) => link.props.href !== mit.sourceUrl));
});

const unsafeAddresses = [
  "not-a-url", "http://fixture.invalid/resource", "https://fixture-user:fixture-only@fixture.invalid/resource",
  "/relative-resource", "//fixture.invalid/relative-resource", "javascript:void(0)",
];

test("unavailable and invalid resource rows remain labeled but only a safe parent link recovers them", () => {
  const [baseResource] = mit.resources;
  const [lesson] = mit.syllabus;
  const unavailable = { ...baseResource, id: "unavailable-fixture", title: "Unavailable fixture", availability: "unavailable" };
  const invalid = unsafeAddresses.map((officialUrl, index) => ({
    ...baseResource, id: `invalid-${index}`, title: `Invalid fixture ${index}`, officialUrl,
  }));
  const modified = { ...mit, resources: [unavailable, ...invalid] };
  const panel = resourcePanel(modified, { ...lesson, availability: "temporarily-unavailable" });
  assertInactiveResource(panel, unavailable.title, "현재 이용할 수 없음");
  for (const resource of invalid) {
    assertInactiveResource(panel, resource.title, "링크를 확인할 수 없음");
    assert.equal(anchors(panel).some((node) => node.props.href === resource.officialUrl), false);
  }
  assert.doesNotMatch(text(panel), /fixture-user|fixture-only/, "rejected credentials are never displayed");
  assert.equal(anchors(panel).some((node) => [lesson.playback.sourceUrl, unavailable.officialUrl].includes(node.props.href)), false);
  const recovery = anchors(panel).filter((node) => /공식 과정 페이지에서 확인/.test(text(node)));
  assert.ok(recovery.length > 0);
  assert.ok(recovery.every((node) => node.props.href === mit.sourceUrl));
  assertExternalResourceLink(panel, mit.sourceUrl);
});

test("invalid or missing parent addresses cannot create a replacement link", () => {
  const [lesson] = mit.syllabus;
  for (const sourceUrl of ["", ...unsafeAddresses]) {
    const panel = resourcePanel({ ...mit, sourceUrl, resources: [] }, {
      ...lesson, availability: "temporarily-unavailable",
      playback: { ...lesson.playback, sourceUrl: "not-a-url" },
    });
    assert.match(text(panel), /현재 이용할 수 없음|링크를 확인할 수 없음/);
    assert.equal(anchors(panel).length, 0, sourceUrl || "missing parent");
    assert.doesNotMatch(text(panel), /공식 과정 페이지에서 확인/);
  }
});

test("course recovery reuses a listed parent link and never reopens the same unavailable destination", () => {
  const [lesson] = mit.syllabus;
  const parentResource = { ...mit.resources[0], id: "existing-parent", officialUrl: mit.sourceUrl };
  const unavailableLesson = { ...lesson, availability: "temporarily-unavailable" };
  const withParent = resourcePanel({ ...mit, resources: [parentResource] }, unavailableLesson);
  assertExternalResourceLink(withParent, mit.sourceUrl);
  assert.equal(anchors(withParent).filter((node) => node.props.href === mit.sourceUrl).length, 1);

  const sameUnavailable = resourcePanel({ ...mit, resources: [] }, {
    ...unavailableLesson, playback: { ...lesson.playback, sourceUrl: mit.sourceUrl },
  });
  assert.equal(anchors(sameUnavailable).length, 0);
  assert.match(text(sameUnavailable), /현재 이용할 수 없음/);
  assert.equal(elements(sameUnavailable).filter((node) => node.props?.className === "resource-link is-unavailable").length, 1);

  const contradictoryParent = resourcePanel({ ...mit, resources: [parentResource] }, {
    ...unavailableLesson, playback: { ...lesson.playback, sourceUrl: mit.sourceUrl },
  });
  assert.equal(anchors(contradictoryParent).length, 0, "a listed duplicate must not reopen a known unavailable parent");
  assert.match(text(contradictoryParent), new RegExp(`${parentResource.title}.*현재 이용할 수 없음`, "s"));

  const listedAsCurrent = resourcePanel({ ...mit, resources: [{ ...parentResource, officialUrl: "/relative-resource" }] }, {
    ...lesson, playback: { ...lesson.playback, sourceUrl: mit.sourceUrl },
  });
  assert.equal(anchors(listedAsCurrent).filter((node) => node.props.href === mit.sourceUrl).length, 1);
});
