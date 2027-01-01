import assert from "node:assert/strict";
import { test } from "node:test";
import { keptItems } from "./conversation-copy.ts";
import { wakeText } from "./ends.ts";
import { NOTHING_NEEDED } from "./nothing-needed.ts";
import { outsideOf } from "./outside-steps.ts";
import { goOnLine, goOnText } from "./process-end.ts";
import { parseTranscript, type ChatItem, type ChatTool } from "./transcript.ts";
import { callThatAsked, didOf, hasNews, holds, knownDids, markCutOff, outsideIn, rowsOf, stepsAtEnd, workTime, type Row } from "./turns.ts";
import type { BackgroundTask, SessionStatus } from "./types.ts";

const at = (minute: number): string => new Date(Date.UTC(2026, 11, 24, 10, minute)).toISOString();

const user = (id: string, minute: number, text = id, more: object = {}): ChatItem => ({ kind: "user", id, text, images: 0, at: at(minute), ...more });
const said = (id: string, minute: number, text = id): ChatItem => ({ kind: "assistant", id, text, at: at(minute) });
const ended = (id: string, minute: number, more: object = {}): ChatItem => ({ kind: "note", id, text: `“${id}” finished`, at: at(minute), task: true, ...more });
const tool = (id: string, minute: number, name = "Read", more: Partial<ChatTool> = {}): ChatTool => ({
  kind: "tool",
  id,
  name,
  summary: id,
  input: "",
  path: "",
  startedAt: at(minute),
  tookMs: 1000,
  edit: null,
  result: "",
  failed: false,
  done: true,
  ...more,
});
const woke = (id: string, minute: number): ChatItem =>
  user(id, minute, wakeText([{ name: "Tales", place: "", asked: "", end: { id: "e", at: at(minute), session: "s1", book: "s1", to: "c", wake: true, failed: false, text: "Done", given: false } }]));

const COMMAND: BackgroundTask = { id: "b1", type: "shell", label: "Check the shop every hour" };
/** mag's message to a session that had this running when mag was closed. */
const goesOn = (minute: number, status: SessionStatus = "your-turn", background = [COMMAND]): ChatItem & { readonly text: string } => {
  const text = goOnText({ why: "mag", said: "", at: at(minute), was: { status, background } }, { gaveWork: false });
  return { kind: "user", id: "on", text, images: 0, at: at(minute) };
};
/** What the harness itself writes of that command, after a turn or before a message, and in the middle of a turn. */
const lost = (id: string, minute: number, midTurn = false): ChatItem => {
  const notice = "<task-notification>\n<task-id>b1</task-id>\n<status>stopped</status>\n<summary>Background shell command didn't finish before the previous session ended</summary>\n</task-notification>";
  const line = midTurn ? { type: "attachment", attachment: { type: "queued_command", prompt: notice } } : { type: "user", message: { content: notice } };
  const [note] = parseTranscript(JSON.stringify({ ...line, uuid: id, timestamp: at(minute) }));
  assert.equal(note?.kind, "note");
  return note;
};

/** A row as a word, for a glance. */
const shape = (row: Row): string =>
  row.kind === "item" ? row.item.id : row.kind === "work" ? `work(${row.rows.map(shape).join(" ")})` : row.kind === "aside" ? `aside(${row.said})` : `${row.kind}:${row.id}`;
const shapes = (items: readonly ChatItem[], live = false): readonly string[] => rowsOf(items, live).map(shape);

test("a turn that is over is one line and its answer; the one that goes on is shown as it comes", () => {
  const turn = [user("ask", 0), said("let me look", 1), tool("a", 1), tool("b", 2), said("now the tests", 3), tool("c", 5), said("answer", 6)];
  assert.deepEqual(shapes(turn), ["ask", "work(let me look tools:a now the tests tools:c)", "answer"]);
  assert.deepEqual(shapes(turn, true), ["ask", "let me look", "tools:a", "now the tests", "tools:c", "answer"]);
  const [, work] = rowsOf(turn);
  assert.equal(work?.kind === "work" && workTime(work.ms), "5 min");
  assert.deepEqual(rowsOf(turn).map(r => holds(r, "now the tests")), [false, true, false]);
  // A step by itself is as short as the line would be.
  assert.deepEqual(shapes([user("ask", 0), tool("a", 1), said("answer", 2)]), ["ask", "tools:a", "answer"]);
});

