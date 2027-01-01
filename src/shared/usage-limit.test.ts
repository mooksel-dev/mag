import assert from "node:assert/strict";
import { test } from "node:test";
import { limitOverText } from "./process-end.ts";
import { parseTranscript } from "./transcript.ts";
import type { Session, SessionInfo } from "./types.ts";
import { atAbout } from "./time.ts";
import { afterLimit, leftAtLimitWords, whyNotAnyMore, type GoesOn } from "./usage-limit.ts";

// What becomes of a turn the usage limit broke off, by what is left of it in the transcript and by the session's row.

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

const REFUSED: GoesOn = { at: "2030-01-01T08:00:00.000Z", after: "l1", model: "claude-opus-5-6", mode: "plan" };
const info = (patch: Partial<SessionInfo> = {}): SessionInfo => ({ model: "claude-opus-5-6", effort: "high", mode: "plan", contextSize: 0, ...patch });

test("a session goes on after the usage limit only as it was refused: with its model and its permission mode, and nothing asked", () => {
  const still = (patch: object) => whyNotAnyMore({ goesOn: REFUSED, status: "your-turn", info: info(), ...patch });
  assert.equal(still({}), null);
  assert.equal(still({ info: info({ effort: "low" }) }), null);
  assert.equal(still({ info: info({ model: "opus" }) }), null);
  assert.equal(still({ info: info({ model: "claude-sonnet-5-6" }) }), "model");
  assert.equal(still({ info: info({ mode: "acceptEdits" }) }), "mode");
  assert.equal(still({ info: undefined }), "model");
  assert.equal(still({ status: "needs-you" }), "asked");
  assert.equal(whyNotAnyMore({ status: "needs-you", info: info() }), null);
});

test("a session that does not go on by itself says when the limit ends, as long as a turn would only be refused", () => {
  const refusedUntil = { at: new Date(AT * 1000).toISOString(), model: "claude-opus-5-6" };
  const words = (patch: Partial<Session> = {}, now = NOW): string => leftAtLimitWords({ failed: true, refusedUntil, info: info(), leftAtLimit: "stopped", ...patch }, now);
  const why = "This does not go on by itself.";
  assert.equal(words(), `The limit ends ${atAbout(refusedUntil.at, NOW)}. ${why}`);
  assert.equal(words({}, new Date(AT * 1000)), why);
  // That was the limit of another model.
  assert.equal(words({ info: info({ model: "claude-sonnet-5-6" }) }), why);
  assert.equal(words({ refusedUntil: undefined }), why);
  assert.equal(words({ refusedUntil: undefined, leftAtLimit: undefined }), "");
});
