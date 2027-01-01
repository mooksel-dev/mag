import { findMessages, myMessages, outcomes } from "./session-index.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Author } from "./journal.ts";
import { NEWS_MARK } from "./news.ts";
import { goOnText } from "./process-end.ts";
import { compactionsIn, parseTranscript, readTranscript, stepsSummary, toolSummary, toolTitle, toolVerb, transcriptReader, type ChatItem, type ChatTool, markAsked, takenBackAt } from "./transcript.ts";

const line = (value: unknown): string => JSON.stringify(value);

const TRANSCRIPT = [
  line({ type: "session-owner" }),
  line({ type: "user", uuid: "u1", timestamp: "t1", message: { role: "user", content: "Fix the tests" } }),
  line({ type: "user", uuid: "m1", isMeta: true, message: { role: "user", content: [{ type: "text", text: "reminder" }] } }),
  line({ type: "assistant", uuid: "a1", message: { content: [{ type: "thinking", thinking: "" }] } }),
  line({
    type: "assistant",
    uuid: "a2",
    message: { content: [{ type: "tool_use", id: "x1", name: "Bash", input: { command: "pnpm test\nmore", description: "Run the tests" } }] },
  }),
  line({ type: "assistant", uuid: "a3", message: { content: [{ type: "tool_use", id: "x2", name: "Edit", input: { file_path: "/a/b/c.ts", old_string: "x", new_string: "y" } }] } }),
  line({ type: "user", uuid: "r1", message: { content: [{ type: "tool_result", tool_use_id: "x1", content: "ok", is_error: true }] } }),
  line({ type: "assistant", uuid: "a4", isSidechain: true, message: { content: [{ type: "text", text: "a subagent" }] } }),
  line({
    type: "assistant",
    uuid: "a5",
    timestamp: "t5",
    message: {
      model: "claude-opus-5-5",
      usage: { input_tokens: 2, cache_creation_input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 50 },
      content: [{ type: "text", text: "**Done.**" }],
    },
  }),
  line({ type: "user", uuid: "c1", message: { content: "<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>opus</command-args>" } }),
  line({ type: "user", uuid: "o1", message: { content: "<local-command-stdout>## Context Usage\n\n\x1b[1m| a | b |\x1b[22m</local-command-stdout>" } }),
  line({ type: "user", uuid: "o2", message: { content: "<local-command-stdout></local-command-stdout>" } }),
  line({ type: "system", subtype: "local_command", uuid: "c2", content: "<command-name>/context</command-name>\n <command-args></command-args>" }),
  line({ type: "system", subtype: "local_command", uuid: "o3", content: "<local-command-stdout> \x1b[1mContext usage\x1b[22m ⛁ ⛁</local-command-stdout>" }),
  line({ type: "user", uuid: "m2", isMeta: true, message: { content: "## Context Usage\n\n| a | b |" } }),
  line({ type: "assistant", uuid: "s1", message: { model: "<synthetic>", usage: { input_tokens: 0 }, content: [{ type: "text", text: "No response requested." }] } }),
  line({ type: "user", uuid: "i1", message: { content: [{ type: "text", text: "[Request interrupted by user]" }] } }),
  "not json",
].join("\n");

test("chat: what was said and done, without thinking, reminders or subagents", () => {
  const items = parseTranscript(TRANSCRIPT);
  assert.deepEqual(
    items.map(i => i.kind),
    ["user", "tool", "tool", "assistant", "command", "command", "note"],
  );
  assert.deepEqual(items[0], { kind: "user", id: "u1", text: "Fix the tests", images: 0, at: "t1" });
  const bash = items[1];
  assert.ok(bash.kind === "tool");
  assert.equal(bash.summary, "Run the tests");
  assert.equal(bash.input, "pnpm test\nmore");
  assert.equal(bash.result, "ok");
  assert.equal(bash.failed, true);
  assert.equal(bash.done, true);
  const edit = items[2];
  assert.ok(edit.kind === "tool");
  assert.equal(edit.summary, "c.ts");
  assert.deepEqual(edit.edit, { before: "x", after: "y" });
  assert.equal(edit.done, false);
  assert.deepEqual(items[4], { kind: "command", id: "c1", text: "/model opus", at: "", output: { text: "## Context Usage\n\n| a | b |", markdown: false } });
  assert.deepEqual(items[5], { kind: "command", id: "c2", text: "/context", at: "", output: { text: "## Context Usage\n\n| a | b |", markdown: true } });
  assert.equal(items[6].kind === "note" && items[6].text, "Interrupted");
});

test("the context in use: the last real request, not a synthetic reply", () => {
  assert.deepEqual(readTranscript(TRANSCRIPT).usage, { tokens: 1002, model: "claude-opus-5-5", cached: { at: "t5", minutes: 60 } });
});

test("a tool call in one line", () => {
  assert.equal(toolSummary("Grep", { pattern: "foo", path: "/x/src" }), "foo in src");
  assert.equal(toolSummary("Bash", { command: "\n  ls -la\nmore" }), "ls -la");
  assert.equal(toolSummary("mcp__x__y", { query: "hello\nworld" }), "hello");
  assert.equal(toolSummary("AskUserQuestion", { questions: [{ question: "Which tone?" }] }), "Which tone?");
  assert.equal(toolSummary("ExitPlanMode", { plan: "# Plan\n**One**" }), "Plan");
});

