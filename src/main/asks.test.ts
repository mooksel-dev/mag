import { test } from "node:test";
import assert from "node:assert/strict";
import { createAsks, decisionFor } from "./asks.ts";
import type { Ask } from "../shared/types.ts";

const ASK: Ask = {
  id: "a",
  session: "s",
  tool: "AskUserQuestion",
  input: { questions: [{ question: "Color?" }] },
  suggestions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }],
  at: "",
};

const decision = (body: unknown) => (body as { readonly hookSpecificOutput: { readonly decision: unknown } }).hookSpecificOutput.decision;

test("decisions as the PermissionRequest hook takes them", () => {
  assert.deepEqual(decision(decisionFor(ASK, { kind: "allow" })), { behavior: "allow" });
  assert.deepEqual(decision(decisionFor(ASK, { kind: "allow", always: true })), {
    behavior: "allow",
    updatedPermissions: ASK.suggestions,
  });
  assert.deepEqual(decision(decisionFor(ASK, { kind: "deny", message: " " })), {
    behavior: "deny",
    message: "The user said no to this.",
  });
  assert.deepEqual(decision(decisionFor(ASK, { kind: "answers", answers: { "Color?": "Blue" } })), {
    behavior: "allow",
    updatedInput: { questions: [{ question: "Color?" }], answers: { "Color?": "Blue" } },
  });
  assert.deepEqual(decision(decisionFor(ASK, { kind: "plan", mode: "auto" })), {
    behavior: "allow",
    updatedInput: ASK.input,
    updatedPermissions: [{ type: "setMode", mode: "auto", destination: "session" }],
  });
  assert.equal(decisionFor(ASK, { kind: "terminal" }), null);
});

test("an ask waits for its answer; a harness that stops waiting takes it away", async () => {
  const seen: string[] = [];
  const asks = createAsks({
    waitMs: 10_000,
    onChange(l) {
      return seen.push(`list:${l.length}`);
    },
    onSession(s, w) {
      return seen.push(`${s}:${w}`);
    },
  });
  const answered = asks.ask("s", { hook_event_name: "PermissionRequest", session_id: "h", tool_name: "Bash", tool_input: { command: "ls" } }, new Promise(() => undefined));
  const [ask] = asks.list();
  assert.ok(ask);
  asks.answer(ask.id, { kind: "allow" });
  assert.deepEqual(decision(await answered), { behavior: "allow" });

  let leave = () => undefined as void;
  const gone = asks.ask("s", { hook_event_name: "PermissionRequest", session_id: "h" }, new Promise<void>(done => (leave = done)));
  leave();
  assert.equal(await gone, null);
  assert.deepEqual(asks.list(), []);
  assert.deepEqual(seen, ["list:1", "s:true", "list:0", "s:false", "list:1", "s:true", "list:0", "s:false"]);
});

test("an ask answered in the terminal goes when its tool has run or the turn is over; another one stays", () => {
  const asks = createAsks({
    waitMs: 10_000,
    onChange() {
      return undefined;
    },
    onSession() {
      return undefined;
    },
  });
  const ask = (command: string) =>
    void asks.ask("s", { hook_event_name: "PermissionRequest", session_id: "h", tool_name: "Bash", tool_input: { command } }, new Promise(() => undefined));
  ask("ls");
  ask("pwd");
  asks.passed("s", { hook_event_name: "PostToolUse", session_id: "h", tool_name: "Bash", tool_input: { command: "ls" } });
  assert.deepEqual(asks.list().map(a => a.input.command), ["pwd"]);
  asks.passed("other", { hook_event_name: "Stop", session_id: "x" });
  assert.equal(asks.pending("s"), true);
  asks.passed("s", { hook_event_name: "Stop", session_id: "h" });
  assert.equal(asks.pending("s"), false);
});

test("an ask left to the terminal still waits on the person", () => {
  const seen: boolean[] = [];
  const asks = createAsks({
    waitMs: 10_000,
    onChange() {
      return undefined;
    },
    onSession(_, waiting) {
      return seen.push(waiting);
    },
  });
  void asks.ask("s", { hook_event_name: "PermissionRequest", session_id: "h" }, new Promise(() => undefined));
  asks.answer(asks.list()[0]?.id ?? "", { kind: "terminal" });
  assert.deepEqual([asks.pending("s"), seen], [false, [true, true]]);
});

test("the session's own turn can end while an agent it sent still waits for an answer: that ask stays", () => {
  const waiting: boolean[] = [];
  const asks = createAsks({
    waitMs: 60_000,
    onChange() {
      return undefined;
    },
    onSession(_, isWaiting) {
      waiting.push(isWaiting);
    },
  });
  const never = new Promise<void>(() => undefined);
  void asks.ask("s", { hook_event_name: "PermissionRequest", session_id: "h", tool_name: "Bash", agent_id: "a" }, never);
  asks.passed("s", { hook_event_name: "Stop", session_id: "h" });
  assert.equal(asks.pending("s"), true);
  // The agent's own step passes it, and so does the end of the process.
  asks.passed("s", { hook_event_name: "PostToolUse", session_id: "h", tool_name: "Bash", agent_id: "a" });
  assert.equal(asks.pending("s"), false);
  void asks.ask("s", { hook_event_name: "PermissionRequest", session_id: "h", tool_name: "Bash" }, never);
  asks.passed("s", { hook_event_name: "Stop", session_id: "h" });
  assert.equal(asks.pending("s"), false);
  assert.deepEqual(waiting, [true, false, true, false]);
});

test("the session and its agents ask the very same thing at once: the one that got its answer takes only its own ask along", () => {
  const asks = createAsks({
    waitMs: 60_000,
    onChange() {
      return undefined;
    },
    onSession() {
      return undefined;
    },
  });
  const step = { session_id: "h", tool_name: "Read", tool_input: { file_path: "menu.md" } };
  const askers = ["", "a", "b"];
  for (const agent of askers) void asks.ask("s", { hook_event_name: "PermissionRequest", ...step, ...(agent && { agent_id: agent }) }, new Promise(() => undefined));
  const left = () => asks.list().map(a => a.agent ?? "");
  asks.passed("s", { hook_event_name: "PostToolUse", ...step, agent_id: "a" });
  assert.deepEqual(left(), ["", "b"]);
  asks.passed("s", { hook_event_name: "PostToolUse", ...step });
  assert.deepEqual(left(), ["b"]);
});
