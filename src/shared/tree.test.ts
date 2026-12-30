import { test } from "node:test";
import assert from "node:assert/strict";
import { findTargets } from "./search.ts";
import { buildTree, canDrop, countMarks, mayMove, movedKeys, movedBy, movedPath, nested, parentOf, spotOn, type TreeInput } from "./tree.ts";
import type { Schedule, Session, Topic } from "./types.ts";

const topic = (path: string, ...children: readonly Topic[]): Topic => ({
  path,
  title: path.split("/").pop() || "work",
  summary: "",
  children,
});

const session = (id: string, at: string, patch: Partial<Session> = {}): Session => ({
  id,
  topic: at,
  name: id,
  createdAt: "2026-12-01T00:00:00Z",
  lastActiveAt: "2026-12-01T00:00:00Z",
  status: "closed",
  lastMessage: "",
  ...patch,
});

const ROOT = topic("", topic("mag", topic("mag/core"), topic("mag/docs"), topic("mag/ui")), topic("shop", topic("shop/arch")), topic("life"));

const input = (patch: Partial<TreeInput>): TreeInput => ({
  root: ROOT,
  sessions: [],
  schedules: [],
  filter: "active",
  folded: {},
  expanded: new Set(),
  fresh: [],
  here: "",
  selectedTopic: null,
  keep: null,
  ...patch,
});

const SESSIONS = [
  session("a", "mag/ui"),
  session("b", "mag/core", { status: "needs-you" }),
  session("c", "shop/arch"),
  session("old", "mag/ui", { hidden: true }),
];

test("Active keeps the branches with active sessions; a parent with one branch is written on its line", () => {
  const tree = buildTree(input({ sessions: SESSIONS }));
  assert.deepEqual(tree.nodes.map(n => [...n.lead.map(t => t.path), n.topic.path]), [["mag"], ["shop", "shop/arch"]]);
  assert.deepEqual(tree.nodes[0].kids.map(n => n.topic.path), ["mag/core", "mag/ui"]);
  assert.deepEqual([tree.quietTopics, tree.putAway], [2, 1]);
});

test("All is the same tree in the same order, with the quiet topics and the put-away sessions added", () => {
  const tree = buildTree(input({ sessions: SESSIONS, filter: "all" }));
  assert.deepEqual(tree.nodes.map(n => n.topic.path), ["mag", "shop/arch", "life"]);
  assert.deepEqual(tree.nodes[0].kids.map(n => n.topic.path), ["mag/core", "mag/docs", "mag/ui"]);
  assert.deepEqual(tree.nodes[0].kids[2].rows.map(r => r.session.id), ["a", "old"]);
  assert.equal(tree.quietTopics, 0);
});

test("a folded branch lists nothing and still reports what is in it", () => {
  const tree = buildTree(input({ sessions: SESSIONS, folded: { mag: true } }));
  assert.deepEqual([tree.nodes[0].open, tree.nodes[0].kids.length, countMarks(tree.nodes[0].live).needs], [false, 0, 1]);
});

test("a session that answered while its agent works counts as not read and as at work", () => {
  const [some] = SESSIONS;
  const counted = countMarks([{ ...some, status: "your-turn", unread: true, background: [{ id: "a", type: "subagent", label: "the fix" }] }]);
  assert.deepEqual([counted.unread, counted.working, counted.done], [1, 1, 0]);
});

test("the topic the person is in stays in Active, and has its own line", () => {
  const tree = buildTree(input({ sessions: SESSIONS, here: "life", selectedTopic: "life" }));
  assert.ok(tree.nodes.some(n => n.topic.path === "life"));
  const onShop = buildTree(input({ sessions: SESSIONS, here: "shop", selectedTopic: "shop" }));
  assert.deepEqual(onShop.nodes[1].topic.path, "shop");
});

test("a topic just made stays in Active, its branch open, until it had a session", () => {
  const made = (sessions: readonly Session[]) => buildTree(input({ sessions, fresh: ["shop/arch"] })).nodes;
  assert.deepEqual(made([]).map(n => [...n.lead, n.topic].map(t => t.path)), [["shop", "shop/arch"]]);
  assert.deepEqual(made([session("done", "shop/arch", { hidden: true })]), []);
});

