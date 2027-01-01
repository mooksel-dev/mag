import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { endsIn, waitingIn, type End } from "../shared/ends.ts";
import { newsNote } from "../shared/news.ts";
import type { ChatItem } from "../shared/transcript.ts";
import type { HookEvent, Need, Session } from "../shared/types.ts";
import { CONTEXT_PARTS, type Context } from "./context.ts";
import { createMemory } from "./memory.ts";
import type { Transcript } from "./transcript.ts";
import { openedBy } from "./one-mag.ts";
import { createTopic, ensureWorkspace, topicsDir } from "./workspace.ts";

// How a topic keeps its sessions together: news of decisions, work that ends, statements that do not agree, changes
// made without mag.

const at = (minute: number): string => new Date(Date.UTC(2030, 0, 1, 10, minute)).toISOString();
const GATHER = 15;

const session = (id: string, patch: Partial<Session> = {}): Session => ({
  id,
  topic: "shop/pay",
  name: `Session ${id}`,
  createdAt: at(0),
  lastActiveAt: at(0),
  status: "your-turn",
  lastMessage: "",
  ...patch,
});
const event = (name: string, more: Partial<HookEvent> = {}): HookEvent => ({ hook_event_name: name, session_id: "x", ...more });
const TOOL = event("PostToolUse", { tool_name: "Bash" });
const said = (text: string): HookEvent => event("Stop", { last_assistant_message: text });
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));

