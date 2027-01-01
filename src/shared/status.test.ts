import { test } from "node:test";
import assert from "node:assert/strict";
import { NOTHING_NEEDED } from "./nothing-needed.ts";
import { backgroundAfter, briefWait, failedAfter, firstLine, isBetweenTurns, isNobodys, isSentAgents, isWorking, markOf, nextStatus, saidLine, seenUntil, statusAfterSentAgent, unreadAfter, waitPieces, waitsLine, waitsOf } from "./status.ts";
import { clock, untilAbout } from "./time.ts";
import type { Session } from "./types.ts";

const event = (hook_event_name: string, extra: Record<string, string> = {}) => ({ hook_event_name, session_id: "s", ...extra });

const session = (patch: Partial<Session>): Session => ({
  id: "s",
  topic: "",
  name: "s",
  createdAt: "",
  lastActiveAt: "",
  status: "your-turn",
  lastMessage: "",
  ...patch,
});

test("a started session is the person's turn", () => {
  assert.equal(nextStatus("starting", event("SessionStart")), "your-turn");
  // Its first message is on the way: free is what it is not.
  assert.equal(nextStatus("starting", event("SessionStart"), true), "working");
  assert.equal(nextStatus("needs-you", event("SessionStart", { source: "startup" }), true), "working");
});

test("a session that asked something before it started goes on once it starts", () => {
  assert.equal(nextStatus("needs-you", event("SessionStart", { source: "startup" })), "your-turn");
  assert.equal(nextStatus("needs-you", event("SessionStart", { source: "compact" })), "needs-you");
});

test("SessionStart after a compaction keeps a working session working", () => {
  assert.equal(nextStatus("working", event("SessionStart", { source: "compact" })), "working");
});

test("/compact is work until it is done; one in the middle of a turn leaves the turn going", () => {
  assert.equal(nextStatus("your-turn", event("PreCompact", { trigger: "manual" })), "working");
  assert.equal(nextStatus("working", event("PostCompact", { trigger: "manual" })), "your-turn");
  assert.equal(nextStatus("working", event("PostCompact", { trigger: "auto" })), "working");
  // The harness compacts by itself at its prompt too, before its cache expires: no turn begins, so no Stop would end it.
  assert.equal(nextStatus("your-turn", event("PreCompact", { trigger: "auto" })), "your-turn");
  assert.equal(nextStatus("your-turn", event("PostCompact", { trigger: "auto" })), "your-turn");
  assert.equal(nextStatus("working", event("PreCompact", { trigger: "auto" })), "working");
});

test("an agent the session sent neither begins nor ends its turn: it can ask, and go on past what it asked", () => {
  const sent = (name: string, extra: Record<string, string> = {}) => event(name, { agent_id: "a", ...extra });
  assert.equal(isSentAgents(sent("PostToolUse")), true);
  assert.equal(isSentAgents(event("PostToolUse")), false);
  // Its steps after the session's own Stop are not the session at work, and its end is not the session's.
  assert.equal(statusAfterSentAgent("your-turn", sent("PostToolUse"), "working"), "your-turn");
  assert.equal(statusAfterSentAgent("your-turn", sent("UserPromptSubmit"), "working"), "your-turn");
  assert.equal(statusAfterSentAgent("working", sent("StopFailure"), "working"), "working");
  assert.equal(statusAfterSentAgent("working", sent("PreCompact", { trigger: "manual" }), "working"), "working");
  assert.equal(statusAfterSentAgent("your-turn", sent("Notification", { notification_type: "permission_prompt" }), "working"), "needs-you");
  // Answered: the session is where it was when the asking began, at work or not.
  assert.equal(statusAfterSentAgent("needs-you", sent("PostToolUse"), "your-turn"), "your-turn");
  assert.equal(statusAfterSentAgent("needs-you", sent("PostToolUse"), "working"), "working");
  assert.equal(statusAfterSentAgent("needs-you", sent("Notification", { notification_type: "idle_prompt" }), "your-turn"), "needs-you");
});

test("a prompt and tools mean working; Stop hands the turn back", () => {
  assert.equal(nextStatus("your-turn", event("UserPromptSubmit")), "working");
  assert.equal(nextStatus("needs-you", event("PostToolUse")), "working");
  assert.equal(nextStatus("working", event("Stop")), "your-turn");
});

test("a permission prompt needs the person; an idle reminder does not change anything", () => {
  assert.equal(nextStatus("working", event("Notification", { notification_type: "permission_prompt" })), "needs-you");
  assert.equal(nextStatus("your-turn", event("Notification", { notification_type: "idle_prompt" })), "your-turn");
});

test("SessionEnd closes it", () => {
  assert.equal(nextStatus("working", event("SessionEnd")), "closed");
});

