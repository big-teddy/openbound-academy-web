import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../src/components/discovery/catalog-connection-notice.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const nodes = tree => !tree || typeof tree !== "object" ? [] : [tree, ...[tree.props?.children].flat(Infinity).flatMap(nodes)];
const text = tree => typeof tree === "string" ? tree : !tree || typeof tree !== "object" ? "" : [tree.props?.children].flat(Infinity).map(text).join("");

function harness(initialSource = "local-fixture", context = "discovery", localPreview = false, emptyHome = false) {
  const states = [], refs = [], effects = [];
  let stateCursor = 0, refCursor = 0, refreshes = 0, pending = false, currentSource = initialSource;
  const body = {}, document = { body, activeElement: body }, navigator = { onLine: true };
  const notice = { focus() { document.activeElement = notice; } };
  const button = { focus() { document.activeElement = button; } };
  let onRemove;
  const tasks = [], location = { href: "http://localhost/search?q=Oxford" };
  const title = { hasAttribute: () => false, focus(options) { document.activeElement = title; title.options = options; } };
  const main = { querySelector(selector) { return selector === "h1" ? title : main.notice; } };
  document.getElementById = id => id === "main-content" ? main : null;
  const output = { exports: {} };
  vm.runInNewContext(compiled, {
    module: output, exports: output.exports, document, navigator,
    window: { location }, queueMicrotask: task => tasks.push(task),
    require(name) {
      if (name === "react/jsx-runtime") return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
      if (name === "next/navigation") return { useRouter: () => ({ refresh() { refreshes += 1; } }) };
      assert.equal(name, "react");
      return {
        useState(initial) { const i = stateCursor++; if (!(i in states)) states[i] = initial; return [states[i], value => { states[i] = value; }]; },
        useRef(initial) { const i = refCursor++; return refs[i] ??= { current: initial }; },
        useEffect(callback) { effects.push(callback); },
        useLayoutEffect(callback) { effects.push(() => { onRemove = callback(); }); },
        useTransition() { return [pending, callback => { pending = true; callback(); }]; },
      };
    },
  });
  const render = () => {
    stateCursor = refCursor = 0; effects.length = 0;
    const tree = output.exports.CatalogConnectionNotice({ source: currentSource, context, localPreview, emptyHome });
    const items = nodes(tree), control = items.find(node => node.type === "button");
    for (const node of items) if (node.props?.ref) node.props.ref.current = node.type === "button" ? button : notice;
    if (!control && document.activeElement === button) document.activeElement = body;
    effects.forEach(effect => effect());
    return tree;
  };
  return {
    render, document, body, notice, button, navigator,
    title, main, location,
    remove() {
      onRemove?.();
      if (document.activeElement === button) document.activeElement = body;
    },
    flush() { tasks.forEach(task => task()); },
    get refreshes() { return refreshes; },
    click() { const control = nodes(render()).find(node => node.type === "button"); button.focus(); control.props.onClick(); return render(); },
    complete(source = currentSource, empty = emptyHome) {
      currentSource = source; emptyHome = empty; pending = false; return render();
    },
  };
}

test("a confirmed but empty Home never sends learners to empty search or claims recovery on refresh alone", () => {
  const h = harness("supabase", "discovery", false, true);
  const initial = h.render();
  assert.equal(text(nodes(initial).find(n => n.type === "h1")), "표시할 강의가 없습니다");
  assert.doesNotMatch(text(initial), /기본 강의|강의 검색|불러왔습니다/);
  h.navigator.onLine = false;
  assert.match(text(h.click()), /인터넷에 연결/);
  assert.equal(h.refreshes, 0);
  h.navigator.onLine = true;
  const pending = h.click();
  assert.match(text(nodes(pending).find(n => n.props?.role === "status")), /확인하고 있습니다/);
  const button = nodes(pending).find(n => n.type === "button");
  assert.equal(button.props["aria-disabled"], true);
  button.props.onClick();
  assert.equal(h.refreshes, 1);
  const again = h.complete();
  assert.match(text(again), /아직 비어/);
  assert.doesNotMatch(text(again), /불러왔습니다/);
  assert.equal(h.document.activeElement, h.button);
  h.click();
  const available = h.complete("supabase", false);
  assert.match(text(available), /목록을 불러왔습니다/);
  assert.equal(h.document.activeElement, h.notice);
});