const setUp = (list: readonly Session[], root = mkdtempSync(join(tmpdir(), "mag-coordinate-"))) => {
  ensureWorkspace(root);
  createTopic(root, "", "Shop");
  createTopic(root, "shop", "Pay");
  createTopic(root, "shop", "Mail");
  const live = { sessions: list };
  const deleted = new Set<string>();
  const talks: Record<string, readonly ChatItem[]> = {};
  const held = new Map<string, readonly string[]>();
  const told: (readonly [string, string])[] = [];
  const handled: string[] = [];
  const clock = { minute: 0 };
  /** Whether the harness takes what mag sends: it may not start. */
  const harness = { takes: true };
  const memory = createMemory({
    root,
    sessions: {
      list() {
        return live.sessions;
      },
      isDeleted(id: string) {
        return deleted.has(id);
      },
      where(id: string) {
        return { resumeId: id, cwd: root, earlier: [] };
      },
      startedFrom() {
        return {};
      },
      quietSince() {
        return "";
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
    standing(s) {
      return s.status;
    },
    now() {
      return new Date(at(clock.minute));
    },
    gatherMs: GATHER,
    tell(id, text) {
      told.push([id, text]);
      memory.journal.said(id, { topic: "", by: "mag", text });
      if (harness.takes) memory.told(id, event("UserPromptSubmit", { prompt: text }));
    },
    say(id, text) {
      memory.journal.said(id, { topic: "", by: "owner", text });
    },
    onHandled(id) {
      handled.push(id);
    },
    needs(id, next) {
      (live.sessions = live.sessions.map(s => (s.id === id ? { ...s, needs: next(s.needs ?? []) } : s)));
    },
  });
  clock.minute = 30;
  const file = (topic: string, name = "decisions.md") => join(topicsDir(root), topic, name);
  const set = (id: string, patch: Partial<Session>) => void (live.sessions = live.sessions.map(s => (s.id === id ? { ...s, ...patch } : s)));
  /** What the harness took: with a transcript of its own it is found there. */
  const say = (id: string, text: string, by: "owner" | "agent" = "owner", from?: string) => {
    const said = memory.journal.said(id, { topic: "shop/pay", by, text, ...(from && { from }) });
    if (!talks[id]) memory.journal.append(id, { k: "taken", id: said, uuid: `u-${said}` });
  };
  const record = (id: string, decision: string, more: object = {}) => {
    say(id, `It is so: ${decision}`);
    return memory.record(id, { decision, reason: "", quote: decision, topic: "shop/pay", kind: "force", replaces: [], ...more });
  };
  /** All that a session is given as it starts, part by part. */
  const start = (id: string): Context => Object.fromEntries(CONTEXT_PARTS.map(part => [part, memory.context(id, part, () => "")])) as Context;
  const idOf = (topic: string, lead: string): string => memory.decisions.own(topic).find(e => e.lead.startsWith(lead))?.id ?? "";
  const needs = (id: string) => (live.sessions.find(s => s.id === id)?.needs ?? []).map(n => `${n.kind}: ${n.text}`);
  return { root, needs, memory, live, deleted, talks, told, handled, clock, harness, file, set, say, record, start, idOf };
};

const GIVER = session("giver", { topic: "shop", name: "Shop" });

test("news: an open session gets the difference with its next tool result, once; the one that wrote it does not", () => {
  const { memory, record, start, idOf } = setUp([GIVER, session("work")]);
  record("giver", "Postgres for the ledger", { topic: "shop" });
  start("giver");
  start("work");
  assert.equal(memory.told("work", TOOL), "");
  record("giver", "SQLite for the ledger", { topic: "shop", replaces: [idOf("shop", "Postgres")] });
  assert.equal(memory.told("giver", TOOL), "");
  assert.equal(memory.told("work", { ...TOOL, agent_id: "sub" }), "");
  const news = memory.told("work", TOOL);
  assert.match(news, /"Shop" \(.*decisions\.md\):\n- now holds: \*\*SQLite for the ledger\.\*\*.* \^\w{4}\n- no longer holds: Postgres for the ledger\. \^\w{4} \(instead: \^\w{4}\)/);
  assert.equal(memory.told("work", TOOL), "");
  assert.equal(newsNote(news), "Was told what changed: SQLite for the ledger. · no longer: Postgres for the ledger.");
  assert.equal(newsNote("Anything else"), null);
});

test("news: what a hand changed, what was taken back, and other rules in context.md are news too", () => {
  const { memory, record, start, file } = setUp([GIVER, session("work")]);
  record("work", "Cents");
  start("work");
  writeFileSync(file("shop/pay"), readFileSync(file("shop/pay"), "utf8").replace("**Cents.**", "**Cents, never floats.**"));
  writeFileSync(file("shop", "context.md"), "---\ntitle: Shop\n---\nNothing is deployed at the weekend.\n");
  const news = memory.told("work", event("UserPromptSubmit", { prompt: "go on" }));
  assert.match(news, /- the topic says of itself now: Nothing is deployed at the weekend\./);
  assert.match(news, /- reads now: \*\*Cents, never floats\.\*\*/);
  // Only what changed, wherever it stands; and what it wrote itself is no news.
  const about = file("shop", "context.md");
  const long = Array.from({ length: 200 }, (_, i) => `Rule ${i} of the shop, as it always was.`).join("\n");
  writeFileSync(about, `---\ntitle: Shop\n---\n${long}\n`);
  memory.told("work", TOOL);
  writeFileSync(about, `---\ntitle: Shop\n---\n${long}\nThe last line is new.\n`);
  const last = memory.told("work", TOOL);
  assert.match(last, /\(.*context\.md\):\n- the topic says of itself now: The last line is new\.\nFrom here/);
  assert.equal(newsNote(last), "Was told what changed: description: The last line is new.");
  writeFileSync(about, "---\ntitle: Shop\n---\nAll anew.\n");
  assert.equal(memory.told("work", event("PostToolUse", { tool_name: "Edit", tool_input: { file_path: about } })), "");
  assert.equal(memory.told("work", TOOL), "");
  // A session in another topic hears only what stands above it.
  assert.equal(memory.told("giver", TOOL), "");
});

/** 300 decisions of the shop, a day after another: more than a start can hold. */
const ruleOf = (i: number, words = "Because it was so before"): string =>
  `- **Rule ${i} of the parcels, by which the packers of the shop go and the couriers too.** ${`${words}. `.repeat(6)}(${new Date(Date.UTC(2029, 0, 1 + i)).toISOString().slice(0, 10)}) ^${"abc"[Math.floor(i / 100)]}${String(i).padStart(3, "0")}`;
const rules = (count: number): string => `# Decisions\n\n${Array.from({ length: count }, (_, i) => ruleOf(i)).join("\n")}\n`;

test("news: of 300 decisions one that was left out is no news, and is told whole once it changes", () => {
  const { memory, start, file } = setUp([session("work")]);
  writeFileSync(file("shop/pay"), rules(300));
  const given = start("work");
  const list = `${given.decisions}\n${given["decisions-2"]}`;
  const [, short = "", left = ""] = /\((\d+) by their first words, (\d+) older ones not at all: all of them are in .*decisions\.md\.\)/.exec(list) ?? [];
  assert.equal(list.match(/ \^[abc]\d{3}$/gm)?.length, 300 - Number(left));
  assert.equal(list.match(/Because it was so before/g)?.length ?? 0, 6 * (300 - Number(left) - Number(short)));
  assert.ok(Number(short) > 100 && Number(left) > 100, `${short}, ${left}`);
  assert.doesNotMatch(list, /Rule 0 of/);
  assert.equal(memory.told("work", TOOL), "");
  const change = (i: number, words: string) => writeFileSync(file("shop/pay"), readFileSync(file("shop/pay"), "utf8").replace(ruleOf(i), () => ruleOf(i, words)));
  change(0, "The courier wants it so");
  assert.match(memory.told("work", TOOL), /- reads now: \*\*Rule 0 of [^*]+\*\* (The courier wants it so\. ){6}/);
  assert.equal(memory.told("work", TOOL), "");
  change(299, "The scales are new");
  assert.match(memory.told("work", TOOL), /Rule 299 of [^*]+\*\* (The scales are new\. ){6}/);
});

const CLOSEST = "mag: decisions closest to this message, in full:";
const EXCEPTION = "- **A refund over 100 euros waits for the word of the person.** Except a parcel the carrier confirmed as lost: that one is refunded at once. (2020-01-01) ^lost";

test("with a message come the decisions closest to it in full, of those the session has not whole, once each", () => {
  const { memory, start, file, say, clock } = setUp([GIVER, session("work", { by: "giver" })]);
  writeFileSync(file("shop"), "- **Refunds go back the way the money came.** ^back\n");
  writeFileSync(file("shop/pay"), rules(300).replace("# Decisions\n", `# Decisions\n\n${EXCEPTION}\n`));
  const given = start("work");
  assert.doesNotMatch(Object.values(given).join("\n"), /confirmed as lost/);
  const ask = (text: string, more: Partial<HookEvent> = {}): string => {
    clock.minute += 1;
    say("work", text);
    return memory.told("work", event("UserPromptSubmit", { prompt: text, ...more }));
  };
  const LOST = "Order 2214 is lost, the carrier confirmed it. Refund 140 euros.";
  const first = ask(LOST);
  assert.ok(first.startsWith(`${CLOSEST}\n${EXCEPTION}`), first);
  assert.ok(first.length < CLOSEST.length + 1500 + 1);
  // It has the one from above whole, and now this one too.
  assert.doesNotMatch(first, /\^back/);
  const again = ask(LOST);
  assert.doesNotMatch(again, /\^lost/);
  // Every one that comes is whole, and none comes twice.
  const seen = [first, again, ...Array.from({ length: 6 }, () => ask("Weigh the parcels by the rules for the couriers", { permission_mode: "plan" }))].join("\n").match(/^- .*\^[abc]\d{3}$/gm) ?? [];
  assert.ok(seen.length > 3);
  assert.equal(new Set(seen).size, seen.length);
  assert.ok(seen.every(line => rules(300).split("\n").includes(line)));
  // After it came whole, a change of it is news like any other.
  writeFileSync(file("shop/pay"), readFileSync(file("shop/pay"), "utf8").replace("at once.", "within a day."));
  const news = ask(LOST);
  assert.match(news, /- reads now: .*refunded within a day\. \(2020-01-01\) \^lost/);
  assert.equal(news.match(/\^lost/g)?.length, 1);
});

test("nothing is added to a message when the lists were given whole, when no decision is like it, nor to what mag or the harness sends", () => {
  const { memory, start, file, say, clock } = setUp([GIVER, session("work", { by: "giver" }), session("part", { by: "work" })]);
  writeFileSync(file("shop/pay"), `${EXCEPTION}\n${rules(3)}`);
  start("work");
  const LOST = "The parcel is lost, the carrier confirmed it: refund it.";
  assert.equal(memory.told("work", event("UserPromptSubmit", { prompt: LOST })), "");
  writeFileSync(file("shop/pay"), rules(300).replace("# Decisions\n", `# Decisions\n\n${EXCEPTION}\n`));
  clock.minute += 1;
  start("work");
  const told = (prompt: string): string => memory.told("work", event("UserPromptSubmit", { prompt }));
  assert.doesNotMatch(told("Доброго ранку"), /closest/);
  assert.doesNotMatch(told(`<task-notification>\n<summary>${LOST}</summary>\n</task-notification>`), /closest/);
  const byAgent = `[Written by the agent of the session "Part", not by the person]\n\n${LOST}`;
  // A session under it reports, and one above it gives it work.
  memory.journal.said("work", { topic: "shop/pay", by: "agent", text: byAgent, from: "part" });
  assert.doesNotMatch(told(byAgent), /closest/);
  memory.journal.said("work", { topic: "shop/pay", by: "mag", text: `mag: ${LOST}` });
  assert.doesNotMatch(told(`mag: ${LOST}`), /closest/);
  // What it only quotes asks for nothing.
  say("work", `> ${LOST}\n\nДякую`);
  assert.doesNotMatch(told(`> ${LOST}\n\nДякую`), /closest/);
  const given = byAgent.replace("Part", "Shop");
  say("work", given, "agent", "giver");
  assert.match(told(given), /closest to this message, in full:\n- \*\*A refund over 100/);
});

test("an option that was turned down comes as one, and the news go first", () => {
  const { memory, start, file } = setUp([session("work")]);
  writeFileSync(file("shop/pay"), `${rules(300)}\n## Dropped\n\n- **A refund by itself for every late parcel.** Most of them arrive after all. (2020-01-01) ^late\n`);
  start("work");
  writeFileSync(file("shop/pay"), `${readFileSync(file("shop/pay"), "utf8").replace(ruleOf(0), () => ruleOf(0, "The scales are new"))}`);
  const told = memory.told("work", event("UserPromptSubmit", { prompt: "Why not refund every late parcel by itself?" }));
  assert.match(told, /^mag: what holds for this topic changed[\s\S]*The scales are new[\s\S]*\n\nmag: decisions closest to this message, in full:\n- turned down, under "Dropped": \*\*A refund by itself/);
});

const BIKE = "- **Approve refunds for damaged bicycles.** Do not wait for inspection. (2020-01-01) ^bike";
const under = (...sections: readonly string[]): string => `# Decisions\n\n${sections.join("\n\n")}\n`;

test("news: a decision moved to another list of the file is told as what it is there, never as one that holds", () => {
  const { memory, start, file } = setUp([session("work")]);
  const now = (...sections: readonly string[]): string => {
    writeFileSync(file("shop/pay"), under(...sections));
    return memory.told("work", TOOL);
  };
  now(BIKE);
  start("work");
  const words = BIKE.slice(2);
  const dropped = now("## Dropped", BIKE);
  assert.ok(dropped.includes(`:\n- turned down now, under "Dropped": ${words}\nFrom here on it stands as said here. `), dropped);
  assert.doesNotMatch(dropped, /reads now|now holds|these hold/);
  assert.equal(memory.told("work", TOOL), "");
  assert.ok(now(BIKE).includes(`\n- holds again: ${words}\n`));
  assert.ok(now("## Leaning", BIKE).includes(`\n- only leaned to now, under "Leaning": ${words}\n`));
  assert.ok(now(BIKE).includes(`\n- now holds: ${words}\n`));
  // Turned down before and after: other words do not make it a rule.
  now("## Dropped", BIKE);
  const other = BIKE.replace("Do not wait for", "Skip the");
  const reworded = now("## Dropped", other);
  assert.ok(reworded.includes(`\n- turned down, reads now, under "Dropped": ${other.slice(2)}\n`), reworded);
  assert.equal(newsNote(reworded), "Was told what changed: Approve refunds for damaged bicycles.");
});

test("news: another heading above a decision is told, and its path stands with every one that comes", () => {
  const { memory, start, file } = setUp([session("work")]);
  const now = (...sections: readonly string[]): string => {
    writeFileSync(file("shop/pay"), under(...sections));
    return memory.told("work", TOOL);
  };
  now("## All stores", BIKE);
  start("work");
  const words = BIKE.slice(2);
  const narrowed = now("## Sandbox only", BIKE);
  assert.ok(narrowed.includes(`:\n- now under "Sandbox only": ${words}\nFrom here on`), narrowed);
  assert.equal(newsNote(narrowed), "Was told what changed: Approve refunds for damaged bicycles.");
  assert.equal(memory.told("work", TOOL), "");
  const deeper = now("## Sandbox only", "### Live: EU", BIKE, "- **Weigh every parcel.** ^weig");
  assert.ok(deeper.includes(`\n- now holds, under "Sandbox only › Live: EU": **Weigh every parcel.** ^weig\n- now under "Sandbox only › Live: EU": ${words}\n`), deeper);
  assert.equal(newsNote(deeper), "Was told what changed: Weigh every parcel. · Approve refunds for damaged bicycles.");
  assert.ok(now(BIKE, "- **Weigh every parcel.** ^weig").includes(`\n- now under no heading: ${words}\n`));
  // The session that moved it itself knows.
  writeFileSync(file("shop/pay"), under("## Dropped", BIKE, "- **Weigh every parcel.** ^weig"));
  assert.equal(memory.told("work", event("PostToolUse", { tool_name: "Edit", tool_input: { file_path: file("shop/pay") } })), "");
  assert.equal(memory.told("work", TOOL), "");
});

test("a decision left out after a compaction comes with its heading, and what became of it since is told", () => {
  const { memory, file } = setUp([session("work")]);
  const write = (heading: string) => writeFileSync(file("shop/pay"), under(heading, BIKE, "## Parcels", rules(300).replace("# Decisions\n\n", "")));
  const compacted = () => {
    memory.told("work", event("PreCompact"));
    return CONTEXT_PARTS.map(part => memory.context("work", part, () => "", "work", true)).join("\n");
  };
  const ask = () => memory.told("work", event("UserPromptSubmit", { prompt: "May we approve refunds for damaged bicycles?" }));
  write("## Sandbox only");
  assert.doesNotMatch(compacted(), /\^bike/);
  const closest = ask();
  assert.equal(closest, `${CLOSEST}\n- under "Sandbox only": ${BIKE.slice(2)}`);
  assert.doesNotMatch(compacted(), /\^bike/);
  write("## Dropped");
  const told = ask();
  assert.ok(told.includes(`\n- turned down now, under "Dropped": ${BIKE.slice(2)}\n`), told);
  assert.equal(told.match(/\^bike/g)?.length, 1);
});

test("news: a command that names the list wrote nothing there as far as mag knows: what changed is told with its result", () => {
  const { memory, start, file } = setUp([session("work")]);
  writeFileSync(file("shop/pay"), rules(3));
  start("work");
  const command = (text: string) => event("PostToolUse", { tool_name: "Bash", tool_input: { command: text } });
  writeFileSync(file("shop/pay"), rules(3).replace(ruleOf(1), () => ruleOf(1, "The scales are new")));
  assert.match(memory.told("work", command(`wc -l ${file("shop/pay")}`)), /- reads now: \*\*Rule 1 of [^*]+\*\* (The scales are new\. ){6}/);
  assert.equal(memory.told("work", command("cat decisions.md")), "");
  writeFileSync(file("shop/pay", "context.md"), "---\ntitle: Pay\n---\nPayments of two shops.\n");
  assert.match(memory.told("work", command("git add context.md")), /says of itself now: Payments of two shops/);
});

test("news: what is told by its first words says so, and what there is no room for comes with the next step", () => {
  const { memory, start, file } = setUp([session("work")]);
  start("work");
  writeFileSync(file("shop/pay"), rules(60));
  const many = memory.told("work", TOOL);
  assert.match(many, /by their first words, for they are many: all of each is in its file\.\n/);
  assert.doesNotMatch(many, /Because it was so before/);
  assert.equal(memory.told("work", TOOL), "");
  writeFileSync(file("shop/pay"), `${rules(60)}- **One more parcel.** ^zzzz\n`);
  memory.tellAlong("work", "x".repeat(9690));
  assert.doesNotMatch(memory.told("work", TOOL), /One more parcel/);
  assert.match(memory.told("work", TOOL), /now holds: \*\*One more parcel\.\*\*/);
});

/** A topic whose lists, state and tasks stand in its repository. */
const inRepository = (mag: ReturnType<typeof setUp>): string => {
  const docs = join(mag.root, "till", "docs");
  mkdirSync(docs, { recursive: true });
  writeFileSync(mag.file("shop/pay", "context.md"), "---\ntitle: Pay\ndecisions: till/docs/decisions.md\nstate: till/docs/state.md\nbacklog: till/docs/backlog.md\n---\nPayments.\n");
  writeFileSync(join(docs, "decisions.md"), rules(3));
  writeFileSync(join(docs, "state.md"), "The till is half done.\n");
  writeFileSync(join(docs, "backlog.md"), "- [ ] Print the labels\n");
  return docs;
};

test("a repository's files that disappear while a session is open are told once, none of their decisions as gone, and what changed once they are back", () => {
  const mag = setUp([session("work"), session("kid", { topic: "shop/pay/labels" })]);
  const { memory, start, root } = mag;
  createTopic(root, "shop/pay", "Labels");
  const docs = inRepository(mag);
  const decision = memory.decisions.own("shop/pay")[0];
  assert.equal(decision?.id, "a000");
  memory.page("shop/pay");
  for (const id of ["work", "kid"]) start(id);
  renameSync(docs, `${docs}.away`);
  const told = memory.told("work", TOOL);
  for (const name of ["decisions.md", "state.md", "backlog.md"]) assert.ok(told.includes(`mag: ${join(docs, name)}, a file of the topic "Pay", cannot be read now. Nothing in it was taken back`), told);
  assert.doesNotMatch(told, /no longer holds|changed while/);
  assert.equal(memory.told("work", TOOL), "");
  // Below it only the decisions hold.
  assert.deepEqual(memory.told("kid", TOOL).match(/[a-z]+\.md, a file/g), ["decisions.md, a file"]);
  const page = memory.page("shop/pay");
  assert.deepEqual([page?.unreadable, page?.elsewhere, page?.state], [["decisions.md", "state.md", "backlog.md"].map(name => join(docs, name)), null, ""]);
  // Back, with one that reads otherwise: only that is news, and only that the page shows as changed without mag.
  writeFileSync(join(`${docs}.away`, "decisions.md"), rules(3).replace(ruleOf(1), () => ruleOf(1, "The scales are new")));
  renameSync(`${docs}.away`, docs);
  const back = memory.told("work", TOOL);
  assert.deepEqual(back.match(/^- .*?Rule \d/gm), ["- reads now: **Rule 1"]);
  assert.equal(memory.told("work", TOOL), "");
  const now = memory.page("shop/pay", page?.stamp);
  assert.deepEqual([now?.unreadable, now?.elsewhere?.gone.length, now?.elsewhere?.changed.length, now?.state], [[], 0, 1, "The till is half done."]);
});

test("a session that starts while a file its topic names cannot be read is told so, and not that nothing is there", () => {
  const mag = setUp([session("work"), session("kid", { topic: "shop/pay/labels" })]);
  const { memory, start, root, record, talks } = mag;
  createTopic(root, "shop/pay", "Labels");
  const docs = inRepository(mag);
  talks.work = [{ kind: "user", id: "u1", text: "It is so: Cents", images: 0, at: at(1) }];
  record("work", "Cents");
  assert.equal(memory.chat("work")?.notes?.u1?.receipts[0]?.state, "there");
  renameSync(docs, `${docs}.away`);
  const { topic, decisions, state, open } = start("work");
  const line = (name: string) => `Cannot be read now: ${join(docs, name)}. What stands there is not given here.`;
  assert.ok(topic.includes(`${join(docs, "decisions.md")} (what was decided; cannot be read now)`) && topic.includes(`${join(docs, "state.md")} (where the work stands; cannot be read now)`), topic);
  assert.doesNotMatch(topic, /nothing yet|not written yet/);
  assert.ok(decisions.endsWith(line("decisions.md")) && state.endsWith(line("state.md")) && open.includes(line("backlog.md")));
  assert.ok(start("kid").above.includes(`### Decisions\n${line("decisions.md")}`));
  // It was told already.
  assert.equal(memory.told("work", TOOL), "");
  // What the journal has of it is given as nothing in force, nor as gone.
  assert.equal(memory.behind("shop/pay"), "");
  assert.equal(memory.chat("work")?.notes?.u1?.receipts[0]?.state, "unreadable");
  renameSync(`${docs}.away`, docs);
  assert.deepEqual(memory.told("work", TOOL).match(/^- now holds: \*\*(Rule \d|Cents)/gm)?.length, 4);
});

test("a folder where a topic names a file breaks nothing: it is said that the file cannot be read, and nothing is written there", () => {
  for (const name of ["decisions.md", "state.md", "backlog.md"]) {
    const mag = setUp([session("work"), session("new")]);
    const docs = inRepository(mag);
    const path = join(docs, name);
    mag.memory.page("shop/pay");
    mag.start("work");
    rmSync(path);
    mkdirSync(path);
    const page = mag.memory.page("shop/pay");
    assert.deepEqual([page?.unreadable, page?.elsewhere], [[path], null]);
    assert.ok(mag.memory.told("work", TOOL).includes(path));
    assert.equal(mag.memory.told("work", TOOL), "");
    assert.ok(Object.values(mag.start("new")).some(part => part.includes(`Cannot be read now: ${path}`)));
    if (name === "state.md") assert.throws(() => mag.memory.writeState("work", "shop/pay", "Done."), /cannot be read now, so what it says would be lost/);
    // A decision elsewhere looks at the lines of the state too.
    if (name !== "decisions.md") assert.match(mag.record("work", "Cents"), /^Recorded/);
  }
});

test("a session makes no folder anew that a topic names and that is not there: it is told the path instead", () => {
  const mag = setUp([session("work")]);
  const docs = inRepository(mag);
  mag.start("work");
  renameSync(docs, `${docs}.away`);
  assert.throws(() => mag.memory.writeState("work", "shop/pay", "Done."), (e: Error) => e.message.includes(join(docs, "state.md")) && e.message.includes("its folder is not there"));
  assert.throws(() => mag.record("work", "Cents"), (e: Error) => e.message.includes(join(docs, "decisions.md")) && e.message.includes("its folder is not there"));
  assert.equal(existsSync(docs), false);
  // Back again, nothing stands in the way.
  renameSync(`${docs}.away`, docs);
  assert.match(mag.memory.writeState("work", "shop/pay", "Done."), /^Written/);
  assert.match(mag.record("work", "Cents"), /^Recorded/);
});

test("a file of the topic's own that is there and does not open is not called empty; one that is not there is not written yet", { skip: process.getuid?.() === 0 }, () => {
  const mag = setUp([session("work")]);
  const own = mag.file("shop/pay");
  assert.match(mag.start("work").topic, /decisions\.md \(what was decided; nothing yet\)/);
  writeFileSync(own, rules(3));
  chmodSync(own, 0);
  mag.clock.minute += 1;
  assert.match(mag.start("work").decisions, /Cannot be read now/);
  assert.deepEqual(mag.memory.page("shop/pay")?.unreadable, [own]);
  chmodSync(own, 0o600);
});

test("ends: work an agent gave wakes the idle session once for all that end together, and only what is over", async () => {
  const { memory, told, handled, set, say } = setUp([GIVER, session("a", { by: "giver" }), session("b", { by: "giver" }), session("c", { by: "giver" })]);
  say("a", "Fix the webhook", "agent", "giver");
  say("b", "Write the report", "agent", "giver");
  say("c", "Long one", "agent", "giver");
  set("c", { status: "working" });
  memory.told("a", said("The webhook is fixed.\nTwo tests added."));
  set("b", { background: [{ id: "1", type: "subagent", label: "Looks" }] });
  memory.told("b", said("Waiting for a look."));
  // Halfway too there is nothing for the person to read by itself: the giver tells of it in the end.
  assert.deepEqual(handled, ["a", "b"]);
  set("b", { background: [] });
  memory.told("b", said("The report is written."));
  assert.equal(told.length, 0);
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
  const [to, text = ""] = told[0] ?? [];
  assert.equal(to, "giver");
  assert.match(text, /- "Session a" \(session a, in "Pay", asked "Fix the webhook"\) finished its turn:\n {2}The webhook is fixed\.\n {2}Two tests added\./);
  assert.doesNotMatch(text, /Waiting for a look/);
  assert.deepEqual(endsIn(text), [{ name: "Session a", session: "a", failed: false, still: "" }, { name: "Session b", session: "b", failed: false, still: "" }]);
  assert.deepEqual(handled, ["a", "b", "b"]);
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
});

test("ends: what the person asked for is theirs to read, also while an agent of that session is still at work", () => {
  const { memory, handled, set, say } = setUp([GIVER, session("a", { by: "giver" })]);
  say("a", "And the other one?");
  set("a", { background: [{ id: "1", type: "subagent", label: "Looks" }] });
  memory.told("a", said("It is fixed, and an agent looks at the rest."));
  assert.deepEqual(handled, []);
});

test("ends: a question of the person's halfway through given work is answered to them, though the work is still owed", () => {
  const { memory, handled, set, say } = setUp([GIVER, session("a", { by: "giver" })]);
  say("a", "Fix the webhook", "agent", "giver");
  set("a", { background: [{ id: "1", type: "subagent", label: "Looks" }] });
  memory.told("a", said("Halfway."));
  assert.deepEqual(handled, ["a"]);
  say("a", "And the other one?");
  memory.told("a", said("The other one is fine."));
  assert.deepEqual(handled, ["a"]);
});

test("ends: one at work gets them with its next step, also what the person asked for there later; their own session tells nobody", async () => {
  const { memory, told, handled, set, say } = setUp([GIVER, session("a", { by: "giver" }), session("mine")]);
  set("giver", { status: "working" });
  say("a", "Fix the webhook", "agent", "giver");
  memory.told("a", said("Fixed."));
  assert.match(memory.told("giver", TOOL), /"Session a" .*finished its turn:\n {2}Fixed\./);
  assert.equal(memory.told("giver", TOOL), "");
  set("giver", { status: "your-turn" });
  say("mine", "Look at the colours");
  memory.told("mine", said("They are fine."));
  // The person goes on in the one an agent began: from here on it is theirs.
  say("a", "And the other one?");
  memory.told("a", said("Also fixed."));
  await wait(GATHER * 3);
  assert.equal(told.length, 0);
  assert.deepEqual(handled, ["a"]);
  const along = memory.told("giver", event("UserPromptSubmit", { prompt: "How is it going?" }));
  assert.match(along, /Also fixed\./);
  assert.doesNotMatch(along, /They are fine\./);
});

test("ends: they go to the session that gave the work, not to another one of the topic", async () => {
  const { memory, told, say } = setUp([GIVER, session("lead"), session("a", { by: "lead" })]);
  say("a", "Fix the webhook", "agent", "lead");
  memory.told("a", said("Fixed."));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["lead"]);
  say("a", "And the other one?");
  memory.told("a", said("Also fixed."));
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
  assert.equal(memory.told("giver", event("UserPromptSubmit", { prompt: "Well?" })), "");
  assert.match(memory.told("lead", event("UserPromptSubmit", { prompt: "Well?" })), /Also fixed\./);
});

test("ends: \"nothing needed\" goes no further, a chain reports when all of it is done, a dead process is told", async () => {
  const { memory, talks, told, set, say } = setUp([GIVER, session("mid", { by: "giver" }), session("leaf", { by: "mid" })]);
  say("giver", "Look at it");
  memory.told("giver", said("Nothing needed."));
  say("mid", "Do the whole thing", "agent", "giver");
  say("leaf", "Do a part", "agent", "mid");
  set("leaf", { status: "working" });
  memory.told("mid", said("Started a part, waiting."));
  await wait(GATHER * 3);
  assert.equal(told.length, 0);
  set("leaf", { status: "closed" });
  memory.died("leaf");
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["mid"]);
  assert.match(told[0]?.[1] ?? "", /stopped before it was done:\n {2}Its process ended/);
  // It has nothing for the person, but the one above still waits for what it gave.
  talks.mid = [
    { kind: "assistant", id: "x1", text: "Two of three parts are done.", at: at(1) },
    { kind: "assistant", id: "x2", text: "*Nothing needed.*", at: at(2) },
  ];
  memory.told("mid", said("*Nothing needed.*"));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["mid", "giver"]);
  assert.match(told[1]?.[1] ?? "", /Two of three parts are done\./);
});

