import assert from "node:assert/strict";
import { test } from "node:test";
import { atAbout, took, untilAbout } from "./time.ts";

test("a duration never says 60 seconds", () => {
  assert.deepEqual([400, 11_000, 59_900, 119_900, 185_000].map(took), ["0.4s", "11s", "59s", "1m 59s", "3m 5s"]);
});

test("a moment that is an estimate reads as a sentence on any day", () => {
  const now = new Date(2026, 11, 31, 17, 18);
  const at = (...day: readonly [number, number, number]) => new Date(...day, 8).toISOString();
  const days = [at(2026, 11, 31), at(2027, 0, 1), at(2027, 0, 3), at(2026, 11, 30)];
  assert.deepEqual(days.map(day => atAbout(day, now)), ["at about 08:00", "tomorrow at about 08:00", "on 3 Jan 2027 at about 08:00", "yesterday at about 08:00"]);
  assert.deepEqual(days.map(day => untilAbout(day, now)), ["until about 08:00", "until tomorrow, about 08:00", "until 3 Jan 2027, about 08:00", "until yesterday, about 08:00"]);
});