test("an empty Home recovering to a fixture remains labeled and does not claim that publication recovered", () => {
  const h = harness("supabase", "discovery", false, true);
  h.click();
  const fixture = h.complete("local-fixture", false);
  assert.match(text(fixture), /기본 강의/);
  assert.doesNotMatch(text(fixture), /불러왔습니다/);
  h.click();
  const link = {};
  h.document.activeElement = link;
  h.complete("supabase", false);
  assert.equal(h.document.activeElement, link);
});

test("healthy initial catalog has no recovery notice", () => {
  assert.equal(harness("supabase").render(), null);
  assert.equal(harness("supabase", "discovery", true).render(), null);
});

test("an intentional local review identifies unpublished entries and offers no futile retry", () => {
  const tree = harness("local-fixture", "discovery", true).render();
  assert.match(text(tree), /로컬 검증용 목록/);
  assert.match(text(tree), /게시 목록이 아닙니다/);
  assert.doesNotMatch(text(tree), /기본 강의|확인하지 못|다시 확인/);
  assert.equal(nodes(tree).filter(node => node.type === "button").length, 0);
});

test("fallback identifies the reviewed basic catalog and offers a labelled retry", () => {
  const h = harness(), tree = h.render();
  assert.match(text(tree), /공개 강의 목록을 불러오지 못했습니다.*검토된 기본 강의는 볼 수 있습니다/);
  assert.equal(nodes(tree).find(node => node.type === "p").props.role, "status");
  assert.equal(text(nodes(tree).find(node => node.type === "button")), "강의 목록 다시 확인");
});

test("retry refreshes only the current route and cannot announce success while pending", () => {
  const h = harness(), tree = h.click();
  assert.equal(h.refreshes, 1);
  assert.equal(tree.props["aria-busy"], undefined, "The announcement must stay outside any busy subtree");
  const status = nodes(tree).find(node => node.props?.role === "status");
  assert.match(text(status), /공개 강의 목록을 확인하는 중/); assert.doesNotMatch(text(status), /불러왔습니다/);
  const button = nodes(tree).find(node => node.type === "button");
  assert.equal(text(button), "강의 목록 다시 확인");
  assert.equal(button.props["aria-disabled"], true);
  assert.notEqual(button.props.disabled, true);
  assert.equal(h.document.activeElement, h.button);
  button.props.onClick(); assert.equal(h.refreshes, 1);
});

test("an unchanged fallback after refresh remains a failure, preserving the retry", () => {
  const h = harness(); h.click();
  const tree = h.complete();
  assert.match(text(tree), /공개 강의 목록을 다시 확인하지 못했습니다/); assert.match(text(tree), /기본 강의는 계속 볼 수 있습니다/);
  assert.equal(h.document.activeElement, h.button);
  assert.equal(nodes(tree).find(node => node.type === "button").props["aria-disabled"], undefined);
});

test("known browser offline state keeps existing content and does not navigate", () => {
  const h = harness(); h.navigator.onLine = false;
  assert.match(text(h.click()), /인터넷 연결을 확인/); assert.equal(h.refreshes, 0);
  h.navigator.onLine = true; h.click(); assert.equal(h.refreshes, 1);
});

test("published props, not request completion, confirm restored contents and retain focus", () => {
  const h = harness(); h.click();
  const tree = h.complete("supabase");
  assert.match(text(tree), /공개 강의 목록을 불러왔습니다/); assert.equal(nodes(tree).some(node => node.type === "button"), false);
  assert.equal(h.document.activeElement, h.notice);
  assert.doesNotMatch(text(tree), /동기화|실시간|최신/);
});

