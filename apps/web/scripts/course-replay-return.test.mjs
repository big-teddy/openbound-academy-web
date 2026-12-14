import assert from "node:assert/strict";
import test from "node:test";
import { courseDetailReturnHref, forgetCourseDetailReturn, jumpToLibraryCourseOutline, rememberCourseDetailReturn, restoreCourseDetailReturn } from "../src/lib/course-control-return.ts";
import { isSameTabCourseNavigation } from "../src/data/course-entry-context.ts";

const rememberCourseReplay = link => rememberCourseDetailReturn("replay", link);
const restoreCourseReplay = link => restoreCourseDetailReturn("replay", link);

function fixture(t) {
  const priorWindow = globalThis.window, priorDocument = globalThis.document;
  t.after(() => { globalThis.window = priorWindow; globalThis.document = priorDocument; });
  const frames = new Map(), calls = [];
  const body = {}, main = {};
  let serial = 0;
  globalThis.document = { body, activeElement: body };
  const history = { state: { router: "preserved" }, replaceState(state, _title, url) {
    this.state = state;
    if (url !== undefined) window.location = new URL(url, window.location.href);
  } };
  globalThis.window = { history, performance:{timeOrigin:1000}, location: new URL("http://localhost/courses/example?from=learning"),
    requestAnimationFrame: fn => { frames.set(++serial,fn); return serial; }, cancelAnimationFrame: id => frames.delete(id) };
  const link = { isConnected: true, href: "http://localhost/learn/example/week-3", closest: () => main,
    focus: () => calls.push("focus"), scrollIntoView: () => calls.push("reveal") };
  const frame = () => { const batch = [...frames.values()]; frames.clear(); batch.forEach(fn => fn()); };
  return { link, history, calls, frame, settle: () => { frame(); frame(); } };
}

test("a replay return targets only its own detail entry and lesson and preserves router state", t => {
  const { link, history, calls, settle } = fixture(t);
  restoreCourseReplay(link); settle();
  assert.deepEqual(calls, [], "fresh detail must not autofocus");
  rememberCourseReplay(link);
  const bookmarked = history.state;
  restoreCourseReplay({ ...link, href: link.href + "-different" }); settle();
  window.location.hash = "syllabus";
  restoreCourseReplay(link); settle();
  assert.deepEqual(calls, [], "a changed lesson or outline is not the original replay");
  window.location.hash = "";
  const leave = restoreCourseReplay(link); settle(); restoreCourseReplay(link); settle();
  assert.deepEqual(calls, ["focus","reveal"]);
  assert.equal(history.state, bookmarked, "restoring focus does not rewrite this Back/Forward entry");
  assert.equal(history.state.router, "preserved");
  leave();
  restoreCourseReplay({ ...link, href: link.href + "?from=another-entry" }); settle();
  assert.equal(calls.length, 2, "the same lesson with a different return context is not the marked control");
  restoreCourseReplay(link); settle(); restoreCourseReplay(link); settle();
  assert.deepEqual(calls, ["focus","reveal","focus","reveal"], "one focus restoration per mount even if the router reuses the DOM node");
});

test("the primary entry follows its lesson through a label change, not a row, replay or new target", t => {
  const { link, history, calls, frame, settle } = fixture(t);
  rememberCourseDetailReturn("entry", link);
  const saved = history.state;
  const row = { ...link };
  restoreCourseDetailReturn("outline", row);
  restoreCourseReplay(link);
  restoreCourseDetailReturn("entry", { ...link, href: link.href + "-other" });
  settle();
  assert.deepEqual(calls, [], "only the original entry can regain focus");

  const returning = { ...link, textContent: "2주차 소개 · 0:43부터" };
  const cancel = restoreCourseDetailReturn("entry", returning);
  frame();
  returning.href += "?changed=1";
  settle();
  assert.deepEqual(calls, [], "the destination changed between layout frames");
  cancel();

  returning.href = link.href;
  const leave = restoreCourseDetailReturn("entry", returning);
  settle();
  assert.deepEqual(calls, ["focus", "reveal"]);
  assert.equal(history.state, saved);
  leave();

  rememberCourseDetailReturn("outline", row);
  restoreCourseDetailReturn("entry", returning);
  settle();
  assert.equal(calls.length, 2, "a more recent outline selection replaces the entry");
  restoreCourseDetailReturn("outline", row);
  settle();
  assert.deepEqual(calls, ["focus", "reveal", "focus", "reveal"]);
});

