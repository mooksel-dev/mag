import { test } from "node:test";
import assert from "node:assert/strict";
import { isGoing, mayGive, nextLabel, noteLabel, runName, runTitle, timesLabel } from "./schedule.ts";
import type { Schedule, Session } from "./types.ts";

const NOW = new Date(2026, 11, 22, 10);
const SCHEDULE: Schedule = {
  id: "pay/schedules/digest.md",
  topic: "pay",
  title: "Digest",
  when: "0 9 * * *",
  recipe: "Go",
  file: "",
  on: true,
  held: false,
  problem: "",
  next: new Date(2026, 11, 23, 9).toISOString(),
  note: "",
};

test("a run is called as its schedule, unless the person named it", () => {
  const at = new Date(2026, 11, 22, 9);
  const run = { name: runName("Digest", at), createdAt: at.toISOString(), lastMessage: "Nothing new" } as Session;
  assert.equal(run.name, "Digest, 22 Dec 09:00");
  assert.equal(runTitle(SCHEDULE, run), "Digest");
  assert.equal(runTitle(SCHEDULE, { ...run, name: "The big one" }), "The big one");
});

test("how a schedule stands, for its row", () => {
  assert.equal(nextLabel(SCHEDULE, NOW), "Tomorrow 09:00");
  assert.equal(nextLabel({ ...SCHEDULE, on: false }, NOW), "off");
  assert.equal(nextLabel({ ...SCHEDULE, on: false, held: true }, NOW), "changed");
  assert.equal(nextLabel({ ...SCHEDULE, problem: "x" }, NOW), "broken");
  assert.equal(nextLabel({ ...SCHEDULE, when: "", next: "" }, NOW), "by hand");
  assert.equal(noteLabel(`${new Date(2026, 11, 21, 9).toISOString()} skipped: the run before it was still going`, NOW), "Yesterday 09:00 skipped: the run before it was still going");
});

test("the next times of a schedule; one that is off says that it has to be turned on for them", () => {
  const times = [23, 24].map(day => new Date(2026, 11, day, 9));
  assert.equal(timesLabel(times, true, NOW), "Tomorrow 09:00, then 24 Dec 09:00");
  assert.equal(timesLabel(times, false, NOW), "Once it is turned on: tomorrow 09:00, then 24 Dec 09:00");
});

test("no session gives more rights than it has", () => {
  assert.equal(mayGive("auto", undefined), false);
  assert.equal(mayGive("bypassPermissions", undefined), true);
  assert.equal(mayGive("default", "plan"), true);
  assert.equal(mayGive("default", "acceptEdits"), false);
  assert.equal(mayGive("auto", "auto"), true);
  assert.equal(mayGive("auto", "bypassPermissions"), false);
  assert.equal(mayGive("", "default"), true);
  assert.equal(mayGive(undefined, "auto"), false);
});

test("a run whose agent still works is going, also when its answer was not read: the next run leaves it alone", () => {
  const run: Session = { id: "r", topic: "", name: "r", createdAt: "", lastActiveAt: "", status: "your-turn", lastMessage: "Started.", unread: true };
  assert.equal(isGoing({ ...run, background: [{ id: "a", type: "subagent", label: "the digest" }] }), true);
  assert.equal(isGoing(run), false);
});
