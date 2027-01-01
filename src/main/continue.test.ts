import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { stoppedIn } from "../shared/closing.ts";
import { markOf } from "../shared/status.ts";
import type { StoredSession } from "../shared/types.ts";
import { ownerOf } from "../shared/whose.ts";
import { now, settled, starts, until, useStandIn, wait, wrote } from "./stand-in/set-up.ts";

// A new session that goes on from a closed one or from a report, and one that takes the place of a closed coordinator.
// With the stand-in for claude in a real terminal, mag's real hooks and its memory.

const { home: HOME } = useStandIn("mag-continue-");

const { standing } = await import("./agent-tools.ts");
const { again, fresh: open, GATHER_MS, open: openAt, RUNNING } = await import("./stand-in/mag.ts");
type Mag = Awaited<ReturnType<typeof open>>;
const { isOver, later, NOTHING_MS, refused, shop: openShop, waitsFor } = await import("./stand-in/limit.ts");
const { talkId } = await import("./stand-in/talk-id.ts");
const { transcriptPath } = await import("./transcript.ts");
const { createTopic, sessionsFile } = await import("./workspace.ts");

const fresh = async (): Promise<Mag> => {
  const mag = await open(HOME);
  createTopic(mag.root, "", "Refunds");
  createTopic(mag.root, "", "Warehouse");
  return mag;
};
after(() => {
  for (const mag of RUNNING) mag.quit();
  rmSync(HOME, { recursive: true, force: true });
});

const rowOf = (mag: Mag, id: string): StoredSession | undefined => (JSON.parse(readFileSync(sessionsFile(mag.root), "utf8")) as readonly StoredSession[]).find(r => r.id === id);
/** "asks": the next start shows a question of its own and takes nothing; "broken": it does not start. */
const nextStart = (mag: Mag, mode: "ok" | "asks" | "broken") => writeFileSync(join(mag.root, "mode"), mode);

test("what a session takes over is written with its row, and counts once its first message was taken: sent again, or after a restart", async () => {
  const first = await fresh();
  const source = { continues: "old", tookOver: ["child"], tookWork: [{ session: "child", message: "m1" }] };
  nextStart(first, "broken");
  const { id } = first.sessions.start("refunds", "Go on with the refunds", {}, { source });
  await settled(first, id, "closed");
  const taken = (mag: Mag) => ({ continues: now(mag, id).continues, tookOver: now(mag, id).tookOver, tookWork: now(mag, id).tookWork });
  const pending = { continues: "old", tookOver: undefined, tookWork: undefined };
  assert.deepEqual([rowOf(first, id)?.tookOver, rowOf(first, id)?.tookWork, first.sessions.startedFrom(id)], [source.tookOver, source.tookWork, source]);
  assert.deepEqual(taken(first), pending);

  // Another model for it is no message, and still nothing was taken.
  first.sessions.send(id, "/model opus", "owner");
  await settled(first, id, "closed");
  assert.deepEqual(taken(first), pending);

  nextStart(first, "ok");
  first.goOn.sendAgain(id, first.memory.journal.of(id).messages[0]?.id ?? "");
  await until("it answers", () => now(first, id).lastMessage !== "");
  assert.deepEqual(taken(first), source);

  // Closed between the click and the first message: it goes on by itself, and counts then.
  nextStart(first, "asks");
  const other = first.sessions.start("refunds", "And the other half", {}, { source: { continues: "old", tookOver: ["other"] } });
  await until("it is started", () => starts(first).length >= 4);
  await wait(100);
  assert.equal(now(first, other.id).tookOver, undefined);
  nextStart(first, "ok");
  const second = await again(first);
  await until("it answers", () => now(second, other.id).lastMessage !== "");
  assert.deepEqual([now(second, other.id).tookOver, taken(second)], [["other"], source]);
  second.quit();
});

const script = (mag: Mag, does: readonly object[]) => writeFileSync(join(mag.root, "script"), JSON.stringify(does));
const answered = (mag: Mag, id: string, text: string) => until(`it answers "${text}"`, () => now(mag, id).lastMessage === text && now(mag, id).status === "your-turn");
/** A text with what is another one each time in a word. */
const plain = (text: string, names: Readonly<Record<string, string>>): string =>
  Object.entries(names).reduce((all, [id, name]) => all.replaceAll(id, name), text).replace(/\d{4}-\d\d-\d\d \d\d:\d\d UTC/g, "<when>");
const agentGives = (mag: Mag, from: string, to: string, text: string) => mag.sessions.send(to, text, "agent", from);
const NOTHING = { children: [], work: [] };
const refsOf = (mag: Mag, from: string) => mag.sources.read({ kind: "coordinator", session: from });
const waiting = (mag: Mag, topic: string) => (mag.memory.page(topic)?.reports ?? []).map(r => [r.toName, r.asked]);

