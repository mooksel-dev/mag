import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { openUnder } from "../shared/tree.ts";
import type { Mag } from "./stand-in/mag.ts";
import { now, settled, until, useStandIn } from "./stand-in/set-up.ts";

// A topic made of a session: which sessions go along, when it is asked to write what the topic is, and Undo.

const { home: HOME } = useStandIn("mag-topic-of-");
const { again, fresh, RUNNING } = await import("./stand-in/mag.ts");
const { createTopicOfSession } = await import("./topic-of-session.ts");
const { createTopic, topicDir, topicPaths } = await import("./workspace.ts");

after(() => {
  for (const mag of RUNNING) mag.quit();
  rmSync(HOME, { recursive: true, force: true });
});

const ASKED = "The person made this topic of this session";
const SETTLED_MS = 700;
const settle = async (mag: Mag, id: string) => {
  await settled(mag, id);
  await new Promise(done => setTimeout(done, SETTLED_MS));
};

/** Refunds with a coordinator and three sessions under it, and what makes topics of sessions there. */
const shop = async () => {
  const mag = await fresh(HOME, undefined, true);
  const refunds = createTopic(mag.root, "", "Refunds");
  const lead = mag.sessions.start(refunds, "Returns by post").id;
  await settle(mag, lead);
  const kids = ["Labels", "Boxes", "Letters"].map(name => mag.sessions.start(refunds, name, { parent: lead }).id);
  for (const id of kids) await settled(mag, id);
  return { mag, lead, kids, ...topicsOf(mag) };
};
const topicsOf = (mag: Mag) => {
  const trash: string[] = [];
  const topics = createTopicOfSession({
    root: mag.root,
    sessions: mag.sessions,
    onMade() {
      return undefined;
    },
    async deleteTopic(topic) {
      renameSync(topicDir(mag.root, topic), join(mag.root, `trash-${trash.length}`));
      trash.push(topic);
      mag.memory.gone(topic);
    },
  });
  return { topics, trash };
};
const topicsNow = (mag: Mag, ids: readonly string[]) => ids.map(id => now(mag, id).topic);
const given = (mag: Mag): string => readFileSync(join(mag.root, "context"), "utf8");
const timesAsked = (mag: Mag): number => given(mag).split(ASKED).length - 1;
const talk = async (mag: Mag, id: string, text: string) => {
  mag.sessions.send(id, text, "owner");
  await until(`an answer to ${text}`, () => now(mag, id).status === "your-turn" && now(mag, id).lastMessage.endsWith(text));
};

test("a topic is made of a coordinator with those of its sessions that were ticked, and what else is there stays", async () => {
  const { mag, lead, kids, topics } = await shop();
  const [labels = "", boxes = "", letters = ""] = kids;
  writeFileSync(topicPaths(mag.root, "refunds").ownDecisions, "# Decisions\n\n- **Refunds go out in cents.** ^cent\n");
  assert.deepEqual(openUnder(now(mag, lead), mag.sessions.list()).map(s => s.id), kids);
  const made = topics.make(lead, "Returns by post", [labels, letters]);
  assert.equal(made, "refunds/returns-by-post");
  assert.deepEqual(topicsNow(mag, [lead, labels, boxes, letters]), [made, made, "refunds", made]);
  assert.equal(existsSync(topicPaths(mag.root, made).ownDecisions), false);
  // Nothing is asked before it starts there.
  assert.equal(timesAsked(mag), 0);

  await talk(mag, labels, "Print them");
  assert.equal(timesAsked(mag), 0);
  writeFileSync(join(mag.root, "script"), JSON.stringify([{ on: "Go on", calls: [["write_context", { description: "Returns that come by post, for the buyers of the shop." }]] }]));
  mag.sessions.send(lead, "Go on", "owner");
  await until("it answered", () => now(mag, lead).status === "your-turn" && now(mag, lead).lastMessage === "Answer to: Go on");
  assert.equal(timesAsked(mag), 1);
  assert.match(given(mag), /Refunds go out in cents/);
  assert.match(readFileSync(topicPaths(mag.root, made).context, "utf8"), /title: Returns by post[\s\S]*for the buyers of the shop\./);
  assert.deepEqual(Object.values(mag.memory.chat(lead)?.notes ?? {}).flatMap(n => n.briefs).map(b => [b.what, b.title, b.state]), [["description", "Returns by post", "there"]]);
  await mag.sessions.startAgain(lead);
  await settle(mag, lead);
  assert.equal(timesAsked(mag), 1);
});