test("the steps a chat ends with are those that are seen there without a click", () => {
  const seen = (ids: readonly string[], last: readonly ChatItem[] = [], live = true): readonly string[] =>
    stepsAtEnd([user("ask", 0), ...ids.map((id, i) => tool(id, i + 1, "Read", { done: id !== "now" })), ...last], live).map(step => step.id);
  assert.deepEqual(seen(["a", "b", "c", "now"]), ["a", "b", "c", "now"]);
  // Of a longer run the last ones are listed while it goes on; then it is one line.
  assert.deepEqual(seen(["a", "b", "c", "d", "now"]), ["c", "d", "now"]);
  assert.deepEqual(seen(["a", "b", "c", "d", "e"]), []);
  assert.deepEqual(seen(["a", "b"], [said("words", 3)]), []);
  assert.deepEqual(seen(["a", "b"], [said("answer", 3)], false), []);
});

test("what was said to the person stays: before the notes are kept, at length, in between, and what they answered", () => {
  assert.deepEqual(
    shapes([user("ask", 0), tool("a", 1), tool("b", 1), said("answer", 2), tool("state", 3, "mcp__mag__write_state"), said("written down", 4)]),
    ["ask", "work(tools:a)", "answer", "tools:state", "written down"],
  );
  const long = "A finding. ".repeat(60);
  assert.deepEqual(shapes([user("ask", 0), said("found", 1, long), tool("a", 1), said("answer", 2)]), ["ask", "found", "tools:a", "answer"]);
  assert.deepEqual(
    shapes([user("ask", 0), tool("a", 1), said("hm", 1), user("and this", 2, "and this", { midTurn: true }), tool("q", 3, "AskUserQuestion"), said("answer", 4)]),
    ["ask", "work(tools:a hm)", "and this", "tools:q", "answer"],
  );
  assert.deepEqual(shapes([user("ask", 0), tool("a", 1), said("half", 2), tool("b", 2), { kind: "note", id: "stop", text: "Interrupted.", stopped: true }]), ["ask", "work(tools:a half tools:b)", "stop"]);
});

test("of the turns nobody asked for only the last in a row is whole, and \"nothing needed\" is not seen", () => {
  assert.deepEqual(
    shapes([user("ask", 0), said("answer", 1), ended("build", 2), said("first", 3, "**Built.** All of it.\nMore"), woke("w1", 4), said("second", 5), ended("suite", 6), said("third", 7)]),
    ["ask", "answer", "aside(Built. All of it.)", "aside(second)", "suite", "third"],
  );
  // What the person answered stands above their answer.
  assert.deepEqual(shapes([ended("build", 0), said("which one?", 1), user("the first", 2)]), ["build", "which one?", "the first"]);
  assert.deepEqual(shapes([user("ask", 0), said("answer", 1), ended("build", 2), said("n", 3, NOTHING_NEEDED), woke("w", 4), said("n2", 5, NOTHING_NEEDED)]), ["ask", "answer", "w"]);
  assert.deepEqual(shapes([ended("build", 2), tool("a", 3), tool("b", 3), said("n", 3, NOTHING_NEEDED)]), ["work(tools:a)"]);
  // In the middle of a turn it begins none.
  assert.deepEqual(shapes([user("ask", 0), tool("a", 1), ended("build", 2, { midTurn: true }), tool("b", 3), said("answer", 4)]), ["ask", "work(tools:a build tools:b)", "answer"]);
});

test("a turn mag had go on is a turn as any other, but that nothing was needed is not said", () => {
  assert.deepEqual(shapes([user("ask", 0), tool("a", 1), goesOn(2), tool("b", 3), said("answer", 4), ended("build", 5), said("more", 6)]), ["ask", "tools:a", "on", "tools:b", "answer", "build", "more"]);
  assert.deepEqual(shapes([user("ask", 0), goesOn(2), said("n", 3, NOTHING_NEEDED)]), ["ask", "on"]);
});

