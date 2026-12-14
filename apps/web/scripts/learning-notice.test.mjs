import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const source = readFileSync(new URL(
  "../src/components/learning/learning-notice.tsx", import.meta.url,
), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
  },
}).outputText;

// Run the actual production exports with real React elements and server
// rendering. Only decorative icon artwork is replaced; the selected icon and
// its production aria-hidden prop remain observable. No browser behavior,
// live-region announcement, CSS appearance or timer scheduling is certified.
const iconMocks = Object.fromEntries(["Check", "Info", "WarningCircle", "X"].map(
  (name) => [name, function IconArtworkMock(props) {
    return React.createElement("svg", {
      "data-learning-notice-icon": name,
      "aria-hidden": props["aria-hidden"],
    });
  }],
));
const componentModule = { exports: {} };
const context = vm.createContext({
  module: componentModule,
  exports: componentModule.exports,
  require(name) {
    if (name === "react") return React;
    if (name === "react/jsx-runtime") return jsxRuntime;
    if (name === "@phosphor-icons/react") return iconMocks;
    throw new Error(`Unexpected learning-notice import: ${name}`);
  },
});
vm.runInContext(compiled, context, { filename: "learning-notice.tsx" });
const {
  LearningNoticeToast,
  getLearningNoticeTimeout,
  isLearningNoticeVisible,
} = componentModule.exports;

function findElement(tree, predicate) {
  if (!React.isValidElement(tree)) return null;
  if (predicate(tree)) return tree;
  for (const child of React.Children.toArray(tree.props.children)) {
    const found = findElement(child, predicate);
    if (found) return found;
  }
  return null;
}

function textContent(node) {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!React.isValidElement(node)) return "";
  return React.Children.toArray(node.props.children).map(textContent).join("");
}

for (const [tone, timeout] of [
  ["success", 2800], ["info", 2800], ["error", null],
]) {
  test(`${tone} notice timeout follows the production policy`, () => {
    const notice = Object.freeze({ tone, message: "QA notice" });
    assert.equal(getLearningNoticeTimeout(notice), timeout);
  });
}

test("no notice creates no dismissal timeout or visible feedback", () => {
  assert.equal(getLearningNoticeTimeout(null), null);
  assert.equal(isLearningNoticeVisible(null, "viewer:course:lesson"), false);
});

test("unscoped feedback stays visible across current lesson scopes", () => {
  const notice = Object.freeze({ tone: "info", message: "QA general feedback" });
  assert.equal(isLearningNoticeVisible(notice, "viewer-a:course-a:lesson-a"), true);
  assert.equal(isLearningNoticeVisible(notice, "viewer-b:course-b:lesson-b"), true);
});

test("scoped feedback is visible only for its exact viewer/course/lesson key", () => {
  const scopeKey = JSON.stringify(["viewer-a", "course-a", "lesson-a"]);
  const notice = Object.freeze({ tone: "success", message: "QA note saved", scopeKey });
  assert.equal(isLearningNoticeVisible(notice, scopeKey), true);
  for (const changedScope of [
    ["viewer-b", "course-a", "lesson-a"],
    ["viewer-a", "course-b", "lesson-a"],
    ["viewer-a", "course-a", "lesson-b"],
  ]) {
    assert.equal(isLearningNoticeVisible(notice, JSON.stringify(changedScope)), false);
  }
  assert.deepEqual(notice, { tone: "success", message: "QA note saved", scopeKey });
});

test("an explicit empty scope key is not treated as unscoped feedback", () => {
  const notice = { tone: "error", message: "QA scoped failure", scopeKey: "" };
  assert.equal(isLearningNoticeVisible(notice, ""), true);
  assert.equal(isLearningNoticeVisible(notice, "different-scope"), false);
});

for (const [tone, role, iconName] of [
  ["success", "status", "Check"],
  ["info", "status", "Info"],
  ["error", "alert", "WarningCircle"],
]) {
  test(`${tone} feedback renders its own semantic role and decorative icon`, () => {
    const message = `QA ${tone} feedback`;
    const tree = LearningNoticeToast({ notice: { tone, message }, onDismiss() {} });
    const toast = findElement(tree, (element) =>
      String(element.props.className ?? "").split(/\s+/).includes("learning-toast")
    );
    assert.ok(toast, "actual component renders the learning feedback surface");
    assert.ok(String(toast.props.className).split(/\s+/).includes("toast"));
    assert.equal(toast.props.role, role);
    assert.equal(String(toast.props["aria-atomic"]), "true");
    assert.equal(toast.props["data-tone"], tone);

    const icon = findElement(tree, (element) => element.type === iconMocks[iconName]);
    assert.ok(icon, `production selected ${iconName}`);
    assert.equal(String(icon.props["aria-hidden"]), "true");
    if (tone !== "success") {
      assert.equal(findElement(tree, (element) => element.type === iconMocks.Check), null);
    }

    const rendered = renderToStaticMarkup(tree);
    assert.ok(rendered.includes(`role="${role}"`));
    assert.ok(rendered.includes(`data-tone="${tone}"`));
    assert.ok(rendered.includes("aria-atomic=\"true\""));
    assert.ok(rendered.includes(`data-learning-notice-icon="${iconName}"`));
    assert.ok(rendered.includes(message));

    const dismiss = findElement(tree, (element) => element.type === "button");
    if (tone === "error") {
      assert.ok(dismiss);
      assert.equal(dismiss.props.type, "button");
      assert.equal(dismiss.props["aria-label"] ?? textContent(dismiss), "알림 닫기");
    } else {
      assert.equal(dismiss, null, "only persistent error notices expose a close control");
    }
  });
}

test("the actual error close control invokes the supplied dismissal callback", () => {
  let calls = 0;
  const tree = LearningNoticeToast({
    notice: { tone: "error", message: "QA write failed; draft remains on screen" },
    onDismiss() { calls += 1; },
  });
  const button = findElement(tree, (element) => element.type === "button");
  assert.ok(button);
  assert.equal(calls, 0);
  button.props.onClick();
  assert.equal(calls, 1);
});

test("feedback messages render as text rather than executable markup", () => {
  const tree = LearningNoticeToast({
    notice: { tone: "info", message: "QA <script>fixture</script> & text" },
    onDismiss() {},
  });
  const rendered = renderToStaticMarkup(tree);
  assert.ok(rendered.includes("QA &lt;script&gt;fixture&lt;/script&gt; &amp; text"));
  assert.ok(!rendered.includes("<script>fixture</script>"));
});
