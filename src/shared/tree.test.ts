import { test } from "node:test";
import assert from "node:assert/strict";
import { findTargets } from "./search.ts";
import { buildTree, canDrop, countMarks, flatten, foldTopic, isHeldStill, mayMove, movedKeys, movedBy, movedPath, nested, olderRunWith, openUnder, parentOf, signalOf, spotOn, tabRow, type Filter, type SessionRow, type TopicNode, type TreeInput } from "./tree.ts";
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
  filter: "day",
  now: Date.parse("2026-12-01T12:00:00Z"),
  folded: {},
  foldedSessions: {},
  expanded: new Set(),
  selectedTopic: null,
  keep: null,
  held: [],
  ...patch,
});

const SESSIONS = [
  session("a", "mag/ui"),
  session("b", "mag/core", { status: "needs-you" }),
  session("c", "shop/arch"),
  session("old", "mag/ui", { hidden: true }),
];

test("every topic is there under every filter, in the same order, also one with nothing in it", () => {
  const paths = (nodes: readonly TopicNode[]): readonly string[] => nodes.flatMap(n => [...n.lead.map(t => t.path), n.topic.path, ...paths(n.kids)]);
  const all = flatten(ROOT).slice(1).map(t => t.path);
  for (const filter of ["day", "last", "all"] as const) {
    assert.deepEqual(paths(buildTree(input({ sessions: SESSIONS, filter })).nodes), all);
    assert.deepEqual(paths(buildTree(input({ filter })).nodes), all);
  }
});

test("a parent with nothing of its own and one branch is written on its line, whatever the filter leaves out", () => {
  const lines = (sessions: readonly Session[], filter: Filter) => buildTree(input({ sessions, filter })).nodes.map(n => [...n.lead.map(t => t.path), n.topic.path]);
  assert.deepEqual(lines(SESSIONS, "day"), [["mag"], ["shop", "shop/arch"], ["life"]]);
  const withOld = [...SESSIONS, session("old order", "shop", { hidden: true })];
  for (const filter of ["day", "all"] as const) assert.deepEqual(lines(withOld, filter), [["mag"], ["shop"], ["life"]]);
  assert.deepEqual(buildTree(input({ sessions: SESSIONS, selectedTopic: "shop" })).nodes[1].topic.path, "shop");
});

test("All adds the closed sessions; the other two list one only while it is on screen", () => {
  const ui = (patch: Partial<TreeInput>) => buildTree(input({ sessions: SESSIONS, ...patch })).nodes[0].kids[2].rows.map(r => r.session.id);
  assert.deepEqual([ui({ filter: "all" }), ui({}), ui({ keep: "old" })], [["a", "old"], ["a"], ["a", "old"]]);
});

test("a folded branch lists nothing and still reports what is in it", () => {
  const tree = buildTree(input({ sessions: SESSIONS, folded: { mag: true } }));
  assert.deepEqual([tree.nodes[0].open, tree.nodes[0].kids.length, countMarks(tree.nodes[0].live).needs], [false, 0, 1]);
});

test("Tab goes to one row of the tree: the selected one while it is shown, else the first", () => {
  const rowFor = (patch: Partial<TreeInput>, selected: string) => tabRow(buildTree(input({ sessions: SESSIONS, ...patch })), selected);
  assert.deepEqual([rowFor({}, "topic:"), rowFor({}, "topic:mag/ui"), rowFor({}, "session:b")], ["topic:mag", "topic:mag/ui", "session:b"]);
  // Folded away, left out by the filter, or gone.
  assert.deepEqual([rowFor({ folded: { mag: true } }, "topic:mag/ui"), rowFor({}, "session:old"), rowFor({}, "session:gone")], ["topic:mag", "topic:mag", "topic:mag"]);
  // The workspace's own sessions stand above its topics.
  assert.equal(rowFor({ sessions: [session("lost", "was/here"), ...SESSIONS] }, "topic:"), "session:lost");
  assert.equal(tabRow(buildTree(input({ root: topic("") })), "topic:"), undefined);
});

