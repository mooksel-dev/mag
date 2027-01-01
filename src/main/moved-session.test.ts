import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { restartingWords, stoppedIn } from "../shared/closing.ts";
import { markOf } from "../shared/status.ts";
import type { HookEvent, StoredSession } from "../shared/types.ts";
import { standing } from "./agent-tools.ts";
import type { Mag } from "./stand-in/mag.ts";
import { now, settled, starts, until, useStandIn, wrote } from "./stand-in/set-up.ts";

// A session that moves to another topic: what it reads and what it records change together, when it starts again. The
// sessions run the stand-in in real terminals, with their context and mag's tools.

const { home: HOME } = useStandIn("mag-moved-");
const { fresh, open, RUNNING } = await import("./stand-in/mag.ts");
const { answered, heard, later, refused, TAKEN_MS, waitsFor, WENT_ON, words } = await import("./stand-in/limit.ts");
const { cameTo } = await import("./last-run.ts");
const { createTopic, moveTopic, renameTopic, topicDir, topicPaths, topicsDir, sessionsFile } = await import("./workspace.ts");

after(() => {
  for (const mag of RUNNING) mag.quit();
  rmSync(HOME, { recursive: true, force: true });
});

const SETTLED_MS = 700;
const pause = (ms = SETTLED_MS) => new Promise(done => setTimeout(done, ms));

/** A shop with the topics Refunds and Returns, each with a rule of its own. */
const shop = async (takenMs?: number): Promise<Mag> => {
  const mag = await fresh(HOME, takenMs, true);
  for (const [name, rule] of [["Refunds", "Refunds go out in cents"], ["Returns", "Returns are free for a month"]] as const) {
    const topic = createTopic(mag.root, "", name);
    writeFileSync(topicPaths(mag.root, topic).ownDecisions, `# Decisions\n\n- 2030-01-01 **${rule}.** ^${topic.slice(0, 4)}\n`);
  }
  return mag;
};
/** What the stand-in does on a message with these words. */
const script = (mag: Mag, ...does: readonly { readonly on: string; readonly calls?: readonly (readonly [string, object])[]; readonly first?: string; readonly say?: string; readonly wait?: number; readonly leaves?: object }[]) =>
  writeFileSync(join(mag.root, "script"), JSON.stringify(does));
const decides = (decision: string, quote: string) => ["record_decision", { decision, reason: "", quote, place: "mag", replaces: [], amends: [], last: true }] as const;
const answers = (mag: Mag): readonly { readonly name: string; readonly result: string }[] =>
  existsSync(join(mag.root, "tools")) ? readFileSync(join(mag.root, "tools"), "utf8").trim().split("\n").map(l => JSON.parse(l)) : [];
/** All that was given at the starts so far, one after the other. */
const given = (mag: Mag): string => readFileSync(join(mag.root, "context"), "utf8");
const listOf = (mag: Mag, topic: string): string => readFileSync(topicPaths(mag.root, topic).ownDecisions, "utf8");
const said = async (mag: Mag, id: string, text: string) => {
  await until(`an answer to ${text}`, () => now(mag, id).status === "your-turn" && now(mag, id).lastMessage === `Answer to: ${text}`);
  await wrote(mag, id, `Answer to: ${text}`);
};
const begin = async (mag: Mag, text = "Look at the refunds"): Promise<string> => {
  const { id } = mag.sessions.start("refunds", text);
  await said(mag, id, text);
  await pause();
  return id;
};
/** The answer to a whole file without a topic, from a session that stands in one and goes by another. */
const between = (stands: string, by: string): string =>
  `Nothing was written. This session stands in "${stands}" now. Until it starts again it still reads and records by "${by}". Send this again with \`topic\`, the one of them it is about.`;
const event = (name: string, more: Partial<HookEvent> = {}): HookEvent => ({ hook_event_name: name, session_id: "x", ...more });
/** Its line in the part of the context that lists what is to be sorted. */
const UNSORTED = /- m\w+@\S+ [^:]*: \\"Look at the refunds\\"/;
const RECORD = { decision: "x", reason: "", quote: "yes", kind: "force" as const, replaces: [] };

