import assert from "node:assert/strict";
import test from "node:test";
import {
  hasRecentAuthentication,
  isSameOriginAccountRequest,
  noStoreJson,
  readIdempotencyKey,
} from "../src/lib/account/account-action-security.ts";

test("same-origin account mutations fail closed without an exact Origin", () => {
  const url = "https://openbound.example/api/account/delete";
  assert.equal(isSameOriginAccountRequest(new Request(url)), false);
  assert.equal(
    isSameOriginAccountRequest(
      new Request(url, { headers: { Origin: "https://evil.example" } }),
    ),
    false,
  );
  assert.equal(
    isSameOriginAccountRequest(
      new Request(url, { headers: { Origin: "https://openbound.example" } }),
    ),
    true,
  );
});

test("account mutations accept only UUID idempotency keys", () => {
  const url = "https://openbound.example/api/account/export";
  assert.equal(readIdempotencyKey(new Request(url)), null);
  assert.equal(
    readIdempotencyKey(
      new Request(url, { headers: { "Idempotency-Key": "not-a-uuid" } }),
    ),
    null,
  );
  assert.equal(
    readIdempotencyKey(
      new Request(url, {
        headers: {
          "Idempotency-Key": "018f47a2-6d62-7bb5-9b36-7fcacaa301bf",
        },
      }),
    ),
    "018f47a2-6d62-7bb5-9b36-7fcacaa301bf",
  );
});

test("recent authentication uses a strict fifteen-minute window", () => {
  const now = Date.parse("2026-09-02T00:15:00.000Z");
  assert.equal(hasRecentAuthentication("2026-09-02T00:00:00.000Z", now), true);
  assert.equal(hasRecentAuthentication("2026-09-01T23:59:59.999Z", now), false);
  assert.equal(hasRecentAuthentication("2026-09-02T00:15:00.001Z", now), false);
  assert.equal(hasRecentAuthentication(null, now), false);
});

test("account API JSON responses are private and non-sniffable", async () => {
  const response = noStoreJson({ ok: false }, 403);
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("cache-control"), "no-store, private");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await response.json(), { ok: false });
});
