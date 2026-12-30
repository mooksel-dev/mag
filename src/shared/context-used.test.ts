import assert from "node:assert/strict";
import { test } from "node:test";
import { contextUsed } from "./context-used.ts";

test("a chat's room ends where it is summed up, else where the model's window does", () => {
  const contextSize = 1_000_000;
  assert.deepEqual(contextUsed({ tokens: 350_000, compactsAt: 367_000, contextSize }), { share: 95, end: 367_000, compacts: true });
  assert.deepEqual(contextUsed({ tokens: 350_000, compactsAt: 0, contextSize }), { share: 35, end: contextSize, compacts: false });
  // The harness lets a chat that was resumed past that place go on.
  assert.deepEqual(contextUsed({ tokens: 500_000, compactsAt: 367_000, contextSize }), { share: 50, end: contextSize, compacts: false });
  assert.equal(contextUsed({ tokens: 350_000, contextSize: 0 }), null);
});