test("an idle session that was moved starts again with the next message, and reads and records in the new topic from then on", async () => {
  const mag = await shop();
  const id = await begin(mag);
  assert.match(given(mag), /Refunds go out in cents/);
  mag.sessions.move(id, "returns");
  assert.equal(mag.memory.goesBy(id), "refunds");
  assert.equal(now(mag, id).status, "your-turn");
  assert.equal(starts(mag).length, 1);
  assert.ok(mag.sessions.isIdle(id));

  script(mag, { on: "Keep the box", calls: [decides("The box is kept", "Keep the box")] });
  const before = given(mag).length;
  mag.sessions.send(id, "Keep the box", "owner");
  mag.sessions.send(id, "And the bill", "owner");
  await said(mag, id, "And the bill");
  assert.deepEqual(starts(mag).slice(1).map(s => [s.args[0], s.prompt]), [["--resume", "Keep the box"]]);
  assert.match(given(mag).slice(before), /Returns are free for a month/);
  assert.doesNotMatch(given(mag).slice(before), /Refunds go out in cents/);
  assert.match(listOf(mag, "returns"), /The box is kept/);
  assert.doesNotMatch(listOf(mag, "refunds"), /The box is kept/);
  assert.equal(mag.memory.goesBy(id), "returns");
});

test("a move does not stop a session at work: it records where it started until its turn is over", async () => {
  const mag = await shop();
  const id = await begin(mag);
  script(mag, { on: "Round it", wait: 600, calls: [decides("Sums are rounded", "Round it")] }, { on: "Ask why", calls: [decides("The buyer says why", "Ask why")] });
  mag.sessions.send(id, "Round it", "owner");
  await until("it works", () => now(mag, id).status === "working");
  mag.sessions.move(id, "returns");
  assert.equal(mag.sessions.isIdle(id), false);
  await said(mag, id, "Round it");
  assert.equal(starts(mag).length, 1);
  assert.match(listOf(mag, "refunds"), /Sums are rounded/);
  await pause();
  mag.sessions.send(id, "Ask why", "owner");
  await said(mag, id, "Ask why");
  assert.equal(starts(mag).length, 2);
  assert.match(listOf(mag, "returns"), /The buyer says why/);
});

test("with a server running a message goes to the process there is, and the button starts another one with the same conversation", async () => {
  const mag = await shop();
  script(mag, { on: "the till", leaves: { background_tasks: [{ id: "b1", type: "shell", command: "pnpm dev" }] } });
  const id = await begin(mag, "Run the till");
  mag.sessions.move(id, "returns");
  assert.equal(mag.sessions.isIdle(id), false);
  mag.sessions.send(id, "Is the till up?", "owner");
  await said(mag, id, "Is the till up?");
  assert.equal(starts(mag).length, 1);
  assert.equal(mag.memory.goesBy(id), "refunds");

  const { resumeId } = mag.sessions.where(id);
  const again = mag.sessions.startAgain(id);
  assert.equal(now(mag, id).status, "starting");
  // Sent while the old process ends, it goes in behind.
  mag.sessions.send(id, "Go on", "owner");
  await again;
  await said(mag, id, "Go on");
  assert.deepEqual(starts(mag)[1]?.args.slice(0, 2), ["--resume", resumeId]);
  assert.equal(starts(mag).length, 2);
  assert.equal(mag.memory.goesBy(id), "returns");
  assert.deepEqual(now(mag, id).background, []);
  assert.equal(now(mag, id).ended, undefined);
});

test("a session that is closed while it starts again stays closed, and what was sent to it is not lost", async () => {
  const mag = await shop();
  const id = await begin(mag);
  mag.sessions.move(id, "returns");
  mag.sessions.send(id, "Keep the box", "owner");
  mag.sessions.putAway(id);
  await pause();
  assert.equal(now(mag, id).status, "closed");
  assert.equal(starts(mag).length, 1);
  assert.deepEqual(mag.memory.unsent(id).map(m => [m.text, m.put?.k]), [["Keep the box", "held"]]);
});