test("three put-away sessions are listed, the newest first, and the rest are counted", () => {
  const away = [1, 2, 3, 4, 5].map(n => session(`o${n}`, "life", { hidden: true, lastActiveAt: `2026-12-0${n}T00:00:00Z` }));
  const life = (expanded: ReadonlySet<string>) =>
    buildTree(input({ sessions: away, filter: "all", folded: { life: false }, expanded })).nodes.find(n => n.topic.path === "life");
  assert.deepEqual(life(new Set())?.rows.map(r => r.session.id), ["o5", "o4", "o3"]);
  assert.equal(life(new Set())?.rest, 2);
  assert.equal(life(new Set(["life"]))?.rows.length, 5);
});

test("a child stands under its parent, each a step further in; under a closed one it stands with the next above", () => {
  const all = [
    session("p", "x"),
    session("q", "x"),
    session("kid", "x", { parent: "p" }),
    session("grandkid", "x", { parent: "kid" }),
    session("orphan", "x", { parent: "gone" }),
    session("second", "x", { parent: "p" }),
  ];
  const rows = nested(all);
  assert.deepEqual(rows.map(r => [r.session.id, r.depth]), [["p", 0], ["kid", 1], ["grandkid", 2], ["second", 1], ["q", 0], ["orphan", 0]]);
  const without = nested(all.filter(s => s.id !== "kid"), all);
  assert.deepEqual(without.map(r => [r.session.id, r.depth]), [["p", 0], ["grandkid", 1], ["second", 1], ["q", 0], ["orphan", 0]]);
});

test("a session of a topic whose folder is gone is still listed", () => {
  assert.deepEqual(buildTree(input({ sessions: [session("lost", "was/here")] })).rows.map(r => r.session.id), ["lost"]);
});

test("jump to: names first, then places; every word has to match", () => {
  const sessions = [session("Fix core tests", "mag/ui"), session("Diagram", "mag/core")];
  assert.deepEqual(findTargets(ROOT, sessions, [], "core").map(t => t.name), ["core", "Fix core tests", "Diagram"]);
  assert.deepEqual(findTargets(ROOT, sessions, [], "mag dia").map(t => t.name), ["Diagram"]);
  assert.deepEqual(findTargets(ROOT, sessions, [], "", "topic").length, 8);
});

const schedule = (id: string, patch: Partial<Schedule> = {}): Schedule => ({
  id,
  topic: id.split("/").slice(0, -2).join("/"),
  title: id,
  when: "0 9 * * *",
  recipe: "Go",
  file: "",
  on: true,
  held: false,
  problem: "",
  next: "",
  note: "",
  ...patch,
});

test("a schedule has no row of its own: its latest run is a session of the topic, named by it", () => {
  const on = schedule("life/schedules/digest.md");
  const sessions = [
    session("run 1", "life", { schedule: on.id, hidden: true, createdAt: "2026-12-01T09:00:00Z" }),
    session("run 2", "life", { schedule: on.id, createdAt: "2026-12-02T09:00:00Z" }),
    session("moved run", "mag", { schedule: on.id }),
    session("plain", "life", { schedule: "life/schedules/gone.md" }),
    session("from the run", "life", { parent: "run 2", createdAt: "2026-12-03T09:00:00Z" }),
  ];
  const life = (patch: Partial<TreeInput>) =>
    buildTree(input({ sessions, schedules: [on], folded: { life: false }, ...patch })).nodes.find(n => n.topic.path === "life");
  assert.deepEqual(life({})?.rows.map(r => [r.session.id, r.depth, r.run?.schedule.id]), [["plain", 0, undefined], ["run 2", 0, on.id], ["from the run", 1, undefined]]);
  // The old runs are on the schedule's page, also under All; the one on screen has a row.
  assert.deepEqual(life({ filter: "all" })?.rows.map(r => r.session.id), ["plain", "run 2", "from the run"]);
  assert.deepEqual(life({ keep: "run 1" })?.rows.map(r => r.session.id), ["plain", "run 2", "from the run", "run 1"]);
  assert.equal(buildTree(input({ sessions, schedules: [on] })).putAway, 0);
  // A topic whose schedule waits for its time is active, though there is nothing under it yet.
  assert.deepEqual(buildTree(input({ schedules: [on, schedule("shop/schedules/report.md", { on: false })] })).nodes.map(n => [n.topic.path, n.rows.length]), [["life", 0]]);
});

