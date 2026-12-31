import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { endedWords, goOnLine, isGoOn } from "../shared/process-end.ts";
import { markOf } from "../shared/status.ts";
import type { StoredSession } from "../shared/types.ts";
import { now, settled, starts, until, useStandIn, wait } from "./stand-in/set-up.ts";

// mag is closed, or falls over, while sessions are going, and is opened again: all that went on goes on by itself, each
// session once. With the stand-in for claude in a real terminal, mag's real hooks and its memory.

const { home: HOME, bin: BIN, program: STAND } = useStandIn("mag-go-on-");

const { createAsks } = await import("./asks.ts");
const { createGoOn } = await import("./go-on.ts");
const { hookSettings, startHookServer, toolsConfig } = await import("./hook-server.ts");
const { createMemory } = await import("./memory.ts");
const { openedBy } = await import("./one-mag.ts");
const { createSessions, fixSpawnHelper } = await import("./sessions.ts");
const { conversationAt, createTranscripts } = await import("./transcript.ts");
const { ensureWorkspace, sessionsFile } = await import("./workspace.ts");
fixSpawnHelper();

const GATHER_MS = 50;
const noteOf = (root: string): string => join(root, ".mag", "journal", ".open");
type Mag = Awaited<ReturnType<typeof open>>;
const RUNNING = new Set<Mag>();

const open = async (root: string, alone = true) => {
  const { lastOpenAtMs, gone } = openedBy(root);
  const said: (readonly [string, string])[] = [];
  const errors: unknown[] = [];
  const asks = createAsks({
    waitMs: 60_000,
    onChange() {
      return undefined;
    },
    onSession(id, waiting) {
      sessions.asks(id, waiting);
    },
  });
  const hooks = await startHookServer({
    context() {
      return "";
    },
    event(id, event) {
      asks.passed(id, event);
      sessions.hook(id, event, asks.pending(id));
      return memory.told(id, event);
    },
    permission(id, event, gone) {
      sessions.hook(id, event, true);
      return asks.ask(id, event, gone);
    },
    switching() {
      return false;
    },
    async tools() {
      return undefined;
    },
  });
  const sessions = createSessions({
    root,
    settings: hookSettings(hooks.port),
    tools: toolsConfig(hooks.port),
    alone,
    lastOpenAtMs,
    cwdOf() {
      return root;
    },
    harnessTitle() {
      return "";
    },
    writtenAt: conversationAt,
    onData() {
      return undefined;
    },
    onChange() {
      return undefined;
    },
    onDied(id, status) {
      memory.died(id, status);
    },
    onStoppedWaiting(id) {
      memory.stopped(id, "It was interrupted.", "working");
    },
    onSay(session, text, by, from) {
      said.push([session.id, text]);
      memory.journal.said(session.id, { topic: session.topic, by, text, ...(from && { from }) });
    },
  });
  const memory = createMemory({
    root,
    sessions,
    readChat: createTranscripts().read,
    standing(s) {
      return s.status;
    },
    tell(id, text) {
      sessions.send(id, text, "mag");
    },
    gatherMs: GATHER_MS,
  });
  const goOn = createGoOn({
    sessions,
    memory,
    failed(error) {
      errors.push(error);
    },
    gapMs: 20,
  });
  const close = () => {
    goOn.dispose();
    memory.dispose();
    gone();
    sessions.dispose();
    hooks.close();
    RUNNING.delete(mag);
  };
  const mag = {
    root,
    sessions,
    memory,
    asks,
    goOn,
    said,
    errors,
    /** As the app does it, once it knows the environment. */
    begin() {
      memory.catchUp(alone);
      goOn.start();
    },
    quit: close,
    /** Its processes end, and nothing is written down of that. */
    crash() {
      const file = readFileSync(sessionsFile(root), "utf8");
      const { mtime } = statSync(noteOf(root));
      close();
      writeFileSync(sessionsFile(root), file);
      utimesSync(noteOf(root), mtime, mtime);
    },
  };
  RUNNING.add(mag);
  return mag;
};