test("a command of Claude Code's own, and work another session ended, do as with any other session", async () => {
  const mag = await shop();
  const id = await begin(mag);
  mag.sessions.move(id, "returns");
  mag.sessions.send(id, "/effort high", "owner");
  await pause();
  assert.equal(starts(mag).length, 1);
  // Work it gave out ends: mag's word on it starts it again, and is told once.
  const child = mag.sessions.start("", "Count the boxes", { parent: id }, { by: id });
  await until("it is told", () => starts(mag).length === 3 && now(mag, id).status === "your-turn" && now(mag, id).lastMessage.startsWith("Answer to: mag:"));
  await pause();
  assert.equal(child.topic, "returns");
  assert.equal(mag.said.filter(([to, text]) => to === id && text.includes("came to an end")).length, 1);
  assert.equal(mag.memory.goesBy(id), "returns");
});

test("in plan mode it keeps the mode, and nothing is asked of it that would write", async () => {
  const mag = await shop();
  writeFileSync(join(mag.root, "footer"), "plan mode on");
  const id = await begin(mag);
  await until("it plans", () => now(mag, id).info?.mode === "plan");
  mag.sessions.move(id, "returns");
  const before = given(mag).length;
  mag.sessions.send(id, "Plan the boxes", "owner");
  await said(mag, id, "Plan the boxes");
  // Resumed, Claude Code keeps the mode by itself: mag names none.
  assert.equal(starts(mag)[1]?.args.includes("--permission-mode"), false);
  assert.match(given(mag).slice(before), /Returns are free for a month/);
  assert.doesNotMatch(given(mag).slice(before), /not sorted yet\\n/);
});

test("a compaction in the middle of a turn brings the new topic, and until it is over the old one holds", async () => {
  const mag = await shop();
  const id = await begin(mag);
  mag.sessions.move(id, "returns");
  mag.memory.told(id, event("PreCompact", { trigger: "auto" }));
  assert.equal(mag.memory.goesBy(id), "refunds");
  const part = mag.memory.context(id, "decisions", () => "", mag.sessions.where(id).resumeId, true);
  assert.match(part, /Returns are free for a month/);
  assert.equal(mag.memory.goesBy(id), "returns");
  // Its next message has nothing to bring together.
  mag.sessions.send(id, "Go on", "owner");
  await said(mag, id, "Go on");
  assert.equal(starts(mag).length, 1);
});

test("a moved session hears the news of the topic it goes by, and is reminded of its own messages all the same", async () => {
  const mag = await shop();
  const id = await begin(mag);
  mag.sessions.move(id, "returns");
  mag.memory.tellTopic("returns", "Something about Returns.");
  mag.memory.tellTopic("refunds", "Something about Refunds.");
  for (const [topic, rule] of [["refunds", "Only by card"], ["returns", "Only by post"]] as const) {
    writeFileSync(topicPaths(mag.root, topic).ownDecisions, `${listOf(mag, topic)}- **${rule}.**\n`);
  }
  const told = mag.memory.told(id, event("UserPromptSubmit", { prompt: "go on" }));
  assert.match(told, /Something about Refunds/);
  assert.match(told, /Only by card/);
  assert.match(told, /"Look at the refunds"/);
  assert.doesNotMatch(told, /Returns|Only by post|taken back/);
});

test("the topic a moved session goes by is moved, renamed and deleted meanwhile: it follows, and then records nothing without a name", async () => {
  const mag = await shop();
  const { root, memory, sessions } = mag;
  const leaves = { background_tasks: [{ id: "b1", type: "shell", command: "pnpm dev" }] };
  script(mag, { on: "Look at", leaves });
  const id = await begin(mag);
  createTopic(root, "", "Money");
  sessions.move(id, "returns");
  const to = moveTopic(root, "refunds", { at: "in", by: "money" });
  sessions.moveTopic("refunds", to);
  memory.moved("refunds", to);
  renameTopic(root, to, "Paybacks");
  assert.equal(memory.goesBy(id), "money/refunds");
  assert.equal(now(mag, id).topic, "returns");
  script(
    mag,
    { on: "Round it", calls: [decides("Sums are rounded", "Round it")], leaves },
    {
      on: "By post",
      calls: [
        decides("Only by post", "By post"),
        ["write_state", { state: "Half done." }],
        ["write_context", { description: "Refunds." }],
        ["ask_which_holds", { entry: "retu", found: "x", source: "y", why: "z", proposal: "w" }],
        ["write_state", { state: "Half done.", topic: "returns" }],
        ["list_topics", {}],
      ],
    },
  );
  sessions.send(id, "Round it", "owner");
  await said(mag, id, "Round it");
  assert.match(listOf(mag, to), /Sums are rounded/);

  rmSync(topicDir(root, to), { recursive: true });
  memory.gone("money");
  assert.equal(memory.goesBy(id), null);
  assert.equal(memory.told(id, event("PostToolUse", { tool_name: "Bash" })), "");
  sessions.send(id, "By post", "owner");
  await said(mag, id, "By post");
  const results = answers(mag).slice(1).map(a => a.result);
  assert.match(results[0] ?? "", /^Nothing was written: the topic this session goes by is not there any more, .* So name the one this belongs to in `topic`, by its path from list_topics$/);
  assert.equal(results[1], results[0]);
  assert.equal(results[2], results[0]);
  assert.match(results[3] ?? "", /So put the two before the person in your answer$/);
  assert.match(results[4] ?? "", /^Written: /);
  assert.doesNotMatch(results[5] ?? "", /this topic/);
  assert.equal(existsSync(join(topicsDir(root), "money", "refunds")), false);

  await sessions.startAgain(id);
  await settled(mag, id);
  assert.equal(memory.goesBy(id), "returns");
});

