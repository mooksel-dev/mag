import assert from "node:assert/strict";
import { test } from "node:test";
import { whyNotAnyMore, type GoesOn } from "./process-end.ts";
import type { SessionInfo } from "./types.ts";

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