test("older runs have a row while they work, ask, or once the person wrote there; the rest is a number at the latest", () => {
  const hourly = schedule("life/schedules/hourly.md");
  const at = (h: number) => `2026-12-02T0${h}:00:00Z`;
  const run = (h: number, patch: Partial<Session> = {}) => session(`run ${h}`, "life", { schedule: hourly.id, createdAt: at(h), unread: true, ...patch });
  const asked = { id: "p1", kind: "start", text: "Refunds", at: "" } as const;
  const sessions = [run(1, { status: "needs-you" }), run(2, { talked: true }), run(3), run(4, { unread: false }), run(5, { needs: [asked] }), run(6), run(7)];
  const rows = (patch: Partial<TreeInput>) => buildTree(input({ sessions, schedules: [hourly], ...patch })).nodes[0]?.rows ?? [];
  assert.deepEqual(rows({}).map(r => [r.session.id, r.run?.more]), [["run 7", 2], ["run 5", 0], ["run 2", 0], ["run 1", 0]]);
  assert.equal(rows({ keep: "run 3" }).some(r => r.session.id === "run 3"), true);
});

test("a topic goes under any topic but itself, those in it, and the one it is under already", () => {
  assert.deepEqual(["", "mag", "shop/arch"].map(parentOf), ["", "", "shop"]);
  assert.equal(mayMove("shop/arch", "mag"), true);
  assert.equal(mayMove("shop/arch", ""), true);
  assert.equal(mayMove("shop/arch", "shop"), false);
  assert.equal(mayMove("mag", ""), false);
  assert.equal(mayMove("mag", "mag"), false);
  assert.equal(mayMove("mag", "mag/ui"), false);
  // A name that only begins alike is another topic.
  assert.equal(mayMove("mag", "magnet"), true);
  assert.equal(mayMove("", "mag"), false);
});

test("after a move the topic's path and those below it are other ones, and no other", () => {
  const now = (path: string) => movedPath(path, "shop", "mag/shop-2");
  assert.deepEqual(["shop", "shop/arch", "shop/schedules/report.md", "shopping", "mag", ""].map(now), ["mag/shop-2", "mag/shop-2/arch", "mag/shop-2/schedules/report.md", "shopping", "mag", ""]);
  assert.deepEqual(movedKeys({ shop: true, "shop/arch": false, life: true }, "shop", "life/shop"), { "life/shop": true, "life/shop/arch": false, life: true });
});

const DRAGGED = { kind: "session", id: "s", topic: "mag" } as const;
const row = (path: string, head = path) => ({ kind: "topic", path, head }) as const;

test("a row can be dropped where it would come to another place", () => {
  assert.equal(canDrop(DRAGGED, { at: "in", by: "shop" }), true);
  assert.equal(canDrop(DRAGGED, { at: "in", by: "" }), true);
  assert.equal(canDrop(DRAGGED, { at: "in", by: "mag" }), false);
  assert.equal(canDrop(row("mag/ui"), { at: "in", by: "shop" }), true);
  assert.equal(canDrop(row("mag/ui"), { at: "in", by: "mag" }), false);
  assert.equal(canDrop(row("mag"), { at: "in", by: "mag/ui" }), false);
  assert.equal(canDrop(row("mag"), { at: "in", by: "mag" }), false);
});

test("a topic can be put before and after another one, not beside itself, what is in it, or the workspace; a session cannot", () => {
  assert.equal(canDrop(row("mag"), { at: "before", by: "shop" }), true);
  assert.equal(canDrop(row("mag/ui"), { at: "after", by: "mag" }), true);
  assert.equal(canDrop(row("mag"), { at: "after", by: "mag" }), false);
  assert.equal(canDrop(row("mag"), { at: "after", by: "mag/ui" }), false);
  assert.equal(canDrop(row("mag"), { at: "after", by: "" }), false);
  assert.equal(canDrop(DRAGGED, { at: "after", by: "shop" }), false);
});

test("a row that has the topic's parents on it moves whole among the first one's neighbours, and the topic alone elsewhere", () => {
  const dragged = row("mag/ui", "mag");
  assert.equal(movedBy(dragged, { at: "before", by: "shop" }), "mag");
  assert.equal(movedBy(dragged, { at: "before", by: "shop/arch" }), "mag/ui");
  assert.equal(movedBy(dragged, { at: "in", by: "shop" }), "mag/ui");
  assert.equal(canDrop(dragged, { at: "after", by: "mag" }), false);
});

test("over a topic's row the edges mean beside it and the middle in it; under the row of an open one is after it", () => {
  assert.deepEqual([-0.1, 0.1, 0.5, 0.9].map(part => spotOn(part, false)), ["before", "before", "in", "after"]);
  assert.deepEqual([0.1, 0.5, 0.9, 4].map(part => spotOn(part, true)), ["before", "in", "in", "after"]);
});