test("from a closed session: its last words, word for word, in a part of their own; the first message is only what the person typed", async () => {
  const mag = await fresh();
  script(mag, [{ on: "rules", say: "Refunds are paid within 14 days.\n\nWhat is left: the letter." }, { on: "thanks", say: "Nothing needed." }]);
  const { id } = mag.sessions.start("refunds", "Write the refund rules", { model: "opus", effort: "high" }, { name: "Refund rules" });
  await until("it answers", () => now(mag, id).lastMessage !== "");
  mag.sessions.send(id, "thanks", "owner");
  await until("it answers again", () => mag.memory.journal.of(id).messages.length === 2 && now(mag, id).status === "your-turn");
  await wrote(mag, id, "Nothing needed.");
  // Only a closed one, and looking at it changes nothing.
  assert.equal(mag.sources.read({ kind: "session", session: id }), null);
  assert.throws(() => mag.sources.start({ kind: "session", session: id }, "Go on"), /not there any more/);
  mag.sessions.putAway(id);
  const before = [readFileSync(sessionsFile(mag.root), "utf8"), readFileSync(mag.memory.journal.fileOf(id), "utf8")];
  const source = mag.sources.read({ kind: "session", session: id });
  assert.deepEqual([source?.name, source?.said, source?.topic, source?.cwd, source?.children], ["Refund rules", "Refunds are paid within 14 days.\n\nWhat is left: the letter.", "refunds", "", []]);
  assert.deepEqual([readFileSync(sessionsFile(mag.root), "utf8"), readFileSync(mag.memory.journal.fileOf(id), "utf8")], before);

  // What it runs with is what the box said, and nothing more.
  const shown = mag.sources.gets({ kind: "session", session: id }, NOTHING);
  const next = mag.sources.start({ kind: "session", session: id }, "Now the letter", { model: "opus", effort: "high", mode: "auto" });
  // A second click, also by another way.
  assert.equal(mag.sources.start({ kind: "session", session: id }, "Now the letter ").id, next.id);
  await until("it answers", () => now(mag, next.id).lastMessage !== "");
  assert.deepEqual(mag.memory.journal.of(next.id).messages.map(m => [m.by, m.text]), [["owner", "Now the letter"]]);
  assert.deepEqual([next.topic, next.parent, next.by, next.continues, next.tookOver], ["refunds", undefined, undefined, id, undefined]);
  assert.deepEqual(starts(mag).at(-1)?.args.filter(a => ["opus", "high", "auto"].includes(a)), ["opus", "high", "auto"]);
  // The person could read it before, word for word.
  assert.deepEqual(mag.given.get(next.id), [shown]);
  assert.deepEqual(mag.given.get(next.id)?.map(text => plain(text, { [id]: "<rules>" })), [
    `## What this session goes on from
The person closed the session "Refund rules" and goes on from it here, in this new one. This is the last thing that session said, at <when>, word for word:

<said>
Refunds are paid within 14 days.

What is left: the letter.
</said>

You have nothing else of that conversation. Its rest is in read_session (session "<rules>", \`find\`: a word or two of what you look for): look there before you ask the person for something they may have said in it, and before you say that you do not know. Its agents and its commands ended with it.`,
  ]);
  // Resumed, it has this in its conversation.
  mag.sessions.rest(next.id);
  mag.sessions.send(next.id, "And print it", "owner");
  await answered(mag, next.id, "Answer to: And print it");
  assert.equal(mag.given.get(next.id)?.length, 1);
  // Deleted, it leaves a gap, and nothing stands in its place.
  mag.sessions.putAway(next.id);
  await mag.sessions.remove(id, async () => undefined);
  assert.equal(mag.sources.read({ kind: "session", session: id }), null);
  assert.equal(now(mag, next.id).continues, id);
  assert.match(mag.sources.part(next.id, "source", { source: "clear" }), /was deleted, and nothing of it is left/);
  mag.quit();
});

test("a long answer goes in up to 8,000 characters, and no part is longer than what the harness takes", async () => {
  const mag = await fresh();
  script(mag, [{ on: "list", say: `First. ${"All the prices of the shop. ".repeat(600)}` }]);
  const { id } = mag.sessions.start("refunds", "list", {}, { name: "List" });
  await until("it answers", () => now(mag, id).lastMessage !== "");
  mag.sessions.putAway(id);
  const next = mag.sources.start({ kind: "session", session: id }, "Shorter");
  await until("it is told", () => (mag.given.get(next.id)?.length ?? 0) > 0);
  const [text = ""] = mag.given.get(next.id) ?? [];
  const said = /<said>\n([\s\S]*)\n<\/said>/.exec(text)?.[1] ?? "";
  assert.ok(text.length < 9500 && said.length > 7900 && said.length <= 8040, `${text.length} ${said.length}`);
  assert.match(said, /^First\. All[\s\S]* … \(read_session has the rest\)$/);
  mag.quit();
});

