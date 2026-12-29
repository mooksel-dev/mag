import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgents, lastOf } from "./agents.ts";
import { agentsFolder, createTranscripts } from "./transcript.ts";

const line = (value: unknown): string => `${JSON.stringify(value)}\n`;
/** When the session's process began: before its agents wrote, or after they last did. */
const BEFORE = "2026-12-29T09:00:00Z";
const AFTER = "2026-12-29T11:00:00Z";
const own = (agent: string, value: Record<string, unknown>): string => line({ isSidechain: true, agentId: agent, ...value });
const step = (agent: string, uuid: string, name: string, input: Record<string, unknown>): string =>
  own(agent, { type: "assistant", uuid, timestamp: "2026-12-29T10:01:00Z", message: { content: [{ type: "tool_use", id: `x-${uuid}`, name, input }] } });

/** A conversation of a shop's session that sent two agents, and the folder the harness keeps them in. */
const setUp = () => {
  const dir = mkdtempSync(join(tmpdir(), "mag-agents-"));
  const transcript = join(dir, "talk.jsonl");
  const folder = agentsFolder(transcript);
  mkdirSync(folder, { recursive: true });
  const meta = (id: string, about: Record<string, unknown>) => writeFileSync(join(folder, `agent-${id}.meta.json`), JSON.stringify({ agentType: "general-purpose", model: "claude-opus-5-6", ...about }));
  const sends = (call: string, description: string) => line({ type: "assistant", uuid: `s-${call}`, timestamp: "2026-12-29T10:00:00Z", message: { content: [{ type: "tool_use", id: call, name: "Agent", input: { description } }] } });
  const launched = (call: string, agent: string) =>
    line({ type: "user", uuid: `l-${call}`, timestamp: "2026-12-29T10:00:01Z", message: { content: [{ type: "tool_result", tool_use_id: call, content: "Async agent launched successfully." }] }, toolUseResult: { status: "async_launched", agentId: agent } });
  writeFileSync(transcript, [line({ type: "user", uuid: "u1", timestamp: "2026-12-29T09:59:00Z", message: { content: "Count the stock" } }), sends("c1", "Count the shelves"), launched("c1", "a1"), sends("c2", "Count the coins")].join(""));
  meta("a1", { description: "Count the shelves", toolUseId: "c1" });
  meta("a2", { description: "Count the coins", toolUseId: "c2" });
  meta("a3", { description: "Count the cellar", toolUseId: "x-s3", parentAgentId: "a1" });
  const file = (id: string) => join(folder, `agent-${id}.jsonl`);
  writeFileSync(file("a1"), [own("a1", { type: "user", uuid: "t1", timestamp: "2026-12-29T10:00:02Z", message: { content: "Count the shelves." } }), step("a1", "s1", "Bash", { command: "ls shelves" })].join(""));
  writeFileSync(file("a2"), own("a2", { type: "user", uuid: "t2", timestamp: "2026-12-29T10:00:02Z", message: { content: "Count the coins." } }));
  writeFileSync(file("a3"), [own("a3", { type: "user", uuid: "t3", timestamp: "2026-12-29T10:02:00Z", message: { content: "Count the cellar." } }), step("a3", "s4", "Read", { file_path: "/shop/cellar.txt" })].join(""));
  const transcripts = createTranscripts();
  const agents = createAgents({ readFile: transcripts.readFile });
  return {
    dir,
    transcript,
    folder,
    file,
    agents,
    items() {
      return transcripts.readFile("talk", transcript).items;
    },
  };
};

