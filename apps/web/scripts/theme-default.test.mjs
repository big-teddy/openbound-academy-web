import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_OPENBOUND_THEME, normalizeOpenboundTheme } from "../src/lib/theme.ts";

test("first visits use graphite without replacing a saved appearance", () => {
  assert.equal(DEFAULT_OPENBOUND_THEME, "dark");
  for (const value of [undefined, null, "", "invalid"]) {
    assert.equal(normalizeOpenboundTheme(value) ?? DEFAULT_OPENBOUND_THEME, "dark");
  }
  assert.equal(normalizeOpenboundTheme("light") ?? DEFAULT_OPENBOUND_THEME, "light");
  assert.equal(normalizeOpenboundTheme("dark") ?? DEFAULT_OPENBOUND_THEME, "dark");
  assert.equal(normalizeOpenboundTheme("aurora"), "light");
  assert.equal(normalizeOpenboundTheme("iris"), "dark");
});
