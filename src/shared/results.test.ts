import { test } from "node:test";
import assert from "node:assert/strict";
import { branchOf, standingLines, waitsAtEnd, waitsIn, waitsWith, whyStopped, resultsOf, sessionsOf, sessionsByPart, sessionsFrom, type Results } from "./results.ts";
import { waitsLine } from "./status.ts";
import { buildTree } from "./tree.ts";
import type { Ask, Need, Report, Schedule, Session, Topic } from "./types.ts";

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

test("What the work came to stands by the day it was said, the newest first, and after it those before them, to be shown the same way", () => {
  const sessions = [
    session("old", "shop", at(20, 9), { hidden: true }),
    session("pay", "shop/checkout", at(26, 9)),
    session("page", "shop", at(26, 12)),
    session("mail", "shop", at(25, 12)),
  ];
  assert.deepEqual(days(resultsOf(sessions, 9, NOW)), ["Today page pay", "Yesterday mail", "20 Dec old"]);
  const two = resultsOf(sessions, 2, NOW);
  assert.deepEqual([days(two), ids(two.earlier)], [["Today page pay"], ["mail", "old"]]);
  const before = resultsOf(two.earlier, 2, NOW);
  assert.deepEqual([days(before), before.earlier], [["Yesterday mail", "20 Dec old"], []]);
});

test("A session that was only closed or opened since keeps the day of its answer", () => {
  const sessions = [session("pay", "shop", at(26, 12), { saidAt: at(24, 9) }), session("mail", "shop", at(25, 12))];
  assert.deepEqual(days(resultsOf(sessions, 9, NOW)), ["Yesterday mail", "24 Dec pay"]);
});

test("Of a schedule's runs there is the latest, and each that works, waits for the person or was written in", () => {
  const daily = schedule("support/schedules/inbox.md", "support");
  const run = (day: number, patch: Partial<Session> = {}) => session(`run${day}`, "support", at(day, 8), { schedule: daily.id, ...patch });
  const parts = (...runs: readonly Session[]) => sessionsByPart("support", runs, [daily]);
  assert.deepEqual(ids(parts(run(25, { unread: true }), run(26, { unread: true })).unread), ["run26"]);
  assert.deepEqual(ids(parts(run(25, { unread: true, talked: true }), run(26, { unread: true })).unread), ["run26", "run25"]);
  assert.deepEqual(ids(parts(run(25, { failed: true }), run(26, { failed: true })).stopped), ["run26"]);
  assert.deepEqual(ids(parts(run(25, { status: "needs-you" }), run(26, { status: "needs-you" })).needYou), ["run26", "run25"]);
  assert.deepEqual(ids(parts(run(25, { status: "working" }), run(26)).goingOn), ["run25"]);
  assert.deepEqual(ids(parts(run(24, { talked: true }), run(25), run(26)).rest), ["run24"]);
  const support = branchOf(topic("support"), [run(25, { unread: true }), run(26, { unread: true })], [daily]);
  assert.deepEqual([support.live.length, support.marks], [1, [{ mark: "unread", count: 1 }]]);
  // The folded branch in the tree says the same.
  const runs = [run(24, { failed: true }), run(25, { unread: true }), run(26)];
  const [branch] = buildTree({ root: topic("", [topic("support")]), sessions: runs, schedules: [daily], filter: "all", folded: { support: true }, expanded: new Set(), foldedSessions: {}, now: 0, selectedTopic: null, keep: null, held: [] }).nodes;
  assert.deepEqual(ids(branch?.live ?? []), ids(branchOf(topic("support"), runs, [daily]).live));
});