test("what a moved session left unsorted is offered where it goes by, and where it stands once its process is gone", async () => {
  const mag = await shop();
  const id = await begin(mag);
  mag.sessions.move(id, "returns");
  const openFor = async (topic: string): Promise<string> => {
    const before = given(mag).length;
    const other = mag.sessions.start(topic, "Hello");
    await said(mag, other.id, "Hello");
    mag.sessions.putAway(other.id);
    return given(mag).slice(before);
  };
  assert.match(await openFor("refunds"), UNSORTED);
  assert.doesNotMatch(await openFor("returns"), UNSORTED);
  mag.sessions.rest(id);
  assert.match(await openFor("returns"), UNSORTED);
  assert.throws(() => mag.memory.decisions.record(id, { ...RECORD, topic: "returns" }), /Not recorded/);
});

test("a session that goes on from one that was moved starts in the topic that one stands in, also when that one never went by it", async () => {
  const mag = await shop();
  const id = await begin(mag);
  mag.sessions.move(id, "returns");
  assert.equal(mag.memory.goesBy(id), "refunds");
  mag.sessions.putAway(id);
  const from = { kind: "coordinator", session: id } as const;
  assert.equal(mag.sources.read(from)?.topic, "returns");
  const before = given(mag).length;
  const next = mag.sources.start(from, "Go on");
  await said(mag, next.id, "Go on");
  assert.deepEqual([next.topic, mag.memory.goesBy(next.id)], ["returns", "returns"]);
  assert.match(given(mag).slice(before), /Returns are free for a month/);
  assert.doesNotMatch(given(mag).slice(before), /Refunds go out in cents/);
});

test("the report for a session that was moved and closed waits on the page of the topic it stands in", async () => {
  const mag = await shop();
  const id = await begin(mag);
  const other = mag.sessions.start("refunds", "Hello");
  await said(mag, other.id, "Hello");
  mag.sessions.move(id, "returns");
  mag.sessions.putAway(id);
  mag.sessions.send(other.id, "Count the boxes", "agent", id);
  const waiting = (topic: string) => (mag.memory.page(topic)?.reports ?? []).map(r => [r.to, r.asked]);
  await until("the report waits", () => waiting("returns").length > 0);
  assert.deepEqual([waiting("returns"), waiting("refunds")], [[[id, "Count the boxes"]], []]);
});

test("a moved session that waits for the usage limit goes on after it, by the new topic when the person had it start again meanwhile", async () => {
  const mag = await shop(TAKEN_MS);
  mag.begin();
  const id = await refused(mag);
  const wait = waitsFor(mag, id);
  mag.sessions.move(id, "returns");
  heard(mag, id, { background_tasks: [{ id: "b1", type: "shell", command: "pnpm dev" }] });
  assert.equal(mag.sessions.isIdle(id), false);
  await mag.sessions.startAgain(id);
  await settled(mag, id);
  assert.deepEqual([mag.memory.goesBy(id), waitsFor(mag, id)], ["returns", wait]);
  assert.equal(starts(mag).length, 2);
  later(mag);
  await answered(mag, id);
  assert.equal(starts(mag).length, 2);
  assert.deepEqual(words(mag, id), ["Count the till", WENT_ON]);
});

