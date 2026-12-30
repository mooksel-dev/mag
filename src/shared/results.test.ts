import { test } from "node:test";
import assert from "node:assert/strict";
import { branchOf, waitsIn, waitsWith, resultsOf, sessionsOf, type Results } from "./results.ts";
import type { Need, Schedule, Session, Topic } from "./types.ts";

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
  const need = { id: "p", kind: "start", text: "Refunds", at: at(26, 9) } as const;
  const sessions = [
    session("first", "shop", at(26, 8), { status: "working" }),
    session("second", "shop", at(26, 9), { status: "working" }),
    session("proposes", "shop", at(26, 9), { needs: [need] }),
    session("broke", "shop", at(26, 9), { failed: true }),
    // It answered, nobody read that, and an agent it sent is still at work.
    session("answered", "shop", at(26, 7), { unread: true, background: [{ id: "a", type: "subagent", label: "the fix" }] }),
  ];
  assert.deepEqual(words(resultsOf("shop", sessions, [], 9, NOW)), { now: ["second", "first", "answered"], days: [], rest: 0 });
});

test("A schedule gives its latest run to the pages above, and none to its own, which has the schedule", () => {
  const daily = schedule("support/schedules/inbox.md", "support");
  const sessions = [24, 25, 26].map(day => session(`run${day}`, "support", at(day, 8), { schedule: daily.id }));
  assert.deepEqual(words(resultsOf("", sessions, [daily], 9, NOW)).days, ["Today run26"]);
  assert.deepEqual(words(resultsOf("support", sessions, [daily], 9, NOW)).days, []);
});

const ask = (text: string, hour: number): Need => ({ id: text, kind: "ask", text, options: [], at: at(26, hour) });
const topic = (path: string, children: readonly Topic[] = []): Topic => ({ path, title: path, summary: "", children });

test("A topic's own sessions are those the person works with, then those they closed; a run stands with its schedule", () => {
  const daily = schedule("shop/schedules/inbox.md", "shop");
  const sessions = [
    session("old", "shop", at(20, 9), { hidden: true }),
    session("page", "shop", at(26, 12)),
    session("mail", "shop", at(26, 14)),
    session("run", "shop", at(26, 15), { schedule: daily.id }),
    session("pay", "shop/checkout", at(26, 16)),
  ];
  const own = sessionsOf("shop", sessions, [daily]);
  assert.deepEqual([own.open.map(s => s.id), own.closed.map(s => s.id)], [["mail", "page"], ["old"]]);
});

test("What a session proposed stands in a line, and a question of before is none of it", () => {
  const start: Need = { id: "p1", kind: "start", text: "Refunds", at: at(26, 9) };
  assert.equal(waitsWith(session("pay", "shop", at(26, 9), { needs: [ask("Which bank?", 9), start] })), "Start a session “Refunds”?");
  assert.equal(waitsWith(session("mail", "shop", at(26, 9), { needs: [ask("Send it?", 10)] })), "");
  assert.equal(waitsWith(session("mail", "shop", at(26, 9), { dialog: true })), "Claude Code asks something in its terminal");
  assert.equal(waitsWith(session("mail", "shop", at(26, 9), { missed: true })), "A message did not reach Claude");
});

test("What a session left going is told once its turn is over, and the sessions it waits for until it works again or is closed", () => {
  const server = { id: "1", type: "shell", label: "dev server" };
  const leads = (patch: Partial<Session>) => waitsIn(session("pay", "shop", at(26, 9), patch)).map(wait => wait.lead);
  assert.deepEqual(leads({ status: "your-turn", background: [server] }), ["Still runs a command it started:"]);
  assert.deepEqual(leads({ status: "working", background: [server] }), []);
  assert.deepEqual(leads({ status: "closed", waits: [{ id: "mail", name: "The mail" }] }), ["Waits for a session it gave work to:"]);
  assert.deepEqual(leads({ status: "working", waits: [{ id: "mail", name: "The mail" }] }), []);
  assert.deepEqual(leads({ status: "closed", hidden: true, waits: [{ id: "mail", name: "The mail" }] }), []);
  assert.deepEqual(leads({ status: "your-turn" }), []);
});

test("A topic under the page says how it stands with all that is under it", () => {
  const shop = topic("shop", [topic("shop/checkout"), topic("shop/mail")]);
  const sessions = [
    session("pay", "shop/checkout", at(26, 9), { status: "needs-you", needs: [ask("Which bank?", 9)] }),
    session("asked", "shop/checkout", at(26, 9), { needs: [ask("Which colour?", 9)] }),
    session("page", "shop", at(26, 9), { status: "working" }),
    session("mail", "shop/mail", at(26, 9), { unread: true }),
    session("old", "shop", at(20, 9), { hidden: true }),
    session("talk", "talk", at(26, 9), { status: "working" }),
  ];
  const branch = branchOf(shop, sessions, [schedule("shop/mail/schedules/inbox.md", "shop/mail")], 4);
  assert.deepEqual(branch.marks, [{ mark: "needs", count: 1 }, { mark: "working", count: 1 }, { mark: "unread", count: 1 }]);
  assert.deepEqual(branch.holds, ["4 sessions", "4 tasks", "1 schedule", "2 subtopics"]);
  assert.deepEqual(branch.waiting.map(s => s.id), ["pay"]);
  const empty = branchOf(topic("empty"), sessions, []);
  assert.deepEqual([empty.marks, empty.holds, empty.waiting], [[], [], []]);
});