test("the same words in two topics, each gone on from its own row: each has its own source", async () => {
  const mag = await fresh();
  script(mag, [{ on: "Review 12 of the refunds", say: "The refunds one is right." }, { on: "Review 12 of the shelves", say: "The shelves one is wrong." }]);
  const pair = (["refunds", "warehouse"] as const).map((topic, i) => mag.sessions.start(topic, `Review 12 of the ${["refunds", "shelves"][i]}`, {}, { name: "Review" }).id);
  for (const [i, id] of pair.entries()) await wrote(mag, id, `The ${["refunds", "shelves"][i]} one is ${["right", "wrong"][i]}.`);
  for (const id of pair) mag.sessions.putAway(id);
  const next = pair.map(id => mag.sources.start({ kind: "session", session: id }, "What about 12?"));
  assert.notEqual(next[0]?.id, next[1]?.id);
  for (const s of next) await until("it is told", () => (mag.given.get(s.id)?.length ?? 0) > 0);
  assert.deepEqual(next.map((s, i) => [s.topic, s.continues === pair[i], /<said>\n(.*)\n/.exec(mag.given.get(s.id)?.[0] ?? "")?.[1]]), [["refunds", true, "The refunds one is right."], ["warehouse", true, "The shelves one is wrong."]]);
  mag.quit();
});

test("from a report: it is given with the work it answers, leaves the page, and is told nobody else; what comes later comes to the new session", async () => {
  const mag = await fresh();
  script(mag, [
    { on: "Count the stock", say: "Forty boxes.\nTwo are open.", leaves: { background_tasks: [{ id: "b1", type: "shell", command: "scan" }] } },
    { on: "<task-notification>", say: "The scan found one more.", leaves: { background_tasks: [] } },
  ]);
  const release = mag.sessions.start("refunds", "Hello", {}, { name: "Release" });
  const stock = mag.sessions.start("warehouse", "Hello too", {}, { name: "Stock by size" });
  for (const s of [release, stock]) await until("it answers", () => now(mag, s.id).lastMessage !== "");
  mag.sessions.putAway(release.id);
  agentGives(mag, release.id, stock.id, "Count the stock by size");
  await until("the report waits", () => waiting(mag, "refunds").length === 1);
  const [report] = mag.memory.page("refunds")?.reports ?? [];
  const from = { kind: "report", report: report?.id ?? "" } as const;
  assert.deepEqual([mag.sources.read(from)?.session, mag.sources.read(from)?.said, mag.sources.read(from)?.topic], [stock.id, "Forty boxes.\nTwo are open.", "refunds"]);
  const shown = mag.sources.gets(from, NOTHING);

  nextStart(mag, "broken");
  const next = mag.sources.start(from, "Order more");
  await settled(mag, next.id, "closed");
  // It failed to start: the report waits as before, and the words lead to the same session once more.
  assert.equal(waiting(mag, "refunds").length, 1);
  assert.equal(mag.sources.start(from, "Order more").id, next.id);
  nextStart(mag, "ok");
  mag.goOn.sendAgain(next.id, mag.memory.journal.of(next.id).messages[0]?.id ?? "");
  await answered(mag, next.id, "Answer to: Order more");
  assert.equal(next.topic, "refunds");
  assert.deepEqual([mag.given.get(next.id), mag.sources.gets(from, NOTHING)], [[shown], ""]);
  assert.deepEqual(mag.given.get(next.id)?.map(text => plain(text, { [stock.id]: "<stock>" })), [
    `## What this session goes on from
A report, from which the person goes on here, in this new session. The session "Stock by size" (session <stock>, in "Warehouse") wrote it for the session "Release", which the person had closed. It was asked "Count the stock by size". At <when> it finished its turn, but still has "scan" going, and said, word for word:

<said>
Forty boxes.
Two are open.
</said>

That work is this session's now. When more comes of it, mag tells you here. The rest of its conversation is in read_session (session "<stock>", \`find\`: a word or two of what you look for).`,
  ]);
  assert.deepEqual(waiting(mag, "refunds"), []);
  assert.throws(() => mag.sources.start(from, "Order more"), /not there any more/);
  mag.sessions.bringBack(release.id);
  mag.sessions.send(release.id, "How is it going?", "owner");
  await answered(mag, release.id, "Answer to: How is it going?");
  mag.sessions.send(stock.id, "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>", "mag");
  await until("the new one is woken", () => mag.woke.length > 0);
  await wait(GATHER_MS * 4);
  assert.deepEqual(mag.woke.map(([to]) => to), [next.id]);
  assert.match(mag.woke[0]?.[1] ?? "", /asked "Count the stock by size"\) finished its turn:\n {2}The scan found one more\./);
  mag.quit();
});