test("delayed replay restoration never takes focus after unmount or a user's next keyboard action", t => {
  const { link, history, calls, frame, settle } = fixture(t);
  rememberCourseReplay(link);
  const cancel = restoreCourseReplay(link);
  frame(); cancel(); settle();
  assert.deepEqual(calls, []);
  restoreCourseReplay(link);
  frame(); document.activeElement = { name:"search field" }; frame();
  assert.deepEqual(calls, []);
  restoreCourseReplay(link); settle();
  assert.deepEqual(calls, [], "a declined arrival cannot steal focus later");
  assert.equal(history.state.router, "preserved");
  history.replaceState = () => { throw new Error("history disabled"); };
  assert.doesNotThrow(() => rememberCourseReplay(link));
});

test("a new document or an explicit outline choice cannot reuse the old replay focus", t => {
  const { link, history, calls, settle } = fixture(t);
  rememberCourseReplay(link);
  globalThis.window = { ...window, performance:{timeOrigin:2000} }; // Reload, same history entry.
  restoreCourseReplay(link); settle();
  assert.deepEqual(calls, []);
  rememberCourseReplay(link);
  const row = { ...link, focus: () => calls.push("row") };
  restoreCourseReplay(link); // Even a queued replay must yield to a newer explicit choice.
  rememberCourseDetailReturn("outline", row); restoreCourseReplay(link); settle();
  assert.deepEqual(calls, [], "even the same lesson can now belong to the outline row");
  const leave = restoreCourseDetailReturn("outline", row); settle();
  assert.deepEqual(calls, ["row","reveal"]);
  leave(); restoreCourseDetailReturn("outline", row); settle();
  assert.deepEqual(calls, ["row","reveal","row","reveal"], "a second traversal restores the same row");
  rememberCourseReplay(link);
  assert.equal(courseDetailReturnHref("outline"), null, "replay also supersedes the row");
  forgetCourseDetailReturn();
  assert.deepEqual(history.state, { router:"preserved" });
});

test("returning from a related course focuses only its exact recommendation without replacing the original detail entry", t => {
  const { link, calls, history, settle } = fixture(t);
  const recommendation = { ...link, href: "http://localhost/courses/recommended?from=learning" };
  rememberCourseReplay(link);
  rememberCourseDetailReturn("related", recommendation);
  const listingOrigin = history.state;
  assert.equal(courseDetailReturnHref("replay"), null);
  assert.equal(courseDetailReturnHref("related"), recommendation.href);
  restoreCourseDetailReturn("related", { ...recommendation, href: recommendation.href + "&outline=4" });
  settle();
  assert.deepEqual(calls, [], "same course in a different context is not the clicked recommendation");
  restoreCourseDetailReturn("related", recommendation);
  settle();
  assert.deepEqual(calls, ["focus", "reveal"]);
  assert.equal(history.state, listingOrigin);
  assert.equal(history.state.router, "preserved");
});

test("changing rows replaces the previous target; filtered-out, changed-context and disconnected rows cannot take focus", t => {
  const {link, calls, settle} = fixture(t);
  window.location.search = "?outline=4&from=learning";
  const next = { ...link, href: link.href + "-different" };
  rememberCourseDetailReturn("outline", link);
  restoreCourseDetailReturn("outline", link);
  rememberCourseDetailReturn("outline", next); settle();
  window.location.search = "?outline=3&from=learning";
  restoreCourseDetailReturn("outline", next); settle();
  window.location.search = "?outline=4&from=learning";
  restoreCourseDetailReturn("outline", { ...next, isConnected:false }); settle();
  assert.deepEqual(calls, []);
  restoreCourseDetailReturn("outline", next); settle();
  assert.deepEqual(calls, ["focus","reveal"]);
});

test("the library outline jump replaces only the fragment and preserves router state; blocked history leaves the native link alone", t => {
  const { link, history, calls } = fixture(t);
  const start = window.location.href;
  const section = {focus:options => calls.push(["focus",options.preventScroll]), scrollIntoView:options => calls.push(["reveal",options.block])};
  document.getElementById = id => id === "syllabus" ? section : null;
  rememberCourseReplay(link);
  assert.equal(jumpToLibraryCourseOutline(), true);
  assert.equal(window.location.href, start + "#syllabus");
  assert.deepEqual(history.state, { router:"preserved" });
  assert.deepEqual(calls, [["focus",true],["reveal","start"]]);
  history.replaceState = () => { throw new Error("blocked"); };
  calls.length = 0;
  assert.equal(jumpToLibraryCourseOutline(), false);
  document.getElementById = () => null;
  assert.equal(jumpToLibraryCourseOutline(), false);
  assert.deepEqual(calls, []);
});

test("delegated activation uses the actual link, not its enclosing detail page", () => {
  const event = { currentTarget:{}, button:0 };
  assert.equal(isSameTabCourseNavigation(event, {target:"_self"}), true);
  assert.equal(isSameTabCourseNavigation(event, {target:"_blank"}), false);
  assert.equal(isSameTabCourseNavigation(event, {hasAttribute: name => name === "download"}), false);
  assert.equal(isSameTabCourseNavigation({...event,metaKey:true}, {}), false);
});