const fresh = async (): Promise<Mag> => {
  const root = mkdtempSync(join(HOME, "shop-"));
  ensureWorkspace(root);
  process.env.STAND_IN = root;
  return open(root);
};
const again = async (mag: Mag, how: "quit" | "crash" = "quit"): Promise<Mag> => {
  mag[how]();
  const next = await open(mag.root);
  next.begin();
  return next;
};
after(() => {
  for (const mag of RUNNING) mag.quit();
  rmSync(HOME, { recursive: true, force: true });
});

/** What the person and mag said in a session's conversation, a line each. */
const words = (mag: Mag, id: string): readonly string[] => {
  const at = mag.sessions.where(id);
  return createTranscripts().read(at.resumeId, at.cwd).items.flatMap(i => (i.kind === "user" ? [isGoOn(i.text) ? `(${goOnLine(i.text)})` : i.text] : []));
};
const CUT = "(mag was closed in the middle of this, and had it go on)";
const script = (mag: Mag, does: readonly object[]) => writeFileSync(join(mag.root, "script"), JSON.stringify(does));
const rows = (mag: Mag): readonly StoredSession[] => JSON.parse(readFileSync(sessionsFile(mag.root), "utf8"));
const change = (mag: Mag, id: string, patch: (row: StoredSession) => object) =>
  writeFileSync(sessionsFile(mag.root), JSON.stringify(rows(mag).map(r => (r.id === id ? patch(r) : r))));

for (const how of ["quit", "crash"] as const) {
  test(`${how}: one at work, one that gave work and the one it gave it to, one that asks: all go on, each once`, async () => {
    const first = await fresh();
    const work = first.sessions.start("", "LONG list of papers");
    const giver = first.sessions.start("", "LONG day at the shop");
    const child = first.sessions.start("", "LONG letter", {}, { name: "Letter", by: giver.id });
    const asks = first.sessions.start("", "PERMIT the order");
    const done = first.sessions.start("", "Say hi");
    for (const s of [work, giver, child]) await until("it works", () => words(first, s.id).length === 1 && now(first, s.id).status === "working");
    await settled(first, asks.id, "needs-you");
    await settled(first, done.id, "your-turn");

    const next = await open((first[how](), first.root));
    // Until it is their turn to start, they are shown as starting: not as something that broke.
    assert.deepEqual([work, giver, child, asks].map(s => [now(next, s.id).status, markOf(now(next, s.id))]), Array.from({ length: 4 }, () => ["starting", "working"]));
    assert.equal(now(next, done.id).status, "closed");
    next.begin();
    await settled(next, asks.id, "needs-you");
    const ask = next.asks.list()[0];
    assert.deepEqual([next.asks.list().length, ask?.session], [1, asks.id]);
    next.asks.answer(ask?.id ?? "", { kind: "allow" });
    for (const s of [work, child, asks]) await until("it answers", () => now(next, s.id).lastMessage.startsWith("Answer to: mag:"));
    // The one that gave the work hears of its end once, in a message or along with its own turn, and nothing of a break.
    const ends = () => next.memory.journal.of(child.id).ends;
    await until("the giver is told", () => ends().some(e => e.given) || words(next, giver.id).length === 3);
    await wait(GATHER_MS * 4);
    assert.deepEqual(ends().map(e => [e.to, e.failed, e.text.startsWith("Answer to: mag:")]), [[giver.id, false, true]]);
    const [, own = "", ...told] = words(next, giver.id);
    assert.equal(own, CUT);
    assert.equal(told.length, ends()[0]?.given && next.said.filter(([id]) => id === giver.id).length === 1 ? 0 : 1);
    assert.doesNotMatch(told.join(), /cut off in the middle of its work when mag closed/);
    assert.match(next.said.find(([id]) => id === giver.id)?.[1] ?? "", /sessions you gave work to go on by themselves/);
    for (const s of [work, child, asks]) assert.deepEqual(words(next, s.id).slice(1), [CUT]);
    assert.equal(starts(next).length, 5 + 4);
    assert.equal(now(next, done.id).status, "closed");

    // Nothing is going now, so nothing goes on.
    const last = await again(next, how);
    await wait(300);
    assert.equal(starts(last).length, 9);
    last.quit();
  });
}