test("what stopped with mag is said once, by its name; the harness's note of it stands where mag named nothing", () => {
  const talk = [user("ask", 0), said("answer", 1)];
  const nothing = said("n", 7, NOTHING_NEEDED);
  // The harness writes it after the turn, in the middle of it, or before the message that begins it; one for each command.
  assert.deepEqual(shapes([...talk, goesOn(5), nothing, lost("l1", 8), lost("l2", 8)]), ["ask", "answer", "on"]);
  assert.deepEqual(shapes([...talk, goesOn(5), tool("look", 6), lost("l1", 4, true), nothing]), ["ask", "answer", "on", "tools:look"]);
  assert.deepEqual(shapes([...talk, lost("l1", 4), lost("l2", 4), goesOn(5), said("started again", 7)]), ["ask", "answer", "on", "started again"]);
  assert.equal(goOnLine(goesOn(5).text), "mag was closed, and this stopped with it: “Check the shop every hour”");
  assert.equal(goOnLine(goesOn(5, "working").text), "mag was closed in the middle of this, and had it go on. Stopped with it: “Check the shop every hour”");
  // Started in the very turn that was cut off, mag does not know it.
  assert.deepEqual(shapes([...talk, lost("l1", 4), goesOn(5, "working", []), said("started again", 7)]), ["ask", "answer", "l1", "on", "started again"]);
  // The person closed the session, and wrote to it again; also when it had started the command once more after mag's message.
  assert.deepEqual(shapes([...talk, lost("l1", 4), user("and", 5), said("yes", 6)]), ["ask", "answer", "l1", "and", "yes"]);
  assert.deepEqual(shapes([...talk, goesOn(5), nothing, user("and", 8), said("yes", 9), lost("l1", 10)]), ["ask", "answer", "on", "and", "yes", "l1"]);
  assert.deepEqual(shapes([...talk, goesOn(5), tool("start", 6), said("runs again", 7), lost("l1", 9), user("and", 10)]), ["ask", "answer", "on", "tools:start", "runs again", "l1", "and"]);
});

test("news to a person who was away is what was said or asked meanwhile, not steps, notes and the way to \"nothing needed\"", () => {
  /** They left after the answer, and came back at half past. */
  const isNews = (...came: readonly ChatItem[]): boolean => hasNews([user("ask", 0), said("answer", 1), ...came], at(2), at(30));
  const nothing = said("n", 7, NOTHING_NEEDED);
  // mag had it go on, and nothing was needed: the harness's note alone, and a step with that note in the same turn.
  assert.equal(isNews(goesOn(5), nothing, lost("l1", 8)), false);
  assert.equal(isNews(goesOn(5), said("let me look", 6), tool("look", 6), lost("l1", 4, true), nothing), false);
  assert.equal(isNews(lost("l1", 5)), false);
  // An answer, an error in its place, a question, the end of a session.
  assert.equal(isNews(goesOn(5), tool("look", 6), said("the paper is here", 7)), true);
  assert.equal(isNews(user("and", 5), { kind: "note", id: "error", text: "API Error", at: at(7), failed: true }), true);
  assert.equal(isNews(user("and", 5), tool("ask", 6, "AskUserQuestion", { done: false, asked: true })), true);
  assert.equal(isNews(woke("ended", 5), nothing), true);
  // The turn still goes on: steps alone are none, also one that waits for a permission; what was said so far is.
  assert.equal(isNews(goesOn(5), tool("look", 6), tool("order", 7, "Bash", { done: false, asked: true })), false);
  const turn = [goesOn(5), tool("look", 6), said("now the shelves", 7), tool("count", 8)];
  assert.equal(isNews(...turn), true);
  // And it stays so while they are here, whatever comes then, unless nothing was needed.
  assert.equal(isNews(...turn, said("all there", 31)), true);
  assert.equal(isNews(...turn, { kind: "note", id: "stop", text: "Interrupted", at: at(31), stopped: true }), true);
  assert.equal(isNews(...turn, { kind: "command", id: "effort", text: "/effort high", at: at(31) }, tool("more", 32)), true);
  assert.equal(isNews(...turn, said("n", 31, NOTHING_NEEDED)), false);
  assert.equal(isNews(goesOn(5), tool("look", 6), said("all there", 31)), false);
  // The person asked, so they have an answer to read, also when nothing was needed for what ended meanwhile.
  assert.equal(isNews(user("and", 3), said("40 boxes are here", 4), ended("build", 5, { midTurn: true }), nothing), true);
  // What was said in a turn that was cut off is all there is to read of it.
  assert.equal(isNews(user("and", 3), said("40 boxes are on the way", 4), goesOn(5, "working"), nothing), true);
});