test("firstLine skips blank lines and cuts long ones", () => {
  assert.equal(firstLine("\n\n  Done: fixed it.\nMore"), "Done: fixed it.");
  assert.equal(firstLine("x".repeat(10), 5), "xxxx…");
});

test("saidLine leaves out the marks of markdown", () => {
  assert.equal(saidLine("## Done\nMore"), "Done");
  assert.equal(saidLine("1. **\"Book\"**: see [the file](docs/a.md) and `b.ts`"), "1. \"Book\": see the file and b.ts");
  assert.equal(saidLine("2 * 3 is 6, a_b stays"), "2 * 3 is 6, a_b stays");
});

test("an interrupt hands the turn back", () => {
  assert.equal(nextStatus("working", event("Notification", { notification_type: "idle_prompt" })), "your-turn");
  assert.equal(nextStatus("working", event("Interrupt")), "your-turn");
});

const stop = (...types: readonly string[]) => ({
  ...event("Stop"),
  background_tasks: types.map((type, i) => ({ id: String(i), type, description: `${type} task` })),
});

test("a turn that ends is unread, also while agents the session sent still work", () => {
  assert.equal(unreadAfter(false, stop()), true);
  assert.equal(unreadAfter(false, stop("shell", "subagent")), true);
  const answered = session({ unread: true, background: backgroundAfter([], stop("subagent")) });
  // Not read comes first, and that something still works is not lost with it.
  assert.deepEqual([markOf(answered), isWorking(answered)], ["unread", true]);
  assert.deepEqual([markOf({ ...answered, unread: false }), markOf(answered, true)], ["working", "working"]);
  assert.equal(isWorking(session({ unread: true, background: backgroundAfter([], stop("shell")) })), false);
});

test("only the person's look takes unread away: a prompt may be an agent's, a schedule's or the harness's own", () => {
  assert.equal(unreadAfter(true, event("UserPromptSubmit", { prompt: "go on" })), true);
  assert.equal(unreadAfter(true, event("PostToolUse")), true);
  assert.equal(unreadAfter(false, event("UserPromptSubmit")), false);
});

test("what is new to the person begins where they went away, and after an answer they have read since", () => {
  const went = { looked: "2026-12-28T13:34:27.215Z", saidAt: "2026-12-28T16:28:49.342Z" };
  assert.equal(seenUntil({ ...went, unread: true }), went.looked);
  // They read it, and mag was closed with the session before them.
  assert.equal(seenUntil({ ...went, unread: false }), went.saidAt);
  assert.equal(seenUntil({ ...went, looked: "2026-12-28T17:00:00.000Z" }), "2026-12-28T17:00:00.000Z");
  assert.equal(seenUntil({ saidAt: went.saidAt }), "");
});

test("the harness's word that something ended, and a timer's own prompt, are nobody's words", () => {
  const notice = "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>";
  const timers = backgroundAfter([], { ...stop(), session_crons: [{ id: "c", prompt: "check the oven\nand say so" }] });
  assert.equal(isNobodys(notice, []), true);
  assert.equal(isNobodys("check the oven\nand say so", timers), true);
  assert.equal(isNobodys("check the oven", []), false);
  assert.equal(isNobodys("what about the oven?", timers), false);
});

test("what mag asks about work that ended leaves unread as it was, and so does \"nothing needed\"", () => {
  const nothing = { hook_event_name: "Stop", session_id: "s", last_assistant_message: NOTHING_NEEDED };
  assert.equal(unreadAfter(true, nothing, true), true);
  assert.equal(unreadAfter(false, nothing, true), false);
  // To the person themself it is an answer.
  assert.equal(unreadAfter(false, nothing), true);
  assert.equal(unreadAfter(false, { ...nothing, last_assistant_message: "Nothing needed from you, but look at the logs" }, true), true);
});

test("a session with a timer waits for it; its answer is still unread, and what runs wins", () => {
  const crons = { ...stop(), session_crons: [{ id: "c", prompt: "check the oven", next_fire_at: Date.parse("2026-12-22T13:17:00Z") }] };
  const background = backgroundAfter([], crons);
  assert.deepEqual(background, [{ id: "c", type: "timer", label: "check the oven", next: "2026-12-22T13:17:00.000Z" }]);
  assert.equal(unreadAfter(false, crons), true);
  assert.equal(markOf(session({ background })), "waits");
  assert.equal(markOf(session({ unread: true, background })), "unread");
  // A command it left running is not the session at work; an agent it sent is, and brings it back.
  assert.equal(markOf(session({ background: [...background, { id: "1", type: "shell", label: "dev server" }] })), "waits");
  assert.equal(markOf(session({ background: [{ id: "1", type: "shell", label: "check the shop every 6 hours" }] })), "waits");
  assert.equal(markOf(session({ background: [...background, { id: "2", type: "subagent", label: "the fix" }] })), "working");
});

