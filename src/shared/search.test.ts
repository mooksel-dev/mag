import assert from "node:assert/strict";
import { test } from "node:test";
import { findTargets } from "./search.ts";
import type { Session, Topic } from "./types.ts";

const topic = (path: string, title: string, ...children: readonly Topic[]): Topic => ({ path, title, summary: "", children });
const session = (name: string, day: number, more: Partial<Session> = {}): Session =>
  ({ id: name, topic: "stock", name, createdAt: "", lastActiveAt: `2026-12-0${day}T09:00:00Z`, status: "closed", lastMessage: "", ...more });

test("jump to: a name that is just what was typed comes first, and within each step what is closed comes after what is open", () => {
  const tree = topic("", "Shop", topic("refunds", "Refunds", topic("refunds/rules", "Rules")), topic("stock", "Stock"));
  const sessions = [
    session("Refunds page", 1),
    session("Refunds by post", 5, { hidden: true }),
    session("Ask about refunds", 2),
    session("Old refunds", 6, { hidden: true }),
    session("refunds", 7, { hidden: true }),
    session("Letters", 3, { topic: "refunds" }),
    session("Calls", 8, { topic: "refunds", hidden: true }),
  ];
  const found = (query: string) => findTargets(tree, sessions, [], query).map(t => `${t.kind} ${t.name}`);
  assert.deepEqual(found(" Refunds "), [
    "topic Refunds",
    "session refunds",
    "session Refunds page",
    "session Refunds by post",
    "session Ask about refunds",
    "session Old refunds",
    "session Letters",
    "topic Rules",
    "session Calls",
  ]);
  // With nothing typed it is what was at work last, closed or not.
  assert.deepEqual(found("").slice(0, 3), ["session Calls", "session refunds", "session Old refunds"]);
});