test("a report the person does not need counts as told, and nothing else happens", async () => {
  const mag = await fresh();
  const release = mag.sessions.start("refunds", "Hello", {}, { name: "Release" });
  const stock = mag.sessions.start("warehouse", "Hello too", {}, { name: "Stock by size" });
  for (const s of [release, stock]) await until("it answers", () => now(mag, s.id).lastMessage !== "");
  mag.sessions.putAway(release.id);
  agentGives(mag, release.id, stock.id, "Count the stock");
  await until("the report waits", () => waiting(mag, "refunds").length === 1);
  const [report] = mag.memory.page("refunds")?.reports ?? [];
  const count = starts(mag).length;
  mag.sources.dismiss(report?.id ?? "");
  assert.deepEqual([waiting(mag, "refunds"), mag.sources.read({ kind: "report", report: report?.id ?? "" })], [[], null]);
  mag.sessions.bringBack(release.id);
  mag.sessions.send(release.id, "And now?", "owner");
  await answered(mag, release.id, "Answer to: And now?");
  await wait(GATHER_MS * 4);
  assert.deepEqual([mag.woke, starts(mag).length], [[], count + 1]);
  mag.quit();
});

const NAMES = ["Prices", "Letter", "Page", "Mail", "Taxes", "Till", "Shelves", "Labels", "Bags"];
/**
 * A coordinator the person closed, with nine open children in its topic, and an executor in another topic that has two
 * pieces from it and one from somebody else, all three unfinished. Of the first child it got two reports before that.
 * They stand in the files as an earlier mag left them, and none of them runs.
 */