test("ends: one that was interrupted wakes nobody, and is told along with the next message", async () => {
  const { memory, told, handled, say } = setUp([GIVER, session("a", { by: "giver" })]);
  say("a", "Fix the webhook", "agent", "giver");
  memory.told("a", event("Interrupt"));
  await wait(GATHER * 3);
  assert.equal(told.length + handled.length, 0);
  assert.match(memory.told("giver", event("UserPromptSubmit", { prompt: "Well?" })), /stopped before it was done:\n {2}It was interrupted\./);
});

test("ends: that the person stopped given work is told also when they went on there before anyone heard of it, and not once the work came to its end", async () => {
  const { memory, told, set, say } = setUp([GIVER, session("a", { by: "giver" })]);
  say("a", "Fix the webhook", "agent", "giver");
  say("a", "Check the prices", "agent", "giver");
  memory.told("a", event("Interrupt"));
  say("a", "Go on from where you were stopped.");
  memory.told("a", said("The webhook works."));
  await wait(GATHER * 3);
  assert.equal(told.length, 0);
  set("giver", { status: "working" });
  const text = memory.told("giver", TOOL);
  assert.match(text, /asked "Fix the webhook"\) stopped before it was done:\n {2}It was interrupted\./);
  assert.match(text, /asked "Check the prices"\) stopped before it was done:\n {2}It was interrupted\./);
  assert.match(text, /asked by the person\) finished its turn:\n {2}The webhook works\./);
  assert.equal(memory.told("giver", TOOL), "");
  const end = (id: string, more: Partial<End>): End => ({ id, at: at(1), session: "a", book: "a", to: "giver", wake: false, failed: true, text: "", given: false, ...more });
  const ids = (...ends: readonly End[]) => waitingIn(ends).map(e => e.id);
  assert.deepEqual(ids(end("stopped", { message: "m1" }), end("done", { message: "m1", wake: true })), ["done"]);
  // What it came to before it was stopped is news of its own: only a server was left then.
  assert.deepEqual(ids(end("done", { message: "m1", wake: true }), end("stopped", { message: "m1" })), ["done", "stopped"]);
  // Told in the order they came, an own turn is told with the stops before it: a mag up to 0.4 left those as if nobody had heard.
  assert.deepEqual(ids(end("stopped", { message: "m1" }), end("own", { given: true })), []);
  // A report goes before them, so there may have been no room for the stop.
  assert.deepEqual(ids(end("stopped", { message: "m1" }), end("done", { message: "m2", wake: true, given: true })), ["stopped"]);
});

test("ends: a report to the one above gives it no work, so the two do not wake each other in turn", async () => {
  const { memory, told, say } = setUp([GIVER, session("a", { by: "giver" })]);
  say("giver", "Have it fixed");
  say("a", "Fix the webhook", "agent", "giver");
  say("giver", "I am done with the webhook", "agent", "a");
  memory.told("giver", said("Good."));
  await wait(GATHER * 3);
  assert.equal(told.length, 0);
  memory.told("a", said("The webhook is fixed."));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["giver"]);
});

test("ends: what ended or broke off while mag was closed is found at the start, once", async () => {
  const list = [GIVER, session("a", { by: "giver", status: "closed" }), session("b", { by: "giver", status: "closed" }), session("mine", { status: "closed" })];
  const first = setUp(list);
  first.say("a", "Fix the webhook", "agent", "giver");
  first.say("b", "Write the report", "agent", "giver");
  first.say("mine", "Look");
  const start = () => {
    const next = setUp(list, first.root);
    next.clock.minute = 40;
    next.talks.a = [{ kind: "user", id: "u1", text: "Fix the webhook", images: 0, at: at(30) }, { kind: "assistant", id: "a1", text: "Fixed.", at: at(33) }];
    next.talks.b = [{ kind: "user", id: "u2", text: "Write the report", images: 0, at: at(30) }];
    next.talks.mine = [{ kind: "user", id: "u3", text: "Look", images: 0, at: at(30) }, { kind: "assistant", id: "a3", text: "Looked.", at: at(33) }];
    return next;
  };
  const next = start();
  next.memory.catchUp(false);
  await wait(GATHER * 3);
  assert.equal(next.told.length, 0);
  next.memory.catchUp();
  await wait(GATHER * 3);
  assert.equal(next.told.length, 1);
  assert.match(next.told[0]?.[1] ?? "", /Fixed\.[\s\S]*cut off in the middle/);
  const again = start();
  again.memory.catchUp();
  await wait(GATHER * 3);
  assert.equal(again.told.length, 0);
});

test("ends: work is told only once the harness took the message; one that did not start is told again", async () => {
  const { memory, told, harness, say } = setUp([GIVER, session("a", { by: "giver" })]);
  harness.takes = false;
  say("a", "Fix the webhook", "agent", "giver");
  memory.told("a", said("Fixed."));
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
  assert.equal(memory.journal.of("a").ends[0]?.given, false);
  // On its way: neither sent again nor told along with something else.
  assert.equal(memory.told("giver", TOOL), "");
  memory.closed("giver");
  harness.takes = true;
  assert.match(memory.told("giver", event("UserPromptSubmit", { prompt: "Hello" })), /Fixed\./);
  assert.equal(memory.journal.of("a").ends[0]?.given, true);
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
});

test("ends: a report comes whole, and one that left something going is not called finished", async () => {
  const report = `The first line.\n${"A line of the report. ".repeat(150)}\nThe very last word.`;
  const { memory, told, say } = setUp([GIVER, session("a", { by: "giver", background: [{ id: "x", type: "shell", label: "Wait for \"CI\"" }] })]);
  say("a", "Ship it", "agent", "giver");
  memory.told("a", said(report));
  await wait(GATHER * 3);
  const text = told[0]?.[1] ?? "";
  assert.match(text, /finished its turn, but still has "Wait for 'CI'" going:/);
  assert.match(text, /The very last word\./);
  assert.deepEqual(endsIn(text), [{ name: "Session a", session: "a", failed: false, still: "Wait for 'CI'" }]);
});

test("a decision against a rule above holds only there, until the person means it for all", () => {
  const { memory, record, idOf, file } = setUp([GIVER, session("work")]);
  record("giver", "Deploys only on weekdays", { topic: "shop" });
  const rule = idOf("shop", "Deploys");
  const answer = record("work", "Deploys on any day", { replaces: [rule] });
  assert.match(answer, /holds only there/);
  const receipt = () => Object.values(memory.chat("work")?.notes ?? {}).flatMap(n => n.receipts)[0];
  const change = memory.journal.of("work").changes[0]?.change ?? "";
  assert.equal(memory.decisions.own("shop").length, 1);
  memory.decisions.keep(change);
  assert.equal(memory.journal.of("work").changes[0]?.kept, true);
  memory.everywhere(change);
  assert.deepEqual(memory.decisions.own("shop").map(e => e.lead), ["Deploys on any day."]);
  assert.equal(memory.decisions.own("shop/pay").length, 0);
  assert.doesNotMatch(readFileSync(file("shop"), "utf8"), /Only here/);
  assert.match(readFileSync(file("shop", "decisions-history.md"), "utf8"), /Deploys only on weekdays/);
  assert.equal(receipt()?.choice ?? false, false);
  // Undo brings the rule back.
  memory.decisions.undo(change);
  assert.deepEqual(memory.decisions.own("shop").map(e => e.lead), ["Deploys only on weekdays."]);
});

test("two statements that do not agree: both are shown with their dates, the pick settles the files, nobody asks twice", () => {
  const { memory, record, idOf, file } = setUp([GIVER, session("work")]);
  record("giver", "One server for everything", { topic: "shop/mail" });
  record("work", "A separate server");
  const args = { entry: idOf("shop/pay", "A separate"), other: `^${idOf("shop/mail", "One server")}`, why: "Only one can be so", proposal: "The separate one" };
  assert.match(memory.askWhich("work", "shop/pay", args), /^The person sees both, as q/);
  assert.match(memory.askWhich("giver", "shop", args), /asked about these two already/);
  assert.throws(() => memory.askWhich("work", "shop/pay", { ...args, other: "zzzz" }), /no decision "zzzz"/);
  const [open] = memory.page("shop/mail")?.questions ?? [];
  assert.deepEqual(open?.sides.map(s => [s.text, s.date, s.source]), [["A separate server.", "2030-01-01", "Pay"], ["One server for everything.", "2030-01-01", "Mail"]]);
  memory.answer(open?.id ?? "", "first");
  assert.equal(memory.decisions.own("shop/mail").length, 0);
  assert.match(readFileSync(file("shop/mail", "decisions-history.md"), "utf8"), /One server for everything\.\*\*.*\n {2}Replaced .* A separate server\./);
  const last = memory.journal.of("work").messages.at(-1);
  assert.deepEqual([last?.by, last?.text, last?.sorted], ["owner", "This holds: “A separate server.”", true]);
  assert.equal(memory.page("shop/mail")?.questions.length, 0);
  assert.throws(() => memory.answer(open?.id ?? "", "second"), /nothing left to pick/);
});

test("a \"yes\" that rested on something untrue: the decision stays or is taken back", () => {
  const { memory, record, idOf, file } = setUp([GIVER, session("work")]);
  record("work", "A separate server");
  memory.askWhich("work", "shop/pay", { entry: idOf("shop/pay", "A separate"), found: "The other project already has one for all", source: "its docs", date: "2029-12-24", why: "My question said otherwise", proposal: "Take it back" });
  const [open] = memory.page("shop/pay")?.questions ?? [];
  memory.answer(open?.id ?? "", "second");
  assert.equal(memory.decisions.own("shop/pay").length, 0);
  assert.match(readFileSync(file("shop/pay", "decisions-history.md"), "utf8"), /A separate server\.\*\*.*\n {2}Taken back 2030-01-01: The other project already has one for all/);
});

test("a file changed without mag: the page says what, an entry can be put back, and mag's own writes are none of it", () => {
  const { root, memory, record, file } = setUp([GIVER, session("work")]);
  record("work", "Cents");
  record("work", "Postgres");
  record("work", "pnpm");
  memory.catchUp();
  assert.equal(memory.page("shop/pay")?.elsewhere, null);
  const before = readFileSync(file("shop/pay"), "utf8");
  const lines = before.split("\n");
  writeFileSync(file("shop/pay"), [...lines.filter(l => !l.includes("Postgres")), "- By hand", ""].join("\n").replace("**Cents.**", "**Whole cents.**"));
  // Another mag, later, and one more decision of its own.
  const next = setUp([GIVER, session("work")], root);
  next.record("work", "Tests before merging");
  const elsewhere = next.memory.page("shop/pay")?.elsewhere;
  assert.deepEqual(elsewhere?.gone.map(e => e.lead), ["Postgres."]);
  assert.deepEqual(elsewhere?.added.map(e => e.lead), ["By hand"]);
  assert.deepEqual(elsewhere?.changed.map(c => [c.before.lead, c.after.lead]), [["Cents.", "Whole cents."]]);
  for (const entry of [elsewhere?.gone[0]?.id, elsewhere?.changed[0]?.after.id, elsewhere?.added[0]?.id]) next.memory.putBack("shop/pay", entry ?? "");
  assert.equal(next.memory.page("shop/pay")?.elsewhere, null);
  assert.deepEqual(next.memory.decisions.own("shop/pay").map(e => e.lead), ["Cents.", "Postgres.", "pnpm.", "Tests before merging."]);
  writeFileSync(file("shop/pay"), before);
  assert.equal(next.memory.page("shop/pay")?.elsewhere?.gone.length, 1);
  next.memory.accept("shop/pay");
  assert.equal(next.memory.page("shop/pay")?.elsewhere, null);
});

