import { test } from "node:test";
import assert from "node:assert/strict";
import { branchOf, waitsIn, waitsWith, resultsOf, sessionsOf, sessionsByPart, type Results } from "./results.ts";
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

const days = (r: Results) => r.days.map(d => [d.day, ...d.rows.map(s => s.id)].join(" "));
const ids = (sessions: readonly Session[]) => sessions.map(s => s.id);

test("What the work came to stands by the day it was said, the newest first, and the rest is counted", () => {
  const sessions = [
    session("old", "shop", at(20, 9), { hidden: true }),
    session("pay", "shop/checkout", at(26, 9)),
    session("page", "shop", at(26, 12)),
    session("mail", "shop", at(25, 12)),
  ];
  assert.deepEqual(days(resultsOf(sessions, 9, NOW)), ["Today page pay", "Yesterday mail", "20 Dec old"]);
  const two = resultsOf(sessions, 2, NOW);
  assert.deepEqual([days(two), two.rest], [["Today page pay"], 2]);
});

test("A session that was only closed or opened since keeps the day of its answer", () => {
  const sessions = [session("pay", "shop", at(26, 12), { saidAt: at(24, 9) }), session("mail", "shop", at(25, 12))];
  assert.deepEqual(days(resultsOf(sessions, 9, NOW)), ["Yesterday mail", "24 Dec pay"]);
});

test("Of a schedule's runs only the latest is new or broke off, but each one that waits for the person is told", () => {
  const daily = schedule("support/schedules/inbox.md", "support");
  const run = (day: number, patch: Partial<Session> = {}) => session(`run${day}`, "support", at(day, 8), { schedule: daily.id, ...patch });
  assert.deepEqual(ids(sessionsByPart("", [25, 26].map(day => run(day)), [daily]).rest), []);
  assert.deepEqual(ids(sessionsByPart("support", [24, 25, 26].map(day => run(day, { unread: true })), [daily]).unread), ["run26"]);
  assert.deepEqual(ids(sessionsByPart("support", [24, 25, 26].map(day => run(day, { status: "needs-you" })), [daily]).needYou), ["run26", "run25", "run24"]);
  assert.deepEqual(ids(sessionsByPart("support", [25, 26].map(day => run(day, { failed: true })), [daily]).needYou), ["run26"]);
});

test("A topic's page begins with what waits for the person, what is new and what goes on, there and in the topics under it", () => {
  const server = { id: "1", type: "shell", label: "dev server" };
  const sessions = [
    session("first", "shop", at(26, 8), { status: "working" }),
    session("second", "shop/checkout", at(26, 9), { status: "working", unread: true }),
    session("serves", "shop", at(26, 11), { status: "your-turn", background: [server] }),
    session("proposes", "shop/checkout", at(26, 9), { needs: [{ id: "p", kind: "start", text: "Refunds", at: at(26, 9) }] }),
    session("broke", "shop", at(26, 10), { failed: true }),
    session("read", "shop", at(26, 12)),
    session("early", "shop", at(25, 9), { unread: true }),
    session("late", "shop/checkout", at(26, 7), { unread: true }),
    session("closed", "shop", at(26, 13), { unread: true, hidden: true }),
    session("talk", "talk", at(26, 13), { unread: true }),
  ];
  const { needYou, unread, goingOn, rest } = sessionsByPart("shop", sessions, []);
  assert.deepEqual([needYou, unread, goingOn, rest].map(ids), [["broke", "proposes"], ["late", "early"], ["second", "first", "serves"], ["read", "closed"]]);
  assert.deepEqual(ids(sessionsByPart("", sessions, []).unread), ["talk", "late", "early"]);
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
  const branch = branchOf(shop, sessions);
  assert.deepEqual(branch.marks, [{ mark: "needs", count: 1 }, { mark: "unread", count: 1 }, { mark: "working", count: 1 }]);
  assert.equal(branch.live.length, 4);
  assert.deepEqual(branchOf(topic("empty"), sessions), { live: [], marks: [] });
});
