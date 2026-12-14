import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as courseOutline from "../src/data/course-outline.ts";
import { PHASE_PRODUCTION_BUILD } from "next/constants.js";
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server.js";
import configureNext from "../next.config.ts";

const rules = await configureNext(PHASE_PRODUCTION_BUILD).headers();
const headers = rules.find((rule) => rule.source === "/:path*").headers;
const csp = headers.find((header) => header.key === "Content-Security-Policy").value;
const directives = new Map(csp.split(";").map((directive) => {
  const [name, ...sources] = directive.trim().split(/\s+/);
  return [name, sources];
}));

test("top-level Chromium documents omit only the retired Topics directive", async () => {
  const nextConfig = configureNext(PHASE_PRODUCTION_BUILD);
  const modern = '"Not/A)Brand";v="8", "Chromium";v="159", "Google Chrome";v="159"';
  for (const [brand, destination, legacy] of [
    [modern, "document", false],
    ['"Chromium";v="160"', "document", false],
    ['"Chromium";v="201", "Other";v="1"', "document", false],
    ['"Chromium";v="144"', "document", true],
    ['"Chromium";v="158"', "document", true],
    ['"Other Chromium";v="159"', "document", true],
    ['"Chromium";v="159a"', "document", true],
    [undefined, "document", true],
    [modern, "script", true],
    [modern, undefined, true],
  ]) {
    const response = await unstable_getResponseFromNextConfig({
      nextConfig,
      url: "https://openbound.example/learn/mit-8-01sc/week-2",
      headers: {
        ...(brand ? { "sec-ch-ua": brand } : {}),
        ...(destination ? { "sec-fetch-dest": destination } : {}),
      },
    });
    const policy = response.headers.get("permissions-policy");
    const denied = ["camera=()", "microphone=()", "geolocation=()", "payment=()", "usb=()"];
    if (legacy) denied.push("browsing-topics=()");
    assert.deepEqual(policy.split(/,\s*/).sort(), denied.sort(), String(brand));
    assert.equal(response.headers.get("content-security-policy"), csp);
    assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
  }
});

test("the shipped CSP permits both stages of the YouTube IFrame API loader", () => {
  const scripts = directives.get("script-src");
  assert.ok(scripts.includes("https://www.youtube.com/iframe_api"));
  assert.ok(scripts.includes("https://www.youtube.com/s/player/"));
  assert.ok(scripts.includes("https://s.ytimg.com/yts/jsbin/"));
  assert.ok(!scripts.includes("*"));
  assert.ok(!scripts.includes("https:"));
  assert.ok(!scripts.includes("https://www.youtube.com"));
});

test("privacy-enhanced embeds remain permitted without allowing arbitrary frames", () => {
  assert.ok(directives.get("frame-src").includes("https://www.youtube-nocookie.com"));
  assert.ok(!directives.get("frame-src").includes("*"));
  assert.deepEqual(directives.get("frame-ancestors"), ["'none'"]);
  assert.deepEqual(directives.get("object-src"), ["'none'"]);
});

test("only the reviewed official native video paths are added to media-src", () => {
  const officialMedia = [
    "https://media.podcasts.ox.ac.uk/philfac/2018_millican_genphil/",
    "https://archive.org/download/MIT8.01F16/",
    "https://dn710307.ca.archive.org/0/items/MIT8.01F16/",
  ];
  assert.deepEqual(directives.get("media-src"), ["'self'", "blob:", ...officialMedia]);
  const mediaHosts = new Set(officialMedia.map((source) => new URL(source).hostname));
  for (const [directive, sources] of directives) {
    if (directive === "media-src") continue;
    for (const source of sources) {
      if (source.startsWith("https://")) assert.ok(!mediaHosts.has(new URL(source).hostname), directive);
    }
  }
});

test("YouTube's embedded player can receive an origin referrer", () => {
  assert.equal(headers.find((header) => header.key === "Referrer-Policy").value,
    "strict-origin-when-cross-origin");
});