test("only one mag of a workspace catches up", () => {
  const root = mkdtempSync(join(tmpdir(), "mag-open-"));
  setUp([GIVER], root);
  const first = openedBy(root, process.pid);
  assert.equal(first.alone, true);
  // The test's parent runs as well.
  const second = openedBy(root, process.ppid);
  assert.equal(second.alone, false);
  first.gone();
  assert.equal(openedBy(root, process.pid).alone, false);
  second.gone();
  assert.equal(openedBy(root, process.pid).alone, true);
  // How long it had it open is known also of one that crashes.
  const note = join(root, ".mag", "journal", ".open");
  const crashed = openedBy(root, process.pid);
  utimesSync(note, new Date(1000), new Date(1000));
  assert.equal(openedBy(root, process.pid).lastOpenAtMs, 1000);
  utimesSync(note, new Date(1000), new Date(1000));
  crashed.stillOpen();
  assert.ok(openedBy(root, process.pid).lastOpenAtMs > 1000);
  // A mag that crashed left its note, and another program has its number now.
  writeFileSync(join(root, ".mag", "journal", ".open"), `${process.ppid} Thu Jan  1 00:00:00 1970\n`);
  assert.equal(openedBy(root, process.pid).alone, true);
});

test("outside: what another mag wrote through its own tool is no change past mag", () => {
  const one = setUp([GIVER]);
  one.record("giver", "Postgres");
  const two = setUp([GIVER], one.root);
  assert.equal(one.memory.page("shop/pay")?.elsewhere, null);
  assert.equal(two.memory.page("shop/pay")?.elsewhere, null);
  one.record("giver", "Whole cents");
  assert.equal(two.memory.page("shop/pay")?.elsewhere, null);
});

test("ends: what the person writes or answers in given work does not hide its end from the one who gave it", async () => {
  const { memory, told, set, say } = setUp([GIVER, session("a", { by: "giver" }), session("b", { by: "giver" })]);
  say("a", "Fix the webhook", "agent", "giver");
  say("a", "Which one? The second one");
  memory.told("a", said("Fixed."));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["giver"]);
  // A follow-up before the giver was told: it hears of both when that is done.
  say("b", "Write the report", "agent", "giver");
  memory.told("b", said("The report is there."));
  say("b", "Make it shorter");
  set("b", { status: "working" });
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
  set("b", { status: "your-turn" });
  memory.told("b", said("Shorter now."));
  await wait(GATHER * 3);
  assert.equal(told.length, 2);
  assert.match(told[1]?.[1] ?? "", /Shorter now\./);
  // After that it is the person's own.
  say("b", "And in English");
  memory.told("b", said("In English."));
  await wait(GATHER * 3);
  assert.equal(told.length, 2);
});

test("ends: work stopped by hand wakes the one between, for whom someone waits, and a deleted one is told by its name", async () => {
  const { memory, live, told, say } = setUp([GIVER, session("mid", { by: "giver" }), session("leaf", { by: "mid", name: "The leaf" })]);
  say("mid", "Do the whole thing", "agent", "giver");
  say("leaf", "Do a part", "agent", "mid");
  live.sessions = live.sessions.map(s => (s.id === "leaf" ? { ...s, status: "working" as const } : s));
  memory.removed("leaf", "working");
  live.sessions = live.sessions.filter(s => s.id !== "leaf");
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["mid"]);
  assert.match(told[0]?.[1] ?? "", /"The leaf" .*stopped before it was done:\n {2}It was deleted/);
});

test("ends: found at the start, a chain is told from below, and the one between only when nothing of its own is out", async () => {
  const { memory, talks, clock, told, say } = setUp([GIVER, session("mid", { by: "giver", status: "closed" }), session("leaf", { by: "mid", status: "closed" })]);
  say("mid", "Do the whole thing", "agent", "giver");
  clock.minute = 31;
  say("leaf", "Do a part", "agent", "mid");
  talks.mid = [{ kind: "user", id: "u1", text: "Do the whole thing", images: 0, at: at(30) }, { kind: "assistant", id: "x1", text: "Started a part, waiting.", at: at(32) }];
  talks.leaf = [{ kind: "user", id: "u2", text: "Do a part", images: 0, at: at(31) }];
  clock.minute = 40;
  memory.catchUp(true);
  await wait(GATHER * 4);
  assert.deepEqual(told.map(([to]) => to), ["mid"]);
  assert.match(told[0]?.[1] ?? "", /cut off/);
});

test("ends: a session that went on by itself for too long is left alone, and what ends stays unread", async () => {
  const { memory, told, handled, say } = setUp([GIVER, session("a", { by: "giver" })]);
  for (const n of Array.from({ length: 27 }, (_, i) => i)) {
    say("a", `Part ${n}`, "agent", "giver");
    memory.told("a", said(`Part ${n} is done.`));
    await wait(GATHER * 1.6);
  }
  assert.equal(told.length, 25);
  assert.equal(handled.length, 25);
});

test("ends: a deleted session takes its own journal with it, and what somebody waited for is told all the same", async () => {
  const { memory, live, told, say } = setUp([GIVER, session("a", { by: "giver", name: "First" }), session("b", { by: "giver", name: "Second", status: "working" })]);
  say("a", "Fix the webhook", "agent", "giver");
  say("b", "Write the report", "agent", "giver");
  memory.told("a", said("Fixed."));
  for (const id of ["a", "b"]) {
    memory.removed(id, id === "b" ? "working" : "your-turn");
    live.sessions = live.sessions.filter(s => s.id !== id);
    rmSync(memory.journal.fileOf(id));
  }
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
  assert.match(told[0]?.[1] ?? "", /"First" .*finished its turn:\n {2}Fixed\./);
  assert.match(told[0]?.[1] ?? "", /"Second" .*stopped before it was done:\n {2}It was deleted/);
  await wait(GATHER * 3);
  assert.equal(memory.told("giver", event("UserPromptSubmit", { prompt: "And?" })), "");
});

test("ends: given work the session has not taken up yet is not told as done with what the person asked there", async () => {
  const { memory, talks, told, say } = setUp([GIVER, session("a", { by: "giver" })]);
  const work = memory.journal.said("a", { topic: "shop/pay", by: "agent", from: "giver", text: "Fix the webhook" });
  say("a", "Which port is it?");
  memory.told("a", said("Port 80."));
  await wait(GATHER * 3);
  assert.equal(told.length, 0);
  memory.journal.append("a", { k: "taken", id: work, uuid: "u1" });
  memory.told("a", said("The webhook is fixed."));
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
  assert.match(told[0]?.[1] ?? "", /The webhook is fixed\./);
  assert.equal(talks.a, undefined);
  // It is opened again and its process cannot start: there was nothing to do in it.
  memory.died("a", "starting");
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
});

test("ends: of a deleted session every end is told, and its end is not taken for one of the session it is told to", async () => {
  const { memory, live, talks, clock, told, set, say } = setUp([GIVER, session("mid", { by: "giver", status: "working" }), session("a", { by: "mid", name: "The child" })]);
  say("mid", "Do the whole thing", "agent", "giver");
  say("a", "Do a part", "agent", "mid");
  memory.told("a", said("The part is done."));
  // A quick question of the person in it, and it is deleted while it answers.
  say("a", "Which port is it?");
  memory.removed("a", "working");
  live.sessions = live.sessions.filter(s => s.id !== "a");
  rmSync(memory.journal.fileOf("a"));
  assert.match(memory.told("mid", event("PostToolUse", { tool_name: "Bash" })), /"The child" .*finished its turn:\n {2}The part is done\./);
  // mag quits in the middle of what mid does, and finds that at the next start.
  set("mid", { status: "closed" });
  talks.mid = [{ kind: "user", id: "u1", text: "Do the whole thing", images: 0, at: at(30) }];
  clock.minute = 40;
  memory.catchUp(true);
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["giver"]);
  assert.match(told[0]?.[1] ?? "", /cut off/);
});

test("ends: a turn for the person is not told as the work an agent sent meanwhile", async () => {
  const { memory, told, say } = setUp([GIVER, session("a", { by: "giver" })]);
  say("a", "Which port is it?");
  const work = memory.journal.said("a", { topic: "shop/pay", by: "agent", from: "giver", text: "Fix the webhook" });
  memory.told("a", said("Port 80."));
  await wait(GATHER * 3);
  assert.equal(told.length, 0);
  memory.journal.append("a", { k: "taken", id: work, uuid: "u1" });
  memory.told("a", said("The webhook is fixed."));
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
});

test("ends: a great many at once are told in parts, those of given work first", async () => {
  const ids = Array.from({ length: 45 }, (_, i) => `s${i}`);
  const { memory, told, say } = setUp([GIVER, ...ids.map(id => session(id, { name: `Session ${id}` })), session("last", { by: "giver", name: "The given one" })]);
  for (const id of ids) {
    say(id, "My own work");
    memory.told(id, said("Word ".repeat(300)));
  }
  say("last", "Fix the webhook", "agent", "giver");
  memory.told("last", said("Fixed."));
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
  assert.ok((told[0]?.[1].length ?? 0) < 10_000, String(told[0]?.[1].length));
  assert.match(told[0]?.[1] ?? "", /"The given one"/);
});

test("what one hook tells stays under what the harness lets through; the rest comes with the next", () => {
  const ids = Array.from({ length: 40 }, (_, i) => `s${i}`);
  const { memory, record, start, say } = setUp([GIVER, ...ids.map(id => session(id, { by: "giver", name: `Session ${id}` }))]);
  start("giver");
  for (const n of ids) record("s0", `Rule ${n}: ${"long words ".repeat(18)}`, { topic: "shop" });
  for (const id of ids) {
    say(id, "Do it", "agent", "giver");
    memory.told(id, said("Word ".repeat(300)));
  }
  const seen = new Set<string>();
  for (const _ of [1, 2, 3, 4, 5]) {
    const text = memory.told("giver", event("PostToolUse", { tool_name: "Bash" }));
    assert.ok(text.length < 10_000, String(text.length));
    for (const [, name = ""] of text.matchAll(/^- "Session (s\d+)"/gm)) seen.add(name);
  }
  assert.equal(seen.size, ids.length);
});

test("an exception that is mended stays one, and its rule gets the plain words", () => {
  const { memory, record, idOf, file } = setUp([GIVER, session("work")]);
  record("work", "The button says \"Save\"", { topic: "shop" });
  const rule = idOf("shop", "The button");
  record("work", "Short labels");
  record("work", "The button says \"Pay\"", { replaces: [rule] });
  const entry = idOf("shop/pay", "The button");
  memory.record("work", { decision: "The button says \"Pay\"", reason: "It takes money", quote: "The button says \"Pay\"", topic: "shop/pay", kind: "force", replaces: [idOf("shop/pay", "Short")], entry });
  const change = memory.journal.of("work").changes.find(c => c.entry === entry);
  assert.deepEqual(change?.against?.map(a => a.id), [rule]);
  assert.match(readFileSync(file("shop/pay"), "utf8"), /Only here:/);
  memory.everywhere(change?.change ?? "");
  const text = readFileSync(file("shop"), "utf8");
  assert.match(text, /\*\*The button says "Pay"\*\* It takes money/);
  assert.doesNotMatch(text, /Only here|Save/);
});

test("put back: under its own heading again, and beside another decision that is only alike", () => {
  const { memory, file } = setUp([GIVER]);
  const path = file("shop/pay");
  writeFileSync(path, "# Decisions\n\n## Money\n\n- Whole cents ^c3nt\n\n## Dropped\n\n- Floats ^f1ot\n");
  assert.equal(memory.page("shop/pay")?.elsewhere, null);
  writeFileSync(path, "# Decisions\n\n## Dropped\n\n- Floats ^f1ot\n");
  memory.putBack("shop/pay", memory.page("shop/pay")?.elsewhere?.gone[0]?.id ?? "");
  assert.equal(memory.decisions.own("shop/pay").find(e => e.id === "c3nt")?.kind, "force");
  assert.equal(memory.page("shop/pay")?.elsewhere, null);
  writeFileSync(path, "- Postgres for the ledger of the shop\n");
  memory.accept("shop/pay");
  writeFileSync(path, "- Postgres for the mail queue of the shop\n");
  const [pair] = memory.page("shop/pay")?.elsewhere?.changed ?? [];
  memory.putBack("shop/pay", pair?.after.id ?? "");
  assert.deepEqual(memory.decisions.own("shop/pay").map(e => e.lead).sort(), ["Postgres for the ledger of the shop", "Postgres for the mail queue of the shop"]);
});

test("put back: where first level headings are the sections, each keeps its own", () => {
  const { memory, file } = setUp([GIVER]);
  const path = file("shop/pay");
  const back = (before: string, after: string): string => {
    writeFileSync(path, before);
    memory.accept("shop/pay");
    writeFileSync(path, after);
    memory.putBack("shop/pay", memory.page("shop/pay")?.elsewhere?.gone[0]?.id ?? "");
    assert.equal(memory.decisions.own("shop/pay").find(e => e.id === "c3nt")?.kind, "force");
    assert.equal(memory.page("shop/pay")?.elsewhere, null);
    return readFileSync(path, "utf8");
  };
  back("# Money\n\n- Whole cents ^c3nt\n\n# Dropped\n\n- Floats ^f1ot\n", "# Dropped\n\n- Floats ^f1ot\n");
  const nested = back("# Decisions\n\n## Money\n\n- Whole cents ^c3nt\n\n# Dropped\n\n- Floats ^f1ot\n", "# Decisions\n\n# Dropped\n\n- Floats ^f1ot\n");
  assert.equal(nested, "# Decisions\n\n## Money\n\n- Whole cents ^c3nt\n\n# Dropped\n\n- Floats ^f1ot\n");
});