test("a topic whose folder was taken away past mag is not made again by a session that goes by it", async () => {
  const mag = await shop();
  const id = await begin(mag);
  const stays = await begin(mag, "Look again");
  mag.sessions.move(id, "returns");
  rmSync(topicDir(mag.root, "refunds"), { recursive: true });
  assert.equal(mag.memory.goesBy(id), null);
  const leaves = { background_tasks: [{ id: "b1", type: "shell", command: "pnpm dev" }] };
  script(mag, { on: "By post", calls: [["write_state", { state: "Half done." }], ["write_context", { description: "Refunds." }]], leaves });
  // One that was not moved has no other topic either.
  mag.sessions.send(stays, "By post", "owner");
  await said(mag, stays, "By post");
  assert.equal(answers(mag).length, 2);
  for (const { result } of answers(mag)) assert.match(result, /^Nothing was written: the topic this session goes by is not there any more/);
  assert.equal(existsSync(topicDir(mag.root, "refunds")), false);
  await mag.sessions.startAgain(id);
  await settled(mag, id);
  assert.equal(mag.memory.goesBy(id), "returns");
});

test("a session told to make a topic and move there writes the description of the new one, and the old one keeps its own", async () => {
  const mag = await shop();
  const { context } = topicPaths(mag.root, "refunds");
  writeFileSync(context, "---\ntitle: Refunds\n---\nMoney back to the buyers.\n");
  const id = await begin(mag);
  script(mag, {
    on: "Make a topic",
    calls: [
      ["create_topic", { title: "By post", parent: "refunds" }],
      ["update_session", { session: id, topic: "refunds/by-post" }],
      ["write_context", { description: "What buyers send back by post." }],
      ["write_context", { description: "What buyers send back by post.", topic: "refunds/by-post" }],
      ["update_session", { session: id, topic: "refunds" }],
    ],
  });
  mag.sessions.send(id, "Make a topic", "owner");
  await said(mag, id, "Make a topic");
  assert.deepEqual(answers(mag).map(a => a.result.split("\n")[0]?.replace(mag.root, "")).slice(0, 2), [
    "Created \"refunds/by-post\". Say what it is about with write_context and `topic: \"refunds/by-post\"`.",
    "This session stands in \"refunds/by-post\" now. Until it starts again it still reads and records by \"refunds\": what belongs to \"refunds/by-post\" is written with `topic: \"refunds/by-post\"`.",
  ]);
  assert.equal(answers(mag)[2]?.result, between("refunds/by-post", "refunds"));
  assert.match(answers(mag)[3]?.result ?? "", /^Written: /);
  // Back where it goes by, there is nothing to say of that.
  assert.equal(answers(mag)[4]?.result, "Done.");
  assert.match(readFileSync(topicPaths(mag.root, "refunds/by-post").context, "utf8"), /What buyers send back by post\./);
  assert.match(readFileSync(context, "utf8"), /Money back to the buyers\./);
});

test("a session the person moved writes over no whole file until it says which topic it means, and one that was not moved needs to say nothing", async () => {
  const mag = await shop();
  const files = () => ["refunds", "returns"].flatMap(t => [topicPaths(mag.root, t).state, topicPaths(mag.root, t).context]).map(f => (existsSync(f) ? readFileSync(f, "utf8") : ""));
  // With a server running, a move does not start it again.
  const leaves = { background_tasks: [{ id: "b1", type: "shell", command: "pnpm dev" }] };
  script(mag, { on: "Look at", leaves });
  const id = await begin(mag);
  const stays = await begin(mag, "Look again");
  script(
    mag,
    { on: "Round it", leaves, calls: [["write_state", { state: "Half done." }], ["write_context", { description: "Sums." }], decides("Sums are rounded", "Round it")] },
    { on: "By name", leaves, calls: [["write_state", { state: "Old one.", topic: "refunds" }], ["write_state", { state: "New one.", topic: "returns" }]] },
    { on: "Not moved", calls: [["write_state", { state: "Half done." }], ["write_context", { description: "Sums." }]] },
  );
  const before = files();
  mag.sessions.move(id, "returns");
  mag.sessions.send(id, "Round it", "owner");
  await said(mag, id, "Round it");
  assert.deepEqual(answers(mag).slice(0, 2).map(a => a.result), [between("returns", "refunds"), between("returns", "refunds")]);
  assert.deepEqual(files(), before);
  // What only adds goes where it always went.
  assert.match(listOf(mag, "refunds"), /Sums are rounded/);

  mag.sessions.send(id, "By name", "owner");
  await said(mag, id, "By name");
  assert.deepEqual([files()[0]?.trim(), files()[2]?.trim()], ["Old one.", "New one."]);

  const done = answers(mag).length;
  mag.sessions.send(stays, "Not moved", "owner");
  await said(mag, stays, "Not moved");
  // It is shown first what the other one wrote meanwhile, and is not asked for a topic.
  for (const { result } of answers(mag).slice(done)) assert.doesNotMatch(result, /stands in/);
  assert.match(files()[1] ?? "", /Sums\./);
});