test("one that mag falls over right after it went on is left to the person; closed in good order, it goes on again", async () => {
  const first = await fresh();
  const { id } = first.sessions.start("", "LONG list");
  await until("it works", () => words(first, id).length === 1);
  script(first, [{ on: "You were cut off", wait: 60_000 }]);
  const second = await again(first);
  await until("it goes on", () => words(second, id).length === 2);
  const third = await again(second);
  await until("it goes on again", () => words(third, id).length === 3);

  const fourth = await again(third, "crash");
  await wait(300);
  assert.deepEqual([now(fourth, id).status, now(fourth, id).ended?.why, markOf(now(fourth, id))], ["closed", "mag", "failed"]);
  // Used for an hour after that, and closed in good order.
  fourth.quit();
  const later = new Date(Date.now() + 3_600_000);
  utimesSync(noteOf(first.root), later, later);
  const fifth = await open(first.root);
  fifth.begin();
  await wait(300);
  assert.deepEqual([now(fifth, id).status, starts(fifth).length], ["closed", 3]);
  // Long after it went on, a crash is not of its making, however long the session itself was quiet.
  fifth.quit();
  change(fifth, id, r => ({ ...r, status: "working", ended: undefined, magHadItGoOnAt: new Date(Date.now() - 3_600_000).toISOString(), lastActiveAt: new Date(Date.now() - 3_590_000).toISOString() }));
  const sixth = await open(first.root);
  sixth.begin();
  await until("it goes on, an hour later", () => words(sixth, id).length === 4);
  sixth.quit();
});

test("its turn was over: it is told what stopped with mag, and one with only a repeating timer is not", async () => {
  const first = await fresh();
  const every = { id: "t1", prompt: "Look at the shop", recurring: true, next_fire_at: Date.now() + 3_600_000 };
  script(first, [
    { on: "count", leaves: { background_tasks: [{ id: "a1", type: "subagent", description: "Count the paper" }, { id: "b1", type: "shell", command: "mind the till" }], session_crons: [every] } },
    { on: "watch", leaves: { background_tasks: [], session_crons: [every] } },
    { on: "ring", leaves: { background_tasks: [], session_crons: [{ id: "t2", prompt: "Ring the bell", next_fire_at: Date.now() - 1000 }] } },
    { on: "Count the paper", say: "Nothing needed." },
  ]);
  const [counts, watches, rings] = ["count", "watch", "ring"].map(text => first.sessions.start("", text).id) as [string, string, string];
  for (const id of [counts, watches, rings]) await until("it has something left", () => (now(first, id).background ?? []).length > 0);
  for (const id of [counts, watches, rings]) first.sessions.seen(id);

  const next = await again(first);
  await until("both are told", () => [counts, rings].every(id => now(next, id).status === "your-turn"));
  const told = next.said.find(([id]) => id === counts)?.[1] ?? "";
  assert.match(told, /Your turn was over\. .*\n- subagent "Count the paper"\n- shell "mind the till"\n/);
  assert.doesNotMatch(told, /cut off|Look at the shop/);
  assert.match(next.said.find(([id]) => id === rings)?.[1] ?? "", /- timer "Ring the bell", due /);
  assert.deepEqual(words(next, counts), ["count", "(mag was closed, and this stopped with it: “Count the paper”, “mind the till”)"]);
  // It had nothing to say to the person.
  assert.deepEqual([now(next, counts).unread, now(next, counts).lastMessage], [false, "Answer to: count"]);
  // The harness sets that timer again as it starts; mag still knows of it, also after the next time.
  await settled(next, watches, "your-turn");
  assert.deepEqual([words(next, watches), next.said.some(([id]) => id === watches), markOf(now(next, watches))], [["watch"], false, "waits"]);
  const last = await again(next);
  await settled(last, watches, "your-turn");
  assert.equal(now(last, watches).background?.[0]?.label, "Look at the shop");
  last.quit();
});

