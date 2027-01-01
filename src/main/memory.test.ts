import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ChatItem } from "../shared/transcript.ts";
import type { HookEvent, Session } from "../shared/types.ts";
import { CONTEXT_PARTS, UNSORTED_SHARE, type ContextName } from "./context.ts";
import { createMemory } from "./memory.ts";
import type { Transcript } from "./transcript.ts";
import { createTopic, ensureWorkspace, journalDir, moveTopic, topicsDir } from "./workspace.ts";

const at = (minute: number): string => new Date(Date.UTC(2030, 0, 1, 10, minute)).toISOString();
const user = (id: string, text: string, minute: number): ChatItem => ({ kind: "user", id, text, images: 0, at: at(minute) });
const said = (id: string, text: string, minute: number): ChatItem => ({ kind: "assistant", id, text, at: at(minute) });
const prompt = (text: string): HookEvent => ({ hook_event_name: "UserPromptSubmit", session_id: "x", prompt: text });

const session = (id: string, patch: Partial<Session> = {}): Session => ({
  id,
  topic: "pay",
  name: `Session ${id}`,
  createdAt: at(0),
  lastActiveAt: at(0),
  status: "your-turn",
  lastMessage: "",
  ...patch,
});

const setUp = (list: readonly Session[], earlier: Readonly<Record<string, readonly string[]>> = {}) => {
  const root = mkdtempSync(join(tmpdir(), "mag-memory-"));
  ensureWorkspace(root);
  createTopic(root, "", "Pay");
  createTopic(root, "pay", "Refunds");
  const talks: Record<string, readonly ChatItem[]> = {};
  const held = new Map<string, readonly string[]>();
  /** `quiet`: since when what is said in a session that runs has to be in its conversation. */
  const live = { sessions: list, quiet: "", runs: false, carries: [] as readonly string[], compactsAt: 0 };
  const clock = { now: new Date(at(0)) };
  const open = () => createMemory({
    root,
    sessions: {
      list() {
        return live.sessions;
      },
      where(id: string) {
        return { resumeId: id, cwd: root, earlier: earlier[id] ?? [] };
      },
      startedFrom() {
        return {};
      },
      quietSince() {
        return live.quiet;
      },
      running() {
        return live.runs;
      },
      carries(_: string, message: string) {
        return live.carries.includes(message);
      },
    } as never,
    readChat(id): Transcript {
      const items = talks[id] ?? [];
      // A transcript keeps the line of what its chat does not show any more, until all of it is gone.
      const lines = items.length === 0 ? [] : [...(held.get(id) ?? []), ...items.map(i => i.id)];
      held.set(id, lines);
      return {
        stamp: `${id}:${items.length}`,
        items,
        tokens: 0,
        model: "",
        holds(line) {
          return lines.includes(line);
        },
        cameBack() {
          return undefined;
        },
      };
    },
    compactsAt() {
      return live.compactsAt;
    },
    standing(s) {
      return s.status;
    },
    now() {
      return clock.now;
    },
  });
  const memory = open();
  clock.now = new Date(at(30));
  const file = (topic: string, name: string) => join(topicsDir(root), topic, name);
  const record = (by: string, decision: string, quote: string, more: object = {}) =>
    memory.decisions.record(by, { decision, reason: "", quote, topic: "pay", kind: "force", replaces: [], ...more });
  return { root, memory, reopen: open, talks, live, clock, file, record };
};

test("a message that is not sorted comes back with the next one, three times at most, and never the one just sent", () => {
  const { memory, talks } = setUp([session("a")]);
  talks.a = [user("u1", "Take Postgres", 1), said("a1", "Done. Cents or euros?", 2), user("u2", "cents", 3)];
  const first = memory.told("a", prompt("cents"));
  assert.match(first, /"Take Postgres"/);
  assert.doesNotMatch(first, /"cents"/);
  talks.a = [...talks.a, user("u3", "go on", 4)];
  assert.match(memory.told("a", prompt("go on")), /"cents" — in reply to: "Done\. Cents or euros\?"/);
  memory.told("a", prompt("go on"));
  assert.doesNotMatch(memory.told("a", prompt("go on")), /Take Postgres/);
  assert.equal(memory.told("a", { ...prompt("go on"), agent_id: "sub" }), "");
  assert.equal(memory.told("a", prompt("/compact")), "");
});

test("nothing is brought up while a session plans, and all of it once the plan is accepted", () => {
  const { memory, talks } = setUp([session("a")]);
  talks.a = [user("u1", "Take Postgres", 1), user("u2", "cents", 2)];
  for (const _ of [1, 2, 3, 4]) assert.equal(memory.told("a", { ...prompt("cents"), permission_mode: "plan" }), "");
  assert.equal(memory.told("a", { hook_event_name: "PostToolUse", session_id: "x", tool_name: "Read" }), "");
  const after = memory.told("a", { hook_event_name: "PostToolUse", session_id: "x", tool_name: "ExitPlanMode" });
  assert.match(after, /"Take Postgres"/);
  assert.match(after, /"cents"/);
});

test("an unsorted message stays on the page, and the chat says nothing of it", () => {
  const { memory, talks } = setUp([session("a")]);
  talks.a = [user("u1", "Look at the logs", 1), user("u2", "Take Postgres", 2)];
  memory.refresh("a");
  const [logs] = memory.journal.of("a").messages;
  assert.equal(memory.settle("a", [logs?.id ?? ""]), "Noted.");
  assert.deepEqual(memory.page("pay")?.waiting.map(w => [w.text, w.item]), [["Take Postgres", "u2"]]);
  assert.deepEqual(memory.chat("a")?.notes, {});
});

test("a page has what only the person can do there and in the topics under it, and is read again when that changes", () => {
  const { memory, root } = setUp([session("a")]);
  const backlog = join(topicsDir(root), "pay/refunds/backlog.md");
  writeFileSync(backlog, "## Waiting on you\n- [ ] Sign the contract\n\n## Later\n- [ ] Partial refunds\n");
  const page = memory.page("pay");
  assert.deepEqual(page?.onlyYou, [{ topic: "pay/refunds", text: "Sign the contract" }]);
  assert.equal(memory.page("pay", page?.stamp), null);
  writeFileSync(backlog, "## Waiting on you\n- [x] Sign the contract\n");
  assert.deepEqual(memory.page("pay", page?.stamp)?.onlyYou, []);
});

test("a chat is read again when the place it is summed up at moves, though nothing new was said", () => {
  const { memory, live } = setUp([session("a")]);
  const stamp = memory.chat("a")?.stamp;
  assert.equal(memory.chat("a", stamp), null);
  live.compactsAt = 367_000;
  assert.equal(memory.chat("a", stamp)?.compactsAt, 367_000);
});

test("the receipt keeps what was written then, and says what became of it", () => {
  const { memory, talks, file, record } = setUp([session("a")]);
  talks.a = [user("u1", "Take Postgres", 1), user("u2", "no, SQLite", 2)];
  const first = record("a", "Postgres for the ledger", "Take Postgres");
  const stamp = memory.chat("a")?.stamp;
  assert.equal(memory.chat("a", stamp), null);
  assert.deepEqual(memory.chat("a")?.notes?.u1?.receipts.map(r => [r.title, r.lead, r.state]), [["Pay", "Postgres for the ledger.", "there"]]);
  record("a", "SQLite for the ledger", "no, SQLite", { replaces: [first.change.entry] });
  const notes = memory.chat("a", stamp)?.notes;
  assert.equal(notes?.u1?.receipts[0]?.state, "replaced");
  assert.deepEqual(notes?.u2?.receipts[0]?.replaced, ["Postgres for the ledger."]);
  const own = file("pay", "decisions.md");
  writeFileSync(own, readFileSync(own, "utf8").replace("SQLite for the ledger", "SQLite for all of it"));
  assert.deepEqual(memory.chat("a")?.notes?.u2?.receipts.map(r => [r.lead, r.now, r.state]), [["SQLite for the ledger.", "SQLite for all of it.", "edited"]]);
  writeFileSync(own, "# Decisions\n");
  assert.equal(memory.chat("a")?.notes?.u2?.receipts[0]?.state, "gone");
});

