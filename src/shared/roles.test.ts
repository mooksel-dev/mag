import assert from "node:assert/strict";
import { test } from "node:test";
import { rolesOf } from "./roles.ts";
import { givesBesides, hasHandedOut, sourceWords } from "./source.ts";
import { dayOf, timeOf } from "./time.ts";
import type { Session, Source } from "./types.ts";

const at = (minute: number): string => new Date(Date.UTC(2030, 2, 12, 10, minute)).toISOString();
const row = (id: string, minute: number, more: Partial<Session> = {}): Session =>
  ({ id, topic: "refunds", name: id, createdAt: at(minute), lastActiveAt: at(minute), status: "your-turn", lastMessage: "", ...more });

test("a session's roles are told apart: what it stands under, who started it, whose work it does, what it goes on from and what it took over", () => {
  const release = row("release", 0, { hidden: true });
  const desk = row("desk", 0);
  const other = row("other", 1, { waits: [{ id: "prices", name: "prices" }] });
  const prices = row("prices", 2, { parent: "desk", by: "release" });
  const letter = row("letter", 2, { by: "release", topic: "warehouse" });
  const next = row("next", 5, { continues: "release", tookOver: ["prices"], tookWork: [{ session: "a", message: "m1" }, { session: "a", message: "m2" }] });
  const reads = (session: Session, all: readonly Session[]) => rolesOf(session, all).map(r => [r.is, r.name, r.note ?? ""]);
  const before = [release, desk, other, prices, letter];
  assert.deepEqual(reads(prices, before), [["Stands under", "desk", ""], ["Started by", "release", ""], ["Works for", "other", ""]]);
  assert.deepEqual(reads(prices, [...before, next]), [["Stands under", "next", ""], ["Started by", "release", ""], ["Works for", "other", ""]]);
  assert.deepEqual(reads(letter, before), [["Started by", "release", ""]]);
  assert.deepEqual(reads(next, [...before, next]), [["Continues", "release", ""], ["Took over", "1 session, 2 pieces of work", ""]]);
  // Deleted, it is shown as deleted, and nobody stands for it.
  assert.deepEqual(reads(next, [desk, next]), [["Continues", "", ""], ["Took over", "1 session, 2 pieces of work", ""]]);
  assert.deepEqual(reads(desk, before), []);
  // One that is deleted leads nowhere, whatever the row says beside it.
  assert.deepEqual(rolesOf(next, [desk, next]).map(r => r.session), ["", ""]);
  const [continued] = rolesOf(row("later", 6, { continues: "letter", tookWork: [{ session: "letter", message: "m1", report: "e1" }] }), before);
  assert.deepEqual([continued?.name, continued?.title], ["letter", "It started from a report of this one"]);
});

test("the line above the box names what the new session goes on from", () => {
  const source: Source = { kind: "session", session: "a", name: "Refund rules", said: "Paid in 14 days.", at: "2030-03-12T10:00:00Z", item: "x", topic: "refunds", cwd: "", children: [], work: [], reports: [] };
  const line = (more: Partial<Source>) => Object.values(sourceWords({ ...source, ...more }));
  const day = `${dayOf(source.at)}, ${timeOf(source.at)}`;
  assert.deepEqual(line({}), ["Continued from", `its answer of ${day}`]);
  assert.deepEqual(line({ said: "" }), ["Continued from", ""]);
  assert.deepEqual(line({ kind: "report" }), ["Continued from the report of", day]);
  assert.deepEqual(line({ kind: "coordinator" }), ["Takes over coordination from", `its answer of ${day}`]);
  assert.deepEqual([dayOf("2030-03-12T10:00:00Z", new Date("2030-05-01T00:00:00Z")), dayOf("2030-03-12T10:00:00Z", new Date("2031-05-01T00:00:00Z"))], ["12 March", "12 March 2030"]);
  assert.deepEqual((["session", "report", "coordinator"] as const).map(kind => givesBesides({ ...source, kind })), ["the last answer of Refund rules", "the report of Refund rules", "the last answer of Refund rules and what it had out"]);
  assert.deepEqual([hasHandedOut(source), hasHandedOut({ ...source, children: ["b"] })], [false, true]);
});