test("while a session starts again nothing else starts it: one process has the conversation, as wide as its terminal was", async () => {
  const mag = await shop();
  const id = await begin(mag);
  mag.sessions.resize(id, 91, 40);
  mag.sessions.move(id, "returns");
  const again = mag.sessions.startAgain(id);
  assert.match(await mag.sessions.goBack(id, "any", false), /just starting again/);
  mag.sessions.open(id);
  mag.goOn.haveItGoOn(id);
  mag.sessions.send(id, "Go on", "owner");
  await again;
  await said(mag, id, "Go on");
  assert.deepEqual(starts(mag).map(s => [s.args[0], s.columns]).slice(1), [["--resume", 91]]);
});

test("a timer that repeats is kept when a session starts again, and nobody is told that it stops", async () => {
  const mag = await shop();
  const id = await begin(mag);
  const timer = { id: "c1", schedule: "*/5 * * * *", recurring: true, prompt: "Look at the till" };
  heard(mag, id, { hook_event_name: "Stop", session_crons: [timer], background_tasks: [{ id: "b1", type: "shell", command: "pnpm dev" }] } as Partial<HookEvent>);
  assert.equal(now(mag, id).background?.length, 2);
  mag.sessions.move(id, "returns");
  assert.deepEqual(restartingWords(now(mag, id)), ["Stops: the command “pnpm dev”."]);
  const kept = now(mag, id).background?.filter(t => t.repeats);
  await mag.sessions.startAgain(id);
  await settled(mag, id);
  assert.deepEqual([kept?.length, now(mag, id).background], [1, kept]);
  assert.deepEqual(restartingWords(now(mag, id)), []);
});

test("a run that was closed, or started again, in the middle of its turn came to no answer, also once it goes on", async () => {
  const mag = await shop();
  for (const stop of ["closed", "started again"]) {
    script(mag, { on: "LONG look", first: "Let me look at the list." });
    const { id } = mag.sessions.start("refunds", "LONG look", {}, { schedule: "refunds/schedules/look.md" });
    const items = () => mag.memory.chat(id)?.items ?? [];
    await until("it said something", () => items().at(-1)?.kind === "assistant");
    if (stop === "closed") mag.sessions.putAway(id);
    else await mag.sessions.startAgain(id);
    assert.deepEqual(cameTo(now(mag, id), items()), { kind: stop === "closed" ? "broke-off" : "going" }, stop);
    await settled(mag, id, stop === "closed" ? "closed" : undefined);
    assert.deepEqual(cameTo(now(mag, id), items()), { kind: "broke-off" }, stop);
    mag.sessions.send(id, "Well?", "owner");
    await said(mag, id, "Well?");
    assert.deepEqual(cameTo(now(mag, id), items()), { kind: "broke-off" }, stop);
  }
});

/** What the end of its chat says stopped: whether a turn of it did, and what it had running. */
const stoppedOf = (mag: Mag, id: string) => {
  const stopped = stoppedIn(now(mag, id));
  return stopped && [stopped.how, stopped.status, stopped.background.map(t => t.label)];
};
const SERVER = { id: "b1", type: "shell", command: "pnpm dev" };

