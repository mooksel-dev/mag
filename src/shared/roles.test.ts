import assert from "node:assert/strict";
import { test } from "node:test";
import { rolesOf } from "./roles.ts";
import { givesBesides, hasHandedOut, sourceWords } from "./source.ts";
import { dayOf, timeOf } from "./time.ts";
import type { Session, Source } from "./types.ts";

const at = (minute: number): string => new Date(Date.UTC(2030, 2, 12, 10, minute)).toISOString();
const row = (id: string, minute: number, more: Partial<Session> = {}): Session =>
  ({ id, topic: "refunds", name: id, createdAt: at(minute), lastActiveAt: at(minute), status: "your-turn", lastMessage: "", ...more });

test("each session it comes from has one row, by the strongest of its roles, and the tooltip says them all", () => {
  const release = row("release", 0, { hidden: true });
  const desk = row("desk", 0);
  const other = row("other", 1, { waits: [{ id: "prices", name: "prices" }] });
  const prices = row("prices", 2, { parent: "desk", by: "release" });
  const letter = row("letter", 2, { by: "release", topic: "warehouse" });
  const next = row("next", 5, { continues: "release", tookOver: ["prices"], tookWork: [{ session: "a", message: "m1" }, { session: "a", message: "m2" }] });
  const reads = (session: Session, all: readonly Session[]) => rolesOf(session, all).map(r => [r.is, r.name, r.note ?? ""]);
  const before = [release, desk, other, prices, letter];
  assert.deepEqual(reads(prices, before), [["Works for", "other", ""], ["Started by", "release", "closed"], ["Stands under", "desk", ""]]);
  assert.deepEqual(reads(prices, [...before, next]), [["Works for", "other", ""], ["Started by", "release", "closed"], ["Stands under", "next", ""]]);
  assert.deepEqual(reads(letter, before), [["Started by", "release", "closed"]]);
  assert.deepEqual(reads(desk, before), []);

  // The agent of one session started it there and waits for what comes of it: that is one session, and one row.
  const asks = row("asks", 0, { waits: [{ id: "counts", name: "counts" }] });
  const counts = row("counts", 1, { by: "asks" });
  assert.deepEqual(rolesOf(counts, [asks, counts]), [
    { is: "Works for", session: "asks", name: "asks", title: "This one waits for what comes of its work\nThe agent of this one started it\nIt is listed under this one while that is open" },
  ]);
  assert.deepEqual(reads(counts, [{ ...asks, waits: [] }, counts]), [["Started by", "asks", ""]]);

  assert.deepEqual(rolesOf(next, [...before, next]), [
    { is: "Took over", session: "release", name: "release", title: "It took the place of this one, with 1 session and 2 pieces of work\nIt started from the last words of this one", note: "closed" },
  ]);
  // Deleted, it is shown as deleted and leads nowhere, and nobody stands for it.
  assert.deepEqual(rolesOf(next, [desk, next]).map(r => [r.is, r.session, r.name]), [["Took over", "", ""]]);
  // From a report it took over the work alone, and not the place of the one that did it.
  const [continued, ...rest] = rolesOf(row("later", 6, { continues: "letter", tookWork: [{ session: "letter", message: "m1", report: "e1" }] }), before);
  assert.deepEqual([continued?.is, continued?.name, continued?.title, rest], ["Continues", "letter", "It started from a report of this one, and hears what else comes of that work", []]);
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
