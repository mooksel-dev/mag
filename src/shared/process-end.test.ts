import { test } from "node:test";
import assert from "node:assert/strict";
import { isToldByMessage, unsentWords, type Ended } from "./process-end.ts";
import type { Unsent } from "./types.ts";

const AT = "2026-12-24T12:00:00.000Z";
const LOST: Unsent = { id: "m1", text: "Order glue", at: AT };
const UNCLEAR: Unsent = { id: "m2", text: "Issue a refund for order 7", at: AT, unclear: true };
const ended = (why: Ended["why"], more: Partial<Ended> = {}): Ended => ({ why, said: "", at: AT, ...more });
const CUT = { was: { status: "working", background: [] } } as const;

test("a message that may not have reached Claude says what ended while it was on its way, and what to look at before it is sent again", () => {
  const told = (what: string) => `May not have reached Claude: ${what} while it was on its way. Look at what is done before you send it again.`;
  assert.equal(unsentWords(UNCLEAR, ended("mag", CUT)), told("mag was closed"));
  // mag was closed first, and the process did not start after that.
  assert.equal(unsentWords(UNCLEAR, ended("start", CUT)), told("mag was closed"));
  assert.equal(unsentWords(UNCLEAR, ended("work")), told("Claude Code ended"));
  // Beside the next process nobody knows any more which it was.
  assert.equal(unsentWords(UNCLEAR), told("mag or Claude Code was closed"));
  assert.equal(unsentWords(LOST, ended("mag")), "Did not reach Claude");
});

test("that mag was closed is said once, by the message it left in doubt; a process that ended by itself says more than that", () => {
  assert.equal(isToldByMessage(ended("mag", CUT), [LOST, UNCLEAR]), true);
  assert.deepEqual([[], [LOST]].map(unsent => isToldByMessage(ended("mag", CUT), unsent)), [false, false]);
  assert.deepEqual([ended("work"), ended("start", CUT), ended("missing", CUT)].map(e => isToldByMessage(e, [UNCLEAR])), [false, false, false]);
});
