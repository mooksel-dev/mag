import { test } from "node:test";
import assert from "node:assert/strict";
import { ENDS_MARK, NOTHING_NEEDED } from "./ends.ts";
import { backgroundAfter, failedAfter, firstLine, isBetweenTurns, markOf, nextStatus, saidLine, unreadAfter } from "./status.ts";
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
  // An agent of the session's own compacts itself: nothing to do with the chat.
  assert.equal(nextStatus("your-turn", event("PreCompact", { trigger: "auto", agent_id: "a" })), "your-turn");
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

test("a turn that ends is unread, also when the session's own agents still run", () => {
  assert.equal(unreadAfter(false, stop()), true);
  assert.equal(unreadAfter(false, stop("shell", "subagent")), true);
  assert.equal(unreadAfter(true, event("UserPromptSubmit")), false);
  assert.equal(unreadAfter(true, event("PostToolUse")), true);
  assert.equal(unreadAfter(false, event("PostToolUse")), false);
});

test("what runs in the background keeps the time it was first seen", () => {
  const first = backgroundAfter([], stop("subagent"), "2026-12-22T13:00:00Z");
  assert.equal(first[0]?.since, "2026-12-22T13:00:00Z");
  const later = backgroundAfter(first, stop("subagent", "shell"), "2026-12-22T13:05:00Z");
  assert.deepEqual(later.map(t => t.since), ["2026-12-22T13:00:00Z", "2026-12-22T13:05:00Z"]);
});

test("what mag asks about work that ended leaves unread as it was, and so does \"nothing needed\"", () => {
  const woken = { hook_event_name: "UserPromptSubmit", session_id: "s", prompt: `<pasted_content id="1">\n${ENDS_MARK}\n\n- …` };
  assert.equal(unreadAfter(true, woken), true);
  assert.equal(unreadAfter(false, woken), false);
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
  assert.equal(markOf(session({ background })), "timer");
  assert.equal(markOf(session({ unread: true, background })), "unread");
  assert.equal(markOf(session({ background: [...background, { id: "1", type: "shell", label: "dev server" }] })), "working");
});

test("what runs behind a session stays until the next Stop says otherwise", () => {
  const running = backgroundAfter([], stop("shell"));
  assert.deepEqual(running, [{ id: "0", type: "shell", label: "shell task" }]);
  assert.deepEqual(backgroundAfter(running, event("PostToolUse")), running);
  assert.deepEqual(backgroundAfter(running, stop()), []);
  assert.deepEqual(backgroundAfter(running, event("SessionEnd")), []);
});

test("one mark per session: what needs you, then work, then what is new, then work left behind", () => {
  const background = [{ id: "1", type: "shell", label: "dev server" }];
  assert.equal(markOf(session({ status: "needs-you", unread: true })), "needs");
  assert.equal(markOf(session({ status: "working" })), "working");
  assert.equal(markOf(session({ unread: true, background })), "unread");
  assert.equal(markOf(session({ unread: true, background }), true), "working");
  assert.equal(markOf(session({ status: "closed" })), "done");
  const need = { id: "n", kind: "ask", text: "Which name?", options: [], at: "" } as const;
  assert.equal(markOf(session({ needs: [need] })), "needs");
  assert.equal(markOf(session({ needs: [{ ...need, past: {} }] })), "done");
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
