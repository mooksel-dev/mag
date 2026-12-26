import { test } from "node:test";
import assert from "node:assert/strict";
import { draftOf, dueNow, lastTime, nextTime, nextTimes, parseWhen, textOf, whenLabel, whenProblem } from "./when.ts";

// Local time throughout, as the schedules have it. 22 December 2026 is a Tuesday.
const at = (day: number, hour: number, minute = 0, month = 12): Date => new Date(2026, month - 1, day, hour, minute);
const time = (d: Date | null): string => (d ? `${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}` : "never");

test("next and last: weekdays at nine, over a weekend", () => {
  const when = parseWhen("0 9 * * 1-5");
  assert.equal(time(nextTime(when, at(22, 8, 59))), "12-22 9:00");
  assert.equal(time(nextTime(when, at(22, 9))), "12-23 9:00");
  assert.equal(time(nextTime(when, at(25, 9))), "12-28 9:00");
  assert.equal(time(lastTime(when, at(22, 9))), "12-22 9:00");
  assert.equal(time(lastTime(when, at(27, 12))), "12-25 9:00");
});

test("lists, steps, names, and a day of month beside a day of week", () => {
  assert.deepEqual(nextTimes(parseWhen("*/30 8-9 * * *"), at(22, 8, 10), 3).map(time), ["12-22 8:30", "12-22 9:00", "12-22 9:30"]);
  assert.equal(time(nextTime(parseWhen("15 7 * jan mon"), at(22, 0))), "1-4 7:15");
  assert.equal(time(nextTime(parseWhen("0 9 * * 7"), at(22, 0))), "12-27 9:00");
  // Either is enough when both are given.
  assert.deepEqual(nextTimes(parseWhen("0 9 24 * 6"), at(22, 0), 2).map(time), ["12-24 9:00", "12-26 9:00"]);
  assert.equal(nextTime(parseWhen("0 0 31 2 *"), at(22, 0)), null);
});

test("one moment, and by hand", () => {
  const once = parseWhen("2026-12-24 09:00");
  assert.equal(time(nextTime(once, at(22, 0))), "12-24 9:00");
  assert.equal(nextTime(once, at(24, 9)), null);
  assert.equal(time(lastTime(once, at(26, 0))), "12-24 9:00");
  assert.equal(nextTime(parseWhen(" "), at(22, 0)), null);
});

test("what is wrong is said", () => {
  assert.equal(whenProblem("0 9 * * 1-5"), "");
  assert.match(whenProblem("0 9 * *"), /five fields/);
  assert.match(whenProblem("0 25 * * *"), /"25" is no hour/);
  assert.match(whenProblem("0 9 * * 5-1"), /backwards/);
  assert.match(whenProblem("*/0 * * * *"), /is no minute/);
  assert.match(whenProblem("2026-02-30 09:00"), /There is no 2026-02-30/);
  assert.match(whenProblem("tomorrow"), /five fields/);
});

test("due: on time, once for however many were missed, and not right before the next", () => {
  const daily = parseWhen("0 9 * * *");
  assert.equal(dueNow(daily, at(22, 9), at(22, 23)), null);
  assert.deepEqual(dueNow(daily, at(21, 9), at(22, 9, 0)), { at: at(22, 9), run: true });
  // Closed for four days: the last one only.
  assert.deepEqual(dueNow(daily, at(18, 9), at(22, 14)), { at: at(22, 9), run: true });
  assert.deepEqual(dueNow(daily, at(18, 9), at(22, 8, 30)), { at: at(21, 9), run: false });
  assert.deepEqual(dueNow(parseWhen("0 * * * *"), at(22, 7), at(22, 9, 20)), { at: at(22, 9), run: false });
  assert.deepEqual(dueNow(parseWhen("2026-12-21 09:00"), at(20, 9), at(22, 14)), { at: at(21, 9), run: true });
});

test("words and the form: each reads back as the same line", () => {
  const same = (text: string, label: string, kind: string) => {
    assert.equal(whenLabel(text), label);
    assert.equal(draftOf(text).kind, kind);
    assert.equal(textOf(draftOf(text)), text);
  };
  same("0 9 * * 1-5", "Weekdays at 09:00", "days");
  same("30 18 * * *", "Every day at 18:30", "days");
  same("0 9 * * 1", "Mon at 09:00", "days");
  same("0 10 * * 0,6", "Weekends at 10:00", "days");
  same("5 8 * * 0,1,3", "Mon, Wed, Sun at 08:05", "days");
  same("15 */2 * * *", "Every 2 hours at :15", "hours");
  same("0 * * * *", "Every hour at :00", "hours");
  same("2026-12-24 09:00", "24 Dec at 09:00", "once");
  same("", "By hand", "hand");
  same("0 9 1 * *", "0 9 1 * *", "cron");
  same("*/15 * * * *", "Every 15 minutes", "cron");
  same("* * * * *", "Every minute", "cron");
  same("*/15 9 * * *", "*/15 9 * * *", "cron");
  same("0 9-17 * * 1-5", "0 9-17 * * 1-5", "cron");
});

test("a form not filled in yet is no schedule by hand", () => {
  assert.notEqual(whenProblem(textOf({ kind: "days", days: [], time: "09:00" })), "");
  assert.notEqual(whenProblem(textOf({ kind: "days", days: [1], time: "" })), "");
  assert.notEqual(whenProblem(textOf({ kind: "once", at: "" })), "");
  assert.notEqual(whenProblem(textOf({ kind: "cron", text: " " })), "");
});
