import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHeard } from "./heard.ts";

test("what the harness said is written down without anything that was written or run", () => {
  const file = join(mkdtempSync(join(tmpdir(), "mag-heard-")), "heard.log");
  const heard = createHeard(file, () => new Date("2026-12-24T10:00:00Z"));
  heard.note(
    "1",
    {
      hook_event_name: "Stop",
      session_id: "h",
      last_assistant_message: "The key is shop-key-4f9a71c2",
      prompt: "a secret",
      tool_input: { command: "cat ~/.ssh/id" },
      background_tasks: [{ id: "b", type: "shell", command: "pnpm dev" }],
      session_crons: [{ id: "c", prompt: "look again" }],
    },
    { was: "working", now: "your-turn" },
  );
  heard.note("1", { hook_event_name: "PostToolUse", session_id: "h", agent_id: "a", agent_type: "general-purpose" }, { was: "your-turn", now: "your-turn" });
  heard.note("1", { hook_event_name: "StopFailure", session_id: "h" }, { was: "your-turn", left: "between two turns" });
  assert.deepEqual(readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line) as unknown), [
    { at: "2026-12-24T10:00:00.000Z", session: "1", event: "Stop", runs: ["shell"], timers: 1, was: "working", now: "your-turn" },
    { at: "2026-12-24T10:00:00.000Z", session: "1", event: "PostToolUse", agent: "general-purpose", was: "your-turn", now: "your-turn" },
    { at: "2026-12-24T10:00:00.000Z", session: "1", event: "StopFailure", was: "your-turn", left: "between two turns" },
  ]);
});

test("the file of what was heard does not grow for ever: one full file is kept beside it", () => {
  const file = join(mkdtempSync(join(tmpdir(), "mag-heard-")), "heard.log");
  writeFileSync(file, "x".repeat(2_000_001));
  createHeard(file).note("1", { hook_event_name: "Stop", session_id: "h" }, {});
  assert.equal(readFileSync(`${file}.1`, "utf8").length, 2_000_001);
  assert.equal(readFileSync(file, "utf8").split("\n").length, 2);
  assert.equal(existsSync(`${file}.2`), false);
});