test("put back: a heading or a table that was changed by hand meanwhile does not turn it into something else", () => {
  const { memory, record, idOf, file } = setUp([GIVER, session("work")]);
  const path = file("shop/pay");
  record("work", "Mysql");
  record("work", "Postgres", { replaces: [idOf("shop/pay", "Mysql")] });
  writeFileSync(path, `${readFileSync(path, "utf8")}\n# Dropped\n\n- Floats ^f1ot\n`);
  memory.decisions.undo(memory.journal.of("work").changes.at(-1)?.change ?? "");
  assert.deepEqual(memory.decisions.own("shop/pay").map(e => [e.lead, e.kind]), [["Mysql.", "force"], ["Floats", "dropped"]]);
  writeFileSync(path, "# Decisions\n\n## Money\n\n| What | Why |\n|---|---|\n| Whole cents | exact |\n| One bank for all payouts | cheap |\n");
  memory.accept("shop/pay");
  writeFileSync(path, "# Decisions\n\n## Money\n\n- Whole cents · exact\n");
  for (const _ of [1, 2]) memory.putBack("shop/pay", memory.page("shop/pay")?.elsewhere?.gone[0]?.id ?? "");
  assert.equal(readFileSync(path, "utf8"), "# Decisions\n\n## Money\n\n- Whole cents · exact\n- One bank for all payouts · cheap\n");
  assert.equal(memory.page("shop/pay")?.elsewhere, null);
});

test("outside: the first decisions of a topic written past mag are shown, and mag's own first \"Dropped\" is not", () => {
  const { memory, record, file } = setUp([GIVER, session("work")]);
  assert.equal(memory.page("shop/mail")?.elsewhere, null);
  writeFileSync(file("shop/mail"), "- By hand\n");
  assert.equal(memory.page("shop/mail")?.elsewhere?.added.length, 1);
  record("work", "Postgres");
  writeFileSync(file("shop/pay"), `${readFileSync(file("shop/pay"), "utf8")}- By hand\n`);
  record("work", "No floats", { kind: "dropped" });
  const elsewhere = memory.page("shop/pay")?.elsewhere;
  assert.deepEqual([elsewhere?.added.map(e => e.lead), elsewhere?.changed.length, elsewhere?.gone.length], [["By hand"], 0, 0]);
});

const proposal = (id: string, text: string): Need => ({ id, kind: "start", text, at: at(1) });

test("a turn that ends with a question keeps nothing: the question stands in the answer", () => {
  const { memory, needs, say, start } = setUp([GIVER]);
  start("giver");
  say("giver", "Which name is free?");
  memory.told("giver", said("Two are free.\n\nWhich one do you take?"));
  assert.deepEqual(needs("giver"), []);
});

test("a proposal the person writes past is before them no more, and the agent hears that", () => {
  const { memory, needs, say, start, set } = setUp([GIVER]);
  start("giver");
  set("giver", { needs: [{ id: "n1", kind: "ask", text: "Pay for the domain", options: [], at: at(1) }, proposal("p1", "Refunds")] });
  memory.wroteOn("giver", "/compact");
  assert.deepEqual(needs("giver"), ["ask: Pay for the domain", "start: Refunds"]);
  memory.wroteOn("giver", "Why this domain?");
  say("giver", "Why this domain?");
  assert.deepEqual(needs("giver"), []);
  const told = memory.told("giver", event("UserPromptSubmit", { prompt: "Why this domain?" }));
  assert.match(told, /you proposed to the person: "Start a session “Refunds”\?"\. They wrote on.*Propose it again only when it is still wanted/);
  assert.doesNotMatch(told, /needs_person/);
  // It is told once.
  assert.doesNotMatch(memory.told("giver", event("UserPromptSubmit", { prompt: "Why this domain?" })), /wrote on/);
});

test("what they type in the terminal counts too; a task that ended and another session do not", () => {
  const { memory, needs, start, set } = setUp([GIVER]);
  const prompts = [
    "<task-notification>\n<summary>Agent \"Names\" finished</summary>\n</task-notification>",
    "[Written by the agent of the session \"Work\", not by the person]\n\nThe names are free",
  ];
  start("giver");
  set("giver", { needs: [proposal("p1", "Refunds")] });
  for (const prompt of prompts) {
    assert.doesNotMatch(memory.told("giver", event("UserPromptSubmit", { prompt })), /wrote on/);
    assert.deepEqual(needs("giver"), ["start: Refunds"]);
  }
  assert.match(memory.told("giver", event("UserPromptSubmit", { prompt: "Look at the logo first" })), /They wrote on/);
  assert.deepEqual(needs("giver"), []);
});

test("who waits for whom: until the given work is over, and not when the person took it over", async () => {
  const { memory, say, start, set } = setUp([GIVER, session("work", { by: "giver", status: "working" })]);
  start("work");
  say("work", "Do the English version", "agent", "giver");
  assert.deepEqual([...memory.waits()], [["giver", [{ id: "work", name: "Session work" }]]]);
  set("work", { status: "your-turn" });
  assert.equal(memory.waits().size, 0);
});

test("whom a session gave work to is known also when that work is done; a report to the one above is no work given", () => {
  const { memory, say } = setUp([GIVER, session("work", { by: "giver", status: "working" }), session("other")]);
  say("work", "Do the English version", "agent", "giver");
  say("other", "Read it over", "agent", "giver");
  say("giver", "Half of it is done", "agent", "work");
  memory.told("other", said("It reads well."));
  assert.deepEqual([...memory.gaveTo()], [["giver", ["work", "other"]]]);
});

test("the sessions are read once to work out who waits and whom each gave work to, however many messages there are", () => {
  const { memory, live, say } = setUp([GIVER, session("work", { by: "giver", status: "working" })]);
  for (const part of ["the page", "the letter", "the prices", "the list"]) say("work", `Look at ${part}`, "agent", "giver");
  const { sessions } = live;
  let reads = 0;
  Object.defineProperty(live, "sessions", {
    get() {
      reads += 1;
      return sessions;
    },
  });
  assert.deepEqual([[...memory.gaveTo().keys()], reads], [["giver"], 1]);
  assert.deepEqual([[...memory.waits().keys()], reads], [["giver"], 2]);
});

test("the words of the person count for a session under theirs; a short answer only for what was just asked", () => {
  const { memory, say } = setUp([GIVER, session("work", { by: "giver", parent: "giver" })]);
  say("giver", "Open sessions as you need them");
  assert.equal(memory.personSaid("work", "open sessions as you need")?.session, "giver");
  assert.equal(memory.personSaid("work", "close all of them"), null);
  assert.equal(memory.personSaid("giver", "yes"), null);
  say("giver", "> Shall I open one for taxes?\nYes");
  assert.equal(memory.personSaid("giver", "yes")?.by, "owner");
  assert.equal(memory.personSaid("giver", "open one for taxes"), null);
  say("giver", "And the rest?");
  assert.equal(memory.personSaid("giver", "yes"), null);
});

test("words the person said more than once mean what the newest message with them says, wherever it was written", () => {
  const { memory, say, clock } = setUp([GIVER, session("work", { by: "giver" })]);
  const newest = () => {
    const found = memory.personSaid("work", "check the receipts of Friday");
    return [found?.session, found?.text];
  };
  say("giver", "Check the receipts of Friday on Fable");
  say("work", "Check the receipts of Friday on Opus only");
  assert.deepEqual(newest(), ["work", "Check the receipts of Friday on Opus only"]);
  clock.minute += 1;
  say("giver", "Check the receipts of Friday, on Sonnet");
  assert.deepEqual(newest(), ["giver", "Check the receipts of Friday, on Sonnet"]);
  clock.minute += 1;
  say("work", "Check the receipts of Friday yourself");
  assert.deepEqual(newest(), ["work", "Check the receipts of Friday yourself"]);
  // One they took back permits nothing.
  memory.journal.drop("work", memory.personSaid("work", "check the receipts of Friday")?.id ?? "");
  assert.equal(newest()[0], "giver");
});

test("something said along comes with the next step, once", () => {
  const { memory, start } = setUp([GIVER]);
  start("giver");
  memory.tellAlong("giver", "The person closed the session \"Taxes\", as you proposed.");
  assert.match(memory.told("giver", TOOL), /^mag: The person closed the session "Taxes"/);
  assert.equal(memory.told("giver", TOOL), "");
});

test("a message stopped before its answer began is out of the chat and the journal, and its words are given back once they are the person's", () => {
  const { memory, talks } = setUp([session("work")]);
  const user = (id: string, text: string): ChatItem => ({ kind: "user", id, text, images: 0, at: at(1) });
  const shown = () => (memory.chat("work")?.items ?? []).map(i => i.id);
  const send = (id: string, text: string, by: "owner" | "agent") => {
    memory.journal.said("work", { topic: "shop/pay", by, text });
    talks.work = [...(talks.work ?? []), user(id, text)];
    memory.told("work", event("UserPromptSubmit", { prompt: text }));
  };
  send("one", "We ship maps", "owner");
  const stamp = memory.chat("work")?.stamp;
  assert.equal(memory.takenBack("work", Date.parse(at(2))), "We ship maps");
  assert.deepEqual(memory.journal.of("work").messages.map(m => m.dropped), [true]);
  assert.deepEqual(shown(), ["one"]);
  assert.equal(memory.giveBack("work"), "We ship maps");
  assert.deepEqual(shown(), []);
  assert.ok(memory.chat("work", stamp));
  // An agent's words are not put into the person's mouth.
  talks.work = [];
  send("two", "Do the rest", "agent");
  assert.equal(memory.takenBack("work", Date.parse(at(2))), "Do the rest");
  assert.equal(memory.giveBack("work"), "");
  assert.deepEqual(shown(), ["two"]);
  // Taken together with the person's they come back as they were taken: none of theirs may be lost.
  talks.work = [];
  memory.journal.said("work", { topic: "shop/pay", by: "agent", text: "Pack it" });
  memory.journal.said("work", { topic: "shop/pay", by: "owner", text: "and send it" });
  talks.work = [{ kind: "user", id: "three", text: "Pack it and send it", images: 0, at: at(31) }];
  assert.equal(memory.takenBack("work", Date.parse(at(32))), "Pack it and send it");
  assert.equal(memory.giveBack("work"), "Pack it and send it");
  assert.deepEqual(shown(), []);
  assert.ok(memory.journal.of("work").messages.every(m => m.dropped));
});

test("ends: work that was told as done is not owed again when an older mag had not seen what its message was made of", async () => {
  const { memory, talks, told, clock } = setUp([GIVER, session("work", { by: "giver" })]);
  const line = { k: "said" as const, at: at(1), topic: "shop/pay", by: "agent" as const };
  const whole = "Paint the boxes and count them";
  memory.journal.append(
    "work",
    { ...line, id: "m1", from: "giver", text: "Paint the boxes" },
    { ...line, id: "m2", from: "giver", text: "and count them" },
    // Its id is made of the uuid, so the two go together.
    { ...line, id: "mc5ea71", at: at(2), text: whole, uuid: "u1" },
    { k: "ended", id: "e1", at: at(3), to: "giver", wake: true, failed: false, text: "Painted, nine of them." },
    { k: "given", ids: ["e1"], at: at(3) },
  );
  talks.work = [{ kind: "user", id: "u1", text: whole, images: 0, at: at(2) }, { kind: "assistant", id: "a1", text: "Painted, nine of them.", at: at(3) }];
  clock.minute = 40;
  memory.journal.said("work", { topic: "shop/pay", by: "owner", text: "Thanks, now the colours" });
  talks.work = [...talks.work, { kind: "user", id: "u2", text: "Thanks, now the colours", images: 0, at: at(41) }];
  memory.told("work", said("Colours are done."));
  assert.deepEqual(memory.journal.of("work").messages.map(m => m.uuid), ["u1", "u1", "u1", "u2"]);
  assert.deepEqual(memory.journal.of("work").ends.map(e => [e.text, e.wake]), [["Painted, nine of them.", true], ["Colours are done.", false]]);
  await wait(GATHER * 3);
  assert.equal(told.length, 0);
});

test("ends: two pieces of work given to one session are two reports, and what the person did there takes the place of neither", async () => {
  const { memory, told, say } = setUp([GIVER, session("a", { by: "giver" })]);
  for (const [work, answer] of [["Check the prices", "Prices:\nall right."], ["Check the taxes", "Taxes:\none is wrong."]] as const) {
    say("a", work, "agent", "giver");
    memory.told("a", said(answer));
  }
  say("a", "And the shelves?");
  memory.told("a", said("The shelves:\nthey are full."));
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
  const text = told[0]?.[1] ?? "";
  assert.match(text, /asked "Check the prices"\) finished its turn:\n {2}Prices:\n {2}all right\./);
  assert.match(text, /asked "Check the taxes"\) finished its turn:\n {2}Taxes:\n {2}one is wrong\./);
  assert.match(text, /asked by the person\) finished its turn:\n {2}The shelves: they are full\./);
  assert.deepEqual(endsIn(text)?.map(e => e.session), ["a", "a", "a"]);
  assert.ok(memory.journal.of("a").ends.every(e => e.given));
});

test("ends: two pieces of work answered in one turn are an end each, and one that failed says so of both", async () => {
  const { memory, told, say } = setUp([GIVER, session("lead"), session("a")]);
  say("a", "Check the prices", "agent", "giver");
  say("a", "Check the taxes", "agent", "lead");
  memory.told("a", event("StopFailure", { last_assistant_message: "Overloaded." }));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to).sort(), ["giver", "lead"]);
  assert.match(told.find(([to]) => to === "giver")?.[1] ?? "", /asked "Check the prices"\) stopped before it was done:\n {2}Overloaded\./);
  assert.doesNotMatch(told.find(([to]) => to === "giver")?.[1] ?? "", /taxes/);
});

test("ends: only what stood in the message that was taken counts as told", async () => {
  const { memory, told, harness, say } = setUp([GIVER, session("a", { by: "giver" })]);
  harness.takes = false;
  for (const work of ["Check the prices", "Check the taxes"]) {
    say("a", work, "agent", "giver");
    memory.told("a", said(`Done: ${work}`));
    await wait(GATHER * 3);
  }
  assert.equal(told.length, 2);
  const given = () => memory.journal.of("a").ends.map(e => e.given);
  memory.told("giver", event("UserPromptSubmit", { prompt: told[1]?.[1] ?? "" }));
  assert.deepEqual(given(), [false, true]);
  // The process is gone, and the first one was never taken.
  memory.closed("giver");
  assert.match(memory.told("giver", event("UserPromptSubmit", { prompt: "Hello" })), /Done: Check the prices/);
  assert.deepEqual(given(), [true, true]);
});