test("a session that answered while its agent works counts as not read and as at work", () => {
  const [some] = SESSIONS;
  const counted = countMarks([{ ...some, status: "your-turn", unread: true, background: [{ id: "a", type: "subagent", label: "the fix" }] }]);
  assert.deepEqual([counted.unread, counted.working, counted.done], [1, 1, 0]);
});

test("three put-away sessions are listed, the newest first, and the rest are counted", () => {
  const away = [1, 2, 3, 4, 5].map(n => session(`o${n}`, "life", { hidden: true, lastActiveAt: `2026-12-0${n}T00:00:00Z` }));
  const life = (expanded: ReadonlySet<string>) =>
    buildTree(input({ sessions: away, filter: "all", folded: { life: false }, expanded })).nodes.find(n => n.topic.path === "life");
  assert.deepEqual(life(new Set())?.rows.map(r => r.session.id), ["o5", "o4", "o3"]);
  assert.equal(life(new Set())?.rest, 2);
  assert.equal(life(new Set(["life"]))?.rows.length, 5);
});

test("a child stands under its parent, each a step further in; under a closed one, or one that is gone, it stands by itself", () => {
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
  for (const without of [all.filter(s => s.id !== "kid"), all.map(s => (s.id === "kid" ? { ...s, hidden: true } : s))]) {
    const rest = nested(without).filter(r => r.session.id !== "kid");
    assert.deepEqual(rest.map(r => [r.session.id, r.depth]), [["p", 0], ["second", 1], ["q", 0], ["grandkid", 0], ["orphan", 0]]);
  }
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
});

test("older runs have a row while they work, ask, or once the person wrote there; the rest is a number at the latest", () => {
  const hourly = schedule("life/schedules/hourly.md");
  const at = (h: number) => `2026-12-02T0${h}:00:00Z`;
  const run = (h: number, patch: Partial<Session> = {}) => session(`run ${h}`, "life", { schedule: hourly.id, createdAt: at(h), unread: true, ...patch });
  const asked = { id: "p1", kind: "start", text: "Refunds", at: "" } as const;
  const sessions = [run(1, { status: "needs-you" }), run(2, { talked: true }), run(3), run(4, { unread: false }), run(5, { needs: [asked] }), run(6), run(7)];
  const rows = (patch: Partial<TreeInput>) => buildTree(input({ sessions, schedules: [hourly], ...patch })).nodes.find(n => n.topic.path === "life")?.rows ?? [];
  assert.deepEqual(rows({}).map(r => [r.session.id, r.run?.more]), [["run 7", 2], ["run 5", 0], ["run 2", 0], ["run 1", 0]]);
  assert.equal(rows({ keep: "run 3" }).some(r => r.session.id === "run 3"), true);
});

test("a folded topic has the mark of every kind that is in it, also of an older run that has no row; its number counts the latest run", () => {
  const daily = schedule("life/schedules/daily.md");
  const run = (day: number, patch: Partial<Session> = {}) => session(`run ${day}`, "life", { schedule: daily.id, createdAt: `2026-11-0${day}T09:00:00Z`, ...patch });
  const folded = (...sessions: readonly Session[]) =>
    (["day", "last", "all"] as const).map((filter) => {
      const life = buildTree(input({ sessions, schedules: [daily], filter, folded: { life: true } })).nodes.find(n => n.topic.path === "life");
      const { needs, failed, unread, working } = countMarks(life?.inside ?? []);
      return { needs, failed, unread, working, number: life?.live.length };
    });
  const each = <T>(expected: T) => [expected, expected, expected];
  const [failed, latest] = [run(1, { failed: true }), run(3)];
  const [asks, works] = [session("asks", "life", { status: "needs-you" }), session("works", "life", { status: "working" })];
  assert.deepEqual(folded(asks, works, failed, latest), each({ needs: 1, failed: 1, unread: 0, working: 1, number: 3 }));
  assert.deepEqual(folded(run(2, { unread: true }), latest), each({ needs: 0, failed: 0, unread: 1, working: 0, number: 1 }));
  assert.deepEqual(folded({ ...failed, hidden: true }, latest), each({ needs: 0, failed: 0, unread: 0, working: 0, number: 1 }));
  // The click leads to the older run: on screen it has a row.
  const open = buildTree(input({ sessions: [failed, latest], schedules: [daily], keep: "run 1" })).nodes.find(n => n.topic.path === "life");
  assert.ok(open?.rows.some(r => r.session.id === "run 1"));
});