test("the line names what matters: sessions, files, notes", () => {
  const id = "88a2de3c-4813-4cbb-9f0e-1c2d3e4f5a6b";
  assert.deepEqual(
    didOf([
      tool("r", 0, "mcp__mag__read_session", { input: JSON.stringify({ session: id }, null, 2) }),
      tool("e1", 0, "Edit", { path: "/a" }),
      tool("e2", 0, "Edit", { path: "/a" }),
      tool("e3", 0, "Write", { path: "/b" }),
      tool("x", 0, "Write", { path: "/c", failed: true }),
      tool("w", 0, "WebSearch"),
      tool("s", 0, "mcp__mag__write_state"),
    ]),
    [{ text: "read", session: id }, { text: "changed 2 files" }, { text: "searched the web" }, { text: "wrote the state" }],
  );
  assert.deepEqual([400, 42_000, 125_000, 3_900_000].map(workTime), ["", "42 sec", "2 min", "1 h 5 min"]);
});

test("a session it started is a row of its own, during the turn and after it; a proposal that is put again is one row", () => {
  const id = "88a2de3c-4813-4cbb-9f0e-1c2d3e4f5a6b";
  const start = (call: string, name: string, result: string, more: Partial<ChatTool> = {}) => tool(call, 1, "mcp__mag__start_session", { summary: name, result, ...more });
  const proposed = (proposal: string) => `Proposed to the person${proposal && ` as ${proposal}`}, not done: they see "it" with a button`;
  const started = `Started ${id} in letters. You are told here when its turn ends.`;
  const rows = (...calls: readonly ChatTool[]) =>
    rowsOf([user("ask", 0), tool("a", 1), tool("b", 1), ...calls, said("answer", 2)]).flatMap(r => (r.kind === "started" ? [[r.id, r.name, r.session, r.proposal]] : []));
  assert.deepEqual(shapes([user("ask", 0), tool("a", 1), tool("b", 1), start("s", "Tales", started), said("answer", 2)]), ["ask", "work(tools:a)", "started:s", "answer"]);
  assert.deepEqual(shapes([user("ask", 0), tool("a", 1), start("s", "Tales", started), tool("c", 1)], true), ["ask", "tools:a", "started:s", "tools:c"]);
  assert.deepEqual(rows(start("s", "Tales", started), start("p", "Shop", proposed("p0a1b2c"))), [["s", "Tales", id, ""], ["p", "Shop", "", "p0a1b2c"]]);
  assert.deepEqual(rows(start("p1", "Shop", proposed("p0a1b2c")), start("p2", "Shop", proposed("p0a1b2c"))), [["p2", "Shop", "", "p0a1b2c"]]);
  const another = `Started 99${id.slice(2)} in letters. You are told here when its turn ends.`;
  assert.deepEqual(rows(start("s1", "Tales", started), start("s2", "Stock", another)).map(r => r[0]), ["s1", "s2"]);
  // Two of one name are two sessions; a proposal of before had no id to find its session by.
  assert.deepEqual(rows(start("p1", "Shop", proposed("p0a1b2c")), start("p2", "Shop", proposed("p3d4e5f"))).map(r => r[3]), ["p0a1b2c", "p3d4e5f"]);
  assert.deepEqual(rows(start("p1", "Shop", proposed("")), start("s", "Shop", started)), [["s", "Shop", id, ""]]);
  // One that was refused, or is on its way, is a step as any other.
  assert.deepEqual(rows(start("x", "Shop", "Pick the model", { failed: true }), start("y", "Shop", "", { done: false })), []);
});