const coordinator = async () => {
  const { root, quit } = await fresh();
  quit();
  const at = (minute: number): string => new Date(Date.now() - (120 - minute) * 60_000).toISOString();
  const row = (name: string, more: Partial<StoredSession> = {}): StoredSession => {
    const id = `id-${name.toLowerCase().replaceAll(" ", "-")}`;
    return { id, resumeId: talkId(id), topic: "refunds", name, cwd: root, createdAt: at(1), lastActiveAt: at(9), status: "closed", lastMessage: `${name} said.`, hidden: false, info: { model: "opus", effort: "high", mode: "auto", contextSize: 0 }, ...more };
  };
  const release = row("Release", { hidden: true, createdAt: at(0) });
  const children = NAMES.map((name, i) => row(name, { parent: release.id, ...(i === 0 && { by: release.id }) }));
  const other = row("Other");
  const stock = row("Stock by size", { topic: "warehouse" });
  writeFileSync(sessionsFile(root), JSON.stringify([release, ...children, other, stock]));
  const said = (id: string, minute: number, text: string) => JSON.stringify({ type: "assistant", uuid: id, sessionId: release.id, timestamp: at(minute), message: { id, role: "assistant", content: [{ type: "text", text }] } });
  const transcript = transcriptPath(release.resumeId, root) ?? "";
  mkdirSync(dirname(transcript), { recursive: true });
  writeFileSync(transcript, `${said("a1", 5, "The prices are done, the rest is on its way.")}\n${said("a2", 6, "Nothing needed.")}\n`);
  const mag = await openAt(root);
  const gives = (from: string, to: string, id: string, minute: number, text: string) =>
    mag.memory.journal.append(to, { k: "said", id, at: at(minute), topic: "", by: "agent", from, text, uuid: `u-${id}` });
  const ends = (session: string, message: string, to: string, when: string, text: string) =>
    mag.memory.journal.append(session, { k: "ended", id: `e-${message}`, at: when, to, wake: true, failed: false, text, message });
  const prices = children[0]?.id ?? "";
  gives(release.id, prices, "m-list", 2, "Write the prices");
  gives(release.id, prices, "m-fix", 3, "Fix the prices");
  ends(prices, "m-list", release.id, at(3), "Written.");
  ends(prices, "m-fix", release.id, at(4), "Fixed.");
  mag.memory.journal.append(prices, { k: "given", ids: ["e-m-list", "e-m-fix"], at: at(4) });
  gives(release.id, stock.id, "boxes", 5, "Count the boxes");
  gives(release.id, stock.id, "bags", 6, "Count the bags");
  gives(other.id, stock.id, "coins", 7, "Count the coins");
  /** All three are done, each with a report of its own. */
  const finish = () => {
    for (const [message, to, text] of [["boxes", release.id, "Forty boxes."], ["bags", release.id, "Nine bags."], ["coins", other.id, "Few coins."]] as const) ends(stock.id, message, to, new Date().toISOString(), text);
    for (const s of mag.sessions.list()) mag.memory.ends.look(s.id);
  };
  return { mag, release, other, children, stock, boxes: "boxes", bags: "bags", finish };
};
const TICKS = { both: ["boxes", "bags"], each: ["bags"], none: [] } as const;
for (const [ticked, ticks] of Object.entries(TICKS)) {
  for (const order of ["before", "after"] as const) {
    test(`take over with ${ticked} ticked, ${order} the reports came: what was ticked comes to the new one, once; the rest stays where it was`, async () => {
      const { mag, release, other, children, stock, finish, ...pieces } = await coordinator();
      const shown = refsOf(mag, release.id);
      assert.deepEqual(shown?.children, children.map(s => s.id));
      assert.deepEqual(shown?.work.map(w => [w.name, w.topic, w.asked, w.state]).sort(), [["Stock by size", "warehouse", "Count the bags", "open"], ["Stock by size", "warehouse", "Count the boxes", "open"]]);
      assert.deepEqual(shown?.reports.map(r => [r.name, r.asked, r.said]), [["Prices", "Fix the prices", "Fixed."], ["Prices", "Write the prices", "Written."]]);
      if (order === "after") finish();
      const from = { kind: "coordinator", session: release.id } as const;
      const takes = { children: shown?.children ?? [], work: ticks.map(t => ({ session: stock.id, message: pieces[t] })) };
      // It does not start at first, and nothing is another one's by that.
      nextStart(mag, "broken");
      const next = mag.sources.start(from, "Go on with the release", {}, takes);
      assert.equal(mag.sources.start(from, "Go on with the release", {}, takes).id, next.id);
      await settled(mag, next.id, "closed");
      assert.equal(refsOf(mag, release.id)?.children.length, 9);
      assert.equal(mag.sessions.list().filter(s => ownerOf(s, mag.sessions.list()) === next.id).length, 0);
      nextStart(mag, "ok");
      mag.goOn.sendAgain(next.id, mag.memory.journal.of(next.id).messages[0]?.id ?? "");
      await until("it answers", () => now(mag, next.id).lastMessage !== "");
      const all = mag.sessions.list();
      assert.deepEqual(all.filter(s => ownerOf(s, all) === next.id).map(s => s.id), children.map(s => s.id));
      if (order === "before") finish();
      await until("the other giver is told", () => mag.woke.some(([to]) => to === other.id));
      const toldTo = (id: string) => [...mag.woke, ...mag.heard].filter(([to]) => to === id).map(([, text]) => text).join();
      if (ticks.length > 0) await until("it is told", () => /asked "Count the bags"/.test(toldTo(next.id)));
      await wait(GATHER_MS * 6);
      const told = toldTo(next.id);
      assert.deepEqual(["boxes", "bags"].map(t => told.split(`asked "Count the ${t}"`).length - 1), ["boxes", "bags"].map(t => Number((ticks as readonly string[]).includes(t))));
      assert.doesNotMatch(told, /coins|Fix the prices/);
      assert.equal(mag.woke.filter(([to]) => to === other.id).length, 1);
      const left = ["boxes", "bags"].filter(t => !(ticks as readonly string[]).includes(t)).map(t => ["Release", `Count the ${t}`]);
      assert.deepEqual(waiting(mag, "refunds").sort(), left.sort());
      // Opened again, the one before takes nothing back, and hears only of what is still its own.
      mag.sessions.bringBack(release.id);
      mag.sessions.send(release.id, "Well?", "owner");
      await until("it answers", () => now(mag, release.id).lastMessage === "Answer to: Well?");
      assert.deepEqual(waiting(mag, "refunds"), []);
      assert.deepEqual(["boxes", "bags"].map(t => toldTo(release.id).includes(`asked "Count the ${t}"`)), ["boxes", "bags"].map(t => !(ticks as readonly string[]).includes(t)));
      const later = mag.sessions.list();
      assert.equal(later.filter(s => ownerOf(s, later) === release.id).length, 0);
      mag.quit();
    });
  }
}