test("A topic's page begins with what waits for the person, what stopped, what is new and what goes on, there and in the topics under it", () => {
  const server = { id: "1", type: "shell", label: "dev server" };
  const sessions = [
    session("first", "shop", at(26, 8), { status: "working" }),
    session("second", "shop/checkout", at(26, 9), { status: "working", unread: true }),
    session("serves", "shop", at(26, 11), { status: "your-turn", background: [server] }),
    session("proposes", "shop/checkout", at(26, 9), { needs: [{ id: "p", kind: "start", text: "Refunds", at: at(26, 9) }] }),
    session("broke", "shop", at(26, 10), { failed: true }),
    // Its process is gone too, but it is the person's turn: Send or Drop.
    session("lost", "shop", at(26, 10), { status: "closed", ended: { why: "mag", said: "", at: at(26, 10), leftToPerson: "unclear" }, missed: "unclear" }),
    session("read", "shop", at(26, 12)),
    session("early", "shop", at(25, 9), { unread: true }),
    session("late", "shop/checkout", at(26, 7), { unread: true }),
    // It answered, nobody read that, and an agent it sent is still at work: once on the page, with what is new.
    session("answered", "shop", at(26, 6), { unread: true, background: [{ id: "a", type: "subagent", label: "the fix" }] }),
    session("closed", "shop", at(26, 13), { unread: true, hidden: true }),
    session("talk", "talk", at(26, 13), { unread: true }),
  ];
  const { needYou, stopped, unread, goingOn, rest } = sessionsByPart("shop", sessions, []);
  assert.deepEqual([needYou, stopped, unread, goingOn, rest].map(ids), [["lost", "proposes"], ["broke"], ["late", "answered", "early"], ["second", "first", "serves"], ["read", "closed"]]);
  assert.deepEqual(ids(sessionsByPart("", sessions, []).unread), ["talk", "late", "answered", "early"]);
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

test("What a session asks in its chat stands in a line; asked where only its terminal shows it, that it does", () => {
  const asked = (tool: string, input: Ask["input"]): Ask => ({ id: tool, session: "pay", tool, input, suggestions: [], at: at(26, 9) });
  const wants = (patch: Partial<Session>) => waitsWith(session("pay", "shop", at(26, 9), { status: "needs-you", ...patch }));
  const bank = asked("AskUserQuestion", { questions: [{ question: "Which bank takes the refunds?" }, { question: "How many days?" }] });
  assert.equal(wants({ asks: [bank] }), "Which bank takes the refunds? · 1 more question");
  // An agent it sent may ask at the same time.
  assert.equal(wants({ asks: [asked("ExitPlanMode", {}), asked("Bash", { command: "pnpm test" })] }), "Claude has a plan. Go ahead? · Allow Bash? pnpm test");
  assert.equal(wants({}), "Claude Code asks something in its terminal");
  assert.equal(wants({ dialog: true }), "Claude Code asks something in its terminal");
  assert.equal(wants({ status: "working" }), "");
});

test("What a session proposed stands in a line, and a question of before is none of it", () => {
  const start: Need = { id: "p1", kind: "start", text: "Refunds", at: at(26, 9) };
  assert.equal(waitsWith(session("pay", "shop", at(26, 9), { needs: [ask("Which bank?", 9), start] })), "Start a session “Refunds”?");
  assert.equal(waitsWith(session("mail", "shop", at(26, 9), { needs: [ask("Send it?", 10)] })), "");
  assert.equal(waitsWith(session("mail", "shop", at(26, 9), { dialog: true })), "Claude Code asks something in its terminal");
  assert.equal(waitsWith(session("mail", "shop", at(26, 9), { missed: "lost" })), "A message did not reach Claude");
  assert.equal(waitsWith(session("mail", "shop", at(26, 9), { missed: "unclear" })), "A message may not have reached Claude");
});

test("Why a session stopped stands in a line: the error, how its process ended, or that it started again in the middle of its work, and in which topic", () => {
  const titles: Readonly<Record<string, string>> = { refunds: "Refunds", returns: "Returns" };
  const titleOf = (path: string): string => titles[path] ?? path;
  const broke = (patch: Partial<Session>) => session("pay", "refunds", at(26, 9), patch);
  const why = (patch: Partial<Session>) => whyStopped(broke(patch), titleOf);
  const failed = { failed: true, began: at(26, 10), saidAt: at(26, 11), lastMessage: "API Error: 529 Overloaded." } as const;
  assert.equal(why(failed), "API Error: 529 Overloaded.");
  // The harness gave no words with the error: what it said last is the answer before.
  assert.equal(why({ ...failed, saidAt: at(26, 9) }), "Its turn broke off on an error");
  // In its first turn.
  assert.equal(why({ ...failed, began: undefined }), "API Error: 529 Overloaded.");
  assert.equal(why({ failed: true, lastMessage: "" }), "Its turn broke off on an error");
  const ended = { said: "", at: at(26, 10) };
  assert.equal(why({ ...failed, ended: { ...ended, why: "mag" } }), "mag was closed in the middle of its work");
  assert.equal(why({ ended: { ...ended, why: "work" } }), "It was cut off in the middle of its work");
  assert.equal(why({ ended: { ...ended, why: "start", said: "error: unknown option\nSee --help" } }), "Claude Code did not start: error: unknown option");
  const stopped = { status: "working", background: [], at: at(26, 10), how: "started-again" } as const;
  assert.equal(why({ stopped }), "It was cut off when it started again in Refunds");
  // Moved on since, it still goes by the topic it started again in; that one may be deleted by now.
  assert.equal(why({ stopped, goesBy: { topic: "returns", isIdle: true } }), "It was cut off when it started again in Returns");
  assert.equal(why({ stopped, goesBy: { topic: null, isIdle: true } }), "It was cut off when it started again");
  assert.equal(why({ stopped, ended: { ...ended, why: "mag" } }), "mag was closed in the middle of its work");
  // Nothing stopped, or it is at work again.
  assert.deepEqual([why({}), why({ stopped, status: "working" }), why({ stopped, began: at(26, 11) }), why({ stopped: { ...stopped, how: "closed" }, hidden: true })], ["", "", "", ""]);
  // The same in every list, and the error is not said twice.
  assert.deepEqual(standingLines(broke(failed), titleOf), ["Stopped: API Error: 529 Overloaded."]);
  assert.deepEqual(standingLines(broke({ stopped }), titleOf), ["Stopped: It was cut off when it started again in Refunds", "pay is done"]);
});

test("A session's row says what it wants, what it waits for and what it said last", () => {
  const needs: readonly Need[] = [{ id: "p1", kind: "close", text: "Refunds", at: at(26, 9) }];
  assert.deepEqual(standingLines(session("pay", "shop", at(26, 9), { needs, waits: [{ id: "mail", name: "The mail" }] }), path => path), [
    "Waits for you: Close “Refunds”?",
    "Waits for a session it gave work to: “The mail”. When that is done, it goes on by itself.",
    "pay is done",
  ]);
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

test("The end of a chat says what its session waits for in the words of its row, also when its process is gone, as after mag was closed", () => {
  const waits = [{ id: "times", name: "Delivery times" }];
  const goesOn = { at: at(27, 8), after: "u1", model: "opus", mode: "auto" } as const;
  const end = (patch: Partial<Session>) => waitsLine(waitsAtEnd(session("pay", "shop", at(26, 9), patch)));
  for (const patch of [{ status: "closed", waits }, { status: "your-turn", waits }, { status: "your-turn", background: [{ id: "1", type: "shell", label: "dev server" }] }, { status: "closed", waits, goesOn }] as const) {
    assert.equal(end(patch), waitsLine(waitsIn(session("pay", "shop", at(26, 9), patch))));
  }
  assert.equal(end({ status: "closed", waits }), "Waits for a session it gave work to: “Delivery times”. When that is done, it goes on by itself.");
  // At a question it goes on with the answer, and the refusal of the usage limit says by itself when it does.
  assert.deepEqual([end({ status: "needs-you", waits }), end({ status: "closed", goesOn }), end({ status: "closed", hidden: true, waits }), end({ status: "working", waits })], ["", "", "", ""]);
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
  const branch = branchOf(shop, sessions, []);
  assert.deepEqual(branch.marks, [{ mark: "needs", count: 1 }, { mark: "unread", count: 1 }, { mark: "working", count: 1 }]);
  assert.equal(branch.live.length, 4);
  assert.deepEqual(branchOf(topic("empty"), sessions, []), { live: [], marks: [], reports: 0 });
});

test("A topic under this one counts as unread what the tree marks so, and the reports that wait there for a closed session apart", () => {
  const sessions = [
    session("asked", "audit", at(26, 8), { hidden: true }),
    session("did", "shop", at(26, 9), { unread: true }),
    session("read", "audit/prices", at(26, 9)),
  ];
  const report = (of: string, where: string) => ({ id: of, session: of, to: "asked", topic: where }) as Report;
  const reports = [report("did", "audit"), report("read", "audit/prices")];
  const said = (path: string, waiting = reports) => {
    const { marks, reports: count } = branchOf(topic(path), sessions, [], waiting);
    return [marks, count];
  };
  assert.deepEqual(said("audit"), [[], 2]);
  assert.deepEqual(said("audit/prices"), [[], 1]);
  // The session is counted where it stands, and nowhere else.
  assert.deepEqual(said("shop"), [[{ mark: "unread", count: 1 }], 0]);
  assert.deepEqual(said("shop", [report("did", "shop")]), [[{ mark: "unread", count: 1 }], 0]);
});

test("What a session handed out: started from it, by the person or its agent, or given work, those that need the person first", () => {
  const lead = session("lead", "shop", at(26, 9), { by: "boss", waits: [{ id: "mail", name: "The mail" }], gaveTo: ["mail", "stock", "prices"] });
  const sessions = [
    session("boss", "shop", at(26, 9)),
    lead,
    session("done", "shop", at(26, 12), { parent: "lead" }),
    session("works", "shop", at(26, 8), { parent: "lead", status: "working" }),
    session("asks", "talk", at(25, 9), { by: "lead", status: "needs-you" }),
    session("mail", "shop/mail", at(26, 9), { unread: true }),
    // It was given work, which is done.
    session("stock", "warehouse", at(25, 8)),
    // It was under this one, and another session took it over.
    session("prices", "shop", at(25, 7), { parent: "lead" }),
    session("next", "shop", at(26, 13), { tookOver: ["prices"] }),
    session("closed", "shop", at(24, 9), { parent: "lead", hidden: true }),
    session("under", "shop", at(26, 9), { parent: "done" }),
  ];
  const { open, closed } = sessionsFrom(lead, sessions);
  assert.deepEqual([ids(open), ids(closed)], [["asks", "mail", "works", "done", "stock"], ["closed"]]);
});