test("the mark of a folded topic leads to an older run only when no session the topic counts has it", () => {
  const daily = schedule("life/schedules/daily.md");
  const run = (day: number, patch: Partial<Session> = {}) => session(`run ${day}`, "life", { schedule: daily.id, createdAt: `2026-11-0${day}T09:00:00Z`, ...patch });
  const leads = (...sessions: readonly Session[]) => {
    const life = buildTree(input({ sessions, schedules: [daily], folded: { life: true } })).nodes.find(n => n.topic.path === "life");
    return life && (["failed", "unread"] as const).map(mark => olderRunWith(mark, life)?.id);
  };
  const older = [run(1), run(2, { failed: true }), run(3, { unread: true })];
  assert.deepEqual(leads(...older, run(4)), ["run 2", "run 3"]);
  assert.deepEqual(leads(...older, run(4, { unread: true })), ["run 2", undefined]);
  assert.deepEqual(leads(...older, run(4), session("plain", "life", { failed: true })), [undefined, "run 3"]);
  assert.deepEqual(leads(run(1), run(4)), [undefined, undefined]);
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

// An invented shop: the coordinator of a release with nine open children, one of them with a child of its own.
const SHOP = topic("", topic("shop", topic("shop/checkout"), topic("shop/returns")), topic("ideas"));
const NOW = Date.parse("2026-12-10T12:00:00Z");
const hoursAgo = (hours: number): string => new Date(NOW - hours * 3600_000).toISOString();
const DONE: Partial<Session> = { status: "your-turn", lastActiveAt: hoursAgo(2) };
const RELEASE = [
  session("release", "shop", { ...DONE, unread: true }),
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => session(`part ${n}`, "shop", { ...DONE, parent: "release" })),
  session("part 3 test", "shop", { ...DONE, parent: "part 3" }),
];
const withMarks = (marks: Readonly<Record<string, Partial<Session>>>): readonly Session[] => RELEASE.map(s => ({ ...s, ...marks[s.id] }));
const NEEDS: Partial<Session> = { status: "needs-you" };
const FAILED: Partial<Session> = { failed: true };
const UNREAD: Partial<Session> = { unread: true };
const WORKS: Partial<Session> = { status: "working" };

const shopNode = (patch: Partial<TreeInput>, at = "shop"): TopicNode | undefined => {
  const all = (nodes: readonly TopicNode[]): readonly TopicNode[] => nodes.flatMap(n => [n, ...all(n.kids)]);
  return all(buildTree(input({ root: SHOP, now: NOW, ...patch })).nodes).find(n => n.topic.path === at);
};
const shopRows = (patch: Partial<TreeInput>, at?: string): readonly SessionRow[] => shopNode(patch, at)?.rows ?? [];
const shut = (sessions: readonly string[]): Readonly<Record<string, boolean>> => Object.fromEntries(sessions.map(id => [id, true]));
const ids = (rows: readonly SessionRow[]): readonly string[] => rows.map(r => r.session.id);

test("a coordinator with nine open children folds to one row that counts what it hides, each once, and keeps its own mark", () => {
  const sessions = withMarks({ "part 2": UNREAD, "part 7": NEEDS, "part 9": WORKS });
  assert.equal(shopRows({ sessions }).length, 11);
  assert.deepEqual(shopRows({ sessions }).filter(r => r.group).map(r => [r.session.id, r.group?.open]), [["release", true], ["part 3", true]]);
  for (const folded of [["release"], ["release", "part 3"]]) {
    const foldedSessions = shut(folded);
    const rows = shopRows({ sessions, foldedSessions });
    assert.deepEqual(rows.map(r => [r.session.id, r.group?.open, r.group?.hidden.length]), [["release", false, 10]]);
    assert.equal(rows[0].session.unread, true);
    const signal = signalOf(rows[0].group?.hidden ?? []);
    assert.deepEqual([signal?.mark, signal?.session.id, signal?.count], ["needs", "part 7", 1]);
  }
});

test("the signal of a fold: what needs the person, then what broke off, then what is unread, then what works", () => {
  const signal = (marks: Readonly<Record<string, Partial<Session>>>) => {
    const found = signalOf(shopRows({ sessions: withMarks(marks), foldedSessions: { release: true } })[0].group?.hidden ?? []);
    return found && [found.mark, found.session.id, found.count];
  };
  assert.deepEqual(signal({ "part 1": WORKS, "part 2": UNREAD, "part 3": FAILED, "part 3 test": NEEDS, "part 5": NEEDS }), ["needs", "part 3 test", 2]);
  assert.deepEqual(signal({ "part 1": WORKS, "part 2": UNREAD, "part 3": FAILED }), ["failed", "part 3", 1]);
  assert.deepEqual(signal({ "part 1": WORKS, "part 2": UNREAD, "part 4": UNREAD }), ["unread", "part 2", 2]);
  assert.deepEqual(signal({ "part 1": WORKS }), ["working", "part 1", 1]);
  assert.equal(signal({}), null);
});

test("the session on screen stays under a fold with the way down to it, and folds away when the person leaves it", () => {
  const sessions = withMarks({ "part 3 test": NEEDS, "part 5": NEEDS });
  const foldedSessions = { release: true, "part 3": true };
  const rows = shopRows({ sessions, foldedSessions, keep: "part 3 test" });
  assert.deepEqual(rows.map(r => [r.session.id, r.depth]), [["release", 0], ["part 3", 1], ["part 3 test", 2]]);
  assert.deepEqual(rows.map(r => r.group?.hidden.length), [8, undefined, undefined]);
  // What is on screen is not behind the fold: the signal leads to the next one.
  assert.equal(signalOf(rows[0].group?.hidden ?? [])?.session.id, "part 5");
  assert.deepEqual(ids(shopRows({ sessions, foldedSessions, keep: "release" })), ["release"]);
});

test("whatever is folded and on screen, every session has a row or is counted once", () => {
  const all = ids(shopRows({ sessions: RELEASE }));
  for (const folded of [[], ["release"], ["part 3"], ["release", "part 3"]]) {
    for (const keep of [null, ...all]) {
      const foldedSessions = shut(folded);
      const rows = shopRows({ sessions: RELEASE, foldedSessions, keep });
      assert.deepEqual(rows.flatMap(r => [r.session.id, ...(r.group?.hidden ?? []).map(s => s.id)]).sort(), [...all].sort());
      if (keep) assert.ok(ids(rows).includes(keep));
    }
  }
});

test("what is folded is kept by the session's id, apart from the topics and from other sessions", () => {
  const sessions = [...RELEASE, session("shop", "shop", DONE), session("next", "shop", { ...DONE, parent: "shop" })];
  assert.deepEqual(ids(shopRows({ sessions, foldedSessions: { release: true } })), ["release", "shop", "next"]);
  assert.deepEqual(ids(shopRows({ sessions, foldedSessions: { shop: true } })).slice(-2), ["part 9", "shop"]);
  assert.deepEqual(ids(shopRows({ sessions, folded: { release: true } })).length, 13);
  assert.deepEqual(ids(shopRows({ sessions, folded: { shop: true } })), []);
});

const OLD: Partial<Session> = { status: "your-turn", lastActiveAt: hoursAgo(100) };

test("Day lists what was active in the last 24 hours, Last 15 where the person wrote last; both add work and signals, however old", () => {
  const sessions = [
    ...Array.from({ length: 17 }, (_, n) => session(`talk ${n + 1}`, "shop", { ...OLD, wrote: hoursAgo(50 + n) })),
    session("today", "shop", { ...OLD, lastActiveAt: hoursAgo(23) }),
    session("yesterday", "shop", { ...OLD, lastActiveAt: hoursAgo(25) }),
    session("asks", "shop/returns", { ...OLD, ...NEEDS }),
    session("broke off", "shop/returns", { ...OLD, ...FAILED }),
    session("not read", "shop/returns", { ...OLD, ...UNREAD, wrote: hoursAgo(1) }),
    session("works", "shop/returns", { ...OLD, ...WORKS }),
    session("waits", "shop/returns", { ...OLD, waits: [{ id: "works", name: "works" }] }),
    session("closed", "shop/returns", { ...OLD, lastActiveAt: hoursAgo(1), hidden: true, wrote: hoursAgo(1) }),
  ];
  const signals = ["asks", "broke off", "not read", "works"];
  assert.deepEqual(ids(shopRows({ sessions })), ["today"]);
  assert.deepEqual(ids(shopRows({ sessions }, "shop/returns")), signals);
  // "not read" is one of the fifteen and has a signal: it is there once.
  assert.deepEqual(ids(shopRows({ sessions, filter: "last" })), Array.from({ length: 14 }, (_, n) => `talk ${n + 1}`));
  assert.deepEqual(ids(shopRows({ sessions, filter: "last" }, "shop/returns")), signals);
  assert.equal(shopRows({ sessions, filter: "all" }).length, 19);
});

test("the open sessions a filter leaves out are counted under their topic, and listed once the person asks; one with nothing listed and no topic under it is shut, with an arrow", () => {
  const sessions = [
    session("today", "shop", { ...OLD, lastActiveAt: hoursAgo(2), wrote: hoursAgo(2) }),
    session("last week", "shop", OLD),
    session("last month", "shop", OLD),
    session("closed", "shop", { ...OLD, hidden: true }),
    session("alone", "shop/returns", OLD),
  ];
  const listed = (patch: Partial<TreeInput>) => [ids(shopRows({ sessions, ...patch })), shopNode({ sessions, ...patch })?.rest];
  for (const filter of ["day", "last"] as const) {
    assert.deepEqual(listed({ filter }), [["today"], 2]);
    assert.deepEqual(listed({ filter, expanded: new Set(["shop"]) }), [["today", "last week", "last month"], 0]);
    const shutOne = shopNode({ sessions, filter }, "shop/returns");
    assert.deepEqual([shutOne?.open, shutOne?.foldable, shutOne?.live.length], [false, true, 1]);
    const empty = shopNode({ sessions, filter }, "shop/checkout");
    assert.deepEqual([empty?.open, empty?.foldable, empty?.live.length], [false, false, 0]);
    // Open for the topics under it, it has the line, with nothing over it.
    const above = shopNode({ sessions: sessions.filter(s => s.id !== "today"), filter });
    assert.deepEqual([above?.open, above?.rows.length, above?.rest], [true, 0, 2]);
  }
  assert.deepEqual(listed({ filter: "all" }), [["today", "last week", "last month", "closed"], 0]);
});

type Folds = Pick<TreeInput, "folded" | "expanded" | "held">;
const UNTOUCHED: Folds = { folded: {}, expanded: new Set(), held: [] };

test("the arrow of a topic the filter leaves out lists all its open sessions; folded again, or after the switch, it is as it was", () => {
  const sessions = [
    session("refund rules", "shop/returns", OLD),
    session("labels", "shop/returns", OLD),
    session("closed", "shop/returns", { ...OLD, hidden: true }),
    session("prices", "shop", { ...OLD, lastActiveAt: hoursAgo(2), wrote: hoursAgo(2) }),
    session("names", "shop", OLD),
  ];
  for (const filter of ["day", "last"] as const) {
    /** As the sidebar does it, with the pointer over the list: whatever was listed is held. */
    const click = (at: string, folds: Folds): Folds => {
      const held = buildTree(input({ root: SHOP, now: NOW, sessions, filter, ...folds })).listed;
      const node = shopNode({ sessions, filter, ...folds, held }, at);
      assert.ok(node?.foldable);
      return foldTopic(node, { ...folds, held });
    };
    const returns = (patch: Partial<TreeInput>) => {
      const node = shopNode({ sessions, filter, ...patch }, "shop/returns");
      return [node?.open, ids(node?.rows ?? []), node?.rest];
    };
    const shutOne = [false, [], 0];
    // Also one that was folded before, by hand or with all the others.
    for (const folded of [{}, shut(["shop/returns"])]) {
      assert.deepEqual(returns({ folded }), shutOne);
      const opened = click("shop/returns", { ...UNTOUCHED, folded });
      assert.deepEqual(returns(opened), [true, ["refund rules", "labels"], 0]);
      const again = click("shop/returns", opened);
      assert.deepEqual(returns(again), shutOne);
      // The click is not taken for a wish to have it folded: it opens by itself for what the filter lists.
      const answered = sessions.map(s => (s.id === "labels" ? { ...s, ...UNREAD } : s));
      assert.deepEqual(returns({ ...again, sessions: answered }), [true, ["labels"], 1]);
      // After the switch only what is remembered of the clicks is left, and that opens nothing.
      assert.deepEqual(returns({ folded: opened.folded }), shutOne);
    }
    // One with something listed is remembered as folded, and open again it lists what the filter asks for.
    const inFull = click("shop", { ...UNTOUCHED, expanded: new Set(["shop"]) });
    assert.deepEqual([inFull.folded, [...inFull.expanded]], [{ shop: true }, []]);
    const shop = shopNode({ sessions, filter, ...click("shop", inFull) });
    assert.deepEqual([ids(shop?.rows ?? []), shop?.rest], [["prices"], 1]);
  }
});

test("a topic folded with the session on screen in it is listed in full no more: an answer there later does not bring the others back", () => {
  const sessions = [session("refund rules", "shop/returns", OLD), session("labels", "shop/returns", OLD)];
  const click = (patch: Partial<TreeInput>, folds: Folds): Folds => {
    const held = buildTree(input({ root: SHOP, now: NOW, sessions, ...patch, ...folds })).listed;
    const node = shopNode({ sessions, ...patch, ...folds, held }, "shop/returns");
    assert.ok(node?.foldable);
    return foldTopic(node, { ...folds, held });
  };
  const returns = (patch: Partial<TreeInput>) => {
    const node = shopNode({ sessions, ...patch }, "shop/returns");
    return [node?.open, ids(node?.rows ?? []), node?.rest];
  };
  const onScreen: Partial<TreeInput> = { keep: "labels" };
  const opened = click({}, UNTOUCHED);
  assert.deepEqual(returns({ ...opened, ...onScreen }), [true, ["refund rules", "labels"], 0]);
  const shutAgain = click(onScreen, opened);
  assert.deepEqual(returns({ ...shutAgain, ...onScreen }), [false, [], 0]);
  // The person went to another page, and one of the two answered.
  const answered: Partial<TreeInput> = { sessions: sessions.map(s => (s.id === "labels" ? { ...s, ...UNREAD } : s)) };
  assert.deepEqual(returns({ ...shutAgain, ...answered, held: [] }), [false, [], 0]);
  assert.deepEqual(returns({ ...click(answered, { ...shutAgain, held: [] }), ...answered }), [true, ["labels"], 1]);
});

test("a quiet parent is there for the way down to a listed child, and says so", () => {
  const sessions = [
    session("plan", "shop", OLD),
    session("step", "shop", { ...OLD, parent: "plan" }),
    session("fix", "shop", { ...DONE, parent: "step", wrote: hoursAgo(2) }),
    session("quiet", "shop", { ...OLD, parent: "plan" }),
  ];
  for (const filter of ["day", "last"] as const) {
    assert.deepEqual(shopRows({ sessions, filter }).map(r => [r.session.id, r.depth, r.isWay]), [["plan", 0, true], ["step", 1, true], ["fix", 2, undefined]]);
  }
  assert.deepEqual(shopRows({ sessions, foldedSessions: { plan: true } }).map(r => [r.session.id, r.group?.hidden.length]), [["plan", 2]]);
  assert.ok(shopRows({ sessions, filter: "all" }).every(r => r.isWay === undefined));
});

test("the way up stops at the topic's border and at a parent that is closed or gone", () => {
  const sessions = [
    session("top", "shop", OLD),
    session("closed", "shop", { ...OLD, parent: "top", hidden: true }),
    session("under closed", "shop", { ...DONE, parent: "closed" }),
    session("under gone", "shop", { ...DONE, parent: "gone" }),
    session("elsewhere", "shop/checkout", { ...DONE, parent: "top" }),
    session("back", "shop", { ...DONE, parent: "elsewhere" }),
  ];
  const loose = [["under closed", 0], ["under gone", 0], ["back", 0]];
  assert.deepEqual(shopRows({ sessions }).map(r => [r.session.id, r.depth]), loose);
  // So a fold cannot take them along, under any filter.
  const foldedSessions = { top: true, closed: true, elsewhere: true };
  assert.deepEqual(shopRows({ sessions, foldedSessions, filter: "all" }).map(r => [r.session.id, r.depth]), [["top", 0], ...loose, ["closed", 0]]);
  assert.deepEqual(shopRows({ sessions }, "shop/checkout").map(r => [r.session.id, r.depth]), [["elsewhere", 0]]);
});

test("a row the filter lets go of stays while it is on screen or the pointer is over the list, and a closed one does not", () => {
  const sessions = [session("read", "shop", OLD), session("other", "shop", DONE)];
  assert.deepEqual(ids(shopRows({ sessions })), ["other"]);
  assert.deepEqual(ids(shopRows({ sessions, keep: "read" })), ["read", "other"]);
  assert.deepEqual(ids(shopRows({ sessions, held: ["read"] })), ["read", "other"]);
  assert.deepEqual(ids(shopRows({ sessions: [session("read", "shop", { ...OLD, hidden: true }), sessions[1]], held: ["read"] })), ["other"]);
});

const STOCK = schedule("shop/schedules/stock.md");
const stockRun = (n: number, patch: Partial<Session> = {}) => session(`run ${n}`, "shop", { ...OLD, schedule: STOCK.id, createdAt: hoursAgo(200 - n), ...patch });
const stockTree = (sessions: readonly Session[], patch: Partial<TreeInput> = {}) => {
  const tree = buildTree(input({ root: SHOP, now: NOW, sessions, schedules: [STOCK], ...patch }));
  return { listed: tree.listed, rows: tree.nodes[0].rows };
};

test("a row that is there only because the pointer is stays while its menu or the field for its name is open", () => {
  const sessions = [session("read", "shop", OLD), session("other", "shop", { lastActiveAt: hoursAgo(1) })];
  const before = buildTree(input({ root: SHOP, now: NOW, filter: "day", sessions, held: ["read"] })).listed;
  assert.deepEqual([...before].sort(), ["other", "read"]);
  const now = { over: false, menuKey: null, naming: null };
  const after = (patch: Partial<Parameters<typeof isHeldStill>[1]>) =>
    ids(shopRows({ sessions, held: isHeldStill(before, { ...now, ...patch }) ? before : [] }));
  for (const at of [{ over: true }, { menuKey: "session:read" }, { naming: "read" }]) assert.deepEqual(after(at), ["read", "other"]);
  // The menu of a file, of a topic, or of a session that has no row here holds nothing.
  for (const at of [{}, { menuKey: "file:/shop/read" }, { menuKey: "topic:read" }, { menuKey: "session:gone" }, { naming: "gone" }]) assert.deepEqual(after(at), ["other"]);
});

test("no row goes from under the pointer: every open session that has a row is held, however it came by it", () => {
  const latest = stockRun(9);
  const unread = stockRun(5, { unread: true });
  const opened = { ...unread, unread: false };
  for (const filter of ["day", "last"] as const) {
    const before = stockTree([unread, latest], { filter });
    assert.deepEqual(before.rows.map(r => [r.session.id, r.run?.more]), [["run 9", 1]]);
    const during = stockTree([opened, latest], { filter, keep: "run 5", held: before.listed });
    assert.deepEqual(ids(during.rows), ["run 9", "run 5"]);
    const after = stockTree([opened, latest], { filter, held: during.listed });
    assert.deepEqual(ids(after.rows), ["run 9", "run 5"]);
    assert.deepEqual(ids(stockTree([opened, latest], { filter }).rows), []);
  }
  // All lists every open session but the older runs: one that was on screen stays too.
  const all = stockTree([opened, latest], { filter: "all", keep: "run 5" });
  assert.deepEqual(ids(stockTree([opened, latest], { filter: "all", held: all.listed }).rows), ["run 9", "run 5"]);
  assert.deepEqual(ids(stockTree([opened, latest], { filter: "all" }).rows), ["run 9"]);
});

test("a held way down stays muted while a child is under it, and stays when the child goes", () => {
  const plan = session("plan", "shop", OLD);
  const fix = session("fix", "shop", { ...DONE, parent: "plan" });
  const { listed } = stockTree([plan, fix]);
  assert.deepEqual(listed, ["plan", "fix"]);
  const held = stockTree([plan, { ...fix, ...OLD }], { held: listed }).rows;
  assert.deepEqual(held.map(r => [r.session.id, r.isWay]), [["plan", true], ["fix", undefined]]);
  assert.deepEqual(ids(stockTree([plan, { ...fix, hidden: true }], { held: listed }).rows), ["plan"]);
});

test("what is under a fold is held too, by the session and by the topic", () => {
  assert.equal(stockTree(RELEASE, { foldedSessions: { release: true } }).listed.length, RELEASE.length);
  assert.equal(stockTree(RELEASE, { folded: { shop: true } }).listed.length, RELEASE.length);
});

test("an older run that is the way down to a child is a row of its schedule, and is not counted at the latest", () => {
  const sessions = [stockRun(3, { unread: true }), stockRun(5, { unread: true }), stockRun(9), session("order more", "shop", { ...DONE, parent: "run 5", createdAt: hoursAgo(3) })];
  for (const filter of ["day", "all"] as const) {
    assert.deepEqual(stockTree(sessions, { filter }).rows.map(r => [r.session.id, r.depth, r.run?.schedule.id, r.run?.more, r.isWay]), [
      ["run 9", 0, STOCK.id, 1, undefined],
      ["run 5", 0, STOCK.id, 0, true],
      ["order more", 1, undefined, undefined, undefined],
    ]);
  }
  // With no other one unread there is nothing for the latest to say.
  assert.deepEqual(ids(stockTree(sessions.slice(1)).rows), ["run 5", "order more"]);
});

test("under a session stand the open ones it began in its topic, and those they began, in the order of the tree", () => {
  const all = [
    session("lead", "shop"),
    session("beside", "shop"),
    session("late", "shop", { parent: "lead" }),
    session("grandchild", "shop", { parent: "late" }),
    session("closed", "shop", { parent: "lead", hidden: true }),
    session("elsewhere", "life", { parent: "lead" }),
  ];
  const under = (id: string, of = all) => openUnder(of.find(s => s.id === id) ?? all[0], of).map(s => s.id);
  assert.deepEqual(under("lead"), ["late", "grandchild"]);
  assert.deepEqual(under("late"), ["grandchild"]);
  assert.deepEqual(under("beside"), []);
  assert.deepEqual(under("lead", all.map(s => (s.id === "lead" ? { ...s, hidden: true } : s))), ["late", "grandchild"]);
});