test("a session that started again in the middle of its turn has stopped, and says so until the next turn, also after mag was closed and its terminal opened", async () => {
  const mag = await shop();
  const id = await begin(mag);
  mag.sessions.send(id, "LONG look", "owner");
  await until("it works", () => now(mag, id).status === "working");
  mag.sessions.move(id, "returns");
  await mag.sessions.startAgain(id);
  await settled(mag, id);
  assert.deepEqual(stoppedOf(mag, id), ["started-again", "working", []]);
  assert.equal(now(mag, id).ended, undefined);
  assert.deepEqual([markOf(now(mag, id)), standing(now(mag, id), [])], ["failed", "stopped: It was cut off when it started again"]);
  mag.sessions.rest(id);
  mag.sessions.open(id);
  await settled(mag, id);
  assert.deepEqual(stoppedOf(mag, id), ["started-again", "working", []]);
  // A /compact is no turn.
  heard(mag, id, { hook_event_name: "PreCompact", trigger: "manual" });
  heard(mag, id, { hook_event_name: "PostCompact", trigger: "manual" });
  assert.deepEqual(stoppedOf(mag, id), ["started-again", "working", []]);
  assert.equal(markOf(now(mag, id)), "failed");
  // Whoever begins it: this is typed in the terminal.
  heard(mag, id, { hook_event_name: "UserPromptSubmit", prompt: "Go on" });
  assert.equal(stoppedOf(mag, id), null);
  heard(mag, id, { hook_event_name: "Stop", last_assistant_message: "Done" });
  assert.deepEqual([markOf(now(mag, id)), standing(now(mag, id), [])], ["unread", "its turn ended"]);
});

test("started again with a command left running it names that, not the timer that repeats; with nothing going it names nothing", async () => {
  const mag = await shop();
  const id = await begin(mag);
  const timer = { id: "c1", schedule: "*/5 * * * *", recurring: true, prompt: "Look at the till" };
  heard(mag, id, { hook_event_name: "Stop", session_crons: [timer] } as Partial<HookEvent>);
  mag.sessions.move(id, "returns");
  await mag.sessions.startAgain(id);
  await settled(mag, id);
  assert.equal(now(mag, id).stopped, undefined);
  heard(mag, id, { hook_event_name: "Stop", session_crons: [timer], background_tasks: [SERVER] } as Partial<HookEvent>);
  mag.sessions.move(id, "refunds");
  await mag.sessions.startAgain(id);
  await settled(mag, id);
  assert.deepEqual(stoppedOf(mag, id), ["started-again", "your-turn", ["pnpm dev"]]);
  assert.notEqual(markOf(now(mag, id)), "failed");
  // Sent while its process still starts, a message ends it as well.
  mag.sessions.rest(id);
  mag.sessions.open(id);
  mag.sessions.send(id, "Go on", "owner");
  assert.equal(stoppedOf(mag, id), null);
  await said(mag, id, "Go on");
  assert.equal(stoppedOf(mag, id), null);
});

test("a message that went along with the start leaves nothing to say of what stopped, and a command of Claude Code's own does not", async () => {
  const mag = await shop();
  for (const [text, left] of [["Go on", null], ["/effort high", ["started-again", "working", []]]] as const) {
    const id = await begin(mag, `Look at ${text.slice(1, 4)}`);
    mag.sessions.send(id, "LONG look", "owner");
    await until("it works", () => now(mag, id).status === "working");
    mag.sessions.move(id, "returns");
    const again = mag.sessions.startAgain(id);
    mag.sessions.send(id, text, "owner");
    await again;
    if (left) await settled(mag, id);
    else await said(mag, id, text);
    assert.deepEqual(stoppedOf(mag, id), left, text);
  }
});

test("mag closed right after a session started again in the middle of its turn still has it go on by itself", async () => {
  const mag = await shop();
  const id = await begin(mag);
  mag.sessions.send(id, "LONG look", "owner");
  await until("it works", () => now(mag, id).status === "working");
  mag.sessions.move(id, "returns");
  await mag.sessions.startAgain(id);
  assert.equal(now(mag, id).status, "starting");
  mag.quit();
  const row = JSON.parse(readFileSync(sessionsFile(mag.root), "utf8")).find((r: StoredSession) => r.id === id);
  assert.deepEqual([row.ended?.why, row.ended?.was?.status, row.stopped?.how], ["mag", "working", "started-again"]);
  const later = await open(mag.root, true, undefined, undefined, true);
  later.begin();
  await until("it goes on", () => words(later, id).some(w => w.startsWith("(")) && now(later, id).status === "your-turn");
  assert.equal(stoppedOf(later, id), null);
});