test("the last step an agent began, and when it last wrote, are read from the end of its file", () => {
  const { dir, file } = setUp();
  try {
    assert.deepEqual(lastOf(file("a1"), "a1"), { step: "Running ls shelves", at: "2026-12-29T10:01:00Z" });
    assert.deepEqual(lastOf(file("a2"), "a2"), { step: "", at: "2026-12-29T10:00:02Z" });
    // What it got back since, a long line of the harness's own after it, and half a line being written.
    appendFileSync(
      file("a1"),
      [
        step("a1", "s2", "Read", { file_path: "/shop/shelves/top.txt" }),
        own("a1", { type: "user", uuid: "r2", timestamp: "2026-12-29T10:03:00Z", message: { content: [{ type: "tool_result", tool_use_id: "x-s2", content: "empty" }] } }),
        line({ type: "api-request-blob", blob: "x".repeat(300_000) }),
        "{\"type\":\"assistant\",\"agentId\":\"a1\",\"mess",
      ].join(""),
    );
    assert.deepEqual(lastOf(file("a1"), "a1"), { step: "Reading top.txt", at: "2026-12-29T10:03:00Z" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("what the agents that have not ended do now, and whether the session's process may still run them", () => {
  const { dir, folder, file, agents, items } = setUp();
  try {
    const seen = agents.now(items(), [folder], BEFORE);
    assert.deepEqual(seen.now, {
      c1: { id: "a1", step: "Running ls shelves", at: "2026-12-29T10:01:00Z", alive: true },
      // The session waits for this one: its call has no id yet, the harness's note of it has the call.
      c2: { id: "a2", step: "", at: "2026-12-29T10:00:02Z", alive: true },
    });
    // The process began after they last wrote, or there is none: nothing runs them.
    assert.deepEqual(Object.values(agents.now(items(), [folder], AFTER).now).map(a => a.alive), [false, false]);
    assert.deepEqual(Object.values(agents.now(items(), [folder], "").now).map(a => a.alive), [false, false]);
    assert.equal(agents.now(items(), [folder], BEFORE).stamp, seen.stamp);
    appendFileSync(file("a1"), step("a1", "s2", "Read", { file_path: "/shop/shelves/top.txt" }));
    const next = agents.now(items(), [folder], BEFORE);
    assert.notEqual(next.stamp, seen.stamp);
    assert.equal(next.now.c1?.step, "Reading top.txt");
    // One the harness has no file of is not said to work.
    assert.deepEqual(agents.now(items(), [join(dir, "nowhere")], BEFORE).now.c1, { id: "", step: "", at: "", alive: false });
    assert.deepEqual(agents.now([], [folder], BEFORE), { stamp: "", now: {} });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an agent's conversation, by its id or by the call that sent it, with how it stands", () => {
  const { dir, folder, file, agents, items } = setUp();
  try {
    const there = { runs: true, working: true };
    const shelves = agents.read("a1", [folder], items(), BEFORE, there);
    assert.deepEqual([shelves.id, shelves.name, shelves.type, shelves.model, shelves.parent, shelves.state, shelves.gone], ["a1", "Count the shelves", "general-purpose", "claude-opus-5-6", "", "working", false]);
    assert.deepEqual(shelves.items.map(i => i.kind), ["user", "tool"]);
    assert.equal(shelves.call?.id, "c1");
    assert.equal(shelves.self?.step, "Running ls shelves");
    assert.equal(agents.read("c2", [folder], items(), BEFORE, there).id, "a2");
    assert.equal(agents.read("a1", [folder], items(), "", { runs: false, working: false }).state, "cut");
    // One that an agent sent stands as that agent's own conversation says.
    appendFileSync(file("a1"), [step("a1", "s3", "Agent", { description: "Count the cellar" }), own("a1", { type: "user", uuid: "r3", timestamp: "2026-12-29T10:02:00Z", message: { content: [{ type: "tool_result", tool_use_id: "x-s3", content: "Async agent launched successfully.\nagentId: a3 (internal ID)" }] } })].join(""));
    const cellar = agents.read("a3", [folder], items(), BEFORE, there);
    assert.deepEqual([cellar.name, cellar.parent, cellar.state, cellar.call?.id], ["Count the cellar", "a1", "working", "x-s3"]);
    assert.deepEqual(Object.keys(agents.read("a1", [folder], items(), BEFORE, there).now), ["x-s3"]);
    assert.equal(agents.read("a3", [folder], items(), BEFORE, there).stamp, cellar.stamp);
    assert.equal(agents.read("a9", [folder], items(), BEFORE, there).gone, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an agent that hands its report back is said to report, not to run a tool", () => {
  const { dir, file } = setUp();
  try {
    appendFileSync(file("a1"), step("a1", "s9", "SubagentHandback", { message: "Three shelves." }));
    assert.equal(lastOf(file("a1"), "a1").step, "Reporting");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
