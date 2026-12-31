import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { keptItems } from "../shared/conversation-copy.ts";
import { alongText, wakeText } from "../shared/ends.ts";
import { goOnText } from "../shared/process-end.ts";
import { transcriptReader } from "../shared/transcript.ts";
import type { BackgroundTask, Session } from "../shared/types.ts";
import { createGivenWork } from "./given-work.ts";
import { createJournal } from "./journal.ts";

// Whose a turn is, read from a transcript as the harness writes it.

const at = (minute: number): string => new Date(Date.UTC(2030, 0, 1, 10, minute)).toISOString();
const row = (id: string, more: Partial<Session> = {}): Session => ({ id, topic: "shop", name: id, createdAt: at(0), lastActiveAt: at(0), status: "working", lastMessage: "", ...more });

const setUp = () => {
  const clock = { minute: 0 };
  const now = () => new Date(at((clock.minute += 1)));
  const journal = createJournal(mkdtempSync(join(tmpdir(), "mag-given-")), now);
  const reader = transcriptReader();
  const sessions = [row("lead"), row("work", { by: "lead" }), row("helper", { by: "work" })];
  const only = { copy: false };
  const items = () => (only.copy ? keptItems(reader.read().items) : reader.read().items);
  const given = createGivenWork({
    journal,
    list() {
      return sessions;
    },
    isDeleted(id) {
      return id === "deleted";
    },
    itemsOf(id) {
      return id === "work" ? items() : [];
    },
  });
  const line = (entry: object) => reader.line(JSON.stringify({ timestamp: now().toISOString(), ...entry }));
  const user = (uuid: string, content: string, more: object = {}) => line({ type: "user", uuid, message: { role: "user", content }, ...more });
  const queued = (uuid: string, prompt: string) => line({ type: "attachment", uuid, attachment: { type: "queued_command", prompt } });
  const notice = (task: string, call: string): string => `<task-notification>\n<task-id>${task}</task-id>\n${call && `<tool-use-id>${call}</tool-use-id>\n`}<status>completed</status>\n<summary>Background command "Count" completed</summary>\n</task-notification>`;
  const said = (text: string, by: "owner" | "agent" | "mag", from?: string): string => journal.said("work", { topic: "shop", by, text, ...(from && { from }) });
  return {
    given,
    journal,
    only,
    said,
    user,
    queued,
    /** A message, and the line of it in the transcript, by itself or taken in the middle of a turn. */
    says(text: string, by: "owner" | "agent" | "mag", { from, isMid = false }: { readonly from?: string; readonly isMid?: boolean } = {}): string {
      const id = said(text, by, from);
      (isMid ? queued : user)(`u-${id}`, text);
      journal.append("work", { k: "taken", id, uuid: `u-${id}` });
      return id;
    },
    /** A command that is left running. */
    runs(call: string, task: string) {
      line({ type: "assistant", uuid: `a-${call}`, message: { id: `r-${call}`, role: "assistant", content: [{ type: "tool_use", id: call, name: "Bash", input: { command: "count" } }] } });
      line({ type: "user", uuid: `t-${call}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: call, content: `Command running in background with ID: ${task}. Output is being written to a file` }] } });
    },
    /** What mag's hook told it of a part that ended, beside the last step. */
    told(asked: string) {
      const end = { id: "e1", at: at(1), session: "helper", book: "helper", to: "work", wake: true, failed: false, text: "Read.", given: false };
      line({ type: "attachment", uuid: `h-${asked}`, attachment: { type: "hook_additional_context", content: [alongText([{ name: "Helper", place: "", asked, end }])] } });
    },
    comesBack(task: string, call = "", isMid = false) {
      (isMid ? queued : user)(`n-${task}`, notice(task, call));
    },
    ended(message: string, still = "") {
      journal.append("work", { k: "ended", id: `e-${message}`, at: now().toISOString(), to: "lead", wake: true, failed: false, text: "Done.", ...(still && { still }), message });
    },
    whose() {
      const { works, isPersons } = given.ofTurn("work");
      return [works.map(m => m.id), isPersons];
    },
  };
};

test("a turn is that of the given work that began it or was taken in its middle, of each when there are two; what the person begins is theirs", () => {
  const { says, whose } = setUp();
  const prices = says("Check the prices", "agent", { from: "lead" });
  assert.deepEqual(whose(), [[prices], false]);
  says("The big shop first", "owner", { isMid: true });
  const taxes = says("Check the taxes", "agent", { from: "lead", isMid: true });
  assert.deepEqual(whose(), [[prices, taxes], false]);
  says("Which port is it?", "owner");
  assert.deepEqual(whose(), [[], true]);
  const stock = says("Check the stock", "agent", { from: "lead", isMid: true });
  assert.deepEqual(whose(), [[stock], true]);
});

test("what comes back belongs to the turn that started it, whatever was given or asked since, also in the middle of another turn", () => {
  const { says, runs, comesBack, whose, given, only } = setUp();
  const prices = says("Check the prices", "agent", { from: "lead" });
  runs("c1", "b1");
  says("Look after the till", "owner");
  runs("c2", "b2");
  const taxes = says("Check the taxes", "agent", { from: "lead" });
  const running = (...ids: readonly string[]): readonly BackgroundTask[] => ids.map(id => ({ id, type: "shell", label: id }));
  const left = (id: string | null) => given.left(row("work", { background: running("b1", "b2", "b9") }), given.unfinished("work").find(m => m.id === id) ?? null).map(t => t.id);
  // Of the last one nothing says what started it.
  assert.deepEqual([left(prices), left(taxes), left(null)], [["b1", "b9"], ["b9"], ["b2", "b9"]]);
  comesBack("b1", "c1");
  assert.deepEqual(whose(), [[prices], false]);
  comesBack("b2", "c2");
  assert.deepEqual(whose(), [[], false]);
  says("And the shelves?", "owner");
  assert.deepEqual(whose(), [[], true]);
  comesBack("b1", "c1", true);
  assert.deepEqual(whose(), [[prices], true]);
  // The harness deleted the transcript: mag's copy says the same.
  only.copy = true;
  assert.deepEqual(whose(), [[prices], true]);
});

test("word of a part that ended is for the work it was given for, by the time it was given", () => {
  const { says, whose, journal } = setUp();
  const gives = (text: string) => journal.said("helper", { topic: "shop", by: "agent", from: "work", text });
  const woke = (...parts: readonly string[]): string =>
    wakeText(parts.map((asked, i) => ({ name: "Helper", place: "", asked, end: { id: `e${i}`, at: at(1), session: "helper", book: "helper", to: "work", wake: true, failed: false, text: "Read.", given: false } })));
  const prices = says("Check the prices", "agent", { from: "lead" });
  gives("Read the \"price\" list");
  const taxes = says("Check the taxes", "agent", { from: "lead" });
  gives("Read the tax list");
  says("Look at the till", "owner");
  gives("Count the coins");
  says(woke("Read the \"price\" list"), "mag");
  assert.deepEqual(whose(), [[prices], false]);
  says(woke("Read the tax list", "Read the \"price\" list"), "mag");
  assert.deepEqual(whose(), [[taxes, prices], false]);
  // Given in the person's own turn, it is no given work's.
  says(woke("Count the coins"), "mag");
  assert.deepEqual(whose(), [[], false]);
  // Nothing says what this one was.
  says(woke("Something else"), "mag");
  assert.deepEqual(whose(), [[taxes], false]);
});

test("mag, a report from below, or a timer goes on with the unfinished work taken last", () => {
  const { says, user, whose } = setUp();
  const prices = says("Check the prices", "agent", { from: "lead" });
  says("The shelves are counted", "agent", { from: "helper" });
  assert.deepEqual(whose(), [[prices], false]);
  user("timer", "Look at the till", { promptSource: "system" });
  assert.deepEqual(whose(), [[prices], false]);
  const goOn = goOnText({ why: "work", said: "", at: at(1) }, { gaveWork: false });
  says(goOn, "mag");
  assert.deepEqual(whose(), [[prices], false]);
  // Its giver is deleted: the turn is that work's all the same, and mag goes on with what somebody waits for.
  const taxes = says("Check the taxes", "agent", { from: "deleted" });
  assert.deepEqual(whose(), [[taxes], false]);
  says(goOn, "mag");
  assert.deepEqual(whose(), [[prices], false]);
});

test("a turn the transcript does not have yet is told from what the harness said it begins with", () => {
  const { given, says, said, user, whose } = setUp();
  const prices = says("Check the prices", "agent", { from: "lead" });
  given.began("work", "Check the prices");
  given.over("work");
  said("Which port is it?", "owner");
  given.began("work", "Which port is it?");
  assert.deepEqual(whose(), [[], true]);
  given.over("work");
  given.began("work", "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>");
  assert.deepEqual(whose(), [[prices], false]);
  // A command the harness runs by itself begins none.
  user("m1", "<command-name>/model</command-name>\n<command-args>opus</command-args>");
  assert.deepEqual(whose(), [[prices], false]);
});

test("what a session was told along with a step says whose the turn is too, and after a restart it is read again", () => {
  const { given, says, runs, told, whose, journal, only } = setUp();
  const gives = (text: string) => {
    const id = journal.said("helper", { topic: "shop", by: "agent", from: "work", text });
    return () => journal.append("helper", { k: "ended", id: `e-${id}`, at: journal.of("work").messages.at(-1)?.at ?? "", to: "work", wake: true, failed: false, text: "Read.", message: id });
  };
  const prices = says("Check the prices", "agent", { from: "lead" });
  gives("Read the price list")();
  const taxes = says("Check the taxes", "agent", { from: "manager" });
  const later = gives("Read the tax list");
  runs("c1", "b1");
  assert.deepEqual(whose(), [[taxes], false]);
  told("Read the price list");
  assert.deepEqual(whose(), [[taxes, prices], false]);
  // The part it gave out before it was told that is for the work it was at then.
  const part = journal.of("helper").messages.at(-1);
  assert.deepEqual(given.unfinished("work").filter(m => given.isPartFor("work", part, m)).map(m => m.id), [taxes]);
  // mag was closed in the middle of that turn: what goes on with it is for both.
  const goOn = goOnText({ why: "mag", said: "", at: at(1) }, { gaveWork: true });
  says(goOn, "mag");
  assert.deepEqual(whose(), [[taxes, prices], false]);
  only.copy = true;
  assert.deepEqual(whose(), [[taxes, prices], false]);
  only.copy = false;
  later();
  // Of two pieces of work nobody can say which this was for: neither is said to be done.
  says("Which port is it?", "owner");
  told("Something nobody gave");
  assert.deepEqual(whose(), [[], true]);
  assert.deepEqual(given.unfinished("work").map(m => m.id), [prices, taxes]);
});