test("one that takes the place of a coordinator is given its last words, its children, what is owed and what it was told already", async () => {
  const { mag, release, children, stock, bags } = await coordinator();
  const from = { kind: "coordinator", session: release.id } as const;
  const takes = { children: refsOf(mag, release.id)?.children ?? [], work: [{ session: stock.id, message: bags }] };
  const shown = mag.sources.gets(from, takes);
  const next = mag.sources.start(from, "Go on with the release", {}, takes);
  await until("it answers", () => now(mag, next.id).lastMessage !== "");
  const names = Object.fromEntries([[release.id, "<release>"], [stock.id, "<stock>"], ...children.map(s => [s.id, `<${s.name.toLowerCase()}>`])]);
  assert.equal(mag.given.get(next.id)?.join("\n\n"), shown);
  const [words = "", took = ""] = (mag.given.get(next.id) ?? []).map(text => plain(text, names));
  assert.match(words, /^## What this session goes on from\nThe person closed the session "Release" and goes on from it here[\s\S]*<said>\nThe prices are done, the rest is on its way\.\n<\/said>/);
  assert.equal(took, `## What this session took over
The person had this session take the place of "Release" (session <release>), which they had closed: you coordinate what is listed here from now on.

### Its child sessions, under this one now
${NAMES.map(name => `- "${name}" (session <${name.toLowerCase()}>) · closed · ${name} said.`).join("\n")}

### Work it gave that is owed to this session now
- "Stock by size" (session <stock>, in "Warehouse"), asked "Count the bags" · closed

### Reports it already got
- "Prices" (session <prices>), asked "Fix the prices", <when>
- "Prices" (session <prices>), asked "Write the prices", <when>

Do not give that work out again: mag tells you here when it is done. What the reports say is in their sessions: read_session with the id. Other work it gave still reports to "Release", as the person left it: it is not yours.`);
  mag.quit();
});

test("mag is closed between the click and the first message: what was chosen is taken over once it is there again and the message goes in", async () => {
  const { mag, release, children, stock, bags } = await coordinator();
  nextStart(mag, "asks");
  const count = starts(mag).length;
  const next = mag.sources.start({ kind: "coordinator", session: release.id }, "Go on with the release", {}, { children: children.map(s => s.id), work: [{ session: stock.id, message: bags }] });
  await until("it is started", () => starts(mag).length > count);
  await wait(100);
  assert.deepEqual([refsOf(mag, release.id)?.children.length, refsOf(mag, release.id)?.work.length], [9, 2]);
  nextStart(mag, "ok");
  const later = await again(mag);
  await until("it answers", () => now(later, next.id).lastMessage !== "");
  assert.equal(later.given.get(next.id)?.length, 2);
  assert.deepEqual([refsOf(later, release.id)?.children.length, refsOf(later, release.id)?.work.map(w => w.asked)], [0, ["Count the boxes"]]);
  assert.deepEqual(later.memory.journal.of(next.id).messages.map(m => m.text), ["Go on with the release"]);
  later.quit();
});

const AGENTS = [{ id: "a1", type: "subagent", description: "Check the prices" }, { id: "a2", type: "subagent", description: "Read the \"big\" list" }];
const STOPPED = "When it was closed, at <when>, this was still going and was stopped: 2 agents (\"Check the prices\", \"Read the 'big' list\"), the command \"pnpm dev\". How far it had got is not known.";

test("closed while two agents and a server of it were going: the row keeps that, a list of sessions and one that goes on from it say so, and it is gone once it starts again", async () => {
  const mag = await fresh();
  script(mag, [{ on: "Coordinate", say: "Both are on it.", leaves: { background_tasks: [...AGENTS, { id: "b1", type: "shell", command: "pnpm dev" }] } }]);
  const release = mag.sessions.start("refunds", "Coordinate the release", {}, { name: "Release" });
  await answered(mag, release.id, "Both are on it.");
  const quiet = mag.sessions.start("refunds", "Hello", { parent: release.id }, { name: "Quiet" });
  await until("it answers", () => now(mag, quiet.id).status === "your-turn");
  mag.sessions.putAway(quiet.id);
  assert.deepEqual([now(mag, quiet.id).stopped, standing(now(mag, quiet.id), [])], [undefined, "closed by the person"]);
  // As with the button of an agent's proposal: what it proposed is done, and the row keeps the same.
  const proposer = mag.sessions.start("refunds", "Hello there", {}, { name: "Tidy" });
  await until("it answers", () => now(mag, proposer.id).status === "your-turn");
  mag.sessions.setNeeds(proposer.id, () => [{ id: "n1", kind: "close", text: "Release", target: release.id, at: new Date().toISOString() }]);
  mag.sessions.putAway(release.id);
  assert.equal(now(mag, proposer.id).needs, undefined);
  await wait(100);
  assert.deepEqual([rowOf(mag, release.id)?.stopped?.background.length, now(mag, release.id).ended, markOf(now(mag, release.id))], [3, undefined, "quiet"]);
  assert.equal(plain(standing(now(mag, release.id), []), {}), `closed by the person. ${STOPPED}`);

  const plainNew = mag.sessions.start("refunds", "Something else");
  await until("it answers", () => now(mag, plainNew.id).lastMessage !== "");
  assert.equal(mag.given.get(plainNew.id)?.join(""), "");
  const next = mag.sources.start({ kind: "session", session: release.id }, "Go on");
  await until("it answers", () => now(mag, next.id).lastMessage !== "");
  const told = `${STOPPED} Nothing starts it again by itself: do so only when what the person asks for needs it.`;
  const partOf = (id: string): string => plain(mag.given.get(id)?.[0] ?? "", {});
  assert.ok(partOf(next.id).endsWith(told), partOf(next.id));
  const lead = mag.sources.start({ kind: "coordinator", session: release.id }, "Take it over", {}, { children: [], work: [] });
  await until("it answers", () => now(mag, lead.id).lastMessage !== "");
  assert.ok(partOf(lead.id).endsWith(told));

  // Open again starts nothing yet, and what stopped is still not finished; the next message starts it.
  mag.sessions.bringBack(release.id);
  assert.notEqual(stoppedIn(now(mag, release.id)), null);
  mag.sessions.send(release.id, "And now?", "owner");
  await answered(mag, release.id, "Answer to: And now?");
  assert.equal(rowOf(mag, release.id)?.stopped, undefined);
  mag.quit();
});

test("closed in the middle of a turn: what that turn had started is not known, and is said to be so", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("refunds", "LONG count", {}, { name: "Count" });
  await until("it works", () => mag.memory.lastWrote(id) !== undefined && now(mag, id).status === "working");
  mag.sessions.putAway(id);
  await wait(100);
  assert.equal(plain(standing(now(mag, id), []), {}), "closed by the person. When it was closed, at <when>, this was still going and was stopped: its turn. How far it had got is not known, nor what else that turn had started.");
  mag.quit();
});