test("what the harness puts in the person's place is not shown as their words", () => {
  const user = (uuid: string, content: unknown, extra = {}) => JSON.stringify({ type: "user", uuid, timestamp: "t", message: { role: "user", content }, ...extra });
  const done = "<task-notification>\n<task-id>x</task-id>\n<summary>Background command \"pnpm test\" completed</summary>\n</task-notification>";
  const items = parseTranscript(
    [
      user("1", done),
      user("2", [{ type: "text", text: done }], { origin: { kind: "task-notification" } }),
      user("3", "<system-reminder>\nonly for the model\n</system-reminder>"),
      user("4", [{ type: "text", text: "<system-reminder>\nnote\n</system-reminder>\nReal words" }]),
      user("5", "<bash-input>git status</bash-input>"),
      user("6", "<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>"),
      user("7", "What does <task-notification> mean?"),
    ].join("\n"),
  );
  const note = "“pnpm test” finished";
  assert.deepEqual(
    items.map(i => [i.kind, "text" in i ? i.text : ""]),
    [["note", note], ["note", note], ["user", "Real words"], ["command", "! git status"], ["user", "What does <task-notification> mean?"]],
  );
  assert.deepEqual(items[3]?.kind === "command" && items[3].output, { text: "clean", markdown: false });
});

test("the index: what came out, the person's messages, and a search over both sides", () => {
  const line = (type: string, uuid: string, content: unknown) => JSON.stringify({ type, uuid, timestamp: "2026-12-22T10:00:00Z", message: { role: type, content } });
  const call = (id: string, name: string, input: unknown, result: string) => [
    line("assistant", `a${id}`, [{ type: "tool_use", id, name, input }]),
    line("user", `r${id}`, [{ type: "tool_result", tool_use_id: id, content: result }]),
  ];
  const items = parseTranscript(
    [
      line("user", "u1", "Write the notes"),
      ...call("1", "Write", { file_path: "/x/notes.md", content: "n" }, "ok"),
      ...call("2", "Bash", { command: "gh pr create --fill" }, "https://github.com/me/repo/pull/7"),
      ...call("3", "Edit", { file_path: "/x/notes.md", old_string: "n", new_string: "m" }, "ok"),
      ...call("4", "Bash", { command: "gh pr list" }, "https://github.com/me/repo/pull/1"),
      line("assistant", "a9", [{ type: "text", text: "The notes are written." }]),
    ].join("\n"),
  );
  assert.deepEqual(outcomes(items).map(o => o.name), ["notes.md", "me/repo#7"]);
  assert.deepEqual(myMessages(items).map(m => m.text), ["Write the notes"]);
  assert.deepEqual(findMessages(items, "NOTES").map(m => m.mine), [false, true]);
});

test("what another session or a program wrote is found, but is no message of the person", () => {
  const items = parseTranscript(
    [
      line({ type: "user", uuid: "u1", message: { content: "Order more paper" } }),
      line({ type: "user", uuid: "u2", message: { content: "[Written by the agent of the session \"Shop\", not by the person]\n\nThe paper is here" } }),
      line({ type: "user", uuid: "u3", promptSource: "sdk", message: { content: "Count the paper" } }),
    ].join("\n"),
  );
  assert.deepEqual(myMessages(items).map(m => m.id), ["u1"]);
  assert.deepEqual(findMessages(items, "paper").map(m => [m.text, m.mine]), [["Count the paper", false], ["The paper is here", false], ["Order more paper", true]]);
});

test("the recipe of a schedule and the work another session gave are found, but are no messages of the person", () => {
  const note = (by: Author) => ({ message: "", by, receipts: [], briefs: [], started: [] });
  const items = parseTranscript(["Count the paper", "Count the envelopes", "Count the stamps", "Count the pens"].map((content, i) => line({ type: "user", uuid: `u${i}`, message: { content } })).join("\n"));
  const notes = { u0: note("schedule"), u1: note("agent"), u2: note("owner") };
  assert.deepEqual(myMessages(items, notes).map(m => m.id), ["u3", "u2"]);
  assert.deepEqual(findMessages(items, "count", notes).map(m => [m.id, m.mine]), [["u3", true], ["u2", true], ["u1", false], ["u0", false]]);
});

test("the message with which mag has a session go on is no message of the person, and is not found", () => {
  const items = parseTranscript(
    [
      line({ type: "user", uuid: "u1", message: { content: "Count the paper once the shop is closed" } }),
      line({ type: "user", uuid: "u2", message: { content: goOnText({ why: "mag", said: "", at: "" }, { gaveWork: false }) } }),
    ].join("\n"),
  );
  assert.deepEqual(myMessages(items).map(m => m.id), ["u1"]);
  assert.deepEqual(findMessages(items, "closed").map(m => m.id), ["u1"]);
});

test("a run of steps in one line, and a word for each", () => {
  const step = (name: string, done = true) => ({ kind: "tool", id: name, name, summary: "", input: "", path: "", startedAt: "", tookMs: 0, edit: null, result: "", failed: false, done }) as unknown as ChatTool;
  assert.equal(stepsSummary([step("Read"), step("Read"), step("Bash"), step("mcp__x__get_page")]), "4 steps · read 2 files, ran a command");
  assert.deepEqual([toolVerb(step("Bash", false)), toolVerb(step("mcp__x__get_page"))], ["Running", "X: get page"]);
  assert.equal(toolVerb(step("mcp__claude_ai_Cloudflare__execute")), "Cloudflare: execute");
  const start = step("mcp__mag__start_session");
  assert.deepEqual([toolVerb({ ...start, result: "Started 1234abcd-1 in x." }), toolVerb({ ...start, result: "Proposed to the person, not done: they see it." })], ["Started", "Proposed"]);
  const waits = step("mcp__mag__needs_person");
  const said = ["They see it until you call this again.", "Nothing waits for them now.", "Taken off there."];
  assert.deepEqual(said.map(result => toolVerb({ ...waits, result })), ["Asked you", "Took a question off", "Took a question off"]);
  assert.deepEqual([toolTitle("mcp__claude_ai_Linear__get_issue"), toolTitle("Bash")], ["claude ai Linear: get issue", "Bash"]);
});

