import { test } from "node:test";
import assert from "node:assert/strict";
import { badgeOf, cutOffByQuit } from "./quit.ts";
import type { Schedule, Session } from "./types.ts";

const session = (patch: Partial<Session>): Session => ({
  id: "a",
  topic: "",
  name: "A",
  createdAt: "2026-12-22T08:00:00.000Z",
  lastActiveAt: "2026-12-22T08:00:00.000Z",
  status: "your-turn",
  lastMessage: "",
  ...patch,
});

const schedule = (patch: Partial<Schedule>): Schedule => ({
  title: "Digest",
  when: "0 9 * * *",
  recipe: "Go",
  id: "schedules/digest.md",
  topic: "",
  file: "/w/.mag/topics/schedules/digest.md",
  on: true,
  held: false,
  problem: "",
  next: "2026-12-23T08:00:00.000Z",
  note: "",
  ...patch,
});

const TIMER = { id: "t", type: "timer", label: "check the oven" };
const SERVER = { id: "s", type: "shell", label: "dev server" };

test("quitting asks nothing when nothing would stop", () => {
  assert.equal(cutOffByQuit([], []), "");
  assert.equal(cutOffByQuit([session({}), session({ status: "closed" }), session({ hidden: true, status: "closed" })], []), "");
  assert.equal(cutOffByQuit([], [schedule({ on: false, next: "" }), schedule({ when: "", next: "" })]), "");
});

test("quitting names what stops and that it goes on: turns, questions, timers and what runs behind a session", () => {
  assert.equal(cutOffByQuit([session({ status: "working" })], []), "1 session is still going. It stops now and goes on by itself when you open mag again.");
  assert.equal(
    cutOffByQuit(
      [session({ status: "needs-you" }), session({ background: [TIMER] }), session({ background: [SERVER] }), session({})],
      [schedule({})],
    ),
    "3 sessions are still going. They stop now and go on by themselves when you open mag again. 1 schedule will not run until you open mag again.",
  );
  assert.equal(cutOffByQuit([session({ status: "working" })], [], "you open this workspace again"), "1 session is still going. It stops now and goes on by itself when you open this workspace again.");
  // Also behind an answer that was not read.
  const agent = { id: "a", type: "subagent", label: "the fix" };
  assert.equal(cutOffByQuit([session({ unread: true, background: [agent] }), session({ unread: true, background: [TIMER] })], []), "2 sessions are still going. They stop now and go on by themselves when you open mag again.");
  assert.equal(cutOffByQuit([], [schedule({}), schedule({})]), "2 schedules will not run until you open mag again.");
});

test("the Dock shows how many sessions wait for the person", () => {
  assert.equal(badgeOf([session({}), session({ status: "working" }), session({ unread: true })]), "");
  assert.equal(badgeOf([session({ status: "needs-you" }), session({ status: "needs-you" })]), "2");
});