test("ends: work that waits for another session is not done with a second one, and each comes back when it is", async () => {
  const { memory, clock, told, set, say } = setUp([GIVER, session("mid", { by: "giver" }), session("leaf", { by: "mid" })]);
  say("mid", "Check the prices", "agent", "giver");
  clock.minute += 1;
  say("leaf", "Read the price list", "agent", "mid");
  set("leaf", { status: "working" });
  memory.told("mid", said("Sent someone to read it."));
  clock.minute += 1;
  say("mid", "Check the taxes", "agent", "giver");
  memory.told("mid", said("The taxes are right."));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["giver"]);
  assert.match(told[0]?.[1] ?? "", /asked "Check the taxes"\) finished its turn:\n {2}The taxes are right\./);
  assert.doesNotMatch(told[0]?.[1] ?? "", /Sent someone/);
  // It is told while the person talks to the one between: their turn is then also that of the work it was for.
  set("leaf", { status: "your-turn" });
  set("mid", { status: "working" });
  say("mid", "How is it going?");
  memory.told("leaf", said("Nine prices."));
  assert.match(memory.told("mid", TOOL), /Nine prices\./);
  set("mid", { status: "your-turn" });
  memory.told("mid", said("All nine prices are right."));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["giver", "giver"]);
  assert.match(told[1]?.[1] ?? "", /asked "Check the prices"\) finished its turn:\n {2}All nine prices are right\./);
});

test("ends: a chain whose last session left a command running reports again once that is over", async () => {
  const { memory, told, set, say } = setUp([GIVER, session("mid", { by: "giver" }), session("leaf", { by: "mid" })]);
  say("mid", "Ship it", "agent", "giver");
  say("leaf", "Watch the build", "agent", "mid");
  set("leaf", { background: [{ id: "b1", type: "shell", label: "Wait for CI" }] });
  memory.told("leaf", said("It runs."));
  await wait(GATHER * 3);
  memory.told("mid", said("The build runs."));
  await wait(GATHER * 3);
  assert.match(told.find(([to]) => to === "giver")?.[1] ?? "", /finished its turn, but still has "Session leaf" going:\n {2}The build runs\./);
  set("leaf", { background: [] });
  memory.told("leaf", event("UserPromptSubmit", { prompt: "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>" }));
  memory.told("leaf", said("It is green."));
  await wait(GATHER * 3);
  memory.told("mid", said("Shipped."));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["mid", "giver", "mid", "giver"]);
  assert.match(told[3]?.[1] ?? "", /asked "Ship it"\) finished its turn:\n {2}Shipped\./);
});

test("ends: a journal of an older mag names no work: the last end of a session stands for those before it", async () => {
  const { memory, told } = setUp([GIVER, session("a", { by: "giver" })]);
  const end = { k: "ended" as const, to: "giver", wake: true, failed: false };
  memory.journal.append("a", { ...end, id: "e1", at: at(1), text: "Prices." }, { ...end, id: "e2", at: at(2), text: "Taxes." });
  memory.catchUp();
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
  assert.match(told[0]?.[1] ?? "", /- "Session a" \(session a, in "Pay"\) finished its turn:\n {2}Taxes\./);
  assert.doesNotMatch(told[0]?.[1] ?? "", /Prices/);
  await wait(GATHER * 3);
  assert.equal(memory.told("giver", TOOL), "");
  // Lines in chats of before are still read.
  assert.deepEqual(endsIn(told[0]?.[1] ?? ""), [{ name: "Session a", session: "a", failed: false, still: "" }]);
});

test("ends: a report for a session the person closed wakes nobody, stands on its topic's page, and comes along once that one is written to", async () => {
  const { memory, talks, live, told, handled, set, say } = setUp([GIVER, session("a", { by: "giver" }), session("b", { by: "giver", name: "The deleted one" })]);
  const reports = () => (memory.page("shop")?.reports ?? []).map(r => [r.session, r.item, r.name, r.toName, r.asked, r.said]);
  for (const id of ["a", "b"]) say(id, "Fix the webhook", "agent", "giver");
  set("giver", { hidden: true, status: "closed" });
  talks.a = [{ kind: "user", id: "u1", text: "Fix the webhook", images: 0, at: at(29) }, { kind: "assistant", id: "x1", text: "Fixed.", at: at(30) }, { kind: "assistant", id: "x2", text: "Something else.", at: at(35) }];
  memory.told("a", said("Fixed."));
  memory.told("b", said("Fixed too."));
  memory.removed("b", "your-turn");
  live.sessions = live.sessions.filter(s => s.id !== "b");
  rmSync(memory.journal.fileOf("b"));
  await wait(GATHER * 3);
  // It is theirs to read: nobody else will tell of it.
  assert.deepEqual([told.length, handled], [0, []]);
  assert.deepEqual(reports(), [["a", "x1", "Session a", "Shop", "Fix the webhook", "Fixed."], ["", "", "The deleted one", "Shop", "Fix the webhook", "Fixed too."]]);
  assert.deepEqual(memory.page("shop/pay")?.reports, []);
  // The page above only counts them, by the topic they stand in, also once the closed one was moved to another.
  const above = memory.page("");
  assert.deepEqual(above?.reports.map(r => [r.topic, r.session]), [["shop", "a"], ["shop", ""]]);
  assert.equal(memory.page("", above?.stamp), null);
  set("giver", { topic: "shop/mail" });
  assert.deepEqual(memory.page("", above?.stamp)?.reports.map(r => r.topic), ["shop/mail", "shop/mail"]);
  set("giver", { topic: "shop", hidden: false, status: "your-turn" });
  assert.match(memory.told("giver", event("UserPromptSubmit", { prompt: "Go on" })), /Fixed\.[\s\S]*Fixed too\./);
  assert.deepEqual(reports(), []);
});

test("ends: one that gave work and is not in the list for a moment is told once it is back; one that was deleted never", async () => {
  const { memory, live, told, deleted, say } = setUp([session("a", { by: "giver" })]);
  say("a", "Check the prices", "agent", "giver");
  say("a", "Check the taxes", "agent", "gone");
  deleted.add("gone");
  memory.told("a", said("Both are right."));
  assert.deepEqual(memory.journal.of("a").ends.map(e => e.to), ["giver"]);
  live.sessions = [...live.sessions, GIVER];
  memory.told("giver", event("Stop", { last_assistant_message: "Hello." }));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["giver"]);
  assert.match(told[0]?.[1] ?? "", /asked "Check the prices"\) finished its turn:\n {2}Both are right\./);
});

test("ends: of a deleted session only what was not told goes over, and nothing when the one that gave the work is deleted too", async () => {
  const { memory, live, deleted, told, say } = setUp([GIVER, session("lead"), session("a", { by: "lead" })]);
  const remove = (id: string) => {
    memory.removed(id, "your-turn");
    live.sessions = live.sessions.filter(s => s.id !== id);
    deleted.add(id);
    rmSync(memory.journal.fileOf(id), { force: true });
  };
  say("a", "Check the prices", "agent", "giver");
  memory.told("a", event("Interrupt"));
  memory.told("a", said("Prices."));
  assert.match(memory.told("giver", TOOL), /Prices\./);
  say("a", "Check the taxes", "agent", "giver");
  memory.told("a", said("Taxes."));
  say("a", "Check the stock", "agent", "lead");
  memory.told("a", said("Stock."));
  remove("lead");
  const file = memory.journal.fileOf("a");
  const before = readFileSync(file, "utf8");
  remove("a");
  assert.deepEqual(memory.journal.of("giver").ends.map(e => [e.session, e.asked, e.text]), [["a", "Check the taxes", "Taxes."]]);
  // No journal is made again for the one that is gone.
  assert.equal(existsSync(memory.journal.fileOf("lead")), false);
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["giver"]);
  assert.match(told[0]?.[1] ?? "", /asked "Check the taxes"\)/);
  // Its own journal is not in the Trash yet: what is told is told.
  writeFileSync(file, before);
  assert.equal(memory.told("giver", TOOL), "");
});

test("ends: work of two sessions given in turns, and in one turn, comes back to each that gave it, also when one is away", async () => {
  const { memory, live, told, say } = setUp([GIVER, session("lead"), session("a", { by: "giver" })]);
  for (const [from, work] of [["giver", "Rail"], ["lead", "Tax"], ["giver", "Stock"]] as const) {
    live.sessions = live.sessions.filter(s => s.id !== "lead");
    say("a", work, "agent", from);
    memory.told("a", said(`${work} report`));
    live.sessions = [...live.sessions, session("lead")];
  }
  assert.deepEqual(memory.journal.of("a").ends.map(e => [e.to, e.text]), [["giver", "Rail report"], ["lead", "Tax report"], ["giver", "Stock report"]]);
  assert.match(memory.told("giver", TOOL), /asked "Rail"\)[^]*Rail report[^]*asked "Stock"\)[^]*Stock report/);
  assert.match(memory.told("lead", TOOL), /asked "Tax"\)[^]*Tax report/);
  say("a", "Shelves", "agent", "giver");
  say("a", "Till", "agent", "lead");
  memory.told("a", said("Both are right."));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to, text]) => [to, /asked "(\w+)"/.exec(text)?.[1]]).sort(), [["giver", "Shelves"], ["lead", "Till"]]);
});

test("ends: a report whose giver was deleted meanwhile goes to nobody else, and stays where it was said", async () => {
  const { memory, deleted, told, handled, say } = setUp([GIVER, session("a", { by: "giver" })]);
  say("a", "Check the prices", "agent", "giver");
  memory.told("a", said("Prices."));
  assert.match(memory.told("giver", TOOL), /Prices\./);
  say("a", "Check the taxes", "agent", "gone");
  deleted.add("gone");
  memory.told("a", said("Taxes."));
  await wait(GATHER * 3);
  assert.equal(memory.told("giver", TOOL), "");
  assert.deepEqual([memory.journal.of("a").ends.length, told.length, handled], [1, 0, ["a"]]);
});

test("ends: the person's own turn wakes nobody, also when it answers a question a report ended with", async () => {
  const { memory, told, say } = setUp([GIVER, session("a", { by: "giver" })]);
  say("a", "Fix the webhook", "agent", "giver");
  memory.told("a", said("Which one do you mean?"));
  await wait(GATHER * 3);
  say("a", "The second one");
  memory.told("a", said("The second one is fixed.\nTwo tests added."));
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
  assert.match(memory.told("giver", TOOL), /asked by the person\) finished its turn:\n {2}The second one is fixed\. Two tests added\./);
  assert.deepEqual(memory.journal.of("a").ends.map(e => e.wake), [true, false]);
});

test("ends: in a session its giver did not begin, what the person does after given work reaches nobody", async () => {
  const { memory, told, say } = setUp([GIVER, session("a"), session("b", { by: "a" })]);
  for (const id of ["a", "b"]) {
    say(id, "Fix the webhook", "agent", "giver");
    memory.told(id, said("Which one?"));
    say(id, "The second one");
    memory.told(id, said("Fixed the second one."));
  }
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["giver"]);
  assert.doesNotMatch(told[0]?.[1] ?? "", /Fixed the second one/);
  assert.deepEqual(memory.journal.of("a").ends.map(e => e.text), ["Which one?"]);
});

test("ends: a first report goes out at once when its session is at another piece of given work, and waits while the person writes there", async () => {
  const { memory, told, set, say } = setUp([GIVER, session("a", { by: "giver" })]);
  const begins = (text: string) => {
    set("a", { status: "working" });
    memory.told("a", event("UserPromptSubmit", { prompt: text }));
  };
  say("a", "Check the prices", "agent", "giver");
  memory.told("a", said("The prices are right."));
  say("a", "And in euros?");
  begins("And in euros?");
  await wait(GATHER * 3);
  assert.equal(told.length, 0);
  set("a", { status: "your-turn" });
  memory.told("a", said("Also in euros."));
  say("a", "Check the taxes", "agent", "giver");
  begins("Check the taxes");
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
  assert.match(told[0]?.[1] ?? "", /The prices are right\./);
  set("a", { status: "your-turn" });
  memory.told("a", said("The taxes are right."));
  await wait(GATHER * 3);
  assert.equal(told.length, 2);
  // What the person asked there wakes nobody by itself, and comes along with this.
  assert.match(told[1]?.[1] ?? "", /asked by the person\) finished its turn:\n {2}Also in euros\.[\s\S]*The taxes are right\./);
});

const SERVER = [{ id: "b1", type: "shell", label: "Shop server" }];

test("ends: a server left running below holds nobody back, also while the person talks there", async () => {
  const { memory, clock, told, set, say } = setUp([GIVER, session("mid", { by: "giver" }), session("leaf", { by: "mid" })]);
  say("mid", "Ship it", "agent", "giver");
  clock.minute += 1;
  say("leaf", "Build the page", "agent", "mid");
  set("leaf", { background: SERVER });
  memory.told("leaf", said("Built, the server runs."));
  await wait(GATHER * 3);
  clock.minute += 1;
  set("leaf", { status: "working" });
  say("leaf", "Which port is it?");
  assert.equal(memory.waits().size, 0);
  memory.told("mid", said("Shipped."));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["mid", "giver"]);
  assert.match(told[1]?.[1] ?? "", /but still has "Session leaf" going:\n {2}Shipped\./);
  set("leaf", { status: "your-turn" });
  memory.told("leaf", said("Port 80."));
  await wait(GATHER * 3);
  assert.equal(told.length, 2);
  // The server says something and runs on: that is no news of the work, and the giver does not hear the same twice.
  memory.told("leaf", event("UserPromptSubmit", { prompt: "<task-notification>\n<task-id>b1</task-id>\n<summary>Something new</summary>\n</task-notification>" }));
  memory.told("leaf", said("It started again."));
  await wait(GATHER * 3);
  memory.told("mid", said("Nothing needed."));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["mid", "giver", "mid"]);
});

/** How often the ends of all sessions are read for one question; one that asks without end is stopped. */
const readsOf = ({ memory }: ReturnType<typeof setUp>, ask: () => unknown): number => {
  const { ends } = memory.journal;
  let reads = 0;
  memory.journal.ends = () => {
    reads += 1;
    if (reads > 200) throw new Error("It reads the ends more than 200 times");
    return ends();
  };
  ask();
  memory.journal.ends = ends;
  return reads;
};