test("a message the harness had not taken goes in after that, alone when it was to begin the turn", async () => {
  const first = await fresh();
  const { id } = first.sessions.start("", "PERMIT the order");
  await settled(first, id, "needs-you");
  // Held back while it asks.
  first.sessions.send(id, "And order glue", "owner");
  const idle = first.sessions.start("", "Say hi");
  await until("it answers", () => now(first, idle.id).lastMessage !== "");
  first.sessions.rest(idle.id);
  first.sessions.send(idle.id, "Order tape", "owner");

  const next = await again(first);
  await settled(next, id, "needs-you");
  next.asks.answer(next.asks.list()[0]?.id ?? "", { kind: "allow" });
  await until("it takes the message too", () => words(next, id).length === 3 && now(next, id).status === "your-turn");
  assert.deepEqual(words(next, id), ["PERMIT the order", CUT, "And order glue"]);
  await until("it takes the first one", () => now(next, idle.id).lastMessage === "Answer to: Order tape");
  assert.deepEqual(words(next, idle.id), ["Say hi", "Order tape"]);
  next.sessions.rest(id);
  assert.deepEqual(next.memory.chat(id)?.unsent, []);
  next.quit();
});

test("messages the harness had taken as one do not go in again", async () => {
  const first = await fresh();
  const { id } = first.sessions.start("", "Say hi");
  await until("it answers", () => now(first, id).lastMessage !== "");
  for (const text of ["LONG list of papers", "and glue"]) first.memory.journal.said(id, { topic: "", by: "owner", text });
  first.sessions.write(id, "LONG list of papersand glue\r");
  await until("it works on both", () => words(first, id).length === 2 && now(first, id).status === "working");

  const next = await again(first);
  await until("it goes on", () => now(next, id).lastMessage.startsWith("Answer to: mag:"));
  assert.deepEqual(words(next, id), ["Say hi", "LONG list of papersand glue", CUT]);
  next.quit();
});

test("a model picked while the session asked for something, which it had not taken yet, holds when it goes on", async () => {
  const first = await fresh();
  const { id } = first.sessions.start("", "PERMIT the order", { model: "opus" });
  await settled(first, id, "needs-you");
  first.sessions.pick(id, { model: { value: "sonnet", model: "claude-sonnet-5-6" } });
  const next = await again(first);
  await settled(next, id, "needs-you");
  const lastModel = (): string | undefined => starts(next).at(-1)?.args.join(" ").match(/--resume.*--model (\S+)/)?.[1];
  assert.equal(lastModel(), "sonnet");
  // So does the one it was started with, cut off before it answered.
  const fresher = next.sessions.start("", "LONG list", { model: "haiku" }).id;
  await until("it works", () => words(next, fresher).length === 1);
  next.sessions.rest(id);
  const last = await again(next);
  await until("it goes on", () => now(last, fresher).lastMessage.startsWith("Answer to: mag:"));
  assert.equal(lastModel(), "haiku");
  last.quit();
});

