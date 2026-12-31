import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionsFrom } from "./results.ts";
import { buildTree, nested } from "./tree.ts";
import type { Session } from "./types.ts";
import { aboveOf, isOf, isUnder, leadOf, ownerOf, workTakerOf } from "./whose.ts";

const at = (minute: number): string => new Date(Date.UTC(2030, 2, 12, 10, minute)).toISOString();
const row = (id: string, minute: number, more: Partial<Session> = {}): Session =>
  ({ id, topic: "refunds", name: id, createdAt: at(minute), lastActiveAt: at(minute), status: "your-turn", lastMessage: "", ...more });

// "release" gave work out and was closed; "second" took "prices" over, and was closed too; "third" took over what "second" had.
const RELEASE = row("release", 0, { hidden: true });
const PRICES = row("prices", 1, { parent: "release", by: "release" });
const LETTER = row("letter", 2, { parent: "release" });
const STOCK = row("stock", 3, { by: "release", topic: "warehouse" });
const SECOND = row("second", 10, { continues: "release", tookOver: ["prices", "letter"], tookWork: [{ session: "stock", message: "m1" }], hidden: true });
const THIRD = row("third", 20, { continues: "second", tookOver: ["prices"], tookWork: [{ session: "stock", message: "m1" }] });
const ALL = [RELEASE, PRICES, LETTER, STOCK, SECOND, THIRD];

test("a session is the one's that took it over last and is not deleted, else the one's it was started from", () => {
  assert.deepEqual([PRICES, LETTER, STOCK].map(s => ownerOf(s, ALL)), ["third", "second", "release"]);
  assert.deepEqual([PRICES, LETTER, STOCK].map(s => ownerOf(s, [RELEASE, PRICES, LETTER, STOCK, SECOND])), ["second", "second", "release"]);
  assert.deepEqual([PRICES, LETTER, STOCK].map(s => ownerOf(s, [RELEASE, PRICES, LETTER, STOCK])), ["release", "release", "release"]);
  assert.deepEqual([PRICES, LETTER, STOCK, row("mine", 4, { parent: "release" })].map(s => leadOf(s, ALL)), ["third", "second", "release", undefined]);
  assert.deepEqual(["third", "second", "release"].map(id => isOf(PRICES, id, ALL)), [true, false, false]);
  // What it wrote to those before was a report, and stays one.
  assert.deepEqual(["third", "second", "release", "stock"].map(id => isUnder(PRICES, id, ALL)), [true, true, true, false]);
  assert.deepEqual(aboveOf(PRICES, ALL), ["third", "second", "release"]);
});

test("a piece of given work is the one's that took it over last; another piece of the same session is not touched", () => {
  assert.equal(workTakerOf({ session: "stock", message: "m1" }, ALL), "third");
  assert.equal(workTakerOf({ session: "stock", message: "m1" }, ALL.filter(s => s !== THIRD)), "second");
  assert.equal(workTakerOf({ session: "stock", message: "m2" }, ALL), undefined);
});

test("in the tree and in the panel the children stand under the one that took them over, and by themselves when that one is closed", () => {
  const depths = (sessions: readonly Session[]) => nested(sessions.filter(s => s.topic === "refunds" && !s.hidden), sessions).map(r => [r.session.id, r.depth]);
  assert.deepEqual(depths(ALL), [["letter", 0], ["third", 0], ["prices", 1]]);
  assert.deepEqual(depths(ALL.map(s => (s === THIRD ? { ...s, hidden: true } : s))), [["prices", 0], ["letter", 0]]);
  // The one before is opened again: it takes nothing back.
  assert.deepEqual(depths(ALL.map(s => (s === RELEASE ? { ...s, hidden: false } : s))), [["release", 0], ["letter", 0], ["third", 0], ["prices", 1]]);
  const from = (session: Session) => sessionsFrom(session, ALL).open.map(s => s.id);
  assert.deepEqual([from(THIRD), from(SECOND), from(RELEASE)], [["prices"], ["letter"], ["stock"]]);
  const tree = buildTree({
    root: { path: "", title: "Shop", summary: "", children: [{ path: "refunds", title: "Refunds", summary: "", children: [] }] },
    sessions: ALL,
    schedules: [],
    filter: "day",
    now: Date.parse(at(30)),
    folded: {},
    foldedSessions: { third: true },
    expanded: new Set(),
    selectedTopic: null,
    keep: null,
    held: [],
  });
  assert.deepEqual(tree.nodes[0]?.rows.map(r => [r.session.id, r.group?.hidden.map(s => s.id)]), [["letter", undefined], ["third", ["prices"]]]);
});

test("rows that name each other hide nobody", () => {
  const a = row("a", 1, { tookOver: ["b"] });
  const b = row("b", 2, { tookOver: ["a"] });
  const c = row("c", 3, { parent: "b", tookOver: ["b", "c"] });
  assert.deepEqual(nested([a, b, c]).map(r => [r.session.id, r.depth]), [["b", 0], ["a", 1], ["c", 1]]);
});