test("ends: who waits for whom is read once for each link, however many sessions stopped with work that is not done", () => {
  const team = (size: number) => {
    const parts = Array.from({ length: size }, (_, i) => `part${i}`);
    const mag = setUp([GIVER, session("mid", { by: "giver" }), ...parts.map(id => session(id, { by: "mid" })), session("leaf", { by: "part0" }), session("other")]);
    mag.say("mid", "Ship it", "agent", "giver");
    for (const id of parts) mag.say(id, `Check ${id}`, "agent", "mid");
    mag.say("leaf", "Read the list", "agent", "part0");
    // As mag leaves them when it is closed: nothing runs, and nothing is done.
    for (const s of mag.live.sessions) mag.set(s.id, { status: "closed" });
    return mag;
  };
  const readsFor = (size: number): number => {
    const mag = team(size);
    return readsOf(mag, () => assert.equal(mag.memory.waits().size, 0));
  };
  assert.equal(readsFor(12) - readsFor(6), 6);
  assert.ok(readsFor(6) <= 12);
  // One leaf goes on, and all above it on that way wait; the turn of a session that gave nothing asks none of them.
  const mag = team(6);
  mag.set("leaf", { status: "working" });
  assert.ok(readsOf(mag, () => assert.deepEqual([...mag.memory.waits()].map(([id, on]) => [id, on.map(w => w.id)]), [["giver", ["mid"]], ["mid", ["part0"]], ["part0", ["leaf"]]])) <= 16);
  const endOfOther = (all: ReturnType<typeof setUp>): number => readsOf(all, () => all.memory.told("other", said("It is ten past nine.")));
  assert.equal(endOfOther(team(12)), endOfOther(team(1)));
});

test("ends: who waits for whom goes through a conversation once, and through none when only the list changed", () => {
  const ids = Array.from({ length: 8 }, (_, i) => `part${i}`);
  const mag = setUp([GIVER, session("mid", { by: "giver" }), ...ids.map(id => session(id, { by: "mid", status: "working" }))]);
  let looks = 0;
  /** A step that counts how often somebody asks what it is: a dozen times when its conversation is gone through once. */
  const step = (id: string): ChatItem => {
    const own = { kind: "tool", id, name: "Read", summary: "", input: "", path: "", startedAt: at(2), tookMs: 0, edit: null, result: "", failed: false, done: true } as const;
    return Object.defineProperty({ ...own }, "kind", { get() {
      looks += 1;
      return own.kind;
    } });
  };
  mag.say("mid", "Ship it", "agent", "giver");
  mag.clock.minute += 1;
  for (const id of ids) mag.say(id, `Check ${id}`, "agent", "mid");
  for (const id of ["mid", ...ids]) mag.talks[id] = [{ kind: "user", id: `u-${mag.memory.journal.of(id).messages[0]?.id}`, text: id === "mid" ? "Ship it" : `Check ${id}`, images: 0, at: at(1) }, step(`t-${id}`)];
  const looksOf = (): number => {
    looks = 0;
    assert.deepEqual([...mag.memory.waits()].map(([id, on]) => [id, on.map(w => w.id)]), [["giver", ["mid"]], ["mid", ids]]);
    return looks;
  };
  const first = looksOf();
  assert.ok(first >= ids.length && first <= 16 * (ids.length + 1), `${first} looks`);
  mag.set("giver", { lastActiveAt: at(50) });
  assert.equal(looksOf(), 0);
  // One conversation goes on: only that one is read again.
  mag.talks.part0 = [...mag.talks.part0 ?? [], step("t-more")];
  const again = looksOf();
  assert.ok(again > 0 && again <= 2 * 16, `${again} looks`);
});

test("ends: two sessions that gave each other work do not wait in a ring once both stopped", () => {
  const mag = setUp([session("a"), session("b"), session("c")]);
  mag.say("a", "Write the letter", "agent", "b");
  mag.say("b", "Check the letter", "agent", "a");
  mag.say("a", "Check the stamp", "agent", "b");
  assert.equal(mag.memory.waits().size, 0);
  mag.say("c", "Buy the stamp", "agent", "a");
  mag.set("c", { status: "working" });
  assert.deepEqual([...mag.memory.waits()].map(([id, on]) => [id, on.map(w => w.id)]), [["b", ["a"]], ["a", ["b", "c"]]]);
});

for (const together of [true, false]) {
  test(`ends: parts of two pieces of work that end ${together ? "together" : "one after the other"} bring each piece to its end`, async () => {
    const { memory, clock, told, set, say } = setUp([GIVER, session("mid", { by: "giver" }), session("l1", { by: "mid" }), session("l2", { by: "mid" })]);
    for (const [work, leaf, part] of [["Check the prices", "l1", "Read the price list"], ["Check the taxes", "l2", "Read the tax list"]] as const) {
      say("mid", work, "agent", "giver");
      clock.minute += 1;
      say(leaf, part, "agent", "mid");
      set(leaf, { status: "working" });
      memory.told("mid", said("Sent someone."));
      clock.minute += 1;
    }
    assert.deepEqual([...memory.waits().get("mid") ?? []].map(s => s.id), ["l1", "l2"]);
    const answers = together ? ["Both are right."] : ["The prices are right.", "The taxes are right."];
    for (const leaf of ["l1", "l2"]) {
      set(leaf, { status: "your-turn" });
      memory.told(leaf, said("Read."));
      if (together && leaf === "l1") continue;
      await wait(GATHER * 3);
      memory.told("mid", said(answers[leaf === "l1" ? 0 : answers.length - 1] ?? ""));
      await wait(GATHER * 3);
    }
    const reports = told.filter(([to]) => to === "giver").map(([, text]) => text).join("\n");
    assert.match(reports, new RegExp(`asked "Check the prices"\\) finished its turn:\n {2}${answers[0]}`));
    assert.match(reports, new RegExp(`asked "Check the taxes"\\) finished its turn:\n {2}${answers.at(-1)}`));
    assert.equal(memory.journal.of("mid").ends.length, 2);
  });
}

test("ends: a turn of the person's that was told of an ended part and is then interrupted says so of the work", async () => {
  const { memory, clock, told, set, say } = setUp([GIVER, session("mid", { by: "giver" }), session("leaf", { by: "mid" })]);
  say("mid", "Ship it", "agent", "giver");
  clock.minute += 1;
  say("leaf", "Build the page", "agent", "mid");
  set("leaf", { status: "working" });
  memory.told("mid", said("Sent someone."));
  clock.minute += 1;
  set("leaf", { status: "your-turn" });
  set("mid", { status: "working" });
  say("mid", "How is it going?");
  memory.told("leaf", said("Built."));
  assert.match(memory.told("mid", TOOL), /Built\./);
  set("mid", { status: "your-turn" });
  memory.told("mid", event("Interrupt"));
  await wait(GATHER * 3);
  assert.equal(told.length, 0);
  assert.match(memory.told("giver", TOOL), /asked "Ship it"\) stopped before it was done:\n {2}It was interrupted\./);
});

test("ends: a process that ends in the person's own turn wakes nobody for work that was reported, and says that its server went too", async () => {
  const { memory, clock, told, set, say } = setUp([GIVER, session("a", { by: "giver" })]);
  const dies = (background: Session["background"]) => {
    set("a", { status: "working" });
    memory.told("a", event("UserPromptSubmit", { prompt: "Which port is it?" }));
    set("a", { status: "closed", background });
    memory.died("a", "working");
  };
  say("a", "Build the page", "agent", "giver");
  set("a", { background: SERVER });
  memory.told("a", said("Built, the server runs."));
  await wait(GATHER * 3);
  clock.minute += 1;
  say("a", "Which port is it?");
  dies([]);
  await wait(GATHER * 3);
  assert.equal(told.length, 1);
  assert.match(memory.told("giver", TOOL), /asked "Build the page"\) stopped before it was done:\n {2}Its process ended/);
  // Work that waited for an agent of the session is cut off with it.
  say("a", "Count the stock", "agent", "giver");
  set("a", { background: [{ id: "x", type: "subagent", label: "Counts" }] });
  memory.told("a", said("An agent counts."));
  clock.minute += 1;
  say("a", "Which port is it?");
  dies([]);
  await wait(GATHER * 3);
  assert.equal(told.length, 2);
  assert.match(told[1]?.[1] ?? "", /asked "Count the stock"\) stopped before it was done/);
});

/** "giver" gave two pieces to "a" and one to "b" and is closed; "other" gave "a" one too; "next" takes over "b", and one piece of "a". */
const takeOver = () => {
  const all = setUp([GIVER, session("other"), session("a", { topic: "shop/mail" }), session("b", { by: "giver", parent: "giver", topic: "shop" })]);
  const { memory, say, set, live } = all;
  say("a", "Check the prices", "agent", "giver");
  say("a", "Check the taxes", "agent", "giver");
  say("a", "Check the shelves", "agent", "other");
  say("b", "Fix the webhook", "agent", "giver");
  set("giver", { hidden: true, status: "closed" });
  const [prices = "", taxes = ""] = memory.journal.of("a").messages.map(m => m.id);
  const [webhook = ""] = memory.journal.of("b").messages.map(m => m.id);
  live.sessions = [...live.sessions, session("next", { topic: "shop", createdAt: at(31), continues: "giver", tookOver: ["b"], tookWork: [{ session: "a", message: prices }, { session: "b", message: webhook }] })];
  return { ...all, prices, taxes };
};

test("take over: only the pieces that were chosen are told to the new one; the others wait where they waited, and another giver's is not touched", async () => {
  const { memory, told, handled, clock } = takeOver();
  assert.deepEqual(new Map([...memory.waits()].map(([id, on]) => [id, on.map(w => w.id)])), new Map());
  clock.minute = 40;
  memory.told("a", said("The prices, taxes and shelves are right."));
  memory.told("b", said("The webhook is fixed."));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to).sort(), ["next", "other"]);
  const text = told.find(([to]) => to === "next")?.[1] ?? "";
  assert.match(text, /asked "Check the prices"\)[\s\S]*asked "Fix the webhook"\)/);
  assert.doesNotMatch(text, /taxes"\)|shelves"\)/);
  assert.match(told.find(([to]) => to === "other")?.[1] ?? "", /asked "Check the shelves"\)/);
  assert.deepEqual([...new Set(handled)].sort(), ["a", "b"]);
  assert.deepEqual(memory.page("shop")?.reports.map(r => [r.toName, r.asked]), [["Shop", "Check the taxes"]]);
});

test("take over: a report that came before it goes to the new one as well, and is told once; the one before it, opened again, hears only of what is still its own", async () => {
  const all = takeOver();
  const { memory, live, told, set, deleted } = all;
  const next = live.sessions.at(-1) as Session;
  live.sessions = live.sessions.filter(s => s !== next);
  memory.told("b", said("The webhook is fixed."));
  assert.deepEqual(memory.page("shop")?.reports.map(r => r.asked), ["Fix the webhook"]);
  live.sessions = [...live.sessions, next];
  assert.deepEqual(memory.page("shop")?.reports, []);
  assert.match(memory.told("next", event("UserPromptSubmit", { prompt: "Well?" })), /The webhook is fixed\./);
  assert.equal(memory.told("next", TOOL), "");
  set("giver", { hidden: false, status: "your-turn" });
  memory.told("a", said("All of them are right."));
  const along = memory.told("giver", event("UserPromptSubmit", { prompt: "How is it going?" }));
  assert.match(along, /asked "Check the taxes"\)/);
  assert.doesNotMatch(along, /webhook|prices"\)/);
  // The new one is deleted: what it had not been told goes back to the one that gave it.
  live.sessions = live.sessions.filter(s => s.id !== "next");
  deleted.add("next");
  assert.match(memory.told("giver", TOOL), /asked "Check the prices"\)/);
  assert.deepEqual(told.filter(([to]) => to === "giver"), []);
});

test("take over: what a child writes to the new one is a report, so the two do not wake each other in turn; what the person says there comes to the new one", async () => {
  const { memory, told, set, say } = takeOver();
  say("next", "Go on with the shop");
  say("next", "Half of it is done", "agent", "b");
  memory.told("next", said("Good."));
  await wait(GATHER * 3);
  assert.equal(told.length, 0);
  // Its older reports are none of the old one's work either.
  say("giver", "A quarter of it is done", "agent", "b");
  assert.equal(memory.waits().has("b"), false);
  set("b", { status: "working" });
  assert.deepEqual(memory.waits().get("next"), [{ id: "b", name: "Session b", backTo: "giver" }]);
  set("b", { status: "your-turn" });
  memory.told("b", said("Which webhook do you mean?"));
  await wait(GATHER * 3);
  say("b", "The one of the till");
  memory.told("b", said("That one is fixed."));
  await wait(GATHER * 3);
  // Theirs to read, so it wakes nobody, and it comes along to the new one alone.
  assert.deepEqual(told.map(([to]) => to), ["next"]);
  assert.match(memory.told("next", TOOL), /asked by the person\) finished its turn:\n {2}That one is fixed\./);
  set("giver", { hidden: false, status: "your-turn" });
  assert.doesNotMatch(memory.told("giver", TOOL), /That one is fixed/);
});

test("take over: the person's words in the new one count for the child too, and the newest message with them decides what they mean", () => {
  const { memory, clock, say } = takeOver();
  clock.minute = 32;
  say("giver", "Start the shelves on the large model");
  assert.equal(memory.personSaid("b", "start the shelves on")?.session, "giver");
  clock.minute = 33;
  say("next", "Start the shelves on the small model only");
  assert.match(memory.personSaid("b", "start the shelves on")?.text ?? "", /small model only/);
  clock.minute = 34;
  say("b", "Start the shelves on Monday");
  assert.match(memory.personSaid("b", "start the shelves on")?.text ?? "", /Monday/);
});

test("take over: work taken over twice goes back to the one that had it before, not to nobody, once the last one is deleted", () => {
  const { memory, live, set } = takeOver();
  set("b", { status: "working" });
  const next = live.sessions.find(s => s.id === "next") as Session;
  set("next", { hidden: true });
  live.sessions = [...live.sessions, { ...next, id: "last", name: "Session last", hidden: false, createdAt: at(50), continues: "next" }];
  assert.deepEqual(memory.waits().get("last"), [{ id: "b", name: "Session b", backTo: "next" }]);
  assert.equal(memory.waits().has("next"), false);
});

test("take over: a session that waits for the usage limit still has the piece that was taken over, and the new one is told once it is done", async () => {
  const { memory, told, set } = takeOver();
  const goesOn = { at: at(59), after: "x", model: "", mode: "" } as const;
  set("b", { failed: true, goesOn });
  assert.deepEqual(memory.waits().get("next"), [{ id: "b", name: "Session b", backTo: "giver" }]);
  assert.equal(memory.waits().has("giver"), false);
  set("b", { failed: false, goesOn: undefined });
  // The new one waits for the limit itself: it is not woken, and hears of it with its next step.
  set("next", { failed: true, goesOn });
  memory.told("b", said("The webhook is fixed."));
  await wait(GATHER * 3);
  assert.deepEqual(told, []);
  set("next", { failed: false, goesOn: undefined, status: "working" });
  assert.match(memory.told("next", TOOL), /The webhook is fixed\./);
});