test("a message sent while the session worked is in the chat", () => {
  const queued = (uuid: string, prompt: unknown, kind?: string) =>
    JSON.stringify({ type: "attachment", uuid, timestamp: "t", attachment: { type: "queued_command", prompt, ...(kind && { origin: { kind } }) } });
  const items = parseTranscript(
    [queued("1", "And this", "human"), queued("2", [{ type: "text", text: "And that" }]), queued("3", "psst", "peer"), JSON.stringify({ type: "attachment", uuid: "4", attachment: { type: "other" } })].join("\n"),
  );
  assert.deepEqual(items.map(i => [i.kind, "text" in i ? i.text : ""]), [["user", "And this"], ["user", "And that"], ["note", "A message from another session."]]);
});

test("a call the person is asked about waits; one beside it runs", () => {
  const call = (id: string, command: string) => ({ type: "tool_use", id, name: "Bash", input: { command } });
  const items = parseTranscript(JSON.stringify({ type: "assistant", uuid: "1", timestamp: "t", message: { content: [call("a", "ls"), call("b", "rm x")] } }));
  const marked = markAsked(items, [{ tool: "Bash", input: { command: "rm x" } }]);
  assert.deepEqual(marked.map(i => i.kind === "tool" && i.asked), [undefined, true]);
  assert.equal(markAsked(items, []), items);
  // Asked again after a restart, in the same words: only the last one waits.
  const twice = parseTranscript(JSON.stringify({ type: "assistant", uuid: "1", timestamp: "t", message: { content: [call("a", "rm x"), call("b", "rm x")] } }));
  assert.deepEqual(markAsked(twice, [{ tool: "Bash", input: { command: "rm x" } }]).map(i => i.kind === "tool" && i.asked), [undefined, true]);

  const long = "x".repeat(9000);
  const cut = parseTranscript(JSON.stringify({ type: "assistant", uuid: "1", timestamp: "t", message: { content: [call("a", long)] } }));
  assert.deepEqual(markAsked(cut, [{ tool: "Bash", input: { command: long } }]).map(i => i.kind === "tool" && i.asked), [true]);
});

test("a question waits also when the harness gives its hook the fields in another order than they were written in", () => {
  // As Claude Code 2.1.358 has them in its transcript, and in its hook.
  const written = (question: string, label: string) => ({ questions: [{ question, header: "Door", multiSelect: false, options: [{ label, description: "As the sign" }] }] });
  const inHook = (question: string, label: string) => ({ questions: [{ question, header: "Door", options: [{ label, description: "As the sign" }], multiSelect: false }] });
  for (const label of ["Green", "Green ".repeat(2000)]) {
    const calls = [["a", "Which door?"], ["b", "Which colour?"]].map(([id, question = ""]) => ({ type: "tool_use", id, name: "AskUserQuestion", input: written(question, label) }));
    const items = parseTranscript(line({ type: "assistant", uuid: "1", timestamp: "t", message: { content: calls } }));
    assert.deepEqual(markAsked(items, [{ tool: "AskUserQuestion", input: inHook("Which door?", label) }]).map(i => i.kind === "tool" && i.asked), [true, undefined]);
  }
});

test("what an agent of the session asks marks no step of the session's own that only reads the same", () => {
  const calls = [
    { type: "tool_use", id: "a", name: "Bash", input: { command: "pnpm test", description: "Run the tests" } },
    { type: "tool_use", id: "b", name: "mcp__shop__count", input: { shelf: 1 } },
  ];
  const items = parseTranscript(line({ type: "assistant", uuid: "1", timestamp: "t", message: { content: calls } }));
  const asks = [
    { tool: "Bash", input: { command: "pnpm test --watch", description: "Run the tests" } },
    { tool: "mcp__shop__count", input: { shelf: 2 } },
  ];
  assert.deepEqual(markAsked(items, asks), items);
});

test("a call that was stopped with its session was cut off, and did not fail", () => {
  const answered = (id: string, name: string, input: object, content: string) => [
    line({ type: "assistant", uuid: `c-${id}`, timestamp: "t", message: { content: [{ type: "tool_use", id, name, input }] } }),
    line({ type: "user", uuid: `r-${id}`, timestamp: "t", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: true, content }] } }),
  ];
  // What Claude Code 2.1.358 writes: as it is closed, or when the conversation goes on.
  const killed = "This command was cut off: it was killed while Claude Code was shutting down, so any exit code comes from the kill, not from the command. It will not be rerun automatically and may be half done.";
  const items = parseTranscript([
    ...answered("question", "AskUserQuestion", { questions: [{ question: "Green or blue?" }] }, "[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown. Check whether it took effect before relying on it or running it again.]"),
    ...answered("command", "Bash", { command: "sweep" }, `Exit code 137\nhalf of the floor\n\n${killed}`),
    ...answered("agent", "Agent", { description: "Count the lamps" }, "[Agent call interrupted: the process running this conversation stopped before this agent finished, so it returned no result. Nobody asked it to stop.]"),
    ...answered("memory", "Bash", { command: "count" }, "Exit code 137\nKilled: 9"),
    ...answered("quoted", "Bash", { command: "cat notes.md" }, `cat: lamps.md: No such file\n> ${killed}`),
  ].join("\n"));
  const how = (i: ChatItem) => i.kind === "tool" && (i.cutOff ? "cut off" : i.failed ? "failed" : i.done);
  assert.deepEqual(items.map(how), ["cut off", "cut off", "cut off", "failed", "failed"]);
  assert.deepEqual(items.map(i => i.kind === "tool" && [i.done, i.failed]), [[false, false], [false, false], [false, false], [true, true], [true, true]]);
  // How far the command came is there to read; of the agent no line says how it ended.
  assert.match(items[1]?.kind === "tool" ? items[1].result : "", /half of the floor/);
  assert.equal(items[2]?.kind === "tool" && items[2].agent?.end, undefined);
});

