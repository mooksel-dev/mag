import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { ChatItem } from "../shared/transcript.ts";
import type { HookEvent, Session, StoredSession } from "../shared/types.ts";
import { agentTools, type AgentToolsDeps } from "./agent-tools.ts";
import { createFind } from "./find.ts";
import { createMemory } from "./memory.ts";
import { createSessions } from "./sessions.ts";
import { conversationFiles, createTranscripts, projectFolder } from "./transcript.ts";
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

type Row = Partial<StoredSession> & { readonly id: string };

const shop = (rows: readonly Row[]) => {
  const root = mkdtempSync(join(tmpdir(), "mag-kept-"));
  process.env.CLAUDE_CONFIG_DIR = join(root, "claude");
  ensureWorkspace(root);
  writeFileSync(sessionsFile(root), JSON.stringify(rows.map(r => ({ resumeId: r.id, topic: "", name: `Session ${r.id}`, createdAt: at(0), lastActiveAt: at(1), status: "closed", lastMessage: "", cwd: root, ...r }))));
  const transcript = (conversation: string) => join(root, "claude", "projects", projectFolder(root), `${conversation}.jsonl`);
  mkdirSync(dirname(transcript("x")), { recursive: true });
  const trash: string[] = [];
  const discard = (file: string) => {
    trash.push(file);
    rmSync(file, { recursive: true });
  };
  const clock = { ms: Date.parse(at(30)) };

  const open = (keepsAll = true) => {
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
      keepsAll() {
        return keepsAll;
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
    const deps = {
      root,
      sessions,
      memory,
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
        memory.told(id, { hook_event_name: name, session_id: conversation, ...more });
      },
      /** As the app does it: what the harness has of it, what an older mag kept, then what mag wrote down. */
      async remove(id: string, breaksAt = Infinity) {
        let count = 0;
        await sessions.remove(id, async (conversation) => {
          if (count++ >= breaksAt) throw new Error("The power went");
          for (const file of [...conversationFiles(conversation), memory.copies.runFileOf(conversation) ?? []].flat()) discard(file);
        });
        this.tidy();
      },
      tidy() {
        for (const id of sessions.deleted()) memory.ownFiles(id).forEach(discard);
      },
    };
  };
  const copyFile = (session: string, conversation = session) => join(journalDir(root), "copies", session, `${conversation}.json`);
  const copied = (session: string, conversation = session): string => (existsSync(copyFile(session, conversation)) ? readFileSync(copyFile(session, conversation), "utf8") : "");
  return { root, open, transcript, copied, copyFile, trash, clock };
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
  assert.match(words[3] ?? "", /^mag cannot read its copy of this conversation, and leaves it as it is: .*c2\.json is not a copy it knows$/);
  assert.deepEqual(words.at(-2), "Order tape");
  assert.match(words.at(-1) ?? "", /^mag cannot read .*c4\.json/);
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
  const made = files.map(file => statSync(file).birthtimeMs);
  assert.deepEqual(made, [...made].sort((a, b) => a - b));
  // One that is no session of mag is not copied.
  assert.deepEqual(readdirSync(dirname(dirname(copyFile("late")))).sort(), ["early", "late", "middle"]);
});

test("until mag may keep everything it keeps what the runs of schedules said, and all of it from then on", async () => {
  const { open, transcript, copied } = shop([{ id: "one" }, { id: "run", schedule: "schedules/daily.md" }]);
  for (const id of ["one", "run"]) writeFileSync(transcript(id), TALK);
  const mag = open(false);
  for (const id of ["one", "run"]) mag.event(id, "Stop");
  await mag.memory.copyAll();
  assert.deepEqual([copied("one"), (JSON.parse(copied("run")) as readonly ChatItem[]).map(i => i.kind)], ["", ["user", "assistant"]]);
  await open().memory.copyAll();
  for (const id of ["one", "run"]) assert.deepEqual((JSON.parse(copied(id)) as readonly ChatItem[]).map(i => i.kind), ["user", "tool", "assistant"]);
});

test("after a deletion nothing comes back: not in the chat, the search, with a late turn or at the next opening", async () => {
  const { open, transcript, copied, root } = shop([{ id: "one" }, { id: "two", resumeId: "shared", earlier: [] }, { id: "three", resumeId: "three", earlier: ["shared"] }]);
  for (const id of ["one", "shared", "three"]) writeFileSync(transcript(id), TALK.replaceAll("\"u1\"", `"u-${id}"`));
  const [mag, other] = [open(), open()];
  await mag.memory.copyAll();
  // The transcript is gone by itself, and the other mag has read the copy.
  rmSync(transcript("one"));
  assert.equal(other.words("one")[0], FROM_COPY);
  assert.ok((await other.search("porcelain")).some(f => f.startsWith("one ")));
  await mag.remove("one");
  const isGone = async (now: typeof mag) => {
    assert.ok(!(await now.search("porcelain")).some(f => f.startsWith("one ")));
    assert.throws(() => now.chat("one"), /No session/);
    assert.deepEqual([copied("one"), existsSync(join(journalDir(root), "one.jsonl"))], ["", false]);
  };
  await isGone(mag);
  // The other mag does not know yet, and its session's turn ends just now.
  writeFileSync(transcript("one"), TALK);
  other.event("one", "Stop");
  other.memory.closed("one");
  await other.memory.copyAll();
  other.sessions.reread();
  await isGone(other);
  const next = open();
  await next.memory.copyAll();
  await isGone(next);

  // What another session goes on with stays, in its own copies.
  await next.remove("two");
  assert.ok(existsSync(transcript("shared")));
  assert.deepEqual([copied("two", "shared"), copied("three", "shared").includes("porcelain")], ["", true]);
  rmSync(transcript("shared"));
  assert.ok((await next.search("porcelain")).includes("three u-shared"));
});

test("a deletion while the copies are being made leaves no copy", async () => {
  const { open, transcript, copied } = shop([{ id: "one" }, { id: "two", lastActiveAt: at(9) }]);
  for (const id of ["one", "two"]) writeFileSync(transcript(id), TALK);
  const mag = open();
  const copying = mag.memory.copyAll();
  const searching = mag.search("porcelain");
  await mag.remove("one");
  await copying;
  assert.deepEqual([copied("one"), copied("two") !== ""], ["", true]);
  assert.deepEqual(await searching, ["two a1:0", "two u1"]);
});

test("a deletion that was broken off is finished at the next opening, by the mark alone", async () => {
  const { open, transcript, copied, root, trash } = shop([{ id: "one", resumeId: "now", earlier: ["before"] }, { id: "two" }]);
  for (const id of ["now", "before", "two"]) writeFileSync(transcript(id), TALK);
  const mag = open();
  mag.memory.refresh("one");
  await mag.memory.copyAll();
  await assert.rejects(mag.remove("one", 1), /The power went/);
  assert.deepEqual(trash, [transcript("now")]);
  assert.ok(copied("one", "before"));
  // An older mag that writes the list meanwhile keeps the mark, and needs no more than that.
  assert.deepEqual((JSON.parse(readFileSync(sessionsFile(root), "utf8")) as readonly object[]).at(-1), { id: "one", deleted: true });

  const next = open();
  assert.deepEqual([next.sessions.list().map(s => s.id), await next.search("porcelain")], [["two"], ["two a1:0", "two u1"]]);
  next.tidy();
  assert.deepEqual(readdirSync(journalDir(root)).filter(name => name.startsWith("one")), []);
  assert.equal(copied("one", "before"), "");
  await next.memory.copyAll();
  assert.equal(copied("one", "before"), "");
});