test("take over: a part the new one took over is for none of the work it is given itself", async () => {
  const { memory, told, set, say } = takeOver();
  say("next", "Write the letter", "agent", "other");
  set("b", { status: "working" });
  memory.told("next", said("The letter is written."));
  await wait(GATHER * 3);
  // It does not wait for the webhook to say that its letter is done.
  assert.deepEqual(told.map(([to]) => to), ["other"]);
  say("next", "Write another letter", "agent", "other");
  memory.told("next", said("Nothing needed."));
  set("b", { status: "your-turn" });
  memory.told("b", said("The webhook is fixed."));
  await wait(GATHER * 3);
  memory.told("next", said("The webhook works now."));
  await wait(GATHER * 3);
  assert.doesNotMatch(told.filter(([to]) => to === "other").map(([, text]) => text).join(), /webhook works now/);
});

test("a session that goes on from a report takes that one piece of work over: it was told the report at its start, and hears of what comes later", async () => {
  const { memory, told, live, set, say, clock } = setUp([GIVER, session("a", { background: [{ id: "1", type: "shell", label: "pnpm dev" }] })]);
  say("a", "Check the prices", "agent", "giver");
  set("giver", { hidden: true, status: "closed" });
  memory.told("a", said("They are right."));
  const [report] = memory.page("shop")?.reports ?? [];
  const work = { session: "a", message: memory.journal.of("a").messages[0]?.id ?? "" };
  clock.minute = 40;
  live.sessions = [...live.sessions, session("next", { topic: "shop", createdAt: at(39), continues: "a", tookWork: [{ ...work, report: memory.journal.of("a").ends[0]?.id ?? "" }] })];
  say("next", "Then print them");
  memory.refresh("next");
  assert.equal(memory.journal.of("a").ends.find(e => report?.id === `a|${e.id}`)?.given, true);
  assert.deepEqual([memory.page("shop")?.reports, memory.told("next", TOOL)], [[], ""]);
  set("a", { background: [] });
  clock.minute = 41;
  memory.told("a", event("UserPromptSubmit", { prompt: "<task-notification>\n<task-id>1</task-id>\n<status>completed</status>\n</task-notification>" }));
  memory.told("a", said("The server was stopped, and one price was wrong."));
  await wait(GATHER * 3);
  set("giver", { hidden: false, status: "your-turn" });
  assert.equal(memory.told("giver", TOOL), "");
  assert.deepEqual(told.map(([to]) => to), ["next"]);
  assert.match(told[0]?.[1] ?? "", /asked "Check the prices"\) finished its turn:\n {2}The server was stopped/);
});

test("a report leads to the answer with its words, also when another one was said in the same moment", () => {
  const { memory, talks, set, say } = setUp([GIVER, session("a", { by: "giver" })]);
  say("a", "Check the prices", "agent", "giver");
  set("giver", { hidden: true, status: "closed" });
  talks.a = [
    { kind: "user", id: "u1", text: "Check the prices", images: 0, at: at(29) },
    { kind: "assistant", id: "x1", text: "They are right.", at: at(30) },
    { kind: "assistant", id: "x2", text: "Something else.", at: at(30) },
  ];
  memory.told("a", said("They are right."));
  assert.equal(memory.page("shop")?.reports[0]?.item, "x1");
});

test("ends: two ends of two sessions can have the same id: each is told by itself, along with a step and in a message that wakes", async () => {
  const { memory, told, harness, set } = setUp([GIVER, session("lead"), session("a", { by: "giver" }), session("b", { by: "lead" })]);
  const end = { k: "ended" as const, id: "eabcdef", at: at(1), wake: true, failed: false };
  const given = () => ["a", "b"].map(id => memory.journal.of(id).ends.map(e => e.given));
  const writes = () => {
    memory.journal.append("a", { ...end, to: "giver", text: "Prices.", message: "m1" });
    memory.journal.append("b", { ...end, to: "lead", text: "Taxes.", message: "m2" });
  };
  writes();
  assert.match(memory.told("giver", TOOL), /Prices\./);
  assert.deepEqual(given(), [[true], [false]]);
  harness.takes = false;
  memory.catchUp();
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["lead"]);
  // On its way to the one, it is still to be told to the other.
  set("giver", { status: "working" });
  memory.journal.append("a", { ...end, id: "e2", to: "giver", text: "Stock.", message: "m3" });
  assert.match(memory.told("giver", TOOL), /Stock\./);
  assert.deepEqual(given(), [[true, true], [false]]);
  memory.told("lead", event("UserPromptSubmit", { prompt: told[0]?.[1] ?? "" }));
  assert.deepEqual(given(), [[true, true], [true]]);
});

test("ends: what a deleted session had not told keeps apart from an end of the one it goes to, also when both have one id", () => {
  const { memory, live, say } = setUp([GIVER, session("mid", { by: "giver" }), session("a", { by: "mid" })]);
  const end = { k: "ended" as const, id: "eabcdef", at: at(1), wake: true, failed: false };
  memory.journal.append("mid", { ...end, to: "giver", text: "Of mid.", message: "m1" });
  say("a", "Read", "agent", "mid");
  memory.journal.append("a", { ...end, to: "mid", text: "Of a.", message: memory.journal.of("a").messages[0]?.id });
  memory.removed("a", "your-turn");
  live.sessions = live.sessions.filter(s => s.id !== "a");
  rmSync(memory.journal.fileOf("a"));
  assert.deepEqual(memory.journal.of("mid").ends.map(e => [e.session, e.text]), [["mid", "Of mid."], ["a", "Of a."]]);
  assert.match(memory.told("mid", TOOL), /Of a\./);
  assert.deepEqual(memory.journal.of("mid").ends.map(e => e.given), [false, true]);
});

test("ends: a given line names what it was told with: the call, the person's message, the message that wakes", async () => {
  const { memory, set, say } = setUp([GIVER, session("a", { by: "giver" })]);
  const reports = (text: string) => {
    say("a", text, "agent", "giver");
    memory.told("a", said(`${text}: done.`));
  };
  const withs = () => memory.journal.of("a").ends.map(e => e.told?.with);
  set("giver", { status: "working" });
  reports("One");
  memory.told("giver", { ...TOOL, tool_use_id: "toolu_1" });
  reports("Two");
  const mine = memory.journal.said("giver", { topic: "shop", by: "owner", text: "Well?" });
  memory.told("giver", event("UserPromptSubmit", { prompt: "Well?" }));
  set("giver", { status: "your-turn" });
  reports("Three");
  await wait(GATHER * 3);
  const woke = memory.journal.of("giver").messages.at(-1);
  assert.deepEqual([woke?.by, withs()], ["mag", ["toolu_1", mine, woke?.id]]);
});

/** A session above gave one between a work, and that one gave a part of it to a third; the person closes the one between and has a new one take over. */
const chain = () => {
  const all = setUp([GIVER, session("mid", { by: "giver" }), session("leaf", { by: "mid" })]);
  const { memory, clock, say, set, live } = all;
  say("mid", "Ship it", "agent", "giver");
  clock.minute = 31;
  say("leaf", "Build the page", "agent", "mid");
  set("leaf", { status: "working" });
  memory.told("mid", said("Sent someone."));
  set("mid", { hidden: true, status: "closed" });
  const part = memory.journal.of("leaf").messages[0]?.id ?? "";
  clock.minute = 40;
  return {
    ...all,
    takes(more: Partial<Session> = {}) {
      live.sessions = [...live.sessions, session("next", { topic: "shop", createdAt: at(39), continues: "mid", tookOver: ["leaf"], tookWork: [{ session: "leaf", message: part }], ...more })];
    },
    told(id: string) {
      return memory.journal.of(id).ends.map(({ told }) => [told?.to, told?.with]);
    },
    toldTo: all.told,
  };
};

test("take over: what the new one is told along is written down as told to it, beside its own call, and its turn stays that of its own work after a restart", async () => {
  const { memory, root, live, talks, clock, set, say, takes, told, toldTo } = chain();
  takes();
  say("next", "Write the letter", "agent", "giver");
  set("next", { status: "working" });
  set("leaf", { status: "your-turn" });
  memory.told("leaf", said("The page is built."));
  assert.match(memory.told("next", { ...TOOL, tool_use_id: "toolu_1" }), /asked "Build the page"\)/);
  assert.deepEqual(told("leaf"), [["next", "toolu_1"]]);
  // mag is closed before that turn ends, and finds its end later.
  set("next", { status: "closed" });
  const again = setUp(live.sessions, root);
  const step: ChatItem = { kind: "tool", id: "toolu_1", name: "Read", summary: "", input: "", path: "", startedAt: at(41), tookMs: 0, edit: null, result: "", failed: false, done: true };
  again.talks.next = [{ kind: "user", id: "u1", text: "Write the letter", images: 0, at: at(40) }, step, { kind: "assistant", id: "x1", text: "The letter is written.", at: at(42) }];
  // The one it took the part from has the same call in no turn of its own: its work is not done with that.
  again.talks.mid = [{ kind: "user", id: "u2", text: "Ship it", images: 0, at: at(30) }, { kind: "assistant", id: "x2", text: "Sent someone.", at: at(32) }];
  again.set("mid", { hidden: false });
  again.clock.minute = 45;
  again.memory.catchUp();
  await wait(GATHER * 3);
  assert.deepEqual(again.memory.journal.of("next").ends.map(e => [e.to, e.text]), [["giver", "The letter is written."]]);
  assert.doesNotMatch(again.told.map(([, text]) => text).join(), /asked "Ship it"\) finished its turn:\n {2}The letter/);
  assert.deepEqual([toldTo.length, Object.keys(talks).length, clock.minute], [0, 0, 40]);
});

test("take over: a report chosen for the start was told beside the first message, one that was dismissed to nobody, and neither is told in a turn of the closed one", async () => {
  const { memory, live, talks, toldTo, set, say, takes, told } = chain();
  set("leaf", { status: "your-turn" });
  memory.told("leaf", said("The page is built."));
  const [end] = memory.journal.of("leaf").ends;
  takes({ tookOver: undefined, tookWork: [{ session: "leaf", message: end?.message ?? "", report: end?.id ?? "" }] });
  say("next", "Then put it online");
  memory.refresh("next");
  assert.deepEqual(told("leaf"), [["next", memory.journal.of("next").messages[0]?.id]]);
  live.sessions = live.sessions.filter(s => s.id !== "next");
  // One more part, and the person needs no word of what came of it.
  say("leaf", "Check the links", "agent", "mid");
  memory.told("leaf", said("They work."));
  memory.ends.dismiss(memory.page("shop/pay")?.reports[0]?.id ?? "");
  assert.deepEqual(told("leaf").at(-1), ["", undefined]);
  // The closed one is opened again: the person's turn there is theirs.
  set("mid", { hidden: false, status: "your-turn" });
  talks.mid = [{ kind: "user", id: "u1", text: "Ship it", images: 0, at: at(30) }, { kind: "assistant", id: "x1", text: "Sent someone.", at: at(32) }, { kind: "user", id: "u2", text: "Which port is it?", images: 0, at: at(50) }, { kind: "assistant", id: "x2", text: "Port 80.", at: at(51) }];
  memory.told("mid", said("Port 80."));
  await wait(GATHER * 3);
  assert.deepEqual([toldTo.length, memory.journal.of("mid").ends.map(e => e.wake)], [0, [false]]);
});

test("take over: a part ends after the one between was taken over: the new one hears of it, and the work above stays open until the one between is at it again", async () => {
  const { memory, live, deleted, toldTo, set, takes, say } = chain();
  takes();
  assert.deepEqual([...memory.waits().get("next") ?? []].map(s => s.id), ["leaf"]);
  set("leaf", { status: "your-turn" });
  memory.told("leaf", said("The page is built."));
  await wait(GATHER * 3);
  memory.told("next", said("The page is online."));
  await wait(GATHER * 3);
  // The new one was not given that work, so the session above does not hear that it is done.
  assert.deepEqual(toldTo.map(([to]) => to), ["next"]);
  assert.equal(memory.journal.of("mid").open.size, 1);
  // The new one is deleted, and the one between opened: what ends below is again for the work it was given for.
  live.sessions = live.sessions.filter(s => s.id !== "next");
  deleted.add("next");
  set("mid", { hidden: false, status: "your-turn" });
  say("leaf", "One more look", "agent", "mid");
  memory.told("leaf", said("It is fine."));
  await wait(GATHER * 3);
  memory.told("mid", said("Shipped."));
  await wait(GATHER * 3);
  assert.deepEqual(toldTo.map(([to]) => to), ["next", "mid", "giver"]);
  assert.match(toldTo[2]?.[1] ?? "", /asked "Ship it"\) finished its turn:\n {2}Shipped\./);
});

test("work a closed session is owed says when it was given, also when its report waits; of a deleted one only when that came", () => {
  const { memory, live, clock, set, say } = setUp([GIVER, session("a")]);
  const owed = () => memory.ends.handedOut("giver").work.map(w => [w.asked, w.state, w.at]);
  say("a", "Fix the webhook", "agent", "giver");
  set("giver", { hidden: true, status: "closed" });
  assert.deepEqual(owed(), [["Fix the webhook", "open", at(30)]]);
  clock.minute = 45;
  memory.told("a", said("It works."));
  assert.deepEqual(owed(), [["Fix the webhook", "waits", at(30)]]);
  memory.removed("a", "your-turn");
  live.sessions = live.sessions.filter(s => s.id !== "a");
  rmSync(memory.journal.fileOf("a"));
  assert.deepEqual(owed(), [["Fix the webhook", "waits", at(45)]]);
});

test("work that was told while something of it still ran is offered to the one that takes the place, as told once with more to come, and what comes goes there", async () => {
  const { memory, told, live, set, say } = setUp([GIVER, session("a", { background: [{ id: "1", type: "shell", label: "scan" }] })]);
  say("a", "Check the prices", "agent", "giver");
  memory.told("a", said("They are right."));
  assert.match(memory.told("giver", TOOL), /still has "scan" going/);
  set("giver", { hidden: true, status: "closed" });
  const handed = () => memory.ends.handedOut("giver");
  assert.deepEqual([handed().work.map(w => [w.asked, w.state]), handed().reports.length], [[["Check the prices", "more"]], 1]);
  const [work] = handed().work;
  live.sessions = [...live.sessions, session("next", { topic: "shop", createdAt: at(31), continues: "giver", tookOver: [], tookWork: work ? [{ session: work.session, message: work.message }] : [] })];
  assert.deepEqual(handed().work, []);
  set("a", { background: [] });
  memory.told("a", event("UserPromptSubmit", { prompt: "<task-notification>\n<task-id>1</task-id>\n<status>completed</status>\n</task-notification>" }));
  memory.told("a", said("The scan found one more."));
  await wait(GATHER * 3);
  assert.deepEqual(told.map(([to]) => to), ["next"]);
  assert.match(told[0]?.[1] ?? "", /The scan found one more\./);
});
