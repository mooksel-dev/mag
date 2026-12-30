import assert from "node:assert/strict";
import { test } from "node:test";
import { wakeText } from "./ends.ts";
import { NOTHING_NEEDED } from "./nothing-needed.ts";
import { outsideOf } from "./outside-steps.ts";
import { goOnText } from "./process-end.ts";
import type { ChatItem, ChatTool } from "./transcript.ts";
import { callThatAsked, didOf, holds, knownDids, outsideIn, rowsOf, workTime, type Row } from "./turns.ts";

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
  user(id, minute, wakeText([{ name: "Tales", place: "", end: { id: "e", at: at(minute), session: "s1", book: "s1", to: "c", wake: true, failed: false, text: "Done", given: false } }]));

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
  const goesOn = (minute: number) => user("on", minute, goOnText({ why: "mag", said: "", at: at(minute) }, { gaveWork: false }));
  assert.deepEqual(shapes([user("ask", 0), tool("a", 1), goesOn(2), tool("b", 3), said("answer", 4), ended("build", 5), said("more", 6)]), ["ask", "tools:a", "on", "tools:b", "answer", "build", "more"]);
  assert.deepEqual(shapes([user("ask", 0), goesOn(2), said("n", 3, NOTHING_NEEDED)]), ["ask", "on"]);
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
