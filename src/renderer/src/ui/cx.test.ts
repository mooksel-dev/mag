import assert from "node:assert/strict";
import { test } from "node:test";
import { cx } from "./cx.ts";

test("cx joins the names that are set", () => {
  assert.equal(cx("a", false, null, undefined, "", "b"), "a b");
});
