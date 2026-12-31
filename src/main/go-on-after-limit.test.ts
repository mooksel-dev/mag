import assert from "node:assert/strict";
import { test } from "node:test";
import { limitOverText } from "../shared/process-end.ts";
import { parseTranscript } from "../shared/transcript.ts";
import { afterLimit } from "./go-on.ts";

// What becomes of a turn the usage limit broke off, by what is left of it in the transcript.

const NOW = new Date("2030-01-02T10:00:00.000Z");
const AT = NOW.getTime() / 1000 + 3600;
const DAY = 24 * 3600;
const prompt = (text: string) => ({ type: "user", uuid: "p1", message: { role: "user", content: text } });
const STEP = { type: "assistant", uuid: "s1", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "count" } }] } };
const RESULT = { type: "user", uuid: "s2", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "12" }] } };
const refusal = (resetsAt: number) => ({ type: "assistant", uuid: "r1", isApiErrorMessage: true, error: "rate_limit", apiErrorStatus: 429, quotaLimits: { resetsAt }, message: { model: "<synthetic>", content: [{ type: "text", text: "You've hit your limit" }] } });
const after = (lines: readonly object[], resetsAt = AT) =>
  afterLimit(parseTranscript([...lines, refusal(resetsAt)].map(line => JSON.stringify({ timestamp: NOW.toISOString(), ...line })).join("\n")), NOW);
const GOES_ON = { at: new Date(AT * 1000).toISOString(), after: "r1" };

test("a turn whose beginning is lost does not go on by itself: nobody knows whether mag began it, or all of its steps", () => {
  assert.deepEqual(after([prompt("Count the till"), STEP, RESULT]), GOES_ON);
  assert.equal(after([]), "no-beginning");
  assert.equal(after([STEP, RESULT]), "no-beginning");
  assert.equal(after([prompt("Count the till"), STEP]), "open-step");
  assert.equal(after([prompt(limitOverText(undefined))]), "again");
});

test("a time that can be no end of a limit is not known, and its unit is not guessed", () => {
  const until = (resetsAt: number) => after([prompt("Count the till")], resetsAt);
  assert.deepEqual(until(NOW.getTime() / 1000 + 31 * DAY), { at: new Date(NOW.getTime() + 31 * DAY * 1000).toISOString(), after: "r1" });
  for (const none of [AT * 1000, NOW.getTime() / 1000 + 400 * DAY, NOW.getTime() / 1000, 3600]) assert.equal(until(none), "no-time");
});