test("all that a session waits for is one sentence, and what happens then is said once, at its end", () => {
  const said = (...args: Parameters<typeof waitsOf>) => waitsLine(waitsOf(...args));
  const prices = { id: "a", name: "The price list" };
  const refunds = { id: "b", name: "Refunds" };
  const next = "2026-12-22T13:17:00.000Z";
  const server = { id: "1", type: "shell", label: "dev server" };
  const oven = { id: "c", type: "timer", label: "check the oven", next };
  const fix = { id: "2", type: "subagent", label: "the fix" };
  assert.equal(said([], [prices]), "Waits for a session it gave work to: “The price list”. When that is done, it goes on by itself.");
  assert.equal(said([], [prices, refunds]), "Waits for 2 sessions it gave work to: “The price list”, “Refunds”. When one is done, it goes on by itself.");
  assert.equal(said([server]), "Still runs a command it started: “dev server”. When that ends, it goes on by itself.");
  assert.equal(said([oven]), `Has a timer for ${clock(next)}: “check the oven”. Then it goes on by itself.`);
  assert.equal(
    said([oven, server, { id: "3", type: "monitor", label: "the log" }, fix, { id: "d", type: "timer", label: "look again" }], [prices]),
    `Waits for a session it gave work to: “The price list”; waits for work it started: “the fix”; still runs 2 commands it started: “dev server”, “the log”; has a timer for ${clock(next)}: “check the oven”; has a timer: “look again”. When one of these is over, it goes on by itself.`,
  );
  assert.equal(said([]), "");
  // In the chat a session's name leads to it.
  assert.deepEqual(waitPieces(waitsOf([server], [refunds])).filter(piece => piece.session), [{ text: "Refunds", session: "b" }]);
  const brief = (...args: Parameters<typeof waitsOf>) => waitsOf(...args).map(briefWait);
  assert.deepEqual(brief([server, oven]), ["Still runs “dev server”", `Timer for ${clock(next)}: “check the oven”`]);
  assert.deepEqual(brief([fix], [refunds]), ["Waits for “Refunds”", "Waits for “the fix”"]);
});

test("a session that waits for the usage limit says until when, and has the mark of one that waits, not of one that broke off", () => {
  const goesOn = { at: "2030-01-05T08:00:00.000Z", after: "l1", model: "opus", mode: "auto" as const };
  const waits = waitsOf([{ id: "1", type: "shell", label: "dev server" }], [], goesOn);
  const about = untilAbout(goesOn.at);
  assert.equal(waitsLine(waits), `Waits for the usage limit, ${about}; still runs a command it started: “dev server”. When the limit is over, it goes on by itself.`);
  assert.equal(waitsLine(waits.slice(0, 1)), `Waits for the usage limit, ${about}. Then it goes on by itself.`);
  assert.equal(waits[0] && briefWait(waits[0]), `Waits for the usage limit, ${about}`);
  const broken = { failed: true, unread: true };
  assert.equal(markOf(session(broken)), "failed");
  assert.equal(markOf(session({ ...broken, goesOn })), "waits");
  // Its process is gone with mag, which is no reason of its own.
  assert.equal(markOf(session({ ...broken, goesOn, status: "closed", ended: { why: "mag", said: "", at: "" } })), "waits");
  // What waits for the person comes first.
  assert.equal(markOf(session({ ...broken, goesOn, needs: [{ id: "p1", kind: "close", text: "Old", at: "", target: "t" }] })), "needs");
  assert.equal(markOf(session({ ...broken, goesOn, status: "working" })), "working");
  assert.equal(markOf(session({ ...broken, goesOn, hidden: true })), "quiet");
});

test("what runs behind a session stays until the next Stop says otherwise", () => {
  const running = backgroundAfter([], stop("shell"));
  assert.deepEqual(running, [{ id: "0", type: "shell", label: "shell task" }]);
  assert.deepEqual(backgroundAfter(running, event("PostToolUse")), running);
  assert.deepEqual(backgroundAfter(running, stop()), []);
  assert.deepEqual(backgroundAfter(running, event("SessionEnd")), []);
  // The turn that the end of one begins may be stopped, and then no Stop lists what is left.
  const ended = (id: string) => event("UserPromptSubmit", { prompt: `<task-notification>\n<task-id>${id}</task-id>\n<status>killed</status>\n</task-notification>` });
  assert.deepEqual(backgroundAfter(running, ended("0")), []);
  assert.deepEqual(backgroundAfter(running, ended("another")), running);
  // A monitor that has news goes on: its notice names no way it ended.
  const news = "<task-notification>\n<task-id>0</task-id>\n<summary>Monitor event: \"the shop's log\"</summary>\n<event>an order</event>\n</task-notification>";
  assert.deepEqual(backgroundAfter(running, event("UserPromptSubmit", { prompt: news })), running);
  assert.equal(isNobodys(news, []), true);
  assert.deepEqual(backgroundAfter(running, event("UserPromptSubmit", { prompt: "go on" })), running);
  assert.deepEqual(backgroundAfter(running, event("Interrupt")), running);
});

