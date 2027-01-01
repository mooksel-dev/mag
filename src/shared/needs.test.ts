import { test } from "node:test";
import assert from "node:assert/strict";
import { askedBefore, isOpen, openNeeds, ownWords, startsWith } from "./needs.ts";
import type { Need, Session } from "./types.ts";

test("what a message quotes is not the person's own word", () => {
  assert.equal(ownWords("> Shall I open a session for it?\nNo"), "No");
});

const proposed = (id: string, at: string): Need => ({ id, kind: "start", text: `Session ${id}`, at });

test("while a session works, what it proposed before can still be answered; what it proposes now waits for the end of the turn", () => {
  const needs = [proposed("before", "2026-01-01T10:00:00.000Z"), proposed("now", "2026-01-01T10:09:00.000Z")];
  const session = { status: "working", began: "2026-01-01T10:05:00.000Z", needs } as unknown as Session;
  const ids = (s: Session) => openNeeds(s).map(n => n.id);
  assert.deepEqual(ids(session), ["before"]);
  assert.deepEqual(ids({ ...session, status: "needs-you" }), ["before"]);
  assert.deepEqual(ids({ ...session, status: "your-turn" }), ["before", "now"]);
  assert.deepEqual(ids({ ...session, began: undefined }), []);
  // Not in a turn: its process starts, asks something before it has started, or does a /compact.
  assert.deepEqual(ids({ ...session, status: "starting" }), ["before", "now"]);
  assert.deepEqual(ids({ ...session, status: "needs-you", onlyOpens: true }), ["before", "now"]);
  assert.deepEqual(ids({ ...session, compacting: "2026-01-01T10:10:00.000Z" }), ["before", "now"]);
});

test("a proposed session starts with what the agent picked, or with what the person picked instead, and then without the agent's reason", () => {
  const agentPick = { model: "claude-opus-5-6", effort: "high", why: "the rules are not written down" };
  const start = { topic: "pay", message: "Look into refunds", options: { model: "opus", effort: "high", mode: "auto" as const }, agentPick };
  assert.deepEqual(startsWith(start), { options: start.options, agentPick });
  assert.deepEqual(startsWith(start, { model: "sonnet" }), { options: { ...start.options, model: "sonnet" } });
  assert.deepEqual(startsWith(start, { effort: "low" }), { options: { ...start.options, effort: "low" } });
  assert.deepEqual(startsWith(start, { model: "opus" }).agentPick, agentPick);
});

test("a question kept by a mag of before is read, and waits for nobody", () => {
  const asked: Need = { id: "n1", kind: "ask", text: "Which bank?", options: ["One", "Two"], at: "2026-01-01T10:00:00.000Z" };
  const needs = [asked, { ...asked, id: "s1", kind: "seen" as const }, { ...proposed("old", "2026-01-01T10:00:00.000Z"), past: {} }, proposed("new", "2026-01-01T10:01:00.000Z")];
  assert.deepEqual(needs.map(isOpen), [false, false, false, true]);
  assert.deepEqual(openNeeds({ status: "your-turn", needs } as unknown as Session).map(n => n.id), ["new"]);
  // Its words are still in the chat: some of them stand nowhere else.
  assert.deepEqual(askedBefore({ needs } as unknown as Session).map(n => n.id), ["n1"]);
});
