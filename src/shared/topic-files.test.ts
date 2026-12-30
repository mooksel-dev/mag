import { test } from "node:test";
import assert from "node:assert/strict";
import { onlyYouIn, plainText } from "./topic-files.ts";
import { ago, dayLabel, took } from "./time.ts";

test("of the backlog the page has only what waits on the person and is not ticked", () => {
  const text = "# Backlog\n\nBrought over.\n\n## Waiting on you\n- Sign the **lease** (due 2026-12-24)\n- [x] Call the bank\n- [ ] Pick a courier\n  - a detail\n\n## Later\n- [ ] Partial refunds\n";
  assert.deepEqual(onlyYouIn(text), ["Sign the lease (due 2026-12-24)", "Pick a courier"]);
  assert.deepEqual(onlyYouIn("## Чекає на тебе\n- [ ] Підписати договір\n"), ["Підписати договір"]);
  assert.deepEqual(onlyYouIn("- [ ] Partial refunds\n"), []);
});

test("an item goes into a message as words", () => {
  assert.equal(plainText("**Fix** `ls` in [the doc](x.md)"), "Fix ls in the doc");
});

test("times", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  assert.deepEqual(["2026-12-22T11:59:40Z", "2026-12-22T11:20:00Z", "2026-12-20T11:00:00Z", "2026-12-01T00:00:00Z"].map(t => ago(t, now)), ["now", "40m", "2d", "3w"]);
  assert.equal(dayLabel("2026-12-21T12:00:00", new Date("2026-12-22T00:10:00")), "Yesterday");
  assert.deepEqual([400, 11_000, 185_000].map(took), ["0.4s", "11s", "3m 5s"]);
});