test("a call is timed from when its answer was whole, not while the next calls were being written", () => {
  const use = (id: string, at: string) =>
    JSON.stringify({ type: "assistant", uuid: id, timestamp: `2026-12-22T09:${at}Z`, message: { id: "answer", content: [{ type: "tool_use", id, name: "Bash", input: { command: "ls" } }] } });
  const result = (id: string, at: string) =>
    JSON.stringify({ type: "user", uuid: `r${id}`, timestamp: `2026-12-22T09:${at}Z`, message: { content: [{ type: "tool_result", tool_use_id: id, content: "" }] } });
  const { items } = readTranscript([use("a", "30:00"), use("b", "32:00"), result("a", "32:02"), result("b", "32:05")].join("\n"));
  assert.deepEqual(items.map(i => i.kind === "tool" && i.tookMs), [2000, 5000]);
});

test("a command without a description is named by its first line that does something", () => {
  const name = (command: string) => toolSummary("Bash", { command });
  assert.equal(name("\n# ---- map\ncd /a/b\ncat > x <<E"), "cat > x <<E");
  assert.equal(name("cd /a/b && pnpm test"), "pnpm test");
  assert.equal(name("# only this"), "# only this");
  assert.equal(toolSummary("ToolSearch", { query: "select:mcp__chrome__navigate,Monitor" }), "2 tools");
});

test("a drawing keeps all it was drawn with, and is named by its title", () => {
  const code = `<svg>${"x".repeat(9000)}</svg>`;
  const [item] = parseTranscript(
    line({ type: "assistant", uuid: "d", timestamp: "t", message: { content: [{ type: "tool_use", id: "d1", name: "mcp__mag__draw", input: { code, title: "How a mail goes" } }] } }),
  );
  assert.ok(item?.kind === "tool");
  assert.equal(item.drawing, code);
  assert.equal(item.summary, "How a mail goes");
  assert.equal(toolVerb(item), "Drawing");
});

test("what a hook told the model shows only when it is news of decisions", () => {
  const told = (content: unknown) => parseTranscript(line({ type: "attachment", uuid: "h", attachment: { type: "hook_additional_context", content } }));
  const news = `${NEWS_MARK}\n"Shop" (/d.md):\n- now holds: **SQLite.** One process writes. ^a1b2\n- no longer holds: Postgres. ^c3d4 (instead: ^a1b2)\n- no longer holds: SQLite. ^e5f6`;
  assert.deepEqual(told([news]), [{ kind: "note", id: "h", at: "", text: "Was told what changed: SQLite. · no longer: Postgres." }]);
  assert.equal(told(news).length, 1);
  assert.deepEqual(told(["mag: earlier messages of the person"]), []);
});

test("a compaction is one note, whoever asked for it, and how full the chat is stays unknown until the next answer", () => {
  const user = (uuid: string, content: string, more = {}) => ({ type: "user", uuid, timestamp: "t", message: { role: "user", content }, ...more });
  const command = (args = "") => `<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args>${args}</command-args>`;
  const answer = (uuid: string, tokens: number) => ({ type: "assistant", uuid, message: { role: "assistant", model: "haiku", content: [{ type: "text", text: "ok" }], usage: { input_tokens: tokens } } });
  const summary = user("s", "This session is being continued…", { isCompactSummary: true });
  const done = user("o", "<local-command-stdout>\u001b[2mCompacted (ctrl+o to see full summary)\u001b[22m\nPreCompact [http://127.0.0.1:1/event] completed successfully</local-command-stdout>");
  const read = (...lines: readonly object[]) => readTranscript(lines.map(l => JSON.stringify(l)).join("\n"));
  const shown = (r: ReturnType<typeof read>) => r.items.map(i => (i.kind === "tool" ? i.name : i.kind === "left" ? "" : i.text));

  const plain = read(answer("a", 210_000), summary, user("c", command()), done);
  assert.deepEqual(shown(plain), ["ok", "Compacted"]);
  assert.deepEqual([plain.usage, compactionsIn(plain.items)], [{ tokens: 0, model: "haiku" }, 1]);
  assert.equal(read(answer("a", 210_000), summary, answer("b", 45_000)).usage.tokens, 45_000);
  // What the person asked to keep stays in sight.
  assert.deepEqual(shown(read(summary, user("c", command("keep the prices")), done)), ["Compacted", "/compact keep the prices"]);
  // One that did nothing says why.
  const cancelled = read(answer("a", 210_000), user("c", command()), { type: "system", subtype: "local_command", uuid: "x", content: "<local-command-stdout>Compaction canceled.</local-command-stdout>" });
  assert.deepEqual(shown(cancelled), ["ok", "/compact"]);
  const last = cancelled.items.at(-1);
  assert.equal(last?.kind === "command" && last.output?.text, "Compaction canceled.");
  assert.deepEqual([cancelled.usage.tokens, compactionsIn(cancelled.items)], [210_000, 1]);
});

