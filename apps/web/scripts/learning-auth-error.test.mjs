import assert from "node:assert/strict";
import test from "node:test";
import { isLearningAuthError } from "../src/lib/auth/learning-auth-error.ts";

test("known authentication failures are actionable without parsing human-facing error text", () => {
  for (const error of [{ status: 401 }, { code: "PGRST301" }, { code: "PGRST303" },
    { code: "refresh_token_not_found", status: 400 }, { name: "AuthSessionMissingError" }]) {
    assert.equal(isLearningAuthError(error), true);
  }
});
test("network, server, rate-limit and RLS errors never masquerade as terminal session expiry", () => {
  for (const error of [null, new TypeError("Failed to fetch"), new Error("JWT expired"), { status: 403, code: "42501" },
    { status: 503, code: "refresh_token_not_found" }, { status: 429 }, { status: 0 }, { code: "23505" }, { code: "40001" }]) {
    assert.equal(isLearningAuthError(error), false);
  }
});