test("recovery never steals focus from search or another surviving control", () => {
  const h = harness(); h.click(); const searchInput = {};
  h.document.activeElement = searchInput; h.complete("supabase");
  assert.equal(h.document.activeElement, searchInput);
});

test("learning catalog retry explains partial records separately from account sync", () => {
  const h = harness("local-fixture", "learning");
  const partial = h.render();
  assert.match(text(partial), /일부 학습 기록이 표시되지 않을 수 있습니다/);
  assert.doesNotMatch(text(partial), /기본 강의|동기화/);
  assert.match(partial.props.className, /\bis-learning\b/);
  assert.equal(text(nodes(partial).find(node => node.type === "button")), "강의 목록 다시 확인");
  const pending = h.click();
  assert.equal(pending.props["aria-busy"], undefined);
  assert.equal(nodes(pending).find(node => node.type === "button").props["aria-disabled"], true);
  assert.match(text(nodes(pending).find(node => node.props?.role === "status")), /게시 강의 목록을 확인하는 중/);
  assert.equal(h.refreshes, 1);
  assert.match(text(h.complete()), /일부 학습 기록이 표시되지 않을 수 있습니다/);
  h.click();
  const restored = h.complete("supabase");
  assert.match(text(restored), /게시 강의 목록을 확인했습니다/);
  assert.doesNotMatch(text(restored), /학습 기록을 불러왔|동기화/);
  assert.equal(h.document.activeElement, h.notice);
});

test("an unreadable catalog never claims a withdrawal or offers test courses", () => {
  const h = harness("unavailable", "learning", false, true);
  const tree = h.render();
  assert.match(text(tree), /강의 목록을 불러올 수 없습니다/);
  assert.match(text(tree), /학습 기록/);
  assert.doesNotMatch(text(tree), /기본 강의|표시할 강의가 없습니다|0개|비어/);
  assert.match(text(h.click()), /확인하고 있습니다/);
  assert.match(text(h.complete()), /아직 강의 목록을 불러오지 못했습니다/);
  assert.equal(h.document.activeElement, h.button);
  h.click();
  assert.match(text(h.complete("supabase", true)), /표시할 강의가 없습니다/);
  assert.equal(h.document.activeElement, h.button);
  h.click();
  assert.match(text(h.complete("supabase", false)), /게시 강의 목록을 확인했습니다/);
  assert.equal(h.document.activeElement, h.notice);
});

test("a replacement shell receives focus only on a same-page keyboard retry", () => {
  for (const scenario of ["restored", "followed-link", "moved-before", "moved-after", "still-mounted", "other-notice", "no-retry"]) {
    const h = harness("unavailable", "discovery", false, true);
    const field = {};
    if (scenario === "no-retry") h.render();
    else h.click();
    if (scenario === "moved-before") h.document.activeElement = field;
    if (scenario === "followed-link") h.location.href += "#elsewhere";
    if (scenario === "other-notice") h.main.notice = true;
    if (scenario === "still-mounted") h.button.isConnected = true;
    h.remove();
    if (scenario === "moved-after") h.document.activeElement = field;
    h.flush();
    assert.equal(h.document.activeElement, scenario === "restored" ? h.title : scenario.startsWith("moved-") ? field : h.body, scenario);
    if (scenario === "restored") {
      assert.equal(h.title.tabIndex, -1);
      assert.equal(h.title.options.preventScroll, true);
    }
  }
});

test("home, discovery and course detail use the same recovery component", () => {
  for (const path of ["home/home-experience", "discovery/discovery-shell", "course/course-detail"]) {
    const code = readFileSync(new URL(`../src/components/${path}.tsx`, import.meta.url), "utf8");
    assert.match(code, /<CatalogConnectionNotice source=\{catalog\.source\}/);
    assert.match(code, /localPreview=\{catalog\.localPreview\}/);
    assert.doesNotMatch(code, /최신 출처 검수 반영이 잠시 늦을 수/);
  }
});