test("closed again before the harness was told, it is told the next time, and still what stopped the first time", async () => {
  const first = await fresh();
  script(first, [{ on: "count", leaves: { background_tasks: [{ id: "a1", type: "subagent", description: "Count the paper" }], session_crons: [] } }]);
  const { id } = first.sessions.start("", "count");
  await until("its agent works", () => (now(first, id).background ?? []).length > 0);
  // Before it was its turn, and as its process had just started.
  const second = await open((first.quit(), first.root));
  const third = await again(second);
  third.quit();
  const fourth = await open(first.root);
  fourth.begin();
  await until("it is told", () => words(fourth, id).length === 2);
  assert.match(fourth.said[0]?.[1] ?? "", /- subagent "Count the paper"/);
  fourth.quit();
});

test("left alone: one the person closed or stopped meanwhile, all of it while another mag is there", async () => {
  const first = await fresh();
  const giver = first.sessions.start("", "Say hi");
  await until("it answers", () => now(first, giver.id).lastMessage !== "");
  const closed = first.sessions.start("", "LONG list").id;
  const stopped = first.sessions.start("", "LONG letter", {}, { name: "Letter", by: giver.id }).id;
  for (const id of [closed, stopped]) await until("it works", () => words(first, id).length === 1);
  first.sessions.putAway(closed);
  first.quit();
  const beside = await open(first.root, false);
  beside.begin();
  assert.deepEqual([closed, stopped].map(id => now(beside, id).status), ["closed", "closed"]);
  beside.quit();
  const next = await open(first.root);
  assert.deepEqual(next.sessions.toGoOn().map(s => s.id), [stopped]);
  // Its terminal is opened: it starts when it is its turn, not without its words.
  next.sessions.open(stopped);
  assert.equal(next.sessions.running(stopped), false);
  assert.equal(await next.sessions.interrupt(stopped), false);
  next.begin();
  await wait(300);
  assert.equal(markOf(now(next, stopped)), "failed");
  assert.deepEqual(next.memory.journal.of(stopped).ends.map(e => [e.to, e.failed, e.text]), [[giver.id, true, "It was interrupted."]]);
  assert.equal(starts(next).filter(s => s.prompt.startsWith("mag: it was closed")).length, 0);
  // The person has the last word: a message has it go on.
  next.sessions.send(stopped, "Go on", "owner");
  await until("it answers", () => now(next, stopped).lastMessage === "Answer to: Go on");
  assert.equal(now(next, stopped).ended, undefined);
  next.quit();
});

test("as an older mag left it: what it cut off when it was last closed goes on, what stood there before that does not", async () => {
  const first = await fresh();
  const [last, before, latest] = ["LONG list", "LONG letter", "LONG order"].map(text => first.sessions.start("", text).id) as [string, string, string];
  for (const id of [last, before, latest]) await until("it works", () => words(first, id).length === 1);
  first.quit();
  const older = (at: (ended: string) => string) => (r: StoredSession) => ({ ...r, ended: { why: "mag", said: "", at: at(r.ended?.at ?? "") } });
  change(first, last, older(at => at));
  change(first, before, older(() => "2026-12-01T10:00:00.000Z"));
  change(first, latest, r => ({ ...older(at => at)(r), lastActiveAt: new Date().toISOString() }));
  // Closed again before it was its turn: it is not one of before that yet.
  (await open(first.root)).quit();
  const next = await open(first.root);
  assert.deepEqual(next.sessions.toGoOn().map(s => s.id), [latest, last]);
  next.begin();
  await until("it goes on", () => now(next, last).lastMessage.startsWith("Answer to: mag:"));
  assert.deepEqual([now(next, before).status, now(next, before).ended?.why, starts(next).length], ["closed", "mag", 3 + 2]);
  next.quit();
});