test("native video pause and seek checkpoints use the actual media element time", () => {
  const jsx = (type, props) => ({ type, props });
  const source = readFileSync(new URL("../src/components/learning/embedded-lecture-player.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require(name) {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    if (name === "react") return {
      forwardRef: callback => callback, useCallback: callback => callback, useEffect() {}, useImperativeHandle() {},
      useRef: current => ({ current }), useState: initial => [initial, () => {}],
    };
    if (name === "@phosphor-icons/react") return new Proxy({}, { get: (_, key) => String(key) });
    if (name === "@/data/course-localization") return { getCourseTitle: course => course.title };
    if (name === "@/data/course-outline") return courseOutline;
    if (name === "@/lib/auth/learning-resume") return { LEARNING_SESSION_RESUMED_EVENT: "openbound:learning-session-resumed" };
    if (name === "@/lib/learning/youtube-player-connection") return {};
    throw new Error(name);
  } });
  const checkpoints = [];
  const tree = exports.EmbeddedLecturePlayer({
    course: { title: "Course", source: "Official", thumbnail: { url: "/original-poster.jpg" } },
    lesson: { title: "Lesson", playback: { kind: "video", mediaUrl: "https://example.edu/lecture.mp4" } },
    initialPositionSeconds: 0, onPositionCheckpoint: seconds => checkpoints.push(seconds),
  }, null);
  const find = tree => {
    if (Array.isArray(tree)) return tree.flatMap(find);
    if (!tree || typeof tree !== "object") return [];
    return [...(tree.type === "video" ? [tree] : []), ...find(tree.props?.children)];
  };
  const [video] = find(tree);
  // Use the video element as the single resource owner. With a nested
  // <source>, a provider load failure could target the child instead.
  assert.equal(video.props.src, "https://example.edu/lecture.mp4");
  assert.equal(typeof video.props.onError, "function");
  assert.equal(video.props.autoPlay, undefined);
  assert.equal(video.props.preload, "metadata");
  video.props.onPause({ currentTarget: { currentTime: 14.2, readyState: 2 } });
  video.props.onSeeked({ currentTarget: { currentTime: 28.9, readyState: 2 } });
  video.props.onPause({ currentTarget: { currentTime: 0, readyState: 0 } });
  video.props.onSeeked({ currentTarget: { currentTime: 0, readyState: 0 } });
  assert.deepEqual(checkpoints, [14.2, 28.9]);
  assert.equal(video.props.poster, "/original-poster.jpg");
  assert.equal(video.props.controls, true);
});

test("player focus reveals a new lecture without autoplaying, and pending completion actions are unavailable", () => {
  const jsx = (type, props) => ({ type, props });
  const source = readFileSync(new URL("../src/components/learning/embedded-lecture-player.tsx", import.meta.url), "utf8");
  const operations = [], ref = {}, exports = {};
  let cursor = 0;
  const shell = { focus: options => operations.push(["focus", options.preventScroll]), scrollIntoView: options => operations.push(["reveal", options.block, options.behavior]) };
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, { exports, require(name) {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    if (name === "react") return {
      forwardRef: callback => callback, useCallback: callback => callback, useEffect() {}, useImperativeHandle: (ref, callback) => { ref.current = callback(); },
      useRef: current => ({ current: cursor++ === 0 ? shell : current }), useState: initial => [initial, () => {}],
    };
    if (name === "@phosphor-icons/react") return new Proxy({}, { get: (_, key) => String(key) });
    if (name === "@/data/course-localization") return { getCourseTitle: course => course.title };
    if (name === "@/data/course-outline") return courseOutline;
    if (name === "@/lib/auth/learning-resume") return { LEARNING_SESSION_RESUMED_EVENT: "openbound:learning-session-resumed" };
    if (name === "@/lib/learning/youtube-player-connection") return {};
    throw new Error(name);
  } });
  const tree = exports.EmbeddedLecturePlayer({
    course: { title: "Course", thumbnail: { url: "/original.jpg" } },
    lesson: { title: "Lesson", playback: { kind: "video", mediaUrl: "https://example.edu/video.mp4" } },
    completed: true, completionPending: true, nextLabel: "Next", initialPositionSeconds: 0,
  }, ref);
  ref.current.focus({ reveal: true }); ref.current.focus();
  assert.deepEqual(operations, [["reveal", "start", "instant"], ["focus", true], ["focus", true]]);
  const find = tree => !tree || typeof tree !== "object" ? [] : Array.isArray(tree) ? tree.flatMap(find)
    : [...(tree.type === "button" ? [tree] : []), ...find(tree.props?.children)];
  const buttons = find(tree);
  const completion = buttons.find(button => button.props["aria-pressed"] === true);
  assert.equal(completion.props.disabled, true);
  assert.equal(completion.props["aria-busy"], true);
  assert.equal(buttons.find(button => button.props.className === "next-lecture-action").props.disabled, true);
});