test("a question nobody answered that is asked again is one row; another question, and one that was answered, stay", () => {
  const form = (answers: string, ...questions: readonly string[]) => JSON.stringify({ questions: questions.map(question => ({ question, options: [{ label: answers }] })) }, null, 2);
  const asks = (id: string, minute: number, input: string, more: Partial<ChatTool> = {}) => tool(id, minute, "AskUserQuestion", { input, ...more });
  const cutOff = { done: false, cutOff: true } as const;
  const waits = { done: false, asked: true };
  const talk = (first: ChatTool, ...rest: readonly ChatItem[]) => shapes([user("ask", 0), tool("read", 1), first, user("go on", 5), ...rest], true);
  const old = asks("old", 2, form("A day", "When does it come?"), cutOff);
  assert.deepEqual(talk(old, asks("new", 6, form("A day", "When does it come?"), waits)), ["ask", "tools:read", "go on", "tools:new"]);
  // The same question with other answers to pick from; and once more after mag was closed again.
  assert.deepEqual(talk(old, asks("new", 6, form("A range", "When does it come?"))), ["ask", "tools:read", "go on", "tools:new"]);
  assert.deepEqual(talk(old, asks("again", 6, old.input, cutOff), user("go on once more", 8), asks("new", 9, old.input, waits)), ["ask", "tools:read", "go on", "go on once more", "tools:new"]);
  // Nobody asked it again, or not all of it.
  const all = ["ask", "tools:read", "tools:old", "go on"];
  assert.deepEqual(talk(old), all);
  assert.deepEqual(talk(old, asks("new", 6, form("A day", "Who brings it?"), waits)), [...all, "tools:new"]);
  assert.deepEqual(talk(asks("old", 2, form("A day", "When does it come?", "Who brings it?"), cutOff), asks("new", 6, form("A day", "When does it come?"), waits)), [...all, "tools:new"]);
  // It was answered; or it is a command that stopped, and no question.
  assert.deepEqual(talk(asks("old", 2, old.input), asks("new", 6, old.input, waits)), [...all, "tools:new"]);
  assert.deepEqual(talk(tool("build", 2, "Bash", { input: "pnpm build", ...cutOff }), tool("new", 6, "Bash", { input: "pnpm build", ...waits })), ["ask", "work(tools:read)", "go on", "tools:new"]);
});

test("a question that was cut off with its session is one row with the one asked in its place, as Claude Code writes them", () => {
  const line = (value: object): string => JSON.stringify(value);
  const asks = (id: string, minute: number) =>
    line({ type: "assistant", uuid: `a-${id}`, timestamp: at(minute), message: { content: [{ type: "tool_use", id, name: "AskUserQuestion", input: { questions: [{ question: "Green or blue?", options: [{ label: "Green" }, { label: "Blue" }] }] } }] } });
  const back = (id: string, minute: number, content: string, isError: boolean) => line({ type: "user", uuid: `r-${id}`, timestamp: at(minute), message: { content: [{ type: "tool_result", tool_use_id: id, content, ...(isError && { is_error: true }) }] } });
  const goOn = goesOn(5, "needs-you", []);
  const talk = [
    line({ type: "user", uuid: "ask", timestamp: at(0), message: { content: "Paint the door" } }),
    asks("old", 1),
    // Claude Code 2.1.358 puts both lines behind the call as it takes the conversation up again.
    back("old", 5, "[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown. Check whether it took effect before relying on it or running it again.]", true),
    line({ type: "assistant", uuid: "filler", timestamp: at(5), message: { model: "<synthetic>", content: [{ type: "text", text: "No response requested." }] } }),
    line({ type: "user", uuid: "on", timestamp: at(5), message: { content: goOn.text } }),
  ];
  // Nobody asked it again yet.
  assert.deepEqual(shapes(parseTranscript(talk.join("\n")), true), ["ask", "tools:old", "on"]);
  const again = [...talk, asks("new", 6)];
  assert.deepEqual(shapes(parseTranscript(again.join("\n")), true), ["ask", "on", "tools:new"]);
  const answered = [...again, back("new", 9, "Your questions have been answered: \"Green or blue?\"=\"Green\". You can now continue with these answers in mind.", false)];
  assert.deepEqual(shapes(parseTranscript(answered.join("\n")), true), ["ask", "on", "tools:new"]);
});

