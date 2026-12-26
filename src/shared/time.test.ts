import assert from "node:assert/strict";
import { test } from "node:test";
import { took } from "./time.ts";

test("a duration never says 60 seconds", () => {
  assert.deepEqual([400, 11_000, 59_900, 119_900, 185_000].map(took), ["0.4s", "11s", "59s", "1m 59s", "3m 5s"]);
});