test("what a topic is: written whole by a session that has seen it, shown with what changed, and taken back", () => {
  const { memory, talks, file, record } = setUp([session("a"), session("b")]);
  const about = file("pay", "context.md");
  writeFileSync(about, "---\ntitle: Pay\ncwd: repo\n---\nThe goal: get it live.\n\nFor one shop.\n");
  talks.a = [user("u1", "It is live now", 1)];
  memory.refresh("a");
  memory.context("a", "topic", () => "");
  assert.match(memory.writeContext("a", "pay", "The goal: keep it running.\n\nFor one shop.", "Payments of the shop"), /^Written/);
  assert.equal(readFileSync(about, "utf8"), "---\ntitle: Pay\ncwd: repo\nsummary: Payments of the shop\n---\n\nThe goal: keep it running.\n\nFor one shop.\n");
  const note = () => memory.chat("a")?.notes?.u1?.briefs[0];
  assert.deepEqual([note()?.came, note()?.gone, note()?.state], [["The goal: keep it running."], ["The goal: get it live."], "there"]);
  // Another session did not read it yet.
  assert.throws(() => memory.writeContext("b", "pay", "Something else entirely."), /has not seen all it says[\s\S]*keep it running/);
  assert.throws(() => memory.writeContext("a", "pay", "слово ".repeat(1000)), /5000 is the most/);
  memory.undoContext(note()?.change ?? "");
  assert.match(readFileSync(about, "utf8"), /get it live/);
  assert.equal(note()?.state, "undone");
  // A decision is held against its lines too, and a new session is not sent off with an old one.
  const told = memory.record("a", { decision: "The shop is live, so nothing is got live any more", reason: "", quote: "live now", topic: "pay", kind: "force", replaces: [] });
  assert.match(told, /- the description: "The goal: get it live\."/);
  assert.match(memory.behind("pay"), /written before this decision: "The shop is live/);
  assert.equal(memory.behind("pay"), "");
  record("a", "Two shops", "live now");
  assert.match(memory.behind("pay"), /2 decisions, the last of them/);
});

test("a topic with another name: where the old one still stands is told", () => {
  const { memory, talks, file, record } = setUp([session("a")]);
  writeFileSync(file("pay", "context.md"), "---\ntitle: Letters\n---\nTeapot is a shop.\n");
  talks.a = [user("u1", "Teapot is in Polish too", 1)];
  const { change } = record("a", "Teapot has a Polish version", "in Polish too");
  assert.equal(memory.renamed("pay", "Teapot"), `The old name "Teapot" still stands in the description, 1 decision (^${change.entry}). Mend what is said of today: write_context, write_state, record_decision with \`entry\` or \`amends\`. What tells of the past keeps it.`);
  assert.equal(memory.renamed("pay", "Lett"), "");
});

test("a decision on the page has the words it rests on and the way to them", () => {
  const { memory, talks, record } = setUp([session("a")]);
  talks.a = [user("u1", "Take Postgres", 1)];
  const { change } = record("a", "Postgres", "Take Postgres");
  assert.deepEqual(memory.page("pay")?.origins, { [change.entry]: { quote: "Take Postgres", session: "a", item: "u1", at: at(1) } });
});

test("a long message of the person that came as a paste is said to be their own", () => {
  const { memory } = setUp([session("a")]);
  memory.journal.said("a", { topic: "pay", by: "owner", text: "Line one\nline two" });
  assert.match(memory.told("a", prompt("<pasted_content id=\"1\">\nLine one\nline two\n</pasted_content>")), /the person wrote this message themself/);
  memory.journal.said("a", { topic: "pay", by: "agent", text: "Other\nwords" });
  assert.doesNotMatch(memory.told("a", prompt("<pasted_content id=\"1\">\nOther\nwords\n</pasted_content>")), /themself/);
});

test("what was said before /clear stays in the chat", () => {
  const { memory, talks } = setUp([session("a")], { a: ["old"] });
  talks.old = [user("u1", "first", 1)];
  talks.a = [user("u2", "second", 2)];
  assert.deepEqual(memory.chat("a")?.items.map(i => ("text" in i ? i.text : "")), ["first", "Cleared", "second"]);
});

const CLEARED: ChatItem = { kind: "command", id: "c", text: "/clear", at: at(5) };

test("of a run what was said stays, also when the harness deleted its conversation", () => {
  const { memory, talks } = setUp([session("a", { schedule: "pay/schedules/digest.md" })]);
  talks.a = [user("u1", "Make the digest", 1), said("a1", "Nothing new.", 2)];
  memory.told("a", { hook_event_name: "Stop", session_id: "a", last_assistant_message: "Nothing new." });
  talks.a = [];
  assert.deepEqual(memory.chat("a")?.items.map(i => ("text" in i ? i.text : "")), ["From mag's copy: steps without what they did, no drawings", "Make the digest", "Nothing new."]);
  assert.ok(memory.copies.folderOf("a"));
});

test("the parts of one start are told apart from those of the next, however soon it comes", () => {
  const { memory, file } = setUp([session("a")]);
  assert.equal(memory.context("a", "state", () => "", "old"), "");
  writeFileSync(file("pay", "state.md"), "Ledger done.\n");
  assert.equal(memory.context("a", "state", () => "", "old"), "");
  assert.match(memory.context("a", "state", () => "", "new"), /Ledger done/);
});

test("a conversation in which nothing was said leaves no line in the chat: the person went back from it", () => {
  const { memory, talks } = setUp([session("a")], { a: ["fresh"] });
  talks.fresh = [CLEARED];
  talks.a = [user("u1", "Which one?", 1), said("a1", "Cents?", 2)];
  assert.deepEqual(memory.chat("a")?.items.map(i => ("text" in i ? i.text : "")), ["Which one?", "Cents?"]);
});

test("a session the harness compacted is told that what was said is a look away", () => {
  const { memory, talks } = setUp([session("a")]);
  talks.a = [user("u1", "Which one?", 1), said("a1", "Cents?", 2)];
  assert.equal(memory.context("a", "said", () => "", "a"), "");
  const later = setUp([session("a")]);
  assert.match(later.memory.context("a", "said", () => "", "a", true), /was compacted[\s\S]*read_session \(session "a", `find`/);
});

test("after a compaction the messages that are not sorted come back whole, however often they were shown", () => {
  const { memory, talks } = setUp([session("a")]);
  const quoted = `> ${"We could keep the old price list for a week. ".repeat(20)}Shall I remove it?\n\nYes, remove all of it`;
  talks.a = [user("u1", quoted, 1), said("a1", "Done.", 2), user("u2", "go on", 3)];
  // While it has the conversation, both ends of a long one are enough to know it by.
  const first = memory.told("a", prompt("go on"));
  assert.match(first, /"> We could keep [^"]* … [^"]*Yes, remove all of it"/);
  assert.ok(first.length < 700);
  for (const _ of [1, 2, 3]) memory.told("a", prompt("go on"));
  assert.equal(memory.told("a", prompt("go on")), "");
  const whole = memory.context("a", "said", () => "", "a", true);
  assert.ok(whole.includes(quoted.replace(/\s+/g, " ")));
  assert.doesNotMatch(memory.context("a", "open", () => "", "a", true), /remove all of it/);
});

test("after a compaction all messages that are not sorted come back: whole as far as they fit, else the beginning of each, else their number", () => {
  const { memory, talks } = setUp([session("a")]);
  const compact = (count: number, words: number): string => {
    talks.a = Array.from({ length: count }, (_, i) => user(`u${count}-${words}-${i}`, `ITEM${i} ${"weigh the parcels ".repeat(words)}and say so`, i));
    memory.refresh("a");
    for (const m of memory.journal.of("a").messages) if (!m.uuid?.startsWith(`u${count}-${words}-`)) memory.journal.drop("a", m.id);
    const text = memory.context("a", "said", () => "", `a${count}-${words}`, true);
    assert.ok(text.length <= 9300, String(text.length));
    return text;
  };
  const whole = compact(10, 3);
  assert.equal(whole.match(/^- m\w+: "ITEM\d+ (weigh the parcels ){3}and say so"$/gm)?.length, 10);
  assert.doesNotMatch(whole, / more, after/);
  const cut = compact(10, 200);
  assert.equal(cut.match(/^- m\w+: "ITEM\d+ weigh the parcels .{300,} … .*and say so"$/gm)?.length, 10);
  // Short ones do not wait for room that long ones would need.
  const short = compact(40, 0);
  assert.equal(short.match(/^- m\w+: "ITEM\d+ and say so"$/gm)?.length, 40);
  assert.doesNotMatch(short, / more, after/);
  const many = compact(60, 30);
  const listed = many.match(/^- m\w+: "ITEM\d+ weigh/gm)?.length ?? 0;
  assert.ok(listed > 20);
  assert.ok(many.endsWith(`\n(and ${60 - listed} more, after these)`));
});

test("a compaction three seconds after a start is a start of its own, and its parts belong together", () => {
  const mag = setUp([session("a")]);
  const { memory, clock } = mag;
  writeFileSync(mag.file("pay", "state.md"), "The till is half done.\n");
  startOf(mag, "topic", false, "a");
  assert.equal(memory.context("a", "said", () => "", "a"), "");
  writeFileSync(mag.file("pay", "state.md"), "The till is done.\n");
  clock.now = new Date(clock.now.getTime() + 3000);
  assert.match(memory.context("a", "topic", () => "", "a", true), /topic "[^"]*Pay"/);
  assert.match(memory.context("a", "said", () => "", "a", true), /was compacted/);
  assert.match(memory.context("a", "state", () => "", "a", true), /The till is done/);
});

test("two compactions within two seconds are two, each with what was not sorted by then", () => {
  const { memory, talks, clock } = setUp([session("a")]);
  const compacted = (): string => {
    memory.told("a", { hook_event_name: "PreCompact", session_id: "a" });
    memory.context("a", "topic", () => "", "a", true);
    return memory.context("a", "said", () => "", "a", true);
  };
  talks.a = [user("u1", "ITEM1", 1)];
  memory.refresh("a");
  assert.deepEqual(itemsIn(compacted()), ["ITEM1"]);
  talks.a = [...talks.a, user("u2", "ITEM2", 2)];
  memory.refresh("a");
  clock.now = new Date(clock.now.getTime() + 2000);
  assert.deepEqual(itemsIn(compacted()), ["ITEM1", "ITEM2"]);
});

test("right after a compaction the session is asked once to put away what stands in no file, and told when, should it plan", () => {
  const ASKED = /"In no file"[\s\S]*now, or in plan mode as soon as that is over[\s\S]*with record_decision; [\s\S]*a file that the state names; [\s\S]*with write_state; /;
  const info = { model: "", effort: "", mode: "plan", contextSize: 0 } as const;
  for (const own of [{}, { info }]) {
    const mag = setUp([session("a", own)]);
    assert.match(startOf(mag, "said", true, "a"), ASKED);
    // Nothing of it waits in mag, so nothing is lost when mag is closed meanwhile.
    for (const tool of ["Read", "ExitPlanMode"]) assert.equal(mag.memory.told("a", { hook_event_name: "PostToolUse", session_id: "x", tool_name: tool }), "");
  }
});

test("under a message stand the sessions that were started on its words, in the chat of the session it was written in", () => {
  const { memory, talks, live, clock } = setUp([session("a"), session("b")]);
  talks.a = [user("u1", "Open one for taxes", 1), said("a1", "Done.", 2), user("u2", "go on", 3)];
  memory.refresh("a");
  const asked = { session: "a", message: memory.personSaid("a", "open one for taxes")?.id ?? "" };
  const stamp = memory.chat("a")?.stamp;
  // Started by a session under it, on the same words.
  live.sessions = [...live.sessions, session("tax", { by: "a", asked }), session("vat", { by: "b", asked }), session("other", { by: "a" })];
  const started = () => Object.entries(memory.chat("a", stamp)?.notes ?? {}).map(([item, n]) => [item, n.started]);
  assert.deepEqual(started(), [["u1", ["tax", "vat"]]]);
  assert.deepEqual(memory.chat("b")?.notes, {});
  // The turn was stopped, and Claude Code took the message together with the next one.
  memory.journal.said("a", { topic: "pay", by: "owner", text: "and for customs" });
  clock.now = new Date(at(40));
  talks.a = [user("u3", "Open one for taxes and for customs", 31)];
  assert.ok(memory.chat("a"));
  memory.refresh("a");
  assert.deepEqual(started().filter(([, ids]) => ids?.length), [["u3", ["tax", "vat"]]]);
});

test("a decision made before a /clear keeps its receipt and its Undo after it", () => {
  const earlier: Record<string, readonly string[]> = {};
  const { memory, talks, record, file } = setUp([session("a")], earlier);
  talks.a = [user("u1", "Take Postgres", 1), said("a1", "Done.", 2)];
  memory.refresh("a");
  record("a", "Postgres", "Take Postgres");
  talks.old = talks.a;
  talks.a = [CLEARED, user("u2", "go on", 6)];
  earlier.a = ["old"];
  const receipt = memory.chat("a")?.notes?.u1?.receipts[0];
  assert.equal(receipt?.state, "there");
  memory.decisions.undo(receipt?.change ?? "");
  assert.doesNotMatch(readFileSync(file("pay", "decisions.md"), "utf8"), /Postgres/);
  assert.equal(memory.chat("a")?.notes?.u1?.receipts[0]?.state, "undone");
});

test("a message the harness never got is offered again once the session is closed", () => {
  const { memory, live } = setUp([session("a")]);
  const id = memory.journal.said("a", { topic: "pay", by: "owner", text: "lost words" });
  memory.journal.said("a", { topic: "pay", by: "owner", text: "/compact" });
  assert.deepEqual(memory.chat("a")?.unsent, []);
  live.sessions = [session("a", { status: "closed" })];
  assert.deepEqual(memory.chat("a")?.unsent?.map(m => m.text), ["lost words"]);
  memory.journal.drop("a", id);
  assert.deepEqual(memory.chat("a")?.unsent, []);
});

test("a command of Claude Code's that a skill or command of the project replaces is followed as a message is", () => {
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "mag-claude-"));
  try {
    const { root, memory } = setUp([session("a", { status: "closed" })]);
    mkdirSync(join(root, ".claude", "skills", "usage"), { recursive: true });
    writeFileSync(join(root, ".claude", "skills", "usage", "SKILL.md"), "Count the orders of the shop.");
    mkdirSync(join(root, ".claude", "commands"));
    writeFileSync(join(root, ".claude", "commands", "export.md"), "Export the orders of the shop.");
    for (const text of ["/usage", "/export", "/compact"]) memory.journal.said("a", { topic: "pay", by: "owner", text });
    assert.deepEqual(memory.chat("a")?.unsent?.map(m => m.text), ["/usage", "/export"]);
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
  }
});

test("a message a session that runs did not take is said to be lost, also when a later one went in; one it took is not", () => {
  const { memory, live, clock, talks } = setUp([session("a")]);
  memory.journal.said("a", { topic: "pay", by: "owner", text: "of the process before" });
  clock.now = new Date(at(40));
  const lost = memory.journal.said("a", { topic: "pay", by: "owner", text: "swallowed" });
  memory.journal.said("a", { topic: "pay", by: "owner", text: "Use Postgres" });
  // It may still be on its way.
  assert.deepEqual([memory.missed("a"), memory.chat("a")?.unsent], ["", []]);
  const stamp = memory.chat("a")?.stamp;
  talks.a = [{ kind: "user", id: "u1", at: at(41), text: "Use Postgres", images: 0 }];
  live.quiet = at(35);
  assert.equal(memory.missed("a"), "lost");
  assert.deepEqual(memory.chat("a", stamp)?.unsent?.map(m => m.text), ["swallowed"]);
  memory.journal.drop("a", lost);
  assert.equal(memory.missed("a"), "");
});

test("what a process before was handed, or mag held for it, is still shown while the next one runs, until its receipt comes or it is dropped", () => {
  const { memory, live, clock, talks } = setUp([session("a")]);
  const say = (text: string, by: "owner" | "agent" | "mag", k: "held" | "handed") => {
    const id = memory.journal.said("a", { topic: "pay", by, text });
    memory.journal.put("a", id, k);
    return id;
  };
  const refund = say("Refund order 7", "owner", "handed");
  const receipt = say("Check receipt 8", "agent", "held");
  say("mag: it was closed", "mag", "handed");
  live.runs = true;
  live.carries = [refund, receipt];
  assert.deepEqual(memory.chat("a")?.unsent, []);
  // The next process, however soon it came after that one.
  live.carries = [];
  assert.deepEqual(memory.chat("a")?.unsent?.map(m => [m.text, m.unclear ?? false]), [["Refund order 7", true], ["Check receipt 8", false]]);
  assert.equal(memory.missed("a"), "unclear");
  // The transcript had it after all: the message is the one it was.
  talks.a = [user("u1", "Refund order 7", 31)];
  assert.deepEqual(memory.chat("a")?.unsent?.map(m => m.text), ["Check receipt 8"]);
  assert.deepEqual(memory.journal.of("a").messages.map(m => [m.id === refund, m.uuid]), [[true, "u1"], [false, undefined], [false, undefined]]);
  // Sent again, it is on its way to the process that runs.
  clock.now = new Date(at(36));
  memory.journal.put("a", receipt, "handed");
  live.carries = [receipt];
  assert.deepEqual(memory.chat("a")?.unsent, []);
  live.quiet = at(35);
  assert.deepEqual(memory.chat("a")?.unsent?.map(m => [m.text, m.unclear ?? false]), [["Check receipt 8", false]]);
  memory.journal.drop("a", receipt);
  assert.equal(memory.missed("a"), "");
});

test("when the person last wrote in a session: not a command, not what they took back, not what others wrote there", () => {
  const { memory, clock } = setUp([session("a"), session("b")]);
  const say = (minute: number, text: string, by: "owner" | "agent" | "schedule" = "owner") => {
    clock.now = new Date(at(minute));
    return memory.journal.said("a", { topic: "pay", by, text });
  };
  say(1, "Look at the refunds");
  say(2, "Use Postgres");
  say(3, "/compact");
  say(4, "The refunds are done", "agent");
  say(5, "Read the inbox", "schedule");
  memory.journal.drop("a", say(6, "Never mind"));
  assert.deepEqual([memory.lastWrote("a"), memory.lastWrote("b")], [at(2), undefined]);
});

for (const [where, status] of [["the chat of a closed session", "closed"], ["the dot", "your-turn"], ["what is sent again", "starting"]] as const) {
  test(`a message that was taken as a part of another one is not lost: ${where}`, () => {
    const { memory, live, clock, talks } = setUp([session("a", { status, began: at(39) })]);
    live.quiet = at(39);
    const say = (text: string, minute: number) => {
      clock.now = new Date(at(minute));
      memory.journal.said("a", { topic: "pay", by: "owner", text });
    };
    const lost = (): readonly string[] => {
      if (status === "starting") return memory.untaken("a").map(m => m.text);
      return status === "closed" || memory.missed("a") ? (memory.chat("a")?.unsent ?? []).map(m => m.text) : [];
    };
    say("Fix the cart", 40);
    say("and the totals", 41);
    assert.deepEqual(lost(), ["Fix the cart", "and the totals"]);
    talks.a = [user("u1", "Fix the cartand the totals", 42)];
    assert.deepEqual(lost(), []);
    say("in euros", 43);
    assert.deepEqual(lost(), ["in euros"]);
  });
}

test("what was recorded from a part of a message stands under the whole, which is the person's", () => {
  const { memory, talks, clock, record } = setUp([session("a")]);
  talks.a = [user("u1", "Take Postgres", 1)];
  record("a", "Postgres for the ledger", "Take Postgres");
  memory.writeContext("a", "pay", "Payments of the shop.");
  memory.journal.said("a", { topic: "pay", by: "owner", text: "in euros" });
  clock.now = new Date(at(40));
  // The turn was stopped, and its message stood in the prompt when the next one was typed.
  talks.a = [user("u2", "Take Postgres in euros", 31)];
  memory.refresh("a");
  const whole = memory.journal.of("a").messages.at(-1);
  const told = () => Object.entries(memory.chat("a")?.notes ?? {}).map(([item, n]) => [item, n.message, n.by, n.receipts.map(r => r.lead), n.briefs.length]);
  assert.equal(whole?.text, "Take Postgres in euros");
  assert.deepEqual(told(), [["u2", whole.id, "owner", ["Postgres for the ledger."], 1]]);
  record("a", "Prices are in euros", "in euros");
  assert.deepEqual(told(), [["u2", whole.id, "owner", ["Postgres for the ledger.", "Prices are in euros."], 1]]);
  assert.deepEqual(Object.values(memory.page("pay")?.origins ?? {}).map(o => o.item), ["u2", "u2"]);
});

test("the state is not written over what the session has not seen", () => {
  const { memory, file } = setUp([session("a")]);
  assert.match(memory.writeState("a", "pay", "Ledger done."), /^Written/);
  writeFileSync(file("pay", "state.md"), "By hand.\n");
  assert.throws(() => memory.writeState("a", "pay", "Ledger done, refunds next."), /It says now:\n\nBy hand\./);
  memory.writeState("a", "pay", "By hand. Refunds next.");
  assert.equal(readFileSync(file("pay", "state.md"), "utf8"), "By hand. Refunds next.\n");
});

test("a rewritten state or description stands under the message that led to it, not under one Claude does not have yet", () => {
  for (const put of ["held", "handed"] as const) {
    const { memory, talks } = setUp([session("a")]);
    talks.a = [user("u1", "Bring the state up to date", 1)];
    memory.refresh("a");
    const next = memory.journal.said("a", { topic: "pay", by: "owner", text: "And count the till" });
    memory.journal.put("a", next, "held");
    if (put === "handed") memory.journal.put("a", next, "handed");
    memory.writeState("a", "pay", "The till is done.");
    memory.writeContext("a", "pay", "Payments of the shop.");
    const shown = () => Object.entries(memory.chat("a")?.notes ?? {}).map(([item, note]) => [item, note.briefs.map(b => b.what)]);
    const both = [["u1", ["description", "state"]]];
    assert.deepEqual(shown(), both, put);
    memory.journal.drop("a", next);
    assert.deepEqual(shown(), both, put);
  }
});

/** A call of the harness's own tool that wrote to a file, and what comes with its result. */
const wrote = ({ memory }: ReturnType<typeof setUp>, id: string, tool: "Edit" | "Write" | "MultiEdit" | "Bash", input: Record<string, unknown>): string =>
  memory.told(id, { hook_event_name: "PostToolUse", session_id: "x", tool_name: tool, tool_input: input });

test("a description is written over only by a session that got the part it stands in, and got it whole", () => {
  const mag = setUp([session("a"), session("kid", { topic: "pay/refunds" })]);
  const about = mag.file("pay", "context.md");
  writeFileSync(about, "---\ntitle: Pay\n---\nPayments of the shop.\n");
  startOf(mag, "state", false, "a");
  assert.throws(() => mag.memory.writeContext("a", "pay", "Something else."), /has not seen all it says[\s\S]*Payments of the shop/);
  // One below it has the same words from the part about what is above.
  startOf(mag, "topic", false, "kid");
  assert.throws(() => mag.memory.writeContext("kid", "pay", "Something else."), /has not seen all it says/);
  startOf(mag, "above", false, "kid");
  assert.match(mag.memory.writeContext("kid", "pay", "Payments and refunds of the shop."), /^Written/);
  // By hand, and longer than a session is given.
  writeFileSync(about, `---\ntitle: Pay\n---\n${"One more rule of the shop.\n".repeat(300)}The last one.\n`);
  startOf(mag, "topic", false, "a");
  assert.throws(() => mag.memory.writeContext("a", "pay", "Something else."), /The last one\./);
});

test("a start, a /clear and a compaction begin anew: what the session had before is not taken for what it has now", () => {
  const mag = setUp([session("a")]);
  const file = mag.file("pay", "state.md");
  writeFileSync(file, "The till is half done.\n");
  startOf(mag, "state", false, "a");
  startOf(mag, "topic", true, "a");
  assert.throws(() => mag.memory.writeState("a", "pay", "The till is done."), /half done/);
  assert.match(mag.memory.writeState("a", "pay", "The till is done."), /^Written/);
});

test("a session that changed the state with a tool of the harness has it, unless another one wrote there meanwhile", () => {
  const mag = setUp([session("a"), session("b")]);
  const file = mag.file("pay", "state.md");
  writeFileSync(file, "The till is half done.\nRefunds wait.\n");
  for (const id of ["a", "b"]) startOf(mag, "state", false, id);
  const edit = (id: string, from: string, to: string) => {
    writeFileSync(file, readFileSync(file, "utf8").replace(from, () => to));
    wrote(mag, id, "Edit", { file_path: file, old_string: from, new_string: to });
  };
  edit("a", "half done", "done for $& and all");
  assert.match(mag.memory.writeState("a", "pay", "The till is done. Refunds wait."), /^Written/);
  edit("b", "Refunds wait", "Refunds go out");
  assert.throws(() => mag.memory.writeState("b", "pay", "Refunds go out."), /The till is done\. Refunds go out/);
  writeFileSync(file, "All of it is done.\n");
  wrote(mag, "a", "Write", { file_path: file, content: "All of it is done.\n" });
  assert.match(mag.memory.writeState("a", "pay", "All of it is done and paid."), /^Written/);
  // A script says nothing of what it wrote.
  writeFileSync(file, "Paid.\n");
  wrote(mag, "a", "Bash", { command: `echo Paid. > ${file}` });
  assert.throws(() => mag.memory.writeState("a", "pay", "Paid out."), /It says now:\n\nPaid\./);
});

test("a description that changed is known to a session once it was told all of what changed", () => {
  const mag = setUp([session("a")]);
  const about = mag.file("pay", "context.md");
  const set = (words: string) => writeFileSync(about, `---\ntitle: Pay\n---\n${words}\n`);
  set("Payments of the shop.");
  startOf(mag, "topic", false, "a");
  set("Payments of two shops.");
  assert.match(mag.memory.told("a", prompt("go on")), /says of itself now: Payments of two shops\./);
  assert.match(mag.memory.writeContext("a", "pay", "Payments of three shops."), /^Written/);
  set(`Payments of three shops.\n${Array.from({ length: 90 }, (_, i) => `Rule ${i} of the shops.`).join("\n")}${"x".repeat(2400)}`);
  assert.match(mag.memory.told("a", prompt("go on")), /more changed lines?: read the file/);
  assert.throws(() => mag.memory.writeContext("a", "pay", "Payments of three shops."), /has not seen all it says/);
});

/** A state of so many characters, a line for each parcel. */
const stateOf = (length: number): string => {
  const lines = Array.from({ length: Math.ceil(length / 60) }, (_, i) => `- Parcel ${i} is packed, and the courier comes for it.`.padEnd(59, "."));
  return `${lines.join("\n").slice(0, length - 1)}\n`;
};
/** What a session that starts now is given of the state, page by page. */
const statePages = (mag: ReturnType<typeof setUp>, id = "new"): readonly string[] =>
  [startOf(mag, "state", false, id), mag.memory.context(id, "state-2", () => "", id)].filter(Boolean);

test("a state is given whole in up to two pages, and only one given whole can be written over", () => {
  const mag = setUp([session("new")]);
  const file = mag.file("pay", "state.md");
  for (const [length, count] of [[4900, 1], [17_000, 2], [25_000, 2]] as const) {
    const state = stateOf(length);
    writeFileSync(file, state);
    const pages = statePages(mag);
    assert.equal(pages.length, count, String(length));
    assert.ok(pages.every(p => p.length < 10_000), pages.map(p => p.length).join());
    const given = state.trim().split("\n").filter(l => pages.some(p => p.split("\n").includes(l))).length;
    if (length < 20_000) {
      assert.equal(given, state.trim().split("\n").length);
      assert.match(mag.memory.writeState("new", "pay", "All of it is sent."), /^Written/);
    } else {
      assert.ok(given > 250 && pages[1]?.endsWith(`… (the rest is in ${file})`));
      assert.throws(() => mag.memory.writeState("new", "pay", "All of it is sent."), /Not written: it changed/);
    }
  }
  // One page of two is not the state.
  writeFileSync(file, stateOf(17_000));
  assert.match(startOf(mag, "state", false, "new"), /### Where the work stands \(1 of 2\)\nWritten /);
  assert.throws(() => mag.memory.writeState("new", "pay", "All of it is sent."), /Not written: it changed/);
  // One paragraph without an end goes over the page after a sentence.
  const long = `${"The parcel waits for the courier. ".repeat(500).trim()}\n`;
  writeFileSync(file, long);
  const pages = statePages(mag);
  assert.equal(pages.length, 2);
  assert.equal(pages.join(" ").match(/The parcel waits for the courier\./g)?.length, 500);
});

test("over a state stands when it was written, by which session while nobody else wrote there, and how many ended a turn since", () => {
  const mag = setUp([session("a"), session("b", { began: at(1), saidAt: at(2) }), session("new")]);
  const file = mag.file("pay", "state.md");
  const over = () => /Where the work stands\n(Written .*)\n\n/.exec(startOf(mag, "state", false, "new"))?.[1];
  mag.memory.writeState("a", "pay", "The till is half done.");
  const written = `Written ${statSync(file).mtime.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  const since = "Since then a session of the topic ended a turn: what came of it may not stand here.";
  assert.equal(over(), `${written} by the session "Session a". ${since}`);
  // The turn it was written in ended after it, and that is no news; a later one is.
  mag.live.sessions = [session("a", { began: "2020-01-01T10:00:00.000Z", saidAt: at(3) }), session("new")];
  assert.equal(over(), `${written} by the session "Session a".`);
  mag.live.sessions = [session("a", { began: at(2), saidAt: at(3) }), session("b", { saidAt: at(2) }), session("new")];
  assert.match(over() ?? "", /by the session "Session a"\. Since then 2 sessions of the topic ended a turn/);
  assert.match(startOf(mag, "state", true, "a"), /by this session\./);
  // By hand: whose it is now, nobody knows.
  writeFileSync(file, "The till is done.\n");
  utimesSync(file, new Date("2029-12-31T08:05:00Z"), new Date("2029-12-31T08:05:00Z"));
  assert.match(over() ?? "", /^Written 2029-12-31 08:05 UTC\. Since/);
});

test("two sessions that write the state at once: the second is refused, and writes with what the first one wrote", () => {
  const mag = setUp([session("a"), session("b")]);
  const file = mag.file("pay", "state.md");
  writeFileSync(file, stateOf(17_000));
  for (const id of ["a", "b"]) statePages(mag, id);
  mag.memory.writeState("a", "pay", "The till is done.");
  assert.throws(() => mag.memory.writeState("b", "pay", "Refunds go out."), /It says now:\n\nThe till is done\./);
  mag.memory.writeState("b", "pay", "The till is done. Refunds go out.");
  assert.equal(readFileSync(file, "utf8"), "The till is done. Refunds go out.\n");
});

const pause = () => new Promise(done => setTimeout(done, 5));

test("whoever makes a state long hears once what that costs, whatever it was written with; who only reads it does not", async () => {
  const long = stateOf(17_000);
  const LONG = /state\.md is 16999 characters long now, and every session that starts here reads all of it\. Move the details/;
  for (const how of ["write_state", "Edit", "Write", "Bash"] as const) {
    const mag = setUp([session("a"), session("b")]);
    const file = mag.file("pay", "state.md");
    writeFileSync(file, "- The till is done.\n");
    for (const id of ["a", "b"]) statePages(mag, id);
    await pause();
    const write = (text: string): string => {
      if (how === "write_state") return mag.memory.writeState("a", "pay", text);
      writeFileSync(file, text);
      return wrote(mag, "a", how, how === "Bash" ? { command: "node pack.mjs" } : { file_path: file, content: text });
    };
    assert.match(write(long), LONG, how);
    // It became long while this one ran a command too, whoever it was: that is true, and said once.
    assert.match(wrote(mag, "b", "Bash", { command: "pnpm pack" }), LONG, how);
    assert.doesNotMatch(wrote(mag, "b", "Bash", { command: "cat .mag/topics/pay/state.md" }), LONG, how);
    await pause();
    assert.doesNotMatch(write(`${long}- One more.\n`), LONG, how);
    await pause();
    write("- Short again.\n");
    await pause();
    assert.match(write(long), LONG, how);
    await pause();
    assert.doesNotMatch(wrote(mag, "a", "Bash", { command: "wc -c state.md" }), LONG, how);
  }
  const mag = setUp([session("a")]);
  assert.match(mag.memory.writeState("a", "pay", stateOf(25_000)), /24999 characters long now, and a session that starts here is given only the beginning of it/);
});

test("a session closed and opened again within the four seconds of a start is given everything anew, and has it", () => {
  const mag = setUp([session("a")]);
  const file = mag.file("pay", "state.md");
  writeFileSync(file, "The till is half done.\n");
  writeFileSync(mag.file("pay", "decisions.md"), "- **Prices are in euros.** ^euro\n");
  const start = () => {
    for (const part of CONTEXT_PARTS) mag.memory.context("a", part, () => "", "a");
  };
  start();
  mag.memory.closed("a");
  writeFileSync(mag.file("pay", "decisions.md"), "- **Prices are in cents.** ^euro\n");
  start();
  assert.match(mag.memory.context("a", "decisions", () => "", "a"), /in cents/);
  assert.match(mag.memory.writeState("a", "pay", "The till is done."), /^Written/);
  writeFileSync(mag.file("pay", "decisions.md"), "- **Prices are in pounds.** ^euro\n");
  assert.match(mag.memory.told("a", prompt("go on")), /reads now: \*\*Prices are in pounds/);
});

test("a state a session wrote has a receipt under the message, with what came and went, and Undo while it says that", async () => {
  const mag = setUp([session("a"), session("b")]);
  const { memory, talks } = mag;
  const file = mag.file("pay", "state.md");
  writeFileSync(file, "- The till is half done.\n- Refunds wait.\n");
  talks.a = [user("u1", "Finish the till", 1)];
  for (const id of ["a", "b"]) statePages(mag, id);
  memory.refresh("a");
  memory.writeState("a", "pay", "- The till is done.\n- Refunds wait.");
  const receipts = () => (memory.chat("a")?.notes?.u1?.briefs ?? []).map(b => [b.what, b.came, b.gone, b.state]);
  const first = ["state", ["- The till is done."], ["- The till is half done."], "there"];
  assert.deepEqual(receipts(), [first]);
  await pause();
  talks.a = [...talks.a, user("u2", "And the refunds", 2)];
  memory.refresh("a");
  memory.writeState("a", "pay", "- The till is done.\n- Refunds go out.");
  assert.deepEqual(receipts(), [[...first.slice(0, 3), "changed"]]);
  const second = memory.chat("a")?.notes?.u2?.briefs[0];
  assert.deepEqual([second?.came, second?.state], [["- Refunds go out."], "there"]);
  memory.undoContext(second?.change ?? "");
  assert.equal(readFileSync(file, "utf8"), "- The till is done.\n- Refunds wait.\n");
  assert.equal(memory.chat("a")?.notes?.u2?.briefs[0]?.state, "undone");
  assert.throws(() => memory.undoContext(second?.change ?? ""), /no record/);
  // What it reads now is what the first one wrote, which can go as well. The session itself does not know of the Undo.
  assert.deepEqual(receipts(), [first]);
  assert.throws(() => memory.writeState("a", "pay", "- All of it is done."), /Refunds wait/);
  // What a hand wrote since is in nobody's receipt, and stays.
  await pause();
  writeFileSync(file, "- By hand.\n");
  assert.throws(() => memory.undoContext(memory.chat("a")?.notes?.u1?.briefs[0]?.change ?? ""), /changed again since/);
});

test("Undo of an older state never takes away what a hand wrote in between, also when it stands there again", async () => {
  for (const isReopened of [false, true]) {
    const mag = setUp([session("a"), session("b")]);
    const file = mag.file("pay", "state.md");
    writeFileSync(file, "- Base.\n");
    let { memory } = mag;
    const reopen = () => {
      if (isReopened) memory = mag.reopen();
    };
    const write = async (id: string, words: string): Promise<string> => {
      mag.talks[id] = [user(`u-${id}`, "Go on", 1)];
      memory.refresh(id);
      await pause();
      assert.throws(() => memory.writeState(id, "pay", words), /It says now/);
      memory.writeState(id, "pay", words);
      reopen();
      return memory.chat(id)?.notes?.[`u-${id}`]?.briefs[0]?.change ?? "";
    };
    const receipt = (id: string) => memory.chat(id)?.notes?.[`u-${id}`]?.briefs[0];
    const first = await write("a", "- By a.");
    writeFileSync(file, "- By hand.\n");
    const second = await write("b", "- By b.");
    // What the hand wrote is not told as the session's.
    assert.deepEqual([receipt("a")?.came, receipt("a")?.state], [[], "changed"]);
    memory.undoContext(second);
    reopen();
    assert.equal(readFileSync(file, "utf8"), "- By hand.\n");
    assert.equal(receipt("a")?.state, "changed");
    assert.throws(() => memory.undoContext(first), /changed again since/);
    assert.equal(readFileSync(file, "utf8"), "- By hand.\n");
  }
  // The same for a hand's text under the time of the one before.
  const mag = setUp([session("a")]);
  const file = mag.file("pay", "state.md");
  mag.talks.a = [user("u1", "Go on", 1)];
  mag.memory.refresh("a");
  mag.memory.writeState("a", "pay", "- By a.");
  const { mtime } = statSync(file);
  writeFileSync(file, "- By hand.\n");
  utimesSync(file, mtime, mtime);
  const receipt = mag.memory.chat("a")?.notes?.u1?.briefs[0];
  assert.equal(receipt?.state, "changed");
  assert.throws(() => mag.memory.undoContext(receipt?.change ?? ""), /changed again since/);
  assert.doesNotMatch(startOf(mag, "state", false, "a"), /by this session/);
});

test("a session starts with the rules above, what is in force, and the other sessions of its topic", () => {
  const { memory, talks, file, record } = setUp([session("a"), session("new"), session("kid", { topic: "pay/refunds", lastMessage: "Half done" })]);
  writeFileSync(file("", "context.md"), "---\ntitle: Shop\n---\nEverything in English.\n");
  talks.a = [user("u1", "Take Postgres", 1), user("u2", "and think of retries", 2)];
  record("a", "Postgres for the ledger", "Take Postgres");
  const part = (id: string, name: "topic" | "above" | "decisions" | "open") => memory.context(id, name, () => "");
  assert.match(part("kid", "above"), /Everything in English\.[\s\S]*Postgres for the ledger/);
  assert.doesNotMatch(part("kid", "open"), /Other sessions/);
  // What another session said last, or proposes, stays in that session.
  assert.match(part("a", "open"), /^- "Session kid" in "Refunds" · your-turn$/m);
  assert.doesNotMatch(part("a", "open"), /Half done/);
  assert.match(part("new", "decisions"), /Postgres for the ledger/);
  assert.match(part("new", "open"), /"Session a" · your-turn/);
});

test("a message left unsorted in a session that does nothing goes to the next one that starts in the topic, once each start", () => {
  const { memory, talks, live } = setUp([session("a"), session("new"), session("kid", { topic: "pay/refunds" })]);
  talks.a = [user("u1", "Take Postgres", 1)];
  memory.refresh("a");
  assert.match(memory.context("new", "open", () => ""), /in the session "Session a"\): "Take Postgres"/);
  assert.doesNotMatch(memory.context("kid", "open", () => ""), /Take Postgres/);
  // With its next messages the new one only hears of its own.
  assert.doesNotMatch(memory.told("new", prompt("Go on")), /Take Postgres/);
  live.sessions = live.sessions.map(s => (s.id === "a" ? { ...s, status: "working" as const } : s));
  assert.doesNotMatch(memory.context("new", "open", () => "", "next"), /Take Postgres/);
});

/** What a session that starts now reads in this part. */
const startOf = ({ memory, clock }: ReturnType<typeof setUp>, part: ContextName = "open", isCompacted = false, id = "new"): string => {
  clock.now = new Date(clock.now.getTime() + 60_000);
  return memory.context(id, part, () => "", id, isCompacted);
};
const itemsIn = (text: string): readonly string[] => text.match(/ITEM\d+/g) ?? [];

test("long messages that wait take turns: each reaches a session that starts before any comes a second time", () => {
  const mag = setUp([session("a"), session("new")]);
  mag.talks.a = Array.from({ length: 8 }, (_, i) => user(`u${i}`, `ITEM${i} ${"check the delivery ".repeat(40)}`, i));
  mag.memory.refresh("a");
  const seen = Array.from({ length: 24 }, () => itemsIn(startOf(mag))).flat();
  assert.deepEqual(seen.slice(0, 8), Array.from({ length: 8 }, (_, i) => `ITEM${i}`));
  for (let i = 0; i < 8; i++) assert.equal(seen.filter(s => s === `ITEM${i}`).length, 3, `ITEM${i}`);
  assert.equal(mag.memory.page("pay")?.waiting.length, 8);
});

test("a message counts as brought up only by the part it stands in, and once a start", () => {
  const mag = setUp([session("a"), session("new")]);
  mag.talks.a = [user("u1", "ITEM1", 1)];
  mag.talks.new = [user("u2", "ITEM2", 2)];
  mag.memory.refresh("a");
  mag.memory.refresh("new");
  for (const _ of [1, 2, 3]) {
    assert.deepEqual(itemsIn(startOf(mag, "topic")), []);
    assert.deepEqual(itemsIn(startOf(mag, "said", true)), ["ITEM2"]);
  }
  for (const _ of [1, 2, 3]) {
    assert.deepEqual(itemsIn(startOf(mag)), ["ITEM2", "ITEM1"]);
    assert.deepEqual(itemsIn(mag.memory.context("new", "open", () => "", "new")), ["ITEM2", "ITEM1"]);
  }
  assert.deepEqual(itemsIn(startOf(mag)), []);
});

test("a long message with a long question keeps both its ends and the question, and does not hold up the short one after it", () => {
  const mag = setUp([session("a"), session("new")]);
  mag.talks.a = [
    said("a1", `${"The gift cards run out in spring. ".repeat(40)}Keep the price?`, 1),
    user("u1", `ITEM1 ${"about the old stock, ".repeat(60)}and yes, keep it`, 2),
    said("a2", "What next?", 3),
    user("u2", "ITEM2", 4),
  ];
  mag.memory.refresh("a");
  const first = startOf(mag);
  assert.match(first, /"ITEM1 [^"]* … [^"]*and yes, keep it" — in reply to: "…[^"]*Keep the price\?"/);
  assert.ok((first.split("not sorted yet\n")[1] ?? "").length <= UNSORTED_SHARE);
  const seen = [first, ...Array.from({ length: 6 }, () => startOf(mag))].flatMap(itemsIn);
  assert.deepEqual([...seen].sort(), ["ITEM1", "ITEM1", "ITEM1", "ITEM2", "ITEM2", "ITEM2"]);
});

test("a message whose id only stands in the topic's own text was not brought up", () => {
  const mag = setUp([session("a"), session("new")]);
  mag.talks.a = [1, 2].map(i => user(`u${i}`, `ITEM${i} ${"weigh the parcels ".repeat(50)}`, i));
  mag.memory.refresh("a");
  const hidden = mag.memory.journal.of("a").messages[1]?.id ?? "";
  writeFileSync(mag.file("pay", "state.md"), `See ${hidden} about the parcels.`);
  const seen = Array.from({ length: 7 }, () => itemsIn(startOf(mag))).flat();
  assert.deepEqual([...seen].sort(), ["ITEM1", "ITEM1", "ITEM1", "ITEM2", "ITEM2", "ITEM2"]);
});

test("sessions that start side by side share the shows of a message, and take turns with two long ones", () => {
  const start = () => {
    const mag = setUp([session("a"), session("new"), session("other")]);
    const part = (id: string, name: "topic" | "open") => itemsIn(mag.memory.context(id, name, () => "", id));
    return { ...mag, part };
  };
  const short = start();
  short.talks.a = [user("u1", "ITEM1", 1)];
  short.memory.refresh("a");
  for (const _ of [1, 2]) assert.deepEqual(itemsIn(startOf(short)), ["ITEM1"]);
  short.clock.now = new Date(short.clock.now.getTime() + 60_000);
  for (const id of ["new", "other"]) short.part(id, "topic");
  assert.deepEqual([short.part("new", "open"), short.part("other", "open"), short.part("new", "open")], [["ITEM1"], [], ["ITEM1"]]);

  const long = start();
  long.talks.a = [1, 2].map(i => user(`u${i}`, `ITEM${i} ${"weigh the parcels ".repeat(50)}`, i));
  long.memory.refresh("a");
  for (const id of ["new", "other"]) long.part(id, "topic");
  assert.deepEqual([long.part("new", "open"), long.part("other", "open")], [["ITEM1"], ["ITEM2"]]);
});

test("a last show spent in the message's own session between two parts of a start is not given again", () => {
  const mag = setUp([session("a"), session("new")]);
  mag.talks.a = [user("u1", "ITEM1", 1)];
  mag.memory.refresh("a");
  for (const _ of [1, 2]) assert.deepEqual(itemsIn(startOf(mag)), ["ITEM1"]);
  startOf(mag, "topic");
  assert.deepEqual(itemsIn(mag.memory.told("a", prompt("go on"))), ["ITEM1"]);
  assert.deepEqual(itemsIn(mag.memory.context("new", "open", () => "", "new")), []);
});

test("a state that changed between two parts of a start is given as the start read it, and only that counts as seen", () => {
  const mag = setUp([session("a"), session("new")]);
  const file = mag.file("pay", "state.md");
  writeFileSync(file, "The till is half done.");
  startOf(mag, "topic");
  assert.throws(() => mag.memory.writeState("new", "pay", "The till is done."), /half done/);
  startOf(mag, "topic", false, "a");
  writeFileSync(file, "The till is tested.");
  assert.match(mag.memory.context("a", "state", () => "", "a"), /The till is half done/);
  assert.throws(() => mag.memory.writeState("a", "pay", "The till is done."), /The till is tested/);
  assert.equal(readFileSync(file, "utf8"), "The till is tested.");
});

test("a session moved to another topic between two parts of its start is given all of it from the topic it started in", () => {
  const mag = setUp([session("a"), session("b", { topic: "pay/refunds" }), session("new")]);
  const moveTo = (topic: string) => {
    mag.live.sessions = mag.live.sessions.map(s => (s.id === "new" ? { ...s, topic } : s));
  };
  writeFileSync(mag.file("pay", "state.md"), "The till is half done.");
  writeFileSync(mag.file("pay/refunds", "state.md"), "Refunds wait for the bank.");
  mag.talks.a = [user("u1", "ITEM1", 1)];
  mag.talks.b = [user("u2", "ITEM2", 2)];
  for (const id of ["a", "b"]) mag.memory.refresh(id);
  startOf(mag, "topic");
  moveTo("pay/refunds");
  const state = mag.memory.context("new", "state", () => "", "new");
  assert.match(state, /The topic "Pay" now[\s\S]*The till is half done/);
  assert.doesNotMatch(state, /wait for the bank/);
  assert.deepEqual(itemsIn(mag.memory.context("new", "open", () => "", "new")), ["ITEM1"]);
  assert.throws(() => mag.memory.writeState("new", "pay/refunds", "Refunds go out."), /wait for the bank/);
  // Nothing of the other topic's was spent, and one show of this one's.
  assert.deepEqual(Array.from({ length: 4 }, () => itemsIn(startOf(mag))), [["ITEM2"], ["ITEM2"], ["ITEM2"], []]);
  moveTo("pay");
  assert.deepEqual(Array.from({ length: 3 }, () => itemsIn(startOf(mag))), [["ITEM1"], ["ITEM1"], []]);
});

test("messages of two sessions that have the same id are two: each is shown with its own words and has its own shows", () => {
  for (const more of ["", " look at the receipts".repeat(35)]) {
    const mag = setUp([session("tax"), session("payment"), session("new")]);
    ["tax", "payment"].forEach((id, i) =>
      mag.memory.journal.append(id, { k: "said", id: "mabc123", at: at(i), topic: "pay", by: "owner", text: `ITEM${i}${more}`, uuid: `${id}-u1` }));
    const starts = Array.from({ length: 7 }, () => startOf(mag));
    for (const text of starts) assert.ok((text.split("not sorted yet\n")[1] ?? "").length <= UNSORTED_SHARE);
    assert.deepEqual(starts.slice(0, 2).flatMap(itemsIn).slice(0, 2), ["ITEM0", "ITEM1"]);
    assert.deepEqual(starts.flatMap(itemsIn).sort(), ["ITEM0", "ITEM0", "ITEM0", "ITEM1", "ITEM1", "ITEM1"]);
  }
});

const THREE = "Take Postgres. Prices in euros. Keep receipts for a year.";
const FIRST = { decision: "Postgres for the ledger", quote: "Take Postgres" };
const SECOND = { decision: "Prices are in euros", quote: "Prices in euros" };
const THIRD = { decision: "Receipts are kept for a year", quote: "Keep receipts for a year" };
const PLAIN = { reason: "", topic: "pay", kind: "force", replaces: [] } as const;

/** Session "a" was sent a message, and what it does with it. */
const sorting = (sent = THREE) => {
  const mag = setUp([session("a"), session("new")]);
  const { memory, talks, file } = mag;
  talks.a = [user("u1", sent, 1)];
  memory.refresh("a");
  const event = (name: string, more: object = {}) => memory.told("a", { hook_event_name: name, session_id: "x", ...more });
  const settles = (settled: typeof FIRST, isLast = false, more: object = {}) => memory.record("a", { ...settled, ...PLAIN, ...more }, isLast);
  const waits = () => (memory.page("pay")?.waiting ?? []).map(w => w.item);
  /** What stands in the topic's list, in short. */
  const entries = () => readFileSync(file("pay", "decisions.md"), "utf8").match(/Postgres|euros|Receipts/g) ?? [];
  const idOf = (text: string) => memory.journal.of("a").messages.find(m => m.text === text)?.id ?? "";
  return { ...mag, event, settles, waits, entries, idOf };
};
/** The line of a reminder about the message with three decisions. */
const lineIn = (text: string): string => text.split("\n").find(l => l.startsWith("- m") && l.includes(THREE)) ?? "";

test("a message is sorted by the call that says it records the last of it, with one decision in it or three", () => {
  for (const settled of [[FIRST], [FIRST, SECOND, THIRD]]) {
    const { settles, waits, memory, idOf } = sorting();
    settled.forEach((one, i) => {
      assert.deepEqual(waits(), ["u1"]);
      const isLast = i === settled.length - 1;
      assert.equal(settles(one, isLast).includes(`Its message ${idOf(THREE)} still waits for the rest`), !isLast);
    });
    assert.deepEqual(waits(), []);
    assert.equal(memory.told("a", prompt("go on")), "");
    assert.equal(memory.chat("a")?.notes?.u1?.receipts.length, settled.length);
  }
});

test("a message only the first of three decisions was recorded from comes back with it, however the turn ended, also to a mag opened anew", () => {
  for (const end of ["Stop", "Interrupt", "StopFailure", "closed", "quit"]) {
    const { settles, event, waits, entries, memory, reopen } = sorting();
    settles(FIRST);
    if (end === "closed") memory.closed("a");
    else if (end !== "quit") event(end);
    const next = end === "quit" ? reopen() : memory;
    assert.deepEqual(next.page("pay")?.waiting.map(w => w.item), ["u1"], end);
    const told = next.told("a", prompt("go on"));
    assert.match(told, /"Take Postgres\. Prices in euros\. Keep receipts for a year\." — recorded from it already: \^\w{4} "Postgres for the ledger\."$/, end);
    assert.match(next.context("a", "said", () => "", "a", true), /a year\." — recorded from it already: \^\w{4} "Postgres/);
    assert.match(next.context("new", "open", () => "", "new"), /- m\w+@a \(in the session "Session a"\): "Take Postgres.*recorded from it already/);
    // Said once more, the first changes nothing; the rest is added.
    assert.match(next.record("a", { ...FIRST, ...PLAIN }), /^It is there already[^\n]*\nIts message m\w+ still waits/);
    next.record("a", { ...SECOND, ...PLAIN });
    next.record("a", { ...THIRD, ...PLAIN }, true);
    assert.deepEqual(entries(), ["Postgres", "euros", "Receipts"]);
    assert.deepEqual(waits(), []);
  }
});

test("a quote from another message than the one named sorts neither, and says which wait", () => {
  const { talks, settles, waits, memory, idOf } = sorting();
  talks.a = [user("u1", THREE, 1), user("u2", "Open on Sunday, please", 2)];
  memory.refresh("a");
  const [three, sunday] = [idOf(THREE), idOf("Open on Sunday, please")];
  assert.ok(settles(FIRST, true, { message: sunday }).includes(`Its words are in message ${three}, not in ${sunday}. Not sorted yet: ${three}, ${sunday}.`));
  assert.deepEqual(waits(), ["u1", "u2"]);
  memory.settle("a", [three]);
  assert.ok(settles(SECOND, true, { message: sunday }).includes(`Not sorted yet: ${sunday}. Record what is left in it,`));
  assert.deepEqual(waits(), ["u2"]);
  // A name leads to no message of another session than its own.
  memory.journal.append("new", { k: "said", id: "m00000a", at: at(3), topic: "pay", by: "owner", text: "Good morning", uuid: "n1" });
  assert.throws(() => memory.record("new", { ...THIRD, ...PLAIN, message: "m00000a" }, true), /the person wrote nothing like that/);
  assert.match(memory.record("new", { ...THIRD, ...PLAIN, message: `${three}@a` }, true), /^Recorded/);
});

test("nothing more in a message after its first decision: no_decision ends its sorting, and what was recorded stays", () => {
  const { settles, waits, entries, memory } = sorting();
  const [, name = ""] = /Its message (\S+) still waits/.exec(settles(FIRST)) ?? [];
  assert.equal(memory.settle("a", [name]), "Noted.");
  assert.deepEqual(waits(), []);
  assert.deepEqual(entries(), ["Postgres"]);
});

test("a decision that is there already from another message sorts this one only as its last", () => {
  const { talks, settles, waits, entries, memory, idOf } = sorting();
  talks.a = [user("u0", "Take Postgres", 0), user("u1", THREE, 1)];
  memory.refresh("a");
  settles(FIRST, true, { message: idOf("Take Postgres") });
  assert.match(settles(FIRST, false, { message: idOf(THREE) }), /It is there already/);
  assert.deepEqual(waits(), ["u1"]);
  assert.notEqual(lineIn(memory.told("a", prompt("go on"))), "");
  settles(FIRST, true, { message: idOf(THREE) });
  assert.deepEqual(waits(), []);
  assert.deepEqual(entries(), ["Postgres"]);
});

test("what was recorded from messages Claude Code took together is named with the whole, and the rest of it waits, also after Undo", () => {
  const { talks, clock, settles, event, waits, memory, entries } = sorting("Take Postgres.");
  settles(FIRST);
  event("Interrupt");
  memory.journal.said("a", { topic: "pay", by: "owner", text: "Prices in euros. Keep receipts for a year." });
  clock.now = new Date(at(40));
  talks.a = [user("u2", THREE, 31)];
  memory.refresh("a");
  settles(SECOND);
  event("Stop");
  assert.deepEqual(waits(), ["u2"]);
  assert.match(lineIn(memory.told("a", prompt("go on"))), /already: \^\w{4} "Postgres for the ledger\.", \^\w{4} "Prices are in euros\."$/);
  memory.decisions.undo(memory.chat("a")?.notes?.u2?.receipts[0]?.change ?? "");
  assert.deepEqual(waits(), ["u2"]);
  assert.deepEqual(entries(), ["euros"]);
  assert.match(lineIn(memory.told("a", prompt("go on"))), /already: "Postgres for the ledger\." \(the person took it back\), \^\w{4} "Prices/);
  settles(THIRD, true);
  assert.deepEqual(waits(), []);
});

test("Undo and Change of a decision do not bring a sorted message back, nor end the sorting of one that waits", () => {
  for (const [isLast, left] of [[true, []], [false, ["u1"]]] as const) {
    const { settles, waits, memory } = sorting();
    for (const one of [FIRST, SECOND]) settles(one);
    settles(THIRD, isLast);
    const [first, second] = memory.chat("a")?.notes?.u1?.receipts ?? [];
    memory.decisions.edit(first?.change ?? "", "Postgres 17 for the ledger", "pay");
    memory.decisions.undo(second?.change ?? "");
    assert.deepEqual(waits(), left);
  }
});

test("a message sorted in a part comes back once the plan is accepted or the mode is over", () => {
  const { settles, event, waits, memory } = sorting();
  const plan = { permission_mode: "plan" };
  settles(FIRST);
  event("Stop", plan);
  assert.deepEqual(waits(), ["u1"]);
  assert.equal(memory.told("a", { ...prompt("go on"), ...plan }), "");
  assert.match(lineIn(event("PostToolUse", { tool_name: "ExitPlanMode" })), /recorded from it already/);
  assert.match(lineIn(memory.told("a", prompt("go on"))), /recorded from it already/);
  // Recorded after the plan, but not all of it.
  settles(SECOND);
  event("Stop");
  assert.deepEqual(waits(), ["u1"]);
});

test("an id means a message of the session that gives it back; another session's has that session behind it", () => {
  const mag = setUp([session("tax"), session("payment"), session("new")]);
  const { memory } = mag;
  for (const [i, id] of ["tax", "payment"].entries()) {
    memory.journal.append(id, { k: "said", id: "mabc123", at: at(i), topic: "pay", by: "owner", text: `yes, ITEM${i}`, uuid: `${id}-u1` });
  }
  const waits = () => memory.page("pay")?.waiting.map(w => w.session);
  const shown = [...startOf(mag).matchAll(/^- (\S+) \(in the session/gm)].map(m => m[1] ?? "");
  assert.deepEqual(shown, ["mabc123@tax", "mabc123@payment"]);
  const settled = { ...PLAIN, quote: "yes" };
  assert.match(memory.record("new", { ...settled, decision: "Round up", message: "mabc123@tax" }), /Its message mabc123@tax still waits/);
  assert.match(memory.record("payment", { ...settled, decision: "Round down", message: "mabc123" }), /Its message mabc123 still waits/);
  assert.deepEqual(memory.journal.changes().map(c => [c.decision, c.session]).sort(), [["Round down", "payment"], ["Round up", "tax"]]);
  // It could only be another session's: that is not guessed.
  assert.throws(() => memory.record("new", { ...settled, decision: "Round", message: "mabc123" }), /There is no message "mabc123" in this session/);
  assert.match(memory.settle("new", ["mabc123"]), /There is no message mabc123 in this session/);
  assert.deepEqual(waits(), ["tax", "payment"]);
  assert.equal(memory.settle("new", ["mabc123@payment"]), "Noted.");
  assert.deepEqual(waits(), ["tax"]);
  assert.equal(memory.settle("tax", ["mabc123"]), "Noted.");
  assert.deepEqual(waits(), []);
});

test("a message from a session with a very long name is shown with its words, and holds nothing up", () => {
  for (const length of [60, 1080, 1200]) {
    const mag = setUp([session("a", { name: "N".repeat(length) }), session("b"), session("new")]);
    mag.talks.a = [user("u1", "ITEM1", 1)];
    mag.talks.b = [user("u2", "ITEM2", 2)];
    for (const id of ["a", "b"]) mag.memory.refresh(id);
    assert.deepEqual(Array.from({ length: 4 }, () => itemsIn(startOf(mag))), [["ITEM1", "ITEM2"], ["ITEM1", "ITEM2"], ["ITEM1", "ITEM2"], []], `${length}`);
  }
});

test("with a next message come those that were not brought up yet, in the order they were said, and none is spent where there is no room", () => {
  const { memory, talks } = setUp([session("a")]);
  talks.a = Array.from({ length: 12 }, (_, i) => user(`u${i}`, `ITEM${i}`, i));
  memory.tellAlong("a", "x".repeat(9660));
  assert.deepEqual(itemsIn(memory.told("a", prompt("go on"))), []);
  const first = memory.told("a", prompt("go on"));
  assert.deepEqual(itemsIn(first), Array.from({ length: 8 }, (_, i) => `ITEM${i}`));
  assert.match(first, /\(and 4 more, after these\)$/);
  assert.deepEqual(itemsIn(memory.told("a", prompt("go on"))), [0, 1, 2, 3, 8, 9, 10, 11].map(i => `ITEM${i}`));
});

test("that a topic was renamed is heard by the first of its sessions that does something, and by no other", () => {
  const { memory } = setUp([session("a"), session("b"), session("kid", { topic: "pay/refunds" })]);
  memory.tellTopic("pay", "The person renamed this topic.");
  assert.equal(memory.told("kid", prompt("Go on")), "");
  assert.match(memory.told("b", prompt("Go on")), /mag: The person renamed this topic\./);
  assert.equal(memory.told("a", prompt("Go on")), "");
});

test("a new decision is shown next to what was turned down before: it may take it up again", () => {
  const { memory, talks, record } = setUp([session("a")]);
  talks.a = [user("u1", "No tabs on the main screen", 1), user("u2", "Three tabs after all", 2)];
  const turned = record("a", "Tabs on the main screen", "No tabs on the main screen", { kind: "dropped" });
  const told = memory.record("a", { decision: "Three tabs on the main screen", reason: "", quote: "Three tabs after all", topic: "pay", kind: "force", replaces: [] });
  assert.ok(told.includes(`^${turned.change.entry} (turned down) Tabs on the main screen.`), told);
});

test("a new decision is held against whole entries, of the topics beside too, and against what was only leaned to", () => {
  const { root, memory, talks, record } = setUp([session("a")]);
  createTopic(root, "", "Mail");
  talks.a = [user("u1", "yes", 1), user("u2", "pull the list down", 2)];
  const mail = record("a", "The person starts the sync", "yes", { topic: "mail", reason: "With the button, for nothing runs in the background" });
  const lean = record("a", "Pull the list for a sync", "yes", { kind: "leaning" });
  const told = memory.record("a", { decision: "The sync starts when the list is pulled down", reason: "", quote: "pull the list down", topic: "pay", kind: "force", replaces: [] });
  assert.ok(told.includes(`- ^${mail.change.entry} (in "Mail") The person starts the sync. With the button, for nothing runs in the background.`), told);
  assert.match(told, new RegExp(`\\^${lean.change.entry} was only leaned to\\.`));
});

test("a new decision is shown next to one that holds only under its heading, with that heading", () => {
  const { memory, talks, root } = setUp([session("a")]);
  writeFileSync(join(root, ".mag/topics/pay/decisions.md"), "# Decisions\n\n## Sandbox only\n\n- 2026-01-02 **Refunds are approved by themselves.** ^aut1\n");
  talks.a = [user("u1", "every refund waits for me", 1)];
  const told = memory.record("a", { decision: "Refunds are approved by a person", reason: "", quote: "every refund waits for me", topic: "pay", kind: "force", replaces: [] });
  assert.ok(told.includes("- ^aut1 (under \"Sandbox only\") Refunds are approved by themselves."), told);
});

test("what is like a replaced entry is shown too, though it shares no word with the new decision", () => {
  const { memory, talks, record } = setUp([session("a")]);
  talks.a = [user("u1", "yes", 1), user("u2", "I cannot stand it", 2)];
  const old = record("a", "The look follows the prototype \"Letters\"", "yes");
  const rest = record("a", "Muted text as in the prototype \"Letters\"", "yes");
  for (let n = 0; n < 20; n++) record("a", `Another design rule${" again".repeat(n + 1)} number${n}`, "yes");
  const told = memory.record("a", { decision: "Another design", reason: "", quote: "cannot stand it", topic: "pay", kind: "force", replaces: [old.change.entry] });
  assert.ok(told.includes(`- ^${rest.change.entry} Muted text`), told);
  assert.equal(told.split(`^${rest.change.entry}`).length, 2);
});

test("the receipt says which older entries read otherwise since, and how they read before", () => {
  const { memory, talks, record } = setUp([session("a")]);
  talks.a = [user("u1", "with a button", 1), user("u2", "no, a pull", 2)];
  const first = record("a", "Sync with a button", "with a button", { reason: "Nothing runs by itself" });
  const told = memory.record("a", {
    decision: "No buttons for a sync",
    reason: "",
    quote: "no, a pull",
    topic: "pay",
    kind: "force",
    replaces: [],
    amends: [{ entry: first.change.entry, now: "Sync with a pull. Nothing runs by itself." }],
  });
  assert.match(told, /\^\w{4} reads now: Sync with a pull\. Nothing runs by itself\./);
  assert.doesNotMatch(told, /Hold it against/);
  const notes = memory.chat("a")?.notes;
  assert.equal(notes?.u1?.receipts[0]?.state, "amended");
  assert.deepEqual(notes?.u2?.receipts[0]?.amended, [
    { title: "Pay", topic: "pay", lead: "Sync with a pull.", before: "Sync with a button. Nothing runs by itself.", now: "Sync with a pull. Nothing runs by itself." },
  ]);
});

test("a moved topic: its open sessions have what they had, and hear only of what they are under now", async () => {
  const mag = setUp([session("a")]);
  const { root, memory, live, file } = mag;
  createTopic(root, "", "Shop");
  writeFileSync(file("shop", "decisions.md"), "- **Closed on Sundays.** ^sund\n");
  writeFileSync(file("pay", "context.md"), "---\ntitle: Pay\n---\nPayments of the shop.\n");
  writeFileSync(file("pay", "decisions.md"), "- **Prices are in euros.** ^euro\n");
  writeFileSync(file("pay", "state.md"), "The till is half done.\n");
  for (const part of CONTEXT_PARTS) memory.context("a", part, () => "", "a");
  memory.writeState("a", "pay", stateOf(5000));
  await pause();

  const to = moveTopic(root, "pay", { at: "in", by: "shop" });
  live.sessions = [session("a", { topic: to })];
  memory.moved("pay", to);
  const told = memory.told("a", prompt("go on"));
  assert.match(told, /now holds: \*\*Closed on Sundays\.\*\* \^sund/);
  assert.doesNotMatch(told, /euro/);
  // It has the state and the description, and it heard of the length already.
  assert.doesNotMatch(memory.writeState("a", to, stateOf(5100)), /characters long/);
  assert.match(memory.writeContext("a", to, "Payments of two shops."), /^Written/);
  assert.match(startOf(mag, "state", false, "a"), /by this session\./);
});

test("a moved topic keeps its receipts, its questions and what the person last knew of its decisions; a deleted one keeps nothing", () => {
  const { root, memory, talks, live, file, record } = setUp([session("a"), session("b", { topic: "pay/refunds" })]);
  createTopic(root, "", "Shop");
  talks.a = [user("u1", "Take Postgres", 1)];
  talks.b = [user("u2", "Refunds in cents", 1)];
  const first = record("a", "Postgres for the ledger", "Take Postgres");
  const second = record("b", "Refunds are in cents", "Refunds in cents", { topic: "pay/refunds" });
  memory.askWhich("a", "pay", { entry: first.change.entry, other: second.change.entry, why: "One of them", proposal: "The first" });
  memory.catchUp();
  memory.tellTopic("pay/refunds", "Something for the next one there.");
  const own = file("pay/refunds", "decisions.md");
  writeFileSync(own, `${readFileSync(own, "utf8")}- **A line put in by hand.**\n`);
  assert.equal(memory.page("pay/refunds")?.elsewhere?.added.length, 1);

  const to = moveTopic(root, "pay", { at: "in", by: "shop" });
  live.sessions = [session("a", { topic: "shop/pay" }), session("b", { topic: "shop/pay/refunds" })];
  memory.moved("pay", to);

  assert.deepEqual(memory.chat("a")?.notes?.u1?.receipts.map(r => [r.topic, r.title, r.state, r.file]), [["shop/pay", "Pay", "there", file("shop/pay", "decisions.md")]]);
  assert.deepEqual(memory.chat("b")?.notes?.u2?.receipts.map(r => [r.topic, r.state]), [["shop/pay/refunds", "there"]]);
  const page = memory.page("shop/pay/refunds");
  assert.equal(page?.elsewhere?.added.length, 1);
  assert.deepEqual(Object.keys(page?.origins ?? {}), [second.change.entry]);
  assert.deepEqual(page?.questions.map(q => [q.state, q.sides[1].file]), [["open", file("shop/pay/refunds", "decisions.md")]]);
  assert.match(memory.told("b", { hook_event_name: "PostToolUse", session_id: "x", tool_name: "Read" }), /Something for the next one there/);

  const known = () => readdirSync(join(journalDir(root), ".known")).map(name => (JSON.parse(readFileSync(join(journalDir(root), ".known", name), "utf8")) as { readonly file: string }).file);
  assert.equal(known().some(f => f.startsWith(join(topicsDir(root), "pay"))), false);
  assert.equal(known().includes(file("shop/pay/refunds", "decisions.md")), true);
  renameSync(join(topicsDir(root), "shop", "pay"), join(root, "trash"));
  memory.gone("shop/pay");
  assert.equal(known().some(f => f.startsWith(join(topicsDir(root), "shop", "pay"))), false);
});
