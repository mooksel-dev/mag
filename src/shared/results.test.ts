import { test } from "node:test";
import assert from "node:assert/strict";
import { resultsOf, type Results } from "./results.ts";
import type { Schedule, Session } from "./types.ts";

const NOW = new Date("2026-12-26T18:00:00");
const at = (day: number, hour: number): string => new Date(2026, 11, day, hour).toISOString();

const session = (id: string, topic: string, said: string, patch: Partial<Session> = {}): Session => ({
  id,
  topic,
  name: id,
  createdAt: said,
  lastActiveAt: said,
  status: "closed",
  lastMessage: `${id} is done`,
  ...patch,
});
const schedule = (id: string, topic: string): Schedule => ({ id, topic, title: id }) as Schedule;

const words = (r: Results) => ({ now: r.now.map(s => s.id), days: r.days.map(d => [d.day, ...d.rows.map(s => s.id)].join(" ")), rest: r.rest });

test("What the work came to stands by the day it was said, with the topics under it and what was closed", () => {
  const sessions = [
    session("old", "shop", at(20, 9), { hidden: true }),
    session("pay", "shop/checkout", at(26, 9)),
    session("page", "shop", at(26, 12), { unread: true }),
    session("mail", "shop", at(25, 12)),
    session("talk", "talk", at(26, 13)),
  ];
  assert.deepEqual(words(resultsOf("shop", sessions, [], 9, NOW)), { now: [], days: ["Today page pay", "Yesterday mail", "20 Dec old"], rest: 0 });
  assert.deepEqual(words(resultsOf("", sessions, [], 2, NOW)), { now: [], days: ["Today talk page"], rest: 3 });
});

test("A session that was only closed or opened since keeps the day of its answer", () => {
  const sessions = [session("pay", "shop", at(26, 12), { saidAt: at(24, 9) }), session("mail", "shop", at(25, 12))];
  assert.deepEqual(words(resultsOf("shop", sessions, [], 9, NOW)).days, ["Yesterday mail", "24 Dec pay"]);
});

test("One at work has come to nothing yet, and one that waits for the person is told of elsewhere", () => {
  const need = { id: "n", kind: "ask", text: "Which?", options: [], at: at(26, 9) } as const;
  const sessions = [
    session("first", "shop", at(26, 8), { status: "working" }),
    session("second", "shop", at(26, 9), { status: "working" }),
    session("asks", "shop", at(26, 9), { needs: [need] }),
    session("broke", "shop", at(26, 9), { failed: true }),
  ];
  assert.deepEqual(words(resultsOf("shop", sessions, [], 9, NOW)), { now: ["second", "first"], days: [], rest: 0 });
});

test("A schedule gives its latest run to the pages above, and none to its own, which has the schedule", () => {
  const daily = schedule("support/schedules/inbox.md", "support");
  const sessions = [24, 25, 26].map(day => session(`run${day}`, "support", at(day, 8), { schedule: daily.id }));
  assert.deepEqual(words(resultsOf("", sessions, [daily], 9, NOW)).days, ["Today run26"]);
  assert.deepEqual(words(resultsOf("support", sessions, [daily], 9, NOW)).days, []);
});
