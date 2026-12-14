import assert from "node:assert/strict";
import * as searchIndexing from "../src/lib/search-indexing.ts";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import * as icons from "@phosphor-icons/react/dist/ssr";
import ts from "typescript";

const { parse } = createRequire(import.meta.url)("next/dist/compiled/node-html-parser");
const source = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
  fileName: path, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const account = source("../src/components/account/account-experience.tsx");
const shell = source("../src/components/navigation/discovery-top-shell.tsx");
const discovery = source("../src/components/discovery/discovery-shell.tsx");
const privacy = source("../src/app/privacy/page.tsx");
const Link = ({ href, children, ...props }) => {
  delete props.scroll; // next/link accepts this option; a native anchor does not.
  delete props.prefetch;
  return React.createElement("a", { ...props, href }, children);
};
function render(viewer, section = "overview") {
  const empty = () => null;
  const modules = {
    react: React, "react/jsx-runtime": jsx, "next/link": { __esModule: true, default: Link },
    "next/navigation": { useSearchParams: () => new URLSearchParams({ section }), useRouter: () => ({}), usePathname: () => "/account" },
    "@phosphor-icons/react": icons,
    "@/components/navigation/use-global-search-shortcut": { useGlobalSearchShortcut() {} },
    "@/components/ui/use-accessible-dialog": { useAccessibleDialog: () => ({}) },
    "@/components/account/preference-runtime": {}, "@/components/theme/theme-runtime": { useThemePreference: () => ({theme:"dark"}) },
    "@/components/account/account-data-controls": { AccountDataControls: empty },
    "@/components/auth/auth-sheet": { AuthSheet: empty },
    "@/components/discovery/global-course-search": { GlobalCourseSearch: empty },
    "@/components/discovery/catalog-connection-notice": { CatalogConnectionNotice: empty },
    "@/lib/supabase/client": { createClient: () => { throw new Error("no external identity is needed for rendering"); } },
    "@/lib/learning/local-learner-data": {}, "@/lib/site": { getPublicOperatorConfig: () => ({contactEmail:null}) },
    "@/lib/search-indexing": searchIndexing,
    "@/components/trust/trust-layout": { TrustLayout: ({children}) => React.createElement("main", null, children) },
  };
  function load(compiled) {
    const exports = {};
    vm.runInNewContext(compiled, { exports, URLSearchParams, require(id) { assert.ok(id in modules, id); return modules[id]; } });
    return exports;
  }
  modules["@/components/navigation/discovery-top-shell"] = load(shell);
  const markup = (component, props) => parse(renderToStaticMarkup(React.createElement(component, props)));
  const props = { viewer, catalog: { courses: [], subjects: [], universities: [], source: "local-fixture" } };
  if (section === "public-trust") {
    modules["@/components/discovery/discovery-shell"] = load(discovery);
    modules["./document-outline"] = { DocumentOutline: ({ children }) => children };
    modules["@/data/catalog-server"] = { getPublishedCatalog: async () => props.catalog };
    modules["@/lib/supabase/server"] = { getViewer: async () => viewer };
    const { TrustLayout } = load(source("../src/components/trust/trust-layout.tsx"));
    return TrustLayout({ current: "about", title: "About", children: "Public statement" })
      .then(element => parse(renderToStaticMarkup(element)));
  }
  if (section === "privacy") return markup(load(privacy).default, {});
  if (section === "discovery") return markup(load(discovery).DiscoveryShell, { ...props, active: "trust" });
  return markup(load(account).AccountExperience, props);
}
const guest = configured => ({ configured, user: null, preferences: null });
const learner = {
  configured: true,
  user: { id: "synthetic", email: "student@example.invalid", displayName: null },
  preferences: null,
};

test("guests can read public information with no catalog, while discovery stays gated", async () => {
  for (const configured of [true, false]) {
    const viewer = guest(configured);
    const info = await render(viewer, "public-trust");
    assert.match(info.querySelector("main article").textContent, /Public statement/);
    assert.equal(info.querySelectorAll("nav.trust-navigation a").length, 6);
    assert.ok(render(viewer, "discovery").querySelector("main.route-error-main"));
  }
});

test("unconfigured account links directly to device learning without offering a sign-in action", () => {
  const page = render(guest(false));
  const accountLink = page.querySelector(".top-shell-profile");
  assert.equal(page.querySelector("main a.account-access-action").getAttribute("href"), "/my-learning?tab=in-progress");
  assert.equal(page.querySelector("main .account-auth-primary button"), null);
  assert.equal(accountLink.getAttribute("href"), "/account");
  assert.equal(accountLink.getAttribute("aria-label"), "계정");
  assert.equal(accountLink.getAttribute("aria-current"), "page");
  assert.match(page.querySelector("main").textContent, /다른 기기로 동기화되지 않습니다/);
});

test("configured signed-out visitors retain the login action; a signed-in learner is not assigned an inferred provider", () => {
  const page = render(guest(true));
  assert.equal(page.querySelector(".account-auth-primary button").textContent.trim(), "로그인");
  assert.equal(page.querySelector(".top-shell-profile").getAttribute("aria-label"), "로그인");
  const details = render(learner).querySelector(".account-definition-list");
  assert.match(details.textContent, /student@example\.invalid/);
  assert.match(details.textContent, /현재 브라우저/);
  assert.doesNotMatch(details.textContent, /로그인 방식|이메일 일회용 링크|Google|OTP/);
});

test("account data links to the public explanation of thumbnails, pre-play media requests and playback", () => {
  const link = render(learner, "data").querySelector('a[href="/privacy#external-media"]');
  assert.ok(link);
  assert.match(link.parentNode.textContent, /재생 전에도/);
  const explanation = render(null, "privacy").querySelector("#external-media");
  assert.ok(explanation?.querySelector("#external-media-heading"));
  const stages = explanation.querySelectorAll("li").map(item => item.textContent);
  assert.equal(stages.length, 3);
  assert.match(stages[0], /썸네일.*이미지 서버/);
  assert.match(stages[1], /재생 버튼을 누르기 전.*YouTube 플레이어.*영상 길이/);
  assert.match(stages[2], /재생 활동/);
  assert.match(explanation.textContent, /IP 주소/);
});

test("the shared discovery navigation sends guests to the account page only when login is unavailable", () => {
  const device = render(guest(false), "discovery").querySelector(".top-shell-profile");
  assert.equal(device.getAttribute("href"), "/account");
  assert.equal(device.getAttribute("aria-label"), "계정");
  const configured = render(guest(true), "discovery").querySelector(".top-shell-profile");
  assert.equal(configured.tagName, "BUTTON");
  assert.equal(configured.getAttribute("aria-label"), "로그인");
});