test("mag closed again and again while a question waits is one line and the question", () => {
  const on = (id: string, minute: number, background: readonly BackgroundTask[] = []): ChatItem => ({ ...goesOn(minute, "needs-you", [...background]), id });
  const ask = (id: string, minute: number, more: Partial<ChatTool>) => tool(id, minute, "AskUserQuestion", { input: "When does it come?", done: false, ...more });
  const talk = [user("ask", 0), tool("read", 1), ask("q1", 2, { cutOff: true }), on("on1", 5), ask("q2", 6, { cutOff: true }), on("on2", 8)];
  assert.deepEqual(shapes([...talk, ask("q3", 9, { asked: true })], true), ["ask", "tools:read", "on2", "tools:q3"]);
  assert.deepEqual(shapes([...talk, ask("q3", 9, { done: true }), said("Thursday", 10)]), ["ask", "tools:read", "on2", "tools:q3", "Thursday"]);
  // Something came in between, or more stopped the first time.
  assert.deepEqual(shapes([user("ask", 0), on("on1", 5), said("still looking", 6), on("on2", 8)], true), ["ask", "on1", "still looking", "on2"]);
  assert.deepEqual(shapes([user("ask", 0), on("on1", 5, [COMMAND]), on("on2", 8)], true), ["ask", "on1", "on2"]);
});

test("what a step changed outside this computer", () => {
  const bash = (input: string) => outsideOf(tool("b", 0, "Bash", { input }));
  assert.deepEqual(bash("cd site && git push -u origin main"), ["pushed to git"]);
  assert.deepEqual(bash("gh pr create --title x && gh pr merge 3 --squash"), ["GitHub: pr create"]);
  assert.deepEqual(bash("npx wrangler pages deploy dist"), ["deployed with wrangler"]);
  assert.deepEqual(bash("firebase deploy --only hosting"), ["deployed with firebase"]);
  assert.deepEqual(bash("curl -s -X POST https://api.example.com/v1/x -d 1"), ["POST to api.example.com"]);
  assert.deepEqual(["git status", "git log origin/main", "git push --dry-run", "gh pr view 3", "echo \"git push\"", "curl -X POST http://localhost:3000/x", "curl https://example.com"].flatMap(bash), []);
  const call = (name: string, input: object) => outsideOf(tool("c", 0, name, { input: JSON.stringify(input, null, 2) }));
  const add = "async () => cloudflare.request({ method: \"POST\", path: `/zones/${zone}/dns_records`, body })";
  assert.deepEqual(call("mcp__claude_ai_Cloudflare__execute", { code: add }), ["Cloudflare: added dns records"]);
  assert.deepEqual(call("mcp__claude_ai_Cloudflare__execute", { code: "async () => cloudflare.request({ method: \"GET\", path: \"/zones\" })" }), []);
  assert.deepEqual([call("mcp__linear__create_issue", {}), call("mcp__linear__list_issues", {}), call("mcp__mag__start_session", {}), call("mcp__claude-in-chrome__computer", {})], [["Linear: create issue"], [], [], []]);
  assert.deepEqual(outsideIn([tool("a", 0, "Bash", { input: "git push" }), tool("b", 0, "Bash", { input: "git push" }), tool("c", 0, "Bash", { input: "npm publish", failed: true })]), ["pushed to git ×2"]);
});

test("settings switched in a row are one row with what holds at the end; a switch that failed stays a command", () => {
  const ran = (id: string, minute: number, text: string, printed?: string): ChatItem => ({ kind: "command", id, text, at: at(minute), ...(printed && { output: { text: printed, markdown: false } }) });
  const rows = rowsOf([
    said("answer", 0),
    ran("m1", 1, "/model haiku", "Set model to `Haiku 5.5` and saved as your default for new sessions"),
    ran("e1", 2, "/effort xhigh", "Set effort level to xhigh (saved as your default for new sessions): deeper reasoning"),
    ran("m2", 3, "/model opus", "Set model to `opus (claude-opus-5-6)`"),
    said("on", 4),
    ran("m3", 5, "/model claude-sonnet-5-6", "Set model to claude-sonnet-5-6"),
    ran("m4", 6, "/model opuss", "Model 'opuss' was not found"),
    ran("m5", 7, "/model opus"),
  ]);
  assert.deepEqual(rows.map(r => (r.kind === "settings" ? [r.id, r.at, r.model, r.effort] : r.kind === "item" && r.item.id)), [
    "answer",
    ["m1", at(3), "Opus 5.6", "xhigh"],
    "on",
    ["m3", at(5), "Sonnet 5.6", ""],
    "m4",
    "m5",
  ]);
  assert.deepEqual(rows.map(r => holds(r, "m2")), [false, true, false, false, false, false]);
  assert.deepEqual(rowsOf([ran("m", 1, "/model opus", "Set model to Opus 5.6 (1M context) for this session")]).map(r => r.kind === "settings" && r.model), ["Opus 5.6"]);
});

