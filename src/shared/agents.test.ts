import assert from "node:assert/strict";
import { test } from "node:test";
import { agentMs, agentSaid, agentStates, agentsWords, agentTime, agentsIn, workingWords, type AgentCall, type AgentNow } from "./agents.ts";
import type { AgentRun, ChatItem } from "./transcript.ts";

const call = (id: string, agent: AgentRun, done = agent.background || agent.end !== undefined): AgentCall => ({
  kind: "tool",
  id,
  name: "Agent",
  summary: `Count the ${id}`,
  input: "",
  path: "",
  startedAt: "2026-12-29T10:00:00Z",
  tookMs: 0,
  edit: null,
  result: "",
  failed: false,
  done,
  agent,
});
const said = (id: string, text: string): ChatItem => ({ kind: "user", id, text, images: 0, at: "2026-12-29T09:59:00Z" });
const now = (alive: boolean, at = "2026-12-29T10:09:00Z"): AgentNow => ({ id: "a", step: "Running pnpm test", at, alive });
const THERE = { runs: true, working: true };
const CLOCK = Date.parse("2026-12-29T10:10:00Z");

test("an agent that ended stands as the harness wrote, whatever else is so", () => {
  const items = [call("shelves", { id: "a", background: true, end: { at: "2026-12-29T10:05:00Z", how: "failed", why: "the limit is hit" } })];
  assert.equal(agentStates(items, null, { runs: false, working: false }).get("shelves"), "failed");
  assert.equal(agentStates(items, { shelves: now(true) }, THERE).get("shelves"), "failed");
});

test("an agent in the background works only while its file says so and the session's process is there", () => {
  const items = [call("shelves", { id: "a", background: true })];
  assert.equal(agentStates(items, { shelves: now(true) }, THERE).get("shelves"), "working");
  // The turn is over, the process is there: it goes on.
  assert.equal(agentStates(items, { shelves: now(true) }, { runs: true, working: false }).get("shelves"), "working");
  // It last wrote before this process began: nothing runs it.
  assert.equal(agentStates(items, { shelves: now(false) }, THERE).get("shelves"), "cut");
  assert.equal(agentStates(items, { shelves: now(true) }, { runs: false, working: false }).get("shelves"), "cut");
  // Nobody looked at its file yet: nothing is said of it.
  assert.equal(agentStates(items, null, THERE).get("shelves"), "unknown");
  assert.equal(agentStates(items, {}, THERE).get("shelves"), "unknown");
});

test("an agent the session waits for works while that turn goes on", () => {
  const waited = call("coins", { id: "", background: false });
  assert.equal(agentStates([said("u1", "Count"), waited], null, THERE).get("coins"), "working");
  assert.equal(agentStates([said("u1", "Count"), waited], null, { runs: true, working: false }).get("coins"), "cut");
  // Another turn began after it: the one that waited for it is over.
  assert.equal(agentStates([said("u1", "Count"), waited, said("u2", "Never mind")], null, THERE).get("coins"), "cut");
  assert.deepEqual(agentsIn([said("u1", "Count"), waited]).map(c => c.id), ["coins"]);
});

test("what a row says: the step and since when it is quiet, never that it hangs", () => {
  const working = call("shelves", { id: "a", background: true });
  assert.equal(agentSaid(working, "working", now(true, "2026-12-29T10:09:30Z"), CLOCK), "Running pnpm test");
  assert.equal(agentSaid(working, "working", now(true, "2026-12-29T10:06:00Z"), CLOCK), "Running pnpm test · 4m ago");
  assert.equal(agentSaid(working, "working", undefined, CLOCK), "");
  assert.equal(agentSaid(call("a", { id: "a", background: true, end: { at: "", how: "finished", why: "" }, steps: 41 }), "finished", undefined, CLOCK), "41 steps");
  assert.equal(agentSaid(call("a", { id: "a", background: true, end: { at: "", how: "finished", why: "" }, steps: 1 }), "finished", undefined, CLOCK), "1 step");
  assert.equal(agentSaid(call("a", { id: "a", background: true, end: { at: "", how: "failed", why: "the limit is hit" } }), "failed", undefined, CLOCK), "failed: the limit is hit");
  assert.equal(
    agentSaid(call("a", { id: "a", background: true, end: { at: "", how: "failed", why: "Agent terminated early due to an API error: You've hit your limit · resets 8am (error type rate_limit, HTTP 429)" } }), "failed", undefined, CLOCK),
    "failed: You've hit your limit · resets 8am",
  );
  assert.equal(agentSaid(call("a", { id: "a", background: true, end: { at: "", how: "stopped", why: "" } }), "stopped", undefined, CLOCK), "stopped");
  assert.equal(agentSaid(working, "cut", now(false), CLOCK), "did not finish");
  assert.equal(agentSaid(working, "unknown", undefined, CLOCK), "");
});

test("how long an agent worked", () => {
  const working = call("shelves", { id: "a", background: true });
  assert.equal(agentMs(working, "working", CLOCK), 600_000);
  assert.equal(agentMs(call("a", { id: "a", background: true, end: { at: "2026-12-29T10:05:00Z", how: "finished", why: "" }, ms: 240_000 }), "finished", CLOCK), 240_000);
  assert.equal(agentMs(call("a", { id: "a", background: true, end: { at: "2026-12-29T10:05:00Z", how: "stopped", why: "" } }), "stopped", CLOCK), 300_000);
  assert.equal(agentMs(working, "cut", CLOCK, now(false, "2026-12-29T10:01:00Z")), 60_000);
  assert.ok(Number.isNaN(agentMs(working, "cut", CLOCK)));
  assert.deepEqual([42_000, 840_000, 4_680_000, 3_600_000, Number.NaN].map(agentTime), ["42s", "14 min", "1 h 18 min", "1 h", ""]);
  assert.deepEqual([1, 7].map(workingWords), ["1 agent working", "7 agents working"]);
});

test("how the agents that are over ended, in a line", () => {
  assert.equal(agentsWords(["finished", "failed", "finished", "cut", "unknown"]), "2 finished · 1 failed · 1 did not finish · 1 earlier");
  assert.equal(agentsWords(["unknown", "unknown"]), "2 earlier");
});
