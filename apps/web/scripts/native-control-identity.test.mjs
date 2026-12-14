import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const controls = new Set(["input", "select", "textarea"]);

// Chromium audits fields even when a disclosure is closed or no form owns
// the field. Check conditional screens too, without signing into an account.
// This source contract complements, but does not replace, rendered label tests.
test("native fields declare an id or name independently of their accessible label", () => {
  const missing = [];
  for (const file of readdirSync(src, { recursive: true }).filter(path => path.endsWith(".tsx")).sort()) {
    const tree = ts.createSourceFile(file, readFileSync(join(src, file), "utf8"), ts.ScriptTarget.Latest);
    function inspect(node) {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
          ts.isIdentifier(node.tagName) && controls.has(node.tagName.text)) {
        const identified = node.attributes.properties.some(attr =>
          ts.isJsxAttribute(attr) && ts.isIdentifier(attr.name) &&
          (attr.name.text === "name" || attr.name.text === "id") &&
          attr.initializer && (!ts.isStringLiteral(attr.initializer) || attr.initializer.text.trim()));
        if (!identified) {
          const { line } = tree.getLineAndCharacterOfPosition(node.getStart(tree));
          missing.push(`${file}:${line + 1} <${node.tagName.text}>`);
        }
      }
      ts.forEachChild(node, inspect);
    }
    inspect(tree);
  }
  assert.deepEqual(missing, []);
});