test("one that cannot go on does not hold up the others; the person has it go on, also when it only had a timer", async () => {
  const first = await fresh();
  script(first, [{ on: "watch", leaves: { background_tasks: [], session_crons: [{ id: "t1", prompt: "Look at the shop", recurring: true, next_fire_at: Date.now() + 3_600_000 }] } }]);
  const work = first.sessions.start("", "LONG list").id;
  await until("it works", () => words(first, work).length === 1);
  const watches = first.sessions.start("", "watch").id;
  const child = first.sessions.start("", "LONG letter", {}, { name: "Letter", by: work }).id;
  await until("it works", () => words(first, child).length === 1);
  await until("it has a timer", () => (now(first, watches).background ?? []).length > 0);
  first.quit();
  const next = await open(first.root);
  const { untaken } = next.memory;
  next.memory.untaken = (id) => {
    if (id === watches || id === child) throw new Error("Its journal cannot be read");
    return untaken(id);
  };
  next.begin();
  await until("the other goes on", () => now(next, work).lastMessage.startsWith("Answer to: mag:"));
  assert.deepEqual([now(next, watches).status, now(next, watches).ended?.leftToPerson, next.errors.length], ["closed", "failed", 2]);
  // Nobody would tell the one that gave the work otherwise.
  assert.deepEqual(next.memory.journal.of(child).ends.map(e => [e.to, e.text.split(".")[0]]), [[work, "Its process ended before it was done"]]);
  next.memory.untaken = untaken;
  next.goOn.haveItGoOn(watches);
  next.goOn.haveItGoOn(watches);
  await settled(next, watches, "your-turn");
  assert.deepEqual([words(next, watches), markOf(now(next, watches), true)], [["watch"], "waits"]);
  assert.equal(starts(next).filter(s => s.args.includes(now(next, watches).id)).length, 2);
  next.quit();
});

test("its process does not start: it says so, and only then the one that gave the work hears of it", async () => {
  const first = await fresh();
  const giver = first.sessions.start("", "Say hi");
  await until("it answers", () => now(first, giver.id).lastMessage !== "");
  const child = first.sessions.start("", "LONG letter", {}, { name: "Letter", by: giver.id });
  await until("it works", () => words(first, child.id).length === 1);
  first.quit();
  renameSync(join(BIN, STAND), join(BIN, "away"));
  const next = await open(first.root);
  next.begin();
  await until("it did not start", () => now(next, child.id).ended?.why === "missing");
  renameSync(join(BIN, "away"), join(BIN, STAND));
  await until("the giver is told", () => words(next, giver.id).length === 2 || next.said.some(([id]) => id === giver.id));
  assert.match(next.said.find(([id]) => id === giver.id)?.[1] ?? "", /"Letter" .* stopped before it was done/);
  // Nothing of it is lost by that: the person can have it go on, and the next mag does.
  const ended = now(next, child.id).ended;
  assert.deepEqual([ended?.was?.status, ended && endedWords(ended).goesOn], ["working", true]);
  const last = await again(next);
  await until("it goes on", () => now(last, child.id).lastMessage.startsWith("Answer to: mag:"));
  assert.deepEqual(words(last, child.id), ["LONG letter", CUT]);
  last.quit();
});

test("a session whose own process broke off goes on when the person says so", async () => {
  const mag = await fresh();
  script(mag, [{ on: "count", leaves: { background_tasks: [{ id: "a1", type: "subagent", description: "Count the paper" }], session_crons: [] } }]);
  const { id } = mag.sessions.start("", "count");
  await until("its agent works", () => (now(mag, id).background ?? []).length > 0);
  mag.sessions.send(id, "CRASH in the middle", "owner");
  await until("it broke off", () => now(mag, id).ended !== undefined);
  assert.equal(now(mag, id).ended?.why, "work");
  mag.goOn.haveItGoOn(id);
  mag.goOn.haveItGoOn(id);
  await until("it goes on", () => now(mag, id).lastMessage.startsWith("Answer to: mag:"));
  assert.match(mag.said.at(-1)?.[1] ?? "", /You were cut off.*Before this turn you had running:\n- subagent "Count the paper"/s);
  assert.deepEqual(words(mag, id), ["count", "CRASH in the middle", "(Its process ended in the middle of this, and it was asked to go on. Stopped with it: “Count the paper”)"]);
  mag.quit();
});
