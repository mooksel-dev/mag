import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBacklog, plainText } from "./topic-files.ts";
import { ago, dayLabel, took } from "./time.ts";

test("the backlog: open items under their headings, without the file's title and the ticked ones", () => {
  const text = "# Backlog\n\nBrought over.\n\n## Waiting on you\n- Retry policy (due 2026-12-24)\n\n## Later\n- [x] Done\n- [ ] Partial refunds\n  - a detail\n";
  assert.deepEqual(parseBacklog(text), [
    { group: "Waiting on you", text: "Retry policy (due 2026-12-24)" },
    { group: "Later", text: "Partial refunds" },
  ]);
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