test("a session that took the place of another one takes the sessions it has from that one along", async () => {
  const { mag, lead, kids, topics } = await shop();
  mag.sessions.putAway(lead);
  const next = mag.sources.start({ kind: "coordinator", session: lead }, "Go on with it", {}, { children: kids, work: [] });
  await until("it took over", () => now(mag, next.id).tookOver?.length === kids.length);
  await settle(mag, next.id);
  assert.deepEqual(openUnder(now(mag, next.id), mag.sessions.list()).map(s => s.id), kids);
  assert.deepEqual(openUnder(now(mag, lead), mag.sessions.list()), []);
  const made = topics.make(next.id, "Returns", kids.slice(1));
  assert.deepEqual(topicsNow(mag, [lead, next.id, ...kids]), ["refunds", made, "refunds", made, made]);
  assert.deepEqual(openUnder(now(mag, next.id), mag.sessions.list()).map(s => s.id), kids.slice(1));
});

test("Undo right away: the sessions are back, nothing is asked, and the topic is deleted", async () => {
  const { mag, lead, kids, topics, trash } = await shop();
  const made = topics.make(lead, "Returns", kids);
  assert.equal(await topics.undo(made), true);
  assert.deepEqual(trash, [made]);
  assert.deepEqual(topicsNow(mag, [lead, ...kids]), Array(4).fill("refunds"));
  assert.equal(now(mag, lead).describes, undefined);
  await mag.sessions.startAgain(lead);
  await settle(mag, lead);
  await talk(mag, lead, "Go on");
  assert.equal(timesAsked(mag), 0);
  await assert.rejects(topics.undo(made), /nothing to take back/);
});

test("Undo when something is in the topic: the sessions are back, and it stays", async () => {
  const { mag, lead, kids, topics, trash } = await shop();
  const [labels = ""] = kids;
  const written = topics.make(lead, "Returns", kids);
  writeFileSync(topicPaths(mag.root, written).state, "Half done.\n");
  assert.equal(await topics.undo(written), false);
  assert.deepEqual(topicsNow(mag, [lead, ...kids]), Array(4).fill("refunds"));

  const named = topics.make(lead, "Post", []);
  writeFileSync(topicPaths(mag.root, named).context, "---\ntitle: Post\n---\nWhat comes by post.\n");
  assert.equal(await topics.undo(named), false);

  const lived = topics.make(lead, "Boxes", []);
  mag.sessions.start(lived, "Another one there");
  mag.sessions.move(labels, lived);
  assert.equal(await topics.undo(lived), false);
  // One the person put there themself stays where they put it.
  assert.deepEqual(topicsNow(mag, [lead, labels]), ["refunds", lived]);
  assert.deepEqual(trash, []);
});

test("Undo leaves the topic with whatever was put into it, also hidden; only Finder's own note of a folder counts for nothing", async () => {
  const { mag, lead, topics, trash } = await shop();
  for (const [file, isKept] of [[".notes/returns.md", true], [".claude/settings.json", true], [".DS_Store", false]] as const) {
    const made = topics.make(lead, "Returns", []);
    const path = join(topicDir(mag.root, made), file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "x");
    assert.equal(await topics.undo(made), !isKept, file);
    assert.equal(existsSync(path), isKept, file);
  }
  assert.equal(trash.length, 1);
});

test("a session that was ticked and is not under it any more when the topic is made stays where it is", async () => {
  const { mag, lead, kids, topics } = await shop();
  const [labels = "", boxes = "", letters = ""] = kids;
  createTopic(mag.root, "", "Office");
  mag.sessions.move(labels, "office");
  mag.sessions.putAway(boxes);
  const made = topics.make(lead, "Returns", kids);
  assert.deepEqual(topicsNow(mag, [lead, ...kids]), [made, "office", "refunds", made]);
  await topics.undo(made);
  assert.deepEqual(topicsNow(mag, [lead, labels, letters]), ["refunds", "office", "refunds"]);
});

test("the request waits also while mag is closed, and is dropped when the topic has a description or the session goes elsewhere", async () => {
  const { mag, lead, topics } = await shop();
  topics.make(lead, "Returns", []);
  const next = await again(mag);
  assert.equal(now(next, lead).describes, true);
  await talk(next, lead, "Go on");
  assert.equal(timesAsked(next), 1);
  assert.equal(now(next, lead).describes, undefined);

  const post = topicsOf(next).topics.make(lead, "Post", []);
  writeFileSync(topicPaths(next.root, post).context, "---\ntitle: Post\n---\nWhat comes by post.\n");
  await talk(next, lead, "And now");
  assert.equal(timesAsked(next), 1);
  assert.equal(now(next, lead).describes, undefined);

  topicsOf(next).topics.make(lead, "Boxes", []);
  next.sessions.move(lead, "refunds");
  await talk(next, lead, "Once more");
  assert.equal(timesAsked(next), 1);
});