test("why Claude could not answer is seen, not folded away with the work", () => {
  assert.deepEqual(shapes([user("ask", 0), tool("a", 1), tool("b", 1), { kind: "note", id: "error", text: "API Error", at: at(2), failed: true }]), ["ask", "work(tools:a)", "error"]);
});

test("sessions nobody can name are counted", () => {
  const dids = [{ text: "read", session: "x" }, { text: "wrote to", session: "known" }, { text: "read", session: "y" }, { text: "read", session: "known" }, { text: "wrote to", session: "x" }];
  assert.deepEqual(knownDids(dids, id => (id === "known" ? "Stock" : "")).map(d => [d.text, d.session ?? ""]), [
    ["read 2 sessions", ""],
    ["wrote to", "known"],
    ["read", "known"],
    ["wrote to a session", ""],
  ]);
});

test("a question is found at the call that asked it, and at none when a subagent asked", () => {
  const asked = tool("t1", 0, "mcp__mag__ask_which_holds", { result: "The person sees both, as q0a1b2c. Their pick changes the files." });
  assert.equal(callThatAsked([user("hi", 0), asked], "q0a1b2c"), "t1");
  assert.equal(callThatAsked([user("hi", 0), asked], "q999999"), "");
});

test("where a conversation is read from is said in the open, also between steps; a session started there is a step when the copy does not name it", () => {
  const from: ChatItem = { kind: "note", id: "copy", text: "From mag's copy", source: "copy" };
  assert.deepEqual(shapes([user("ask", 0), tool("a", 1), tool("b", 2), from, tool("c", 3), tool("d", 4), said("done", 5)]), ["ask", "work(tools:a)", "copy", "work(tools:c)", "done"]);
  assert.deepEqual(shapes([user("ask", 0), tool("start", 1, "mcp__mag__start_session"), said("done", 2)]), ["ask", "tools:start", "done"]);
});

test("two decisions put before the person stand as their question, and as a step in a copy that has no result of it", () => {
  const which = (result: string, more: Partial<ChatTool> = {}) => tool("w", 1, "mcp__mag__ask_which_holds", { result, ...more });
  const asked = which("The person sees both, as q0a1b2c. Their pick changes the files.");
  assert.deepEqual(shapes([user("ask", 0), asked, said("done", 2)]), ["ask", "which:w", "done"]);
  assert.deepEqual(shapes([user("ask", 0), tool("a", 1), ...keptItems([asked]), said("done", 2)]), ["ask", "tools:a", "which:w", "done"]);
  assert.deepEqual(shapes([user("ask", 0), which(""), said("done", 2)]), ["ask", "tools:w", "done"]);
  // Asked already: the question stands where it was put first.
  assert.deepEqual(shapes([user("ask", 0), which("The person is asked about these two already."), said("done", 2)]), ["ask", "done"]);
});

test("a call without a result is still at work only in the turn that goes on: one of a turn before, or of a process that is gone, was cut off", () => {
  const open = { done: false };
  const items = [user("print", 1), tool("old", 2, "AskUserQuestion", open), user("go on", 5), tool("read", 6), tool("new", 7, "Bash", open)];
  const cutOff = (isInTurn: boolean) => markCutOff(items, isInTurn).flatMap(i => (i.kind === "tool" && i.cutOff ? [i.id] : []));
  assert.deepEqual(cutOff(true), ["old"]);
  assert.deepEqual(cutOff(false), ["old", "new"]);
  const whole = items.slice(3, 4);
  assert.equal(markCutOff(whole, false), whole);
});
