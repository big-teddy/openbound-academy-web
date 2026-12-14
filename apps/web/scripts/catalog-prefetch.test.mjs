import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// These four surfaces render dense sets of dynamic or account-specific destinations.
// The browser check separately measures actual RSC prefetches and follows Enter.
for (const path of [
  "navigation/discovery-top-shell",
  "discovery/catalog-course-card",
  "discovery/catalog-browser",
  "course/course-detail",
]) {
  test(path + ": opening the current catalog does not speculatively load other classrooms", () => {
    const code = readFileSync(new URL("../src/components/" + path + ".tsx", import.meta.url), "utf8");
    const file = ts.createSourceFile(path + ".tsx", code, ts.ScriptTarget.Latest, true);
    let verified = 0;
    function visit(node) {
      if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
          node.tagName.getText(file) === "Link") {
        const prefetch = node.attributes.properties.find(
          attr => ts.isJsxAttribute(attr) && attr.name.getText(file) === "prefetch",
        );
        const location = path + ":" + (file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1);
        assert.equal(prefetch?.initializer?.expression?.kind, ts.SyntaxKind.FalseKeyword, location);
        verified++;
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
    assert.ok(verified > 0);
  });
}