test("how long the provider keeps the chat is what the last request that added to it says", () => {
  const answer = (timestamp: string, cache?: object) => ({ type: "assistant", uuid: timestamp, timestamp, message: { model: "haiku", content: [], usage: { input_tokens: 9, ...(cache && { cache_creation: cache }) } } });
  const cached = (...lines: readonly object[]) => readTranscript(lines.map(l => JSON.stringify(l)).join("\n")).usage.cached;
  const short = answer("t1", { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 40 });
  assert.deepEqual(cached(short), { at: "t1", minutes: 5 });
  assert.deepEqual(cached(short, answer("t2", { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 })), { at: "t2", minutes: 5 });
  assert.deepEqual(cached(short, answer("t3", { ephemeral_1h_input_tokens: 40 })), { at: "t3", minutes: 60 });
  assert.deepEqual(cached(answer("t4")), { at: "t4", minutes: 60 });
});

test("a prompt behind a command is told from a command of the harness, and a request that failed from an answer", () => {
  const read = (...lines: readonly object[]) => parseTranscript(lines.map(l => JSON.stringify({ timestamp: "t", ...l })).join("\n"));
  const user = (uuid: string, content: string, more = {}) => ({ type: "user", uuid, message: { role: "user", content }, ...more });
  const synthetic = (uuid: string, text: string, isApiErrorMessage: boolean) => ({ type: "assistant", uuid, isApiErrorMessage, message: { model: "<synthetic>", content: [{ type: "text", text }] } });
  const items = read(
    user("p", "<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>the shop</command-args>"),
    user("m", "# Review what changed", { isMeta: true }),
    synthetic("e", "API Error: Overloaded", true),
    synthetic("f", "No response requested.", false),
    user("o", "<local-command-stdout>Nobody asked</local-command-stdout>"),
  );
  assert.deepEqual(items, [
    { kind: "command", id: "p", at: "t", text: "/review the shop", prompt: true },
    { kind: "note", id: "e:0", text: "API Error: Overloaded", at: "t", failed: true },
    { kind: "note", id: "o", text: "Nobody asked", at: "t" },
  ]);
});

test("what ended in the background is said in words, not as the harness puts it", () => {
  const note = (summary: string) => {
    const [item] = parseTranscript(line({ type: "user", uuid: "n", timestamp: "t", message: { role: "user", content: `<task-notification>\n<summary>${summary}</summary>\n</task-notification>` } }));
    return item?.kind === "note" && item.task ? item.text : "";
  };
  assert.equal(note("Background command \"Run the suite\" completed (exit code 0)"), "“Run the suite” finished");
  assert.equal(note("Background command \"until curl x &gt; y &amp;&amp; z\ndo it\ndone\" failed with exit code 1"), "“until curl x > y && z” did not work out: exit code 1");
  assert.equal(note("Background command \"Dev server\" failed with exit code 143"), "“Dev server” was stopped");
  assert.equal(note("Agent \"Opus: how the day went\" finished"), "The agent “Opus: how the day went” finished");
  assert.equal(note("Agent \"A\" failed: Agent terminated early due to an API error"), "The agent “A” did not work out: Agent terminated early due to an API error");
  assert.equal(note("Something else happened"), "Something else happened");
});

test("a message stopped before its answer began is not in the chat once another follows, as it is not in the conversation", () => {
  const at = (second: number): string => `2030-01-01T10:00:${String(second).padStart(2, "0")}.000Z`;
  const user = (uuid: string, parentUuid: string | null, content: unknown, second = 0) => line({ type: "user", uuid, parentUuid, timestamp: at(second), message: { role: "user", content } });
  const answer = (uuid: string, parentUuid: string) => line({ type: "assistant", uuid, parentUuid, timestamp: at(9), message: { id: uuid, role: "assistant", model: "m", content: [{ type: "text", text: "Done" }] } });
  const told = (parentUuid: string) => line({ type: "attachment", uuid: `h${parentUuid}`, parentUuid, attachment: { type: "environment" } });
  const wentBack = line({ type: "last-prompt", leafUuid: "0", explicit: true });
  const words = (...lines: readonly string[]) => parseTranscript(lines.join("\n")).flatMap(i => (i.kind === "user" ? [i.text] : i.kind === "assistant" ? ["…"] : []));
  const talk = [user("a", null, "Hello"), told("a"), answer("b", "ha")];
  assert.deepEqual(words(...talk, user("c", "b", "Order paper"), told("c"), user("d", "b", "Order paper and ink"), wentBack, answer("e", "d")), ["Hello", "…", "Order paper and ink", "…"]);
  // The first of a conversation: the next one follows what the harness wrote behind it.
  assert.deepEqual(words(user("a", null, "Order paper"), told("a"), user("c", "ha", "Order ink"), wentBack, answer("e", "c")), ["Order ink", "…"]);
  // Left without an answer by a crash: it was said.
  assert.deepEqual(words(user("a", null, "Order paper"), told("a"), user("c", "ha", "Order ink"), answer("e", "c")), ["Order paper", "Order ink", "…"]);
  assert.deepEqual(words(...talk, user("c", "b", "Order paper"), user("d", "b", "And ink"), user("e", "d", "And glue")), ["Hello", "…", "And ink", "And glue"]);

  const stopped = (...lines: readonly string[]) => takenBackAt(parseTranscript([...talk, ...lines].join("\n")), Date.parse(at(20)))?.text;
  assert.equal(stopped(user("c", "b", "Order paper", 10), told("c")), "Order paper");
  assert.equal(stopped(user("c", "b", "Order paper", 10), answer("d", "c")), undefined);
  // Another one waited: the harness leaves this one, says that it was interrupted, and goes on with that.
  const mark = (second: number) => user("i", "c", [{ type: "text", text: "[Request interrupted by user]" }], second);
  assert.equal(stopped(user("c", "b", "Order paper", 10), mark(20), user("q", "i", "And ink", 20)), undefined);
  assert.equal(stopped(user("c", "b", "Order paper", 10), mark(15), user("q", "i", "And ink", 15)), "And ink");
});