test("only the message it was started with hands the coordination over: a later one about something else does not, as long as that one was not dropped", async () => {
  const mag = await fresh();
  nextStart(mag, "broken");
  const { id } = mag.sessions.start("refunds", "Take it over", {}, { source: { continues: "old", tookOver: ["child"], tookWork: [] } });
  await settled(mag, id, "closed");
  nextStart(mag, "ok");
  mag.sessions.send(id, "Which folder is this?", "owner");
  await answered(mag, id, "Answer to: Which folder is this?");
  mag.memory.refresh(id);
  assert.equal(now(mag, id).tookOver, undefined);
  // The person lets go of it: from now on the next one stands for it.
  mag.memory.journal.drop(id, mag.memory.journal.of(id).messages[0]?.id ?? "");
  assert.deepEqual(now(mag, id).tookOver, ["child"]);
  mag.quit();
});

test("the report the person picked is the one it starts from, though a later one of the same work came before the first message was taken; that one is told too", async () => {
  const mag = await fresh();
  const release = mag.sessions.start("refunds", "Hello", {}, { name: "Release" });
  const stock = mag.sessions.start("warehouse", "Hello too", {}, { name: "Stock by size" });
  for (const s of [release, stock]) await until("it answers", () => now(mag, s.id).lastMessage !== "");
  mag.sessions.putAway(release.id);
  agentGives(mag, release.id, stock.id, "Count the stock");
  await until("the report waits", () => waiting(mag, "refunds").length === 1);
  const from = { kind: "report", report: mag.memory.page("refunds")?.reports[0]?.id ?? "" } as const;
  const message = mag.memory.journal.of(stock.id).messages.at(-1)?.id ?? "";
  const ends = (id: string, at: string) => mag.memory.journal.append(stock.id, { k: "ended", id, at, to: release.id, wake: true, failed: false, text: `Later: ${id}.`, message });
  ends("e-second", new Date().toISOString());
  // While the draft stands there: it is still the one that was picked.
  assert.match(mag.sources.read(from)?.said ?? "", /^Answer to: /);
  nextStart(mag, "broken");
  const next = mag.sources.start(from, "Order more");
  await settled(mag, next.id, "closed");
  // Of the very moment the session was made.
  ends("e-third", next.createdAt);
  nextStart(mag, "ok");
  mag.goOn.sendAgain(next.id, mag.memory.journal.of(next.id).messages[0]?.id ?? "");
  await answered(mag, next.id, "Answer to: Order more");
  const [part = ""] = mag.given.get(next.id) ?? [];
  assert.match(part, /<said>\nAnswer to: [\s\S]*Count the stock\n<\/said>/);
  assert.doesNotMatch(part, /Later:/);
  await wait(GATHER_MS * 4);
  assert.match([...mag.woke, ...mag.heard].filter(([to]) => to === next.id).map(([, text]) => text).join(), /Later: e-third\./);
  assert.equal(mag.memory.journal.of(stock.id).ends.filter(e => !e.given && e.message === message && e.id === "e-third").length, 0);
  assert.match(mag.sources.part(next.id, "source", { source: "clear" }), /<said>\nAnswer to: /);
  mag.quit();
});

