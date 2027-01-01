import assert from "node:assert/strict";
import fs, { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import type { ChatItem } from "../shared/transcript.ts";
import type { HookEvent, Session, StoredSession } from "../shared/types.ts";
import { agentTools, type AgentToolsDeps } from "./agent-tools.ts";
import { createFind } from "./find.ts";
import { createMemory } from "./memory.ts";
import { createRemovals } from "./removals.ts";
import { createSessions } from "./sessions.ts";
import { createTranscripts, isConversationId, projectFolder } from "./transcript.ts";
import { talkId } from "./stand-in/talk-id.ts";
import { ensureWorkspace, journalDir, sessionsFile } from "./workspace.ts";

// What is left of a conversation once the harness has deleted its transcript, through all that reads it: the chat,
// read_session and the search. Real files, and the hub put together as the app does it, without a window or a process.

const at = (second: number): string => new Date(Date.UTC(2030, 0, 1, 10, 0, second)).toISOString();
const line = (value: object): string => `${JSON.stringify(value)}\n`;
const user = (uuid: string, parentUuid: string | null, text: string, second: number) => line({ type: "user", uuid, parentUuid, timestamp: at(second), message: { role: "user", content: text } });
const answer = (uuid: string, parentUuid: string, text: string, second: number) =>
  line({ type: "assistant", uuid, parentUuid, timestamp: at(second), message: { id: uuid, role: "assistant", model: "m", content: [{ type: "text", text }] } });
const step = (uuid: string, parentUuid: string, second: number) => [
  line({ type: "assistant", uuid, parentUuid, timestamp: at(second), message: { id: uuid, content: [{ type: "tool_use", id: `t-${uuid}`, name: "Bash", input: { command: "echo till-code-4711", description: "Open the till" } }] } }),
  line({ type: "user", uuid: `r-${uuid}`, parentUuid: uuid, timestamp: at(second), message: { content: [{ type: "tool_result", tool_use_id: `t-${uuid}`, content: "till-code-4711" }] } }),
].join("");
const summary = (uuid: string, second: number) => line({ type: "user", uuid, isCompactSummary: true, timestamp: at(second), message: { content: "Porcelain was counted. The person wants it blue." } });

const FROM_COPY = "From mag's copy: steps without what they did, no drawings";
const TALK = user("u1", null, "Order the porcelain", 1) + step("s1", "u1", 2) + answer("a1", "s1", "Porcelain is ordered", 3);

/** What the harness names conversations by. */
const [NOW, BEFORE, SHARED] = [talkId("now"), talkId("before"), talkId("shared")] as const;

type Row = Partial<StoredSession> & { readonly id: string };

/** The conversation a test calls so, as the harness names it. */
const named = (conversation: string): string => (isConversationId(conversation) ? conversation : talkId(conversation));

const shop = (rows: readonly Row[]) => {
  const root = mkdtempSync(join(tmpdir(), "mag-kept-"));
  process.env.CLAUDE_CONFIG_DIR = join(root, "claude");
  ensureWorkspace(root);
  writeFileSync(sessionsFile(root), JSON.stringify(rows.map(r => ({ topic: "", name: `Session ${r.id}`, createdAt: at(0), lastActiveAt: at(1), status: "closed", lastMessage: "", cwd: root, ...r, resumeId: named(r.resumeId ?? r.id), ...(r.earlier && { earlier: r.earlier.map(named) }) }))));
  const transcript = (conversation: string) => join(root, "claude", "projects", projectFolder(root), `${named(conversation)}.jsonl`);
  mkdirSync(dirname(transcript("x")), { recursive: true });
  const trash: string[] = [];
  const discard = (file: string) => {
    trash.push(file);
    rmSync(file, { recursive: true });
  };
  const clock = { ms: Date.parse(at(30)) };
  /** The file that cannot be put in the Trash; and what is written into the errors log. */
  const broken = { at: "" };
  const errors: string[] = [];

  const open = () => {
    const sessions = createSessions({
      root,
      settings: "{}",
      tools: "{}",
      cwdOf() {
        return root;
      },
      harnessTitle() {
        return "";
      },
      onData() {
        return undefined;
      },
      onChange() {
        return undefined;
      },
      onRemove(id, status) {
        memory.removed(id, status);
      },
      onDeleted(id) {
        memory.deleted(id);
        find.forget(id);
      },
    });
    const memory = createMemory({
      root,
      sessions,
      readChat: createTranscripts().read,
      standing(s) {
        return s.status;
      },
      now() {
        return new Date(clock.ms);
      },
      failed(error) {
        errors.push(error instanceof Error ? error.message : String(error));
      },
    });
    const find = createFind({
      root,
      sessions: sessions.shown,
      conversations(id) {
        const { earlier, resumeId, cwd } = sessions.where(id);
        return { ids: [...earlier, resumeId], cwd };
      },
      copyOf: memory.copies.read,
      decisionsOf: memory.decisions.own,
    });
    const chat = (id: string): readonly ChatItem[] => memory.chat(id)?.items ?? [];
    const removals = createRemovals({
      root,
      sessions,
      memory,
      async discard(path) {
        if (path === broken.at) throw new Error("No Trash here");
        discard(path);
      },
      failed(error) {
        errors.push(error instanceof Error ? error.message : String(error));
      },
    });
    const deps = {
      root,
      sessions,
      memory,
      deleteSession: removals.remove,
      asks() {
        return [];
      },
      chatOf: memory.chat,
    } as unknown as AgentToolsDeps;
    return {
      sessions,
      memory,
      find,
      chat,
      words(id: string) {
        return chat(id).map(i => (i.kind === "tool" ? `${i.name}: ${i.summary}` : i.kind === "left" ? "left" : i.text));
      },
      async search(query: string) {
        return (await find.said(query)).map(f => (f.kind === "said" ? `${f.session} ${f.item}` : ""));
      },
      async readSession(id: string, words?: string) {
        return agentTools(deps, { id: "me", name: "me", topic: "" } as Session).call("read_session", { session: id, ...(words && { find: words }) });
      },
      event(id: string, name: string, conversation = id, more: Partial<HookEvent> = {}) {
        memory.told(id, { hook_event_name: name, session_id: named(conversation), ...more });
      },
      removals,
      async deleteByAgent(id: string, quote: string) {
        memory.journal.said("me", { topic: "", by: "owner", text: quote });
        return agentTools(deps, { id: "me", name: "me", topic: "" } as Session).call("delete_session", { session: id, quote });
      },
    };
  };
  const copyFile = (session: string, conversation = session) => join(journalDir(root), "copies", session, `${named(conversation)}.json`);
  const copied = (session: string, conversation = session): string => (existsSync(copyFile(session, conversation)) ? readFileSync(copyFile(session, conversation), "utf8") : "");
  return { root, open, transcript, copied, copyFile, trash, clock, broken, errors };
};

test("a conversation whose transcript is gone is read in the chat and by read_session, and is found by its words", async () => {
  const { open, transcript, copied } = shop([{ id: "one" }]);
  writeFileSync(transcript("one"), TALK + summary("c1", 4) + user("u2", "a1", "Make it blue", 5));
  await open().memory.copyAll();
  assert.ok(!copied("one").includes("till-code"));
  rmSync(transcript("one"));

  const later = open();
  assert.deepEqual(later.words("one"), [FROM_COPY, "Order the porcelain", "Bash: Open the till", "Porcelain is ordered", "Compacted", "Make it blue"]);
  assert.deepEqual(await later.search("porcelain"), ["one a1:0", "one u1"]);
  const read = await later.readSession("one");
  assert.match(read, /\(From mag's copy: steps without what they did, no drawings\)\nPerson: Order the porcelain\n {2}· Bash: Open the till\nAgent: Porcelain is ordered/);
  assert.match(await later.readSession("one", "blue"), /The person[^\n]*\n?Make it blue/);
  // The summary is there to read, and nobody said it.
  const compacted = later.chat("one").find(i => i.kind === "note" && i.cut);
  assert.equal(compacted?.kind === "note" && compacted.compactionSummary, "Porcelain was counted. The person wants it blue.");
  assert.deepEqual(await later.search("counted"), []);
  assert.deepEqual(later.memory.journal.of("one").messages.map(m => m.text), []);
  later.memory.refresh("one");
  assert.deepEqual(later.memory.journal.of("one").messages.map(m => [m.text, m.by]), [["Order the porcelain", "owner"], ["Make it blue", "owner"]]);
});

test("copied twice, cut in the middle of a line, or with another transcript in its place, a conversation has nothing twice and loses nothing", async () => {
  const { open, transcript, copied } = shop([{ id: "one" }]);
  const next = user("u2", "a1", "Make it blue", 5);
  writeFileSync(transcript("one"), TALK + next.slice(0, 40));
  const mag = open();
  mag.event("one", "Stop");
  const first = copied("one");
  assert.ok(first && !first.includes("blue"));
  mag.event("one", "Stop");
  await open().memory.copyAll();
  assert.equal(copied("one"), first);
  appendFileSync(transcript("one"), next.slice(40));
  mag.event("one", "Stop");
  const whole = ["Order the porcelain", "Bash: Open the till", "Porcelain is ordered", "Make it blue"];
  assert.deepEqual(mag.words("one"), whole);
  const second = copied("one");
  // Half of it, as after a crash.
  writeFileSync(transcript("one"), TALK.slice(0, TALK.length / 2));
  await open().memory.copyAll();
  assert.equal(copied("one"), second);
  assert.deepEqual(open().words("one"), whole);
  writeFileSync(`${transcript("one")}.new`, user("x1", null, "Count the glue", 9));
  renameSync(`${transcript("one")}.new`, transcript("one"));
  for (const _ of [1, 2]) {
    await open().memory.copyAll();
    assert.deepEqual(open().words("one"), [...whole, "Count the glue"]);
  }
  // The harness can go back only in what it has.
  assert.deepEqual(["x1", "u2"].map(id => open().memory.promptsFrom("one", id)), [["Count the glue"], []]);
});

test("a message the conversation went back from does not come back from the copy, in no place", async () => {
  const { open, transcript } = shop([{ id: "one" }]);
  const turn = line({ type: "system", subtype: "turn_duration", uuid: "t1", parentUuid: "a1", timestamp: at(4) });
  const wentBack = line({ type: "last-prompt", leafUuid: "0", explicit: true });
  const before = TALK + turn + user("u2", "t1", "Order lemons", 5);
  const mag = open();
  const seen = async (words: readonly string[], lemons: string) => {
    for (const now of [mag, open()]) {
      assert.deepEqual(now.words("one").slice(-words.length), words);
      assert.deepEqual([await now.search("lemons"), /lemons/.test(await now.readSession("one"))], [[], false], lemons);
      assert.deepEqual(await now.search("porcelain"), ["one a1:0", "one u1"], lemons);
    }
  };
  // Before its answer began: it was never said.
  writeFileSync(transcript("one"), before);
  mag.event("one", "Interrupt");
  appendFileSync(transcript("one"), user("u3", "t1", "Order apples", 6) + wentBack + answer("a3", "u3", "Apples are ordered", 7));
  await seen(["Porcelain is ordered", "Order apples", "Apples are ordered"], "in the transcript");
  mag.event("one", "Stop");
  rmSync(transcript("one"));
  await seen(["Porcelain is ordered", "Order apples", "Apples are ordered"], "from the copy");

  // After its answer: it is there to look at, and not among what was said.
  const answered = before + answer("a2", "u2", "Done with lemons", 6);
  writeFileSync(transcript("one"), answered + user("u4", "t1", "Order pears", 7) + wentBack + answer("a4", "u4", "Pears are ordered", 8));
  await seen(["left", "Order pears", "Pears are ordered"], "in the transcript");
  mag.event("one", "Stop");
  // The end of the transcript is lost, with the going back in it.
  writeFileSync(transcript("one"), answered);
  await seen(["left", "Order pears", "Pears are ordered"], "in what is left of the transcript");
  await open().memory.copyAll();
  rmSync(transcript("one"));
  await seen(["left", "Order pears", "Pears are ordered"], "from the copy written again");
});

test("each conversation of a session says where it is read from: its transcript, mag's copy, or nowhere any more", async () => {
  const { open, transcript, copyFile } = shop([{ id: "one", resumeId: "c4", earlier: ["c1", "c2", "c3"] }]);
  writeFileSync(transcript("c1"), user("u1", null, "Order paper", 1));
  writeFileSync(transcript("c2"), user("u2", null, "Order ink", 5));
  writeFileSync(transcript("c3"), user("u3", null, "Order glue", 10));
  writeFileSync(transcript("c4"), user("u4", null, "Order tape", 15));
  const mag = open();
  mag.memory.refresh("one");
  await mag.memory.copyAll();
  const stamp = mag.memory.chat("one")?.stamp;
  assert.equal(mag.memory.chat("one", stamp), null);
  // Something new in one before the last is news.
  appendFileSync(transcript("c1"), answer("a1", "u1", "Paper is ordered", 2));
  assert.ok(mag.memory.chat("one", stamp));
  rmSync(transcript("c2"));
  rmSync(transcript("c3"));
  rmSync(copyFile("one", "c3"));
  const want = ["Order paper", "Paper is ordered", "Cleared", FROM_COPY, "Order ink", "Cleared", "Nothing is left of what was said here", "Cleared", "Order tape"];
  assert.deepEqual([mag.words("one"), open().words("one")], [want, want]);
  assert.match(await mag.readSession("one"), /\(Nothing is left of what was said here\)/);
  // Its place is known, and one goes back only in the one the harness has.
  assert.deepEqual([mag.memory.promptsFrom("one", "u4"), mag.memory.promptsFrom("one", "u2")], [["Order tape"], []]);

  writeFileSync(copyFile("one", "c2"), "{");
  writeFileSync(copyFile("one", "c4"), "{");
  const words = mag.words("one");
  assert.match(words[3] ?? "", /^mag cannot read its copy of this conversation, and leaves it as it is: .* is not a copy it knows$/);
  assert.deepEqual(words.at(-2), "Order tape");
  assert.match(words.at(-1) ?? "", /^mag cannot read /);
});

test("a conversation in which nothing was said yet has no note", () => {
  const { open } = shop([{ id: "one" }]);
  const mag = open();
  mag.memory.journal.said("one", { topic: "", by: "owner", text: "Order paper" });
  assert.deepEqual(mag.words("one"), []);
});

test("a copy is made when a turn ends however it ends, when the session is closed, and in a long turn every ten minutes at most", () => {
  const { open, transcript, copied, clock } = shop([{ id: "one" }]);
  const mag = open();
  let count = 1;
  writeFileSync(transcript("one"), user("u0", null, "Order 0", 0));
  const says = () => {
    count += 1;
    appendFileSync(transcript("one"), user(`u${count}`, `u${count - 1}`, `Order ${count}`, count));
    return `Order ${count}`;
  };
  for (const name of ["Stop", "StopFailure", "Interrupt"]) {
    const words = says();
    mag.event("one", name);
    assert.ok(copied("one").includes(words), name);
  }
  const closed = says();
  mag.sessions.putAway("one");
  mag.memory.closed("one");
  assert.ok(copied("one").includes(closed));
  const early = says();
  clock.ms += 9 * 60_000;
  mag.event("one", "PostToolUse", "one", { tool_name: "Bash" });
  assert.ok(!copied("one").includes(early));
  clock.ms += 60_000;
  mag.event("one", "PostToolUse", "one", { tool_name: "Bash", agent_id: "sent" });
  assert.ok(!copied("one").includes(early));
  mag.event("one", "PostToolUse", "one", { tool_name: "Bash" });
  assert.ok(copied("one").includes(early));
});

test("the last words of a turn are in the copy too, which Claude Code writes after it has told of its end", () => {
  const { open, transcript, copied } = shop([{ id: "one" }]);
  const mag = open();
  writeFileSync(transcript("one"), user("u1", null, "Order the porcelain", 1));
  mag.event("one", "Stop");
  appendFileSync(transcript("one"), answer("a1", "u1", "Porcelain is ordered", 2));
  assert.ok(!copied("one").includes("Porcelain is ordered"));
  // It waits for the person since a minute.
  mag.event("one", "Notification");
  assert.ok(copied("one").includes("Porcelain is ordered"));
});

test("a question that stands while Claude Code deletes the transcript keeps its words, and has its answer once it is given", async () => {
  const { open, transcript, copied } = shop([{ id: "one" }]);
  const mag = open();
  const asks = line({ type: "assistant", uuid: "q", parentUuid: "u1", timestamp: at(2), message: { id: "q", content: [{ type: "tool_use", id: "ask", name: "AskUserQuestion", input: { questions: [{ question: "Which paper?", options: [{ label: "Recycled" }] }] } }] } });
  writeFileSync(transcript("one"), user("u1", null, "Order paper", 1) + asks);
  // The turn goes on, and waits for the person.
  mag.event("one", "Notification");
  rmSync(transcript("one"));
  // The harness goes on in a file of the same name, which begins with what came back.
  const picked = "Your questions have been answered: \"Which paper?\"=\"Recycled\". You can now continue with these answers in mind.";
  writeFileSync(transcript("one"), line({ type: "user", uuid: "r", parentUuid: "q", timestamp: at(8), message: { content: [{ type: "tool_result", tool_use_id: "ask", content: picked }] } }) + answer("a1", "r", "Ordered", 9));
  const whole = ["Order paper", "AskUserQuestion: Which paper?", "Ordered"];
  assert.deepEqual(mag.words("one"), whole);
  assert.match(await mag.readSession("one", "Recycled"), /their answer to this form/);
  mag.event("one", "Stop");
  const kept = copied("one");
  mag.event("one", "Notification");
  assert.equal(copied("one"), kept);
  rmSync(transcript("one"));
  for (const later of [mag, open()]) {
    assert.deepEqual(later.words("one"), [FROM_COPY, ...whole]);
    assert.match(await later.readSession("one", "Recycled"), /their answer to this form/);
  }
});

test("at the opening every session is copied, all its conversations, the one silent longest first", async () => {
  const { open, transcript, copyFile } = shop([
    { id: "late", lastActiveAt: at(20) },
    { id: "early", lastActiveAt: at(5), hidden: true, resumeId: "e2", earlier: ["e1"] },
    { id: "middle", lastActiveAt: at(10) },
    { id: "nothing", lastActiveAt: at(1) },
  ]);
  for (const id of ["late", "e1", "e2", "middle", "stranger"]) writeFileSync(transcript(id), user(`u-${id}`, null, `Order ${id}`, 1));
  await open().memory.copyAll();
  const files = [copyFile("early", "e1"), copyFile("early", "e2"), copyFile("middle"), copyFile("late")];
  // A copy has the time of what it was made from; when it was made is the time of its last change.
  const made = files.map(file => statSync(file).ctimeMs);
  assert.deepEqual(made, [...made].sort((a, b) => a - b));
  // One that is no session of mag is not copied.
  assert.deepEqual(readdirSync(dirname(dirname(copyFile("late")))).sort(), ["early", "late", "middle"]);
});

test("at the opening a transcript is read for its copy only when it is not the version the copy was made from", async () => {
  const { open, transcript, copied, copyFile } = shop([{ id: "one" }]);
  const isMadeFromIt = () => Math.abs(statSync(copyFile("one")).mtimeMs - statSync(transcript("one")).mtimeMs) < 0.002;
  writeFileSync(transcript("one"), TALK);
  await open().memory.copyAll();
  assert.ok(isMadeFromIt());
  // Nothing happened to the transcript: the copy is not even looked into, or this would be put right.
  const written = statSync(transcript("one")).mtimeMs / 1000;
  writeFileSync(copyFile("one"), "[]");
  utimesSync(copyFile("one"), written, written);
  await open().memory.copyAll();
  assert.equal(copied("one"), "[]");
  // Written to, with its time set back, as a program that keeps dates does.
  appendFileSync(transcript("one"), user("u2", "a1", "Make it blue", 5));
  utimesSync(transcript("one"), written, written);
  await open().memory.copyAll();
  assert.ok(copied("one").includes("Make it blue"));
  // The same, and the copy came here open to others: closing it gives it a new time of change.
  appendFileSync(transcript("one"), user("u3", "u2", "And a teapot", 5));
  utimesSync(transcript("one"), written, written);
  utimesSync(copyFile("one"), written, written);
  chmodSync(copyFile("one"), 0o644);
  await open().memory.copyAll();
  assert.ok(copied("one").includes("And a teapot"));
  // A line that adds nothing to the copy: it is read once, and not again.
  appendFileSync(transcript("one"), line({ type: "system", subtype: "turn_duration", uuid: "t1", parentUuid: "u3", timestamp: at(6) }));
  await open().memory.copyAll();
  assert.ok(isMadeFromIt());
});

test("copies that came here open for everyone are closed as mag opens, whatever became of their transcripts, and say what they said", async () => {
  const { root, open, transcript, copied, copyFile } = shop([{ id: "one" }]);
  writeFileSync(transcript("one"), TALK);
  await open().memory.copyAll();
  const places = [dirname(dirname(copyFile("one"))), dirname(copyFile("one")), copyFile("one")];
  const nothing = () => undefined;
  const isGone = () => rmSync(transcript("one"));
  const cannotBeRead = () => writeFileSync(copyFile("one"), "{}");
  for (const happens of [nothing, isGone, cannotBeRead]) {
    happens();
    const before = copied("one");
    for (const place of places) {
      chmodSync(place, 0o755);
      await open().memory.copyAll();
      assert.deepEqual(places.map(path => statSync(path).mode & 0o777), [0o700, 0o700, 0o600], happens.name);
    }
    assert.equal(copied("one"), before, happens.name);
  }
  // A link there is not mag's, nor is what it leads to, nor what else somebody put there.
  const outside = join(root, "prices.json");
  const others = [join(dirname(copyFile("one")), "notes.txt"), join(dirname(copyFile("one")), "old"), join(dirname(places[0] ?? ""), "prices.json")];
  for (const path of [outside, others[0], others[2]]) writeFileSync(path ?? "", "[]");
  mkdirSync(others[1] ?? "");
  symlinkSync(outside, join(dirname(copyFile("one")), "prices.json"));
  for (const path of [outside, ...others]) chmodSync(path, 0o755);
  await open().memory.copyAll();
  for (const path of [outside, ...others]) assert.equal(statSync(path).mode & 0o777, 0o755, path);
});

test("a copy that cannot be closed to others is told of once, and keeps no other one open", async (t) => {
  const { open, transcript, copyFile, errors } = shop([{ id: "one" }, { id: "three" }, { id: "two" }]);
  const ids = ["one", "three", "two"];
  for (const id of ids) writeFileSync(transcript(id), TALK);
  await open().memory.copyAll();
  for (const id of ids) chmodSync(copyFile(id), 0o644);
  const real = fs.chmodSync;
  t.mock.method(fs, "chmodSync", (path: string, mode: number) => {
    if (path !== copyFile("two")) throw Object.assign(new Error(`not permitted, ${path}`), { code: "EPERM" });
    real(path, mode);
  });
  syncBuiltinESMExports();
  const mag = open();
  mag.memory.copies.closeAll();
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.deepEqual(ids.map(id => statSync(copyFile(id)).mode & 0o777), [0o644, 0o644, 0o600]);
  // Of the two, whichever comes first in the folder.
  assert.deepEqual(errors.map(error => error.startsWith("not permitted, ")), [true]);
});

test("what was written while a transcript was read for its copy is read at the next opening, also when the file got its old time again", async () => {
  for (const isSetBack of [false, true]) {
    const { open, transcript, copied } = shop([{ id: "one" }]);
    writeFileSync(transcript("one"), TALK);
    const written = new Date("2030-01-01T10:00:00Z");
    utimesSync(transcript("one"), written, written);
    const mag = open();
    const { keep } = mag.memory.copies;
    // Claude Code goes on between the read and the write of the copy.
    Object.assign(mag.memory.copies, {
      keep(...args: Parameters<typeof keep>) {
        appendFileSync(transcript("one"), user("u2", "a1", "Make it blue", 5));
        if (isSetBack) utimesSync(transcript("one"), written, written);
        keep(...args);
      },
    });
    await mag.memory.copyAll();
    assert.ok(!copied("one").includes("Make it blue"));
    await open().memory.copyAll();
    assert.ok(copied("one").includes("Make it blue"));
  }
});

test("a transcript that ends in the middle of a line is read at the next opening, also when it got its old time again", async () => {
  const { open, transcript, copied } = shop([{ id: "one" }]);
  writeFileSync(transcript("one"), TALK);
  const next = user("u2", "a1", "And a teapot", 7);
  appendFileSync(transcript("one"), next.slice(0, 40));
  await open().memory.copyAll();
  const written = statSync(transcript("one")).mtimeMs / 1000;
  appendFileSync(transcript("one"), next.slice(40));
  utimesSync(transcript("one"), written, written);
  await open().memory.copyAll();
  assert.ok(copied("one").includes("And a teapot"));
});

test("a chat that is read again while neither its transcript nor the copy changed is made of the same items", async () => {
  const { open, transcript } = shop([{ id: "one" }]);
  writeFileSync(transcript("one"), TALK);
  await open().memory.copyAll();
  // The end of the step is lost: the copy has it, and the two are put together.
  writeFileSync(transcript("one"), TALK.slice(0, TALK.indexOf("\n", TALK.indexOf("\"tool_use\"")) + 1));
  const mag = open();
  const step = () => mag.chat("one").find(i => i.kind === "tool");
  const first = step();
  assert.equal(first?.kind === "tool" && first.done, true);
  assert.equal(step(), first);
  appendFileSync(transcript("one"), user("u2", "a1", "Make it blue", 5));
  assert.notEqual(step(), first);
});

test("the chat of a session says when Claude Code has deleted its transcript", async () => {
  const { open, transcript } = shop([{ id: "one" }]);
  writeFileSync(transcript("one"), TALK);
  const mag = open();
  await mag.memory.copyAll();
  assert.equal(mag.memory.chat("one")?.noTranscript, undefined);
  rmSync(transcript("one"));
  assert.equal(mag.memory.chat("one")?.noTranscript, true);
});

test("after a deletion nothing comes back: not in the chat, the search, with a late turn or at the next opening", async () => {
  const { open, transcript, copied, root } = shop([{ id: "one", resumeId: NOW }, { id: "two", resumeId: SHARED, earlier: [] }, { id: "three", resumeId: "three", earlier: [SHARED] }]);
  for (const id of [NOW, SHARED, "three"]) writeFileSync(transcript(id), TALK.replaceAll("\"u1\"", `"u-${id}"`));
  const [mag, other] = [open(), open()];
  await mag.memory.copyAll();
  // The transcript is gone by itself, and the other mag has read the copy.
  rmSync(transcript(NOW));
  assert.equal(other.words("one")[0], FROM_COPY);
  assert.ok((await other.search("porcelain")).some(f => f.startsWith("one ")));
  await mag.removals.remove("one");
  const isGone = async (now: typeof mag) => {
    assert.ok(!(await now.search("porcelain")).some(f => f.startsWith("one ")));
    assert.throws(() => now.chat("one"), /No session/);
    assert.deepEqual([copied("one", NOW), existsSync(join(journalDir(root), "one.jsonl"))], ["", false]);
  };
  await isGone(mag);
  // The other mag does not know yet, and its session's turn ends just now.
  writeFileSync(transcript(NOW), TALK);
  other.event("one", "Stop", NOW);
  other.memory.closed("one");
  await other.memory.copyAll();
  other.sessions.reread();
  await isGone(other);
  const next = open();
  await next.memory.copyAll();
  await isGone(next);

  // What another session goes on with stays, in its own copies.
  await next.removals.remove("two");
  assert.ok(existsSync(transcript(SHARED)));
  assert.deepEqual([copied("two", SHARED), copied("three", SHARED).includes("porcelain")], ["", true]);
  rmSync(transcript(SHARED));
  assert.ok((await next.search("porcelain")).includes(`three u-${SHARED}`));
});

test("a message that was stopped and then taken together with the next one stands in the chat, the copy and the journal once", () => {
  const { open, transcript, copied } = shop([{ id: "one" }]);
  const mag = open();
  for (const text of ["Order paper.", "Order ink."]) mag.memory.journal.said("one", { topic: "", by: "owner", text });
  writeFileSync(transcript("one"), TALK + user("u2", "a1", "Order paper.", 40));
  mag.event("one", "Interrupt");
  assert.ok(copied("one").includes("\"u2\""));
  // It was left standing in the prompt, and the next one was typed behind it.
  appendFileSync(transcript("one"), user("u3", "a1", "Order paper. Order ink.", 50) + answer("a3", "u3", "Both are ordered", 51));
  mag.event("one", "Stop");
  for (const now of [mag, open()]) {
    now.memory.refresh("one");
    assert.deepEqual(now.words("one").slice(-3), ["Porcelain is ordered", "Order paper. Order ink.", "Both are ordered"]);
    assert.deepEqual(now.memory.page("")?.waiting.map(w => w.item), ["u3"]);
  }
  assert.ok(!copied("one").includes("\"u2\""));
});

test("a message that only the copy still has did reach Claude, and is not offered to be sent again", async () => {
  const { open, transcript } = shop([{ id: "one" }]);
  const mag = open();
  const id = mag.memory.journal.said("one", { topic: "", by: "owner", text: "Order the porcelain" });
  mag.memory.journal.put("one", id, "handed");
  const unsent = (now: typeof mag) => now.memory.chat("one")?.unsent?.map(m => [m.text, m.unclear]);
  assert.deepEqual(unsent(mag), [["Order the porcelain", true]]);
  writeFileSync(transcript("one"), TALK);
  // mag is gone before the journal says that it was taken, and the transcript before mag opens again.
  await mag.memory.copyAll();
  rmSync(transcript("one"));
  const next = open();
  assert.deepEqual([unsent(next), next.memory.unsent("one")], [[], []]);
});

test("nothing is copied into a workspace that was closed meanwhile", async () => {
  const { open, transcript, copied } = shop([{ id: "one" }]);
  writeFileSync(transcript("one"), TALK);
  const mag = open();
  const copying = mag.memory.copyAll();
  mag.memory.dispose();
  await copying;
  assert.equal(copied("one"), "");
});

test("a deletion while the copies are being made leaves no copy", async () => {
  const { open, transcript, copied } = shop([{ id: "one" }, { id: "two", lastActiveAt: at(9) }]);
  for (const id of ["one", "two"]) writeFileSync(transcript(id), TALK);
  const mag = open();
  const copying = mag.memory.copyAll();
  const searching = mag.search("porcelain");
  await mag.removals.remove("one");
  await copying;
  assert.deepEqual([copied("one"), copied("two") !== ""], ["", true]);
  assert.deepEqual(await searching, ["two a1:0", "two u1"]);
});

test("an agent that deletes a session is told it is deleted when only the Trash failed", async () => {
  const { open, transcript, broken } = shop([{ id: "one" }, { id: "me" }]);
  writeFileSync(transcript("one"), TALK);
  const mag = open();
  broken.at = transcript("one");
  assert.equal(await mag.deleteByAgent("one", "Delete the porcelain session"), "Deleted, but not all of it could go to the Trash: mag tries again when it opens.");
  assert.deepEqual(mag.sessions.list().map(row => row.id), ["me"]);
});

/** A session with two conversations, one of them another session's too, and what an older mag kept of them. */
const toDelete = async () => {
  const all = shop([{ id: "one", resumeId: NOW, earlier: [BEFORE, SHARED] }, { id: "two", resumeId: SHARED }]);
  const { root, transcript, open } = all;
  const own = (conversation: string) => [transcript(conversation), transcript(conversation).replace(".jsonl", ""), join(journalDir(root), "left", `${conversation}.json`)];
  mkdirSync(join(journalDir(root), "left"), { recursive: true });
  for (const id of [NOW, BEFORE, SHARED]) {
    writeFileSync(transcript(id), TALK);
    mkdirSync(own(id)[1] ?? "");
    writeFileSync(own(id)[2] ?? "", "[]");
  }
  const mag = open();
  mag.memory.refresh("one");
  await mag.memory.copyAll();
  const removing = join(journalDir(root), "removing", "one.json");
  const left = () => [...[NOW, BEFORE].flatMap(own), removing, join(journalDir(root), "copies/one"), join(journalDir(root), "one.jsonl")].filter(file => existsSync(file));
  const check = async (now: typeof mag) => {
    assert.deepEqual([now.sessions.list().map(s => s.id), await now.search("porcelain")], [["two"], ["two a1:0", "two u1"]]);
    assert.deepEqual(own(SHARED).map(file => existsSync(file)), [true, true, true]);
  };
  return { ...all, mag, removing, left, check };
};

test("a session that is deleted leaves only its mark, and what another session goes on with", async () => {
  const { mag, left, check, root } = await toDelete();
  await mag.removals.remove("one");
  assert.deepEqual(left(), []);
  assert.deepEqual((JSON.parse(readFileSync(sessionsFile(root), "utf8")) as readonly object[]).at(-1), { id: "one", deleted: true });
  await check(mag);
});

test("a deletion that was broken off, right after the mark or at some file, is finished at the next opening", async () => {
  const cut = await toDelete();
  // The process ends once the list has the mark, before the first file goes.
  cut.mag.sessions.remove("one", () => new Promise(() => undefined)).catch(() => undefined);
  assert.equal(cut.left().length, 9);
  await cut.check(cut.open());
  await cut.open().removals.finish();
  assert.deepEqual([cut.left(), cut.errors], [[], []]);
  await cut.check(cut.open());

  const failing = await toDelete();
  failing.broken.at = failing.transcript(BEFORE);
  await assert.rejects(failing.mag.removals.remove("one"), /No Trash here/);
  // What mag wrote down of it went all the same.
  assert.deepEqual(failing.left().map(file => basename(file)), [`${BEFORE}.jsonl`, BEFORE, `${BEFORE}.json`, "one.json"]);
  await failing.open().removals.finish();
  assert.deepEqual([failing.left().length, failing.errors], [4, ["No Trash here"]]);
  failing.broken.at = "";
  await failing.open().removals.finish();
  assert.deepEqual(failing.left(), []);
  await failing.check(failing.open());
});

test("a deletion that cannot be written down does not happen: nothing goes, and the session is there as before", async (t) => {
  for (const stage of ["the list of what goes", "the mark"]) {
    const { mag, root, removing, open, transcript, trash } = await toDelete();
    // The copy is all there is of it.
    rmSync(transcript(NOW));
    const words = mag.words("one");
    if (stage === "the mark") {
      const real = fs.renameSync;
      t.mock.method(fs, "renameSync", (from: string, to: string) => {
        if (to === sessionsFile(root)) throw new Error("EIO: the disk is broken");
        real(from, to);
      });
      syncBuiltinESMExports();
    } else writeFileSync(dirname(removing), "a file in the place of the folder");
    await assert.rejects(mag.removals.remove("one"), /"Session one" is not deleted: ./);
    t.mock.restoreAll();
    syncBuiltinESMExports();
    assert.deepEqual([trash, existsSync(removing)], [[], false], stage);
    if (stage !== "the mark") rmSync(dirname(removing));
    for (const now of [mag, open()]) {
      await now.removals.finish();
      assert.deepEqual([now.sessions.deleted(), now.sessions.list().map(s => s.id), now.words("one")], [[], ["one", "two"], words], stage);
    }
    assert.ok(existsSync(join(journalDir(root), "one.jsonl")));
    // Once it can be written it goes, as if nothing had been.
    await mag.removals.remove("one");
    assert.deepEqual(mag.sessions.list().map(s => s.id), ["two"]);
  }
});

test("a conversation another session took up meanwhile stays, and a list that cannot be read or has no mark is left alone", async () => {
  const taken = await toDelete();
  taken.mag.sessions.remove("one", () => new Promise(() => undefined)).catch(() => undefined);
  const next = taken.open();
  next.sessions.hook("two", { hook_event_name: "SessionStart", session_id: BEFORE, source: "resume" });
  await next.removals.finish();
  assert.deepEqual(taken.left().map(file => basename(file)), [`${BEFORE}.jsonl`, BEFORE, `${BEFORE}.json`]);

  for (const text of ["{", "{\"conversations\":[\"../../notes\"]}"]) {
    const odd = await toDelete();
    odd.mag.sessions.remove("one", () => new Promise(() => undefined)).catch(() => undefined);
    writeFileSync(odd.removing, text);
    await odd.open().removals.finish();
    assert.deepEqual(odd.left().length, 7);
    assert.match(odd.errors.join(), /one\.json cannot be read: what Claude Code still has of a deleted session stays where it is/);
  }

  const alive = await toDelete();
  mkdirSync(dirname(alive.removing));
  writeFileSync(alive.removing, JSON.stringify({ conversations: [NOW] }));
  await alive.open().removals.finish();
  assert.equal(alive.left().length, 9);
});

test("what was being written as the session was deleted is not there afterwards", async (t) => {
  const { mag, open, left, root } = await toDelete();
  const other = open();
  const shown = createTranscripts().read(NOW, root);
  // Another mag looked at the mark, and is held up right before it writes.
  const between = (name: "mkdirSync" | "appendFileSync", path: string) => {
    const real = fs[name] as (...args: readonly unknown[]) => unknown;
    const held = t.mock.method(fs, name, ((...args: readonly unknown[]) => {
      if (args[0] === path) {
        held.mock.restore();
        syncBuiltinESMExports();
        writeFileSync(sessionsFile(root), JSON.stringify([{ id: "one", deleted: true }]));
        for (const file of mag.memory.ownFiles("one")) rmSync(file, { recursive: true });
      }
      return real(...args);
    }) as never);
    syncBuiltinESMExports();
  };
  const list = readFileSync(sessionsFile(root), "utf8");
  rmSync(join(journalDir(root), "copies/one"), { recursive: true });
  between("mkdirSync", join(journalDir(root), "copies/one"));
  other.memory.copies.keep("one", NOW, shown);
  assert.deepEqual(left().map(file => basename(file)).filter(name => name.startsWith("one")), []);
  writeFileSync(sessionsFile(root), list);
  between("appendFileSync", join(journalDir(root), "one.jsonl"));
  other.memory.journal.said("one", { topic: "", by: "owner", text: "Order more" });
  assert.deepEqual(left().map(file => basename(file)).filter(name => name.startsWith("one")), []);
  assert.equal(other.memory.copies.read("one", NOW).trouble, "");
});

/** Folders of the person beside a workspace that somebody else made, with this in its list, and mag opens it. */
const opened = async (rows: readonly object[], removing: Readonly<Record<string, readonly string[]>> = {}) => {
  const { root, open, trash, errors } = shop([]);
  const projects = join(root, "claude", "projects");
  const own = [join(root, "Documents"), join(root, "Documents.jsonl"), join(projects, "shop", "memory"), join(projects, "shop", "memory.jsonl")];
  for (const path of own) mkdirSync(path, { recursive: true });
  writeFileSync(sessionsFile(root), JSON.stringify(rows));
  mkdirSync(join(journalDir(root), "removing"), { recursive: true });
  for (const [session, conversations] of Object.entries(removing)) writeFileSync(join(journalDir(root), "removing", `${session}.json`), JSON.stringify({ conversations }));
  const mag = open();
  return { root, mag, trash, errors, own };
};

test("a list with a path in the place of an id puts nothing in the Trash, and its row is no session", async () => {
  const outside = mkdtempSync(join(tmpdir(), "mag-outside-"));
  for (const id of ["../../../Documents", "..", ".", "", outside, "a/b", "one\n"]) {
    for (const copies of [false, true]) {
      const { root, mag, trash, errors } = await opened([{ id, deleted: true }, { id, resumeId: NOW, topic: "", name: "Till", createdAt: at(0), lastActiveAt: at(1), status: "closed", lastMessage: "", cwd: "/" }]);
      if (copies) mkdirSync(join(journalDir(root), "copies"), { recursive: true });
      await mag.removals.finish();
      assert.deepEqual([trash, errors, mag.sessions.list(), mag.sessions.deleted()], [[], [], [], []], JSON.stringify(id));
    }
  }
});

test("a link in the place of a folder of the journal takes nothing outside the workspace with it", async () => {
  const { root, mag, trash, errors, own } = await opened([{ id: "Documents", deleted: true }]);
  symlinkSync(root, join(journalDir(root), "copies"));
  await mag.removals.finish();
  assert.deepEqual([trash, own.map(path => existsSync(path))], [[], [true, true, true, true]]);
  assert.match(errors.join(), /Documents leads out of the workspace, and stays where it is/);
});

test("what is no conversation takes nothing of Claude Code with it, at the opening and when its session is deleted", async () => {
  for (const conversation of ["memory", "", "..", ".", "../shop"]) {
    const broken = await opened([{ id: "one", deleted: true }], { one: [conversation] });
    await broken.mag.removals.finish();
    assert.deepEqual(broken.trash, [], conversation);
    assert.match(broken.errors.join(), /one\.json cannot be read/);

    const row = { topic: "", name: "Till", createdAt: at(0), lastActiveAt: at(1), status: "closed", lastMessage: "", cwd: "/" };
    const { root, mag, trash, own } = await opened([{ ...row, id: "one", resumeId: conversation, earlier: [conversation] }]);
    mkdirSync(join(journalDir(root), "left"));
    // What "../shop" would name from the folder of what an earlier mag kept.
    writeFileSync(join(journalDir(root), "shop.json"), "[]");
    await mag.removals.remove("one");
    assert.deepEqual([trash, own.every(path => existsSync(path)), existsSync(join(journalDir(root), "shop.json"))], [[], true, true], conversation);
  }
});

test("no copy is written where a link leads out of the journal, nor its mode changed, and that is said once", async () => {
  for (const link of ["copies", "copies/one"]) {
    const { root, open, transcript, errors } = shop([{ id: "one" }, { id: "two" }]);
    for (const id of ["one", "two"]) writeFileSync(transcript(id), TALK);
    const outside = join(root, "Documents");
    mkdirSync(join(outside, "one"), { recursive: true });
    for (const folder of [outside, join(outside, "one")]) chmodSync(folder, 0o755);
    mkdirSync(dirname(join(journalDir(root), link)), { recursive: true });
    symlinkSync(outside, join(journalDir(root), link));
    const mag = open();
    await mag.memory.copyAll();
    mag.event("one", "Stop");
    assert.deepEqual([readdirSync(outside), readdirSync(join(outside, "one"))], [["one"], []], link);
    assert.deepEqual([outside, join(outside, "one")].map(folder => statSync(folder).mode & 0o777), [0o755, 0o755], link);
    assert.equal(errors.length, 1, link);
    assert.match(errors[0] ?? "", /leads out of the workspace, and nothing is written there$/);
    // What is no link is copied as ever.
    assert.equal(existsSync(join(journalDir(root), "copies", "two", `${talkId("two")}.json`)), link !== "copies", link);
    assert.ok(mag.words("one").includes("Porcelain is ordered"));
  }
});