test("what a conversation went back from stands in one item where it was, and nothing of it is taken for said", () => {
  const user = (uuid: string, parentUuid: string | null, content: unknown) => line({ type: "user", uuid, parentUuid, timestamp: `at ${uuid}`, message: { role: "user", content } });
  const answer = (uuid: string, parentUuid: string, content: unknown = [{ type: "text", text: `Answer ${uuid}` }]) => line({ type: "assistant", uuid, parentUuid, timestamp: `at ${uuid}`, message: { id: uuid, role: "assistant", model: "m", content } });
  const over = (uuid: string, parentUuid: string) => line({ type: "system", subtype: "turn_duration", uuid, parentUuid });
  const wentBack = line({ type: "last-prompt", leafUuid: "0", explicit: true });
  type Shown = string | readonly Shown[];
  const shown = (items: ReturnType<typeof parseTranscript>): readonly Shown[] => items.map(i => (i.kind === "left" ? shown(i.items) : i.kind === "tool" ? i.name : i.text));
  const read = (...lines: readonly string[]) => shown(parseTranscript(lines.join("\n")));
  const talk = [user("a", null, "Order paper"), answer("b", "a"), over("c", "b"), user("d", "c", "Order ink"), answer("e", "d"), over("f", "e")];
  assert.deepEqual(read(...talk, user("g", "c", "Order glue"), wentBack, answer("h", "g")), ["Order paper", "Answer b", ["Order ink", "Answer e"], "Order glue", "Answer h"]);
  // Once more to the same place: one line for both. To the very start: a line after the message says so.
  const again = [...talk, user("g", "c", "Order glue"), wentBack, answer("h", "g"), over("i", "h")];
  assert.deepEqual(read(...again, user("j", "c", "Order tape"), wentBack), ["Order paper", "Answer b", ["Order ink", "Answer e", "Order glue", "Answer h"], "Order tape"]);
  assert.deepEqual(read(...talk, user("g", "f", "Order glue"), wentBack, answer("h", "g")), [["Order paper", "Answer b", "Order ink", "Answer e"], "Order glue", "Answer h"]);
  // With a command as the next message, and into the middle of a turn, whose late result finds no call.
  assert.deepEqual(read(...talk, user("g", "c", "<command-message>tidy</command-message>\n<command-name>/tidy</command-name>"), wentBack), ["Order paper", "Answer b", ["Order ink", "Answer e"], "/tidy"]);
  const call = (uuid: string, parentUuid: string) => answer(uuid, parentUuid, [{ type: "tool_use", id: `t${uuid}`, name: "Bash", input: {} }]);
  const result = (uuid: string, parentUuid: string, of: string) => user(uuid, parentUuid, [{ type: "tool_result", tool_use_id: `t${of}`, content: "ok" }]);
  const middle = line({ type: "attachment", uuid: "m", parentUuid: "l", timestamp: "at m", attachment: { type: "queued_command", prompt: "And tape" } });
  assert.deepEqual(read(user("j", null, "Count"), call("k", "j"), result("l", "k", "k"), middle, call("n", "m"), user("o", "l", "And glue"), result("p", "n", "n")), ["Count", "Bash", ["And tape", "Bash"], "And glue"]);
  // Two calls at once, their results in any order: nobody went back.
  assert.deepEqual(read(user("j", null, "Count"), call("k", "j"), call("q", "k"), result("r", "k", "k"), user("o", "r", "And glue")), ["Count", "Bash", "Bash", "And glue"]);
});

// An agent the session sends: what its call says of it comes from several lines, as the harness writes them.
const sends = (id: string, description: string, at: string) =>
  line({ type: "assistant", uuid: `s-${id}`, timestamp: at, message: { id: `m-${id}`, content: [{ type: "tool_use", id, name: "Agent", input: { description, prompt: "Count them." } }] } });
const launched = (call: string, agent: string, at: string) =>
  line({
    type: "user",
    uuid: `l-${call}`,
    timestamp: at,
    message: { content: [{ type: "tool_result", tool_use_id: call, content: [{ type: "text", text: `Async agent launched successfully.\nagentId: ${agent} (internal ID)` }] }] },
    toolUseResult: { isAsync: true, status: "async_launched", agentId: agent },
  });
const notice = (agent: string, call: string, status: string, summary: string, usage = "") =>
  `<task-notification>\n<task-id>${agent}</task-id>\n<tool-use-id>${call}</tool-use-id>\n<status>${status}</status>\n<summary>${summary}</summary>\n${usage}</task-notification>`;
const USAGE = "<usage><subagent_tokens>900</subagent_tokens><tool_uses>41</tool_uses><duration_ms>720000</duration_ms></usage>\n";
const queued = (content: string, at: string) => line({ type: "queue-operation", operation: "enqueue", timestamp: at, content });
const agentOf = (source: string, call: string) => {
  const tool = parseTranscript(source).find(i => i.kind === "tool" && i.id === call);
  assert.ok(tool?.kind === "tool" && tool.agent);
  return tool.agent;
};