test("one mark per session: what needs you, then work, then what is new, then work left behind", () => {
  const background = [{ id: "1", type: "shell", label: "dev server" }];
  assert.equal(markOf(session({ status: "needs-you", unread: true })), "needs");
  assert.equal(markOf(session({ status: "working" })), "working");
  assert.equal(markOf(session({ unread: true, background })), "unread");
  assert.equal(markOf(session({ unread: true, background }), true), "waits");
  assert.equal(markOf(session({ asksWhich: true })), "needs");
  assert.equal(markOf(session({ status: "closed" })), "done");
  const need = { id: "p", kind: "start", text: "Refunds", at: "" } as const;
  assert.equal(markOf(session({ needs: [need] })), "needs");
  // A question kept by a mag of before marks nothing: it is answered in the session, like any other.
  assert.equal(markOf(session({ needs: [{ id: "n", kind: "ask", text: "Which name?", options: [], at: "" }] })), "done");
  assert.equal(markOf(session({ unread: true, needs: [{ id: "n", kind: "seen", text: "Which name?", options: [], at: "" }] })), "unread");
  assert.equal(markOf(session({ status: "closed", failed: true, hidden: true })), "quiet");
});

test("an error between two turns is the harness's own: no turn broke off", () => {
  assert.equal(isBetweenTurns("your-turn", event("StopFailure")), true);
  assert.equal(isBetweenTurns("closed", event("StopFailure")), true);
  assert.equal(isBetweenTurns("working", event("StopFailure")), false);
  assert.equal(isBetweenTurns("needs-you", event("StopFailure")), false);
  assert.equal(isBetweenTurns("your-turn", event("Stop")), false);
});

test("a turn that broke off on an error says so, read or not, until the session goes on", () => {
  assert.equal(failedAfter(false, event("StopFailure")), true);
  assert.equal(failedAfter(true, event("Notification")), true);
  assert.equal(failedAfter(true, event("SessionStart")), true);
  assert.equal(failedAfter(true, event("UserPromptSubmit")), false);
  assert.equal(markOf(session({ failed: true, unread: true })), "failed");
  assert.equal(markOf(session({ failed: true }), true), "failed");
  assert.equal(markOf(session({ failed: true, status: "working" })), "working");
});

test("a session that started again in the middle of its work has stopped until its next turn; one that was closed, or only had a command left running, has not", () => {
  const server = { id: "1", type: "shell", label: "dev server" };
  const agent = { id: "2", type: "subagent", label: "Check the prices" };
  const mark = (stopped: Partial<NonNullable<Session["stopped"]>>, more: Partial<Session> = {}) =>
    markOf(session({ began: "2026-12-24T12:00:00.000Z", ...more, stopped: { status: "working", background: [], at: "2026-12-24T12:05:00.000Z", how: "started-again", ...stopped } }));
  assert.deepEqual([mark({}), mark({}, { unread: true }), mark({}, { status: "closed" })], ["failed", "failed", "failed"]);
  // It had asked something; its turn was over, and an agent it sent was still at work.
  assert.deepEqual([mark({ status: "needs-you" }), mark({ status: "your-turn", background: [server, agent] })], ["failed", "failed"]);
  assert.equal(mark({ status: "your-turn", background: [server] }), "done");
  assert.equal(mark({}, { status: "starting" }), "working");
  assert.equal(mark({}, { began: "2026-12-24T12:06:00.000Z" }), "done");
  assert.equal(mark({ how: "closed" }, { hidden: true }), "quiet");
  // Opened again, and not gone on with yet.
  assert.equal(mark({ how: "closed" }), "done");
});

test("after a new process nothing runs behind a session; one that resumed has its repeating timers again", () => {
  const next = Date.parse("2026-12-24T12:00:00.000Z");
  const crons = [{ id: "every", prompt: "look at the shop", recurring: true, next_fire_at: next }, { id: "once", prompt: "ring the bell", recurring: false, next_fire_at: next }];
  const running = backgroundAfter([], { ...stop("shell"), session_crons: crons });
  assert.deepEqual(running.map(t => t.label).length, 3);
  assert.deepEqual(backgroundAfter(running, event("SessionStart", { source: "startup" })), []);
  assert.deepEqual(backgroundAfter(running, event("SessionStart", { source: "resume" })).map(t => t.label), ["look at the shop"]);
});