test("closing one that waits for the usage limit ends that wait: the row says so, a session that goes on from it is told, and neither starts it again", async () => {
  const mag = await openShop(HOME);
  const id = await refused(mag, "Count the till");
  const { at = "" } = waitsFor(mag, id) ?? {};
  mag.sessions.putAway(id);
  await wait(100);
  assert.deepEqual([waitsFor(mag, id), rowOf(mag, id)?.stopped?.goesOnAt], [undefined, at]);
  isOver(mag);
  const next = mag.sources.start({ kind: "session", session: id }, "Go on with the till");
  await until("it answers", () => now(mag, next.id).lastMessage !== "");
  assert.match(plain(mag.given.get(next.id)?.[0] ?? "", {}), /It had not said anything\.[\s\S]* When it was closed, at <when>, this was still going and was stopped: the wait for the usage limit \(it was to go on by itself .*at about \d\d:\d\d\)\. How far it had got is not known\. Nothing starts it again by itself/);
  const count = starts(mag).length;
  later(mag);
  await wait(NOTHING_MS);
  assert.deepEqual([starts(mag).length, now(mag, id).status, now(mag, id).hidden], [count, "closed", true]);
  mag.quit();
});

/** A closed coordinator and the report of an executor that is still open. */
const withReport = async (mode: "auto" | "bypassPermissions" = "auto") => {
  const mag = await fresh();
  const release = mag.sessions.start("refunds", "Hello", {}, { name: "Release" });
  const stock = mag.sessions.start("warehouse", "Hello too", { mode }, { name: "Stock by size" });
  for (const s of [release, stock]) await until("it answers", () => now(mag, s.id).lastMessage !== "");
  mag.sessions.putAway(release.id);
  agentGives(mag, release.id, stock.id, "Count the stock");
  await until("the report waits", () => waiting(mag, "refunds").length === 1);
  const from = { kind: "report", report: mag.memory.page("refunds")?.reports[0]?.id ?? "" } as const;
  return { mag, release, stock, from };
};

test("a session that goes on from the report of one that never asks does not get that by itself, though that one is open", async () => {
  const { mag, stock, from } = await withReport("bypassPermissions");
  mag.sessions.hook(stock.id, { hook_event_name: "Notification", session_id: mag.sessions.where(stock.id).resumeId, permission_mode: "bypassPermissions" });
  assert.equal(now(mag, stock.id).info?.mode, "bypassPermissions");
  const next = mag.sources.start(from, "Order more");
  await until("it is started", () => starts(mag).some(s => s.prompt === "Order more"));
  assert.equal(starts(mag).find(s => s.prompt === "Order more")?.args.includes("--permission-mode"), false);
  assert.equal(rowOf(mag, next.id)?.picked, undefined);
  mag.quit();
});

test("closed before Claude had its message, the first one stands in nobody's way: the same words start another", async () => {
  const { mag, from } = await withReport();
  nextStart(mag, "asks");
  const first = mag.sources.start(from, "Order more");
  mag.sessions.putAway(first.id);
  nextStart(mag, "ok");
  const second = mag.sources.start(from, "Order more");
  assert.notEqual(second.id, first.id);
  await answered(mag, second.id, "Answer to: Order more");
  assert.deepEqual(waiting(mag, "refunds"), []);
  mag.quit();
});

test("a piece of work that a take-over is starting with is not taken by a session that goes on from its report as well", async () => {
  const { mag, release, stock, from } = await withReport();
  const message = refsOf(mag, release.id)?.work[0]?.message ?? "";
  nextStart(mag, "asks");
  mag.sources.start({ kind: "coordinator", session: release.id }, "Take it over", {}, { children: [], work: [{ session: stock.id, message }] });
  const count = mag.sessions.list().length;
  assert.throws(() => mag.sources.start(from, "Order more"), /“Take it over” is starting with this already/);
  assert.equal(mag.sessions.list().length, count);
  mag.quit();
});

test("a session opened only to look at its terminal has no turn: closing it says and keeps nothing; with a message on its way it does", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("refunds", "Hello");
  await until("it answers", () => now(mag, id).status === "your-turn");
  mag.sessions.rest(id);
  nextStart(mag, "asks");
  mag.sessions.open(id);
  assert.deepEqual([now(mag, id).status, now(mag, id).onlyOpens], ["starting", true]);
  mag.sessions.putAway(id);
  assert.equal(rowOf(mag, id)?.stopped, undefined);
  mag.sessions.send(id, "And now?", "owner");
  assert.equal(now(mag, id).onlyOpens, undefined);
  mag.sessions.putAway(id);
  assert.equal(rowOf(mag, id)?.stopped?.status, "starting");
  mag.quit();
});

test("a session says from its start which mode it was started with, so that the box of a child shows what the child gets", async () => {
  const mag = await fresh();
  nextStart(mag, "asks");
  const { id } = mag.sessions.start("refunds", "Hello", { mode: "acceptEdits" });
  assert.equal(now(mag, id).info?.mode, "acceptEdits");
  mag.sessions.start("refunds", "And this", { parent: id });
  await until("both are started", () => starts(mag).length === 2);
  assert.equal(starts(mag).filter(s => s.args.includes("acceptEdits")).length, 2);
  mag.quit();
});