test("an agent in the background: its call says its id once it starts, and how it ended when the harness says so", () => {
  const start = [line({ type: "user", uuid: "u1", timestamp: "2026-12-29T10:00:00Z", message: { content: "Count the stock" } }), sends("c1", "Count the shelves", "2026-12-29T10:00:01Z")];
  assert.deepEqual(agentOf(start.join("\n"), "c1"), { id: "", background: false });
  const going = [...start, launched("c1", "a1", "2026-12-29T10:00:02Z")];
  assert.deepEqual(agentOf(going.join("\n"), "c1"), { id: "a1", background: true });
  const done = [...going, queued(notice("a1", "c1", "completed", "Agent \"Count the shelves\" finished", USAGE), "2026-12-29T10:12:02Z")];
  assert.deepEqual(agentOf(done.join("\n"), "c1"), { id: "a1", background: true, end: { at: "2026-12-29T10:12:02Z", how: "finished", why: "" }, steps: 41, ms: 720000 });
  // The model is told a moment later, in the same words: the first one stands.
  const told = [...done, line({ type: "user", uuid: "n1", timestamp: "2026-12-29T10:12:09Z", origin: { kind: "task-notification" }, message: { content: notice("a1", "c1", "completed", "Agent \"Count the shelves\" finished", USAGE) } })];
  assert.equal(agentOf(told.join("\n"), "c1").end?.at, "2026-12-29T10:12:02Z");
  assert.deepEqual(parseTranscript(told.join("\n")).at(-1), { kind: "note", id: "n1", text: "The agent “Count the shelves” finished", at: "2026-12-29T10:12:09Z", task: true, call: "c1" });
});

test("an agent that failed or was stopped says so, and why", () => {
  const start = [sends("c1", "Check the \"till\"", "2026-12-29T10:00:01Z"), launched("c1", "a1", "2026-12-29T10:00:02Z")];
  const failed = [...start, queued(notice("a1", "c1", "failed", "Agent \"Check the \"till\"\" failed: Agent terminated early due to an API error: the limit is hit\nmore"), "2026-12-29T10:05:00Z")];
  assert.deepEqual(agentOf(failed.join("\n"), "c1").end, { at: "2026-12-29T10:05:00Z", how: "failed", why: "Agent terminated early due to an API error: the limit is hit" });
  const killed = [...start, queued(notice("a1", "c1", "killed", "Agent \"Check the \"till\"\" was stopped"), "2026-12-29T10:05:00Z")];
  assert.deepEqual(agentOf(killed.join("\n"), "c1").end, { at: "2026-12-29T10:05:00Z", how: "stopped", why: "" });
  // Of all that were at work when the session was closed Claude Code 2.1.358 tells in one notice, when the session goes on.
  const names = "\"Check the till\" (a1), \"Count the coins\" (a2)";
  const lost = `<task-notification>\n<task-id>a1</task-id>\n<task-id>a2</task-id>\n<status>stopped</status>\n<summary>2 background agents didn't finish before the previous session ended: ${names}.</summary>\n<note>No completion record was found for them in the previous session.</note>\n</task-notification>`;
  const two = [...start, sends("c2", "Count the coins", "2026-12-29T10:00:03Z"), launched("c2", "a2", "2026-12-29T10:00:04Z"), queued(lost, "2026-12-29T10:05:00Z")].join("\n");
  assert.deepEqual(["c1", "c2"].map(call => agentOf(two, call).end), ["c1", "c2"].map(() => ({ at: "2026-12-29T10:05:00Z", how: "stopped", why: "" })));
  // Something else that ended in the background is no agent's end.
  const shell = [...start, queued("<task-notification>\n<task-id>b7</task-id>\n<status>completed</status>\n<summary>Background command \"pnpm dev\" completed</summary>\n</task-notification>", "2026-12-29T10:05:00Z")];
  assert.equal(agentOf(shell.join("\n"), "c1").end, undefined);
});

test("an agent the session waits for ends with its call's result", () => {
  const start = [sends("c1", "Count the coins", "2026-12-29T10:00:01Z")];
  const result = (content: string, isError: boolean, toolUseResult?: unknown) =>
    line({ type: "user", uuid: "r1", timestamp: "2026-12-29T10:03:01Z", message: { content: [{ type: "tool_result", tool_use_id: "c1", content, is_error: isError }] }, toolUseResult });
  const done = [...start, result("Forty coins.", false, { status: "completed", agentId: "a9", totalToolUseCount: 7, totalDurationMs: 180000 })];
  assert.deepEqual(agentOf(done.join("\n"), "c1"), { id: "a9", background: false, end: { at: "2026-12-29T10:03:01Z", how: "finished", why: "" }, steps: 7, ms: 180000 });
  const failed = [...start, result("Agent terminated early due to an API error: the limit is hit", true, "Agent terminated early")];
  assert.deepEqual(agentOf(failed.join("\n"), "c1").end, { at: "2026-12-29T10:03:01Z", how: "failed", why: "Agent terminated early due to an API error: the limit is hit" });
  const stopped = [...start, result("The user doesn't want to proceed with this tool use.", true)];
  assert.equal(agentOf(stopped.join("\n"), "c1").end?.how, "stopped");
});

test("an agent that is written to again works again, and its next end is told under the call that wrote to it", () => {
  const first = [sends("c1", "Count the shelves", "2026-12-29T10:00:01Z"), launched("c1", "a1", "2026-12-29T10:00:02Z"), queued(notice("a1", "c1", "completed", "Agent \"Count the shelves\" finished", USAGE), "2026-12-29T10:12:02Z")];
  const again = [...first, line({ type: "assistant", uuid: "s2", timestamp: "2026-12-29T10:20:00Z", message: { content: [{ type: "tool_use", id: "c2", name: "SendMessage", input: { to: "a1", message: "And the cellar?" } }] } })];
  assert.deepEqual(agentOf(again.join("\n"), "c1"), { id: "a1", background: true });
  const ended = [...again, queued(notice("a1", "c2", "failed", "Agent \"Count the shelves\" failed: no light in the cellar"), "2026-12-29T10:25:00Z")];
  assert.deepEqual(agentOf(ended.join("\n"), "c1").end, { at: "2026-12-29T10:25:00Z", how: "failed", why: "no light in the cellar" });
});

test("an agent's own file is its conversation: its task was said to it, its report is its answer", () => {
  const own = (value: Record<string, unknown>) => line({ isSidechain: true, agentId: "a1", ...value });
  const file = [
    // What the person said to the session, passed on by the harness: nobody said it to the agent.
    own({ type: "attachment", uuid: "f1", attachment: { type: "queued_command", prompt: "Count the stock, I am in a hurry", isMeta: true, origin: { kind: "unclassified" }, forwardedIntent: { source: "typed" } } }),
    own({ type: "user", uuid: "u1", timestamp: "2026-12-29T10:00:02Z", message: { content: "Count the shelves and say how many are empty." } }),
    own({ type: "user", uuid: "m1", isMeta: true, message: { content: "<system-reminder>Your final report is delivered through SubagentHandback.</system-reminder>" } }),
    own({ type: "assistant", uuid: "a1", timestamp: "2026-12-29T10:00:03Z", message: { content: [{ type: "tool_use", id: "x1", name: "Bash", input: { command: "ls shelves" } }] } }),
    own({ type: "user", uuid: "r1", timestamp: "2026-12-29T10:00:04Z", message: { content: [{ type: "tool_result", tool_use_id: "x1", content: "a b c" }] } }),
    own({ type: "assistant", uuid: "a2", timestamp: "2026-12-29T10:00:05Z", message: { content: [{ type: "tool_use", id: "x2", name: "Agent", input: { description: "Count the cellar" } }] } }),
    own({ type: "user", uuid: "r2", timestamp: "2026-12-29T10:00:06Z", message: { content: [{ type: "tool_result", tool_use_id: "x2", content: "Async agent launched successfully.\nagentId: a2 (internal ID)" }] } }),
    // In an agent's file the end of one it sent stands only as it was told to it.
    own({ type: "attachment", uuid: "n1", timestamp: "2026-12-29T10:04:00Z", attachment: { type: "queued_command", prompt: notice("a2", "x2", "completed", "Agent \"Count the cellar\" finished"), origin: { kind: "task-notification" } } }),
    own({ type: "assistant", uuid: "a3", timestamp: "2026-12-29T10:05:00Z", message: { content: [{ type: "tool_use", id: "x3", name: "SubagentHandback", input: { message: "Three shelves, one of them empty." } }] } }),
    own({ type: "user", uuid: "r3", timestamp: "2026-12-29T10:05:01Z", message: { content: [{ type: "tool_result", tool_use_id: "x3", content: "Report delivered." }] } }),
    line({ isSidechain: true, agentId: "a2", type: "assistant", uuid: "o1", message: { content: [{ type: "text", text: "another agent's" }] } }),
  ].join("\n");
  const reader = transcriptReader({ agent: "a1" });
  file.split("\n").forEach(reader.line);
  const items = reader.read().items;
  assert.deepEqual(items.map(i => i.kind), ["user", "tool", "tool", "note", "assistant"]);
  assert.equal(items[0]?.kind === "user" && items[0].text, "Count the shelves and say how many are empty.");
  const sent = items[2];
  assert.ok(sent?.kind === "tool");
  assert.deepEqual(sent.agent, { id: "a2", background: true, end: { at: "2026-12-29T10:04:00Z", how: "finished", why: "" }, steps: undefined, ms: undefined });
  assert.deepEqual(items.at(-1), { kind: "assistant", id: "a3:0", text: "Three shelves, one of them empty.", at: "2026-12-29T10:05:00Z" });
  // The session's own file takes none of it.
  assert.deepEqual(parseTranscript(file), []);
});

test("a refusal of the usage limit says until when, from either place, and any other error says nothing of it", () => {
  const until = 1_900_000_000;
  const said = (more: object) => {
    const [item] = parseTranscript(line({ type: "assistant", uuid: "e1", isApiErrorMessage: true, error: "rate_limit", apiErrorStatus: 429, message: { model: "<synthetic>", content: [{ type: "text", text: "You've hit your limit" }] }, ...more }));
    return item?.kind === "note" ? item.limit?.until : undefined;
  };
  const at = new Date(until * 1000).toISOString();
  const params = { rate_limit_info: { resetsAt: until, rateLimitType: "seven_day" } };
  assert.equal(said({ quotaLimits: { resetsAt: until }, apiErrorParams: params }), at);
  assert.equal(said({ quotaLimits: { resetsAt: until } }), at);
  assert.equal(said({ quotaLimits: null, apiErrorParams: params }), at);
  for (const none of [{}, { quotaLimits: {} }, { quotaLimits: { resetsAt: "soon" } }, { quotaLimits: { resetsAt: 0 } }, { quotaLimits: { resetsAt: 1e300 } }]) assert.equal(said(none), "");
  assert.equal(said({ error: "overloaded", quotaLimits: { resetsAt: until } }), undefined);
  assert.equal(said({ apiErrorStatus: 529, quotaLimits: { resetsAt: until } }), undefined);
});

test("a long refusal of mag's own tool, which comes as no error, is no step that worked", () => {
  const failed = (name: string, content: string) => {
    const { items } = readTranscript([
      line({ type: "assistant", uuid: "a1", timestamp: "2026-12-29T10:03:00Z", message: { content: [{ type: "tool_use", id: "c1", name, input: {} }] } }),
      line({ type: "user", uuid: "r1", timestamp: "2026-12-29T10:03:01Z", message: { content: [{ type: "tool_result", tool_use_id: "c1", content }] } }),
    ].join("\n"));
    return items.flatMap(i => (i.kind === "tool" ? [i.failed] : []));
  };
  assert.deepEqual(failed("mcp__mag__write_state", "Not written: it changed since this session last saw it."), [true]);
  assert.deepEqual(failed("mcp__mag__write_state", "Written: state.md."), [false]);
  assert.deepEqual(failed("Bash", "Not written: a word of a program"), [false]);
});
