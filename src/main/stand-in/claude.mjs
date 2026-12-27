// A stand-in for claude in tests: no model and no network, only mag's own hooks. It behaves as the file "mode" in
// STAND_IN says, and writes down every start in "starts" there.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

const home = process.env.STAND_IN;
const args = process.argv.slice(2);
const mode = existsSync(join(home, "mode")) ? readFileSync(join(home, "mode"), "utf8").trim() : "ok";
const arg = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const at = args.indexOf("--");
const prompt = at < 0 ? "" : args[at + 1];
const shown = (at < 0 ? args : args.slice(0, at)).filter((a, i, all) => ![a, all[i - 1]].some(x => x === "--settings" || x === "--mcp-config"));
appendFileSync(join(home, "starts"), `${JSON.stringify({ args: shown, prompt, cwd: process.cwd() })}\n`);

const die = (text, code) => {
  process.stdout.write(`${text}\r\n`);
  process.exit(code);
};
if (mode === "broken") die("claude: the disk is full", 1);
const from = arg("--resume");
const id = arg("--session-id") ?? from;
const folder = process.cwd().replace(/[^a-zA-Z0-9]/g, "-");
const dir = join(process.env.CLAUDE_CONFIG_DIR, "projects", folder);
const file = join(dir, `${id}.jsonl`);
const isKnown = own => spawnSync("/bin/sh", ["-c", `ls "$CLAUDE_CONFIG_DIR"/projects/*/${own}.jsonl`]).status === 0;
if (from && !isKnown(from)) die(`No conversation found with session ID: ${from}`, 1);

const sleep = ms => new Promise(done => setTimeout(done, ms));
const hooks = JSON.parse(arg("--settings") ?? "{}").hooks ?? {};
/** Returns what the last HTTP hook answered. */
const fire = async (name, more = {}) => {
  let answer = "";
  if (mode === "deaf") return answer;
  const event = JSON.stringify({ hook_event_name: name, session_id: id, cwd: process.cwd(), ...more });
  for (const hook of (hooks[name] ?? []).flatMap(group => group.hooks)) {
    if (hook.type === "command") {
      const { stdout } = spawnSync("/bin/sh", ["-c", hook.command], { input: event, encoding: "utf8" });
      if (stdout) appendFileSync(join(home, "context"), `${stdout}\n`);
    } else answer = await fetch(hook.url, { method: "POST", headers: { "content-type": "application/json", "x-mag-session": process.env.MAG_SESSION }, body: event }).then(r => r.text(), () => "");
  }
  return answer;
};
/** The model it was told to run with; "" for none. */
let model = arg("--model") ?? "";
/** The model it asks about in its terminal: whatever is typed next, its Enter is taken for the answer. */
let asksFor = "";
const switchTo = async (to) => {
  const before = model;
  model = to;
  await fire("PostModelSwitch", { source: "command", from_model: before, to_model: to });
};
/** A command of its own is no turn: nothing says that it began or is done. */
const COMMANDS = /^\/(model|effort|context)\b\s*(\S*)/;
const run = async ([, name, to]) => {
  if (name !== "model") return;
  const answer = await fire("PreModelSwitch", { source: "command", from_model: model, to_model: to });
  if ((answer && JSON.parse(answer).hookSpecificOutput?.permissionDecision === "allow")) return switchTo(to);
  asksFor = to;
};
/** Each line follows the one before it; a message that was stopped is not followed by anything. */
let leaf = null;
const line = (entry) => {
  const uuid = randomUUID();
  mkdirSync(dir, { recursive: true });
  appendFileSync(file, `${JSON.stringify({ uuid, parentUuid: leaf, sessionId: id, timestamp: new Date().toISOString(), ...entry })}\n`);
  leaf = uuid;
};
/** A tool of mag, as an agent calls it. */
const callTool = async (name, input) => {
  const server = JSON.parse(arg("--mcp-config") ?? "{}").mcpServers?.mag;
  const headers = Object.fromEntries(Object.entries(server.headers).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_, key) => process.env[key] ?? "")]));
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } });
  const answer = await (await fetch(server.url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body })).json();
  const result = answer.result?.content?.[0]?.text ?? JSON.stringify(answer.error);
  const use = `toolu_${randomUUID()}`;
  line({ type: "assistant", message: { id: randomUUID(), role: "assistant", model: "claude-stand-in", content: [{ type: "tool_use", id: use, name: `mcp__mag__${name}`, input }], usage: { input_tokens: 10 } } });
  line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: use, content: result }] } });
  await fire("PostToolUse", { tool_name: `mcp__mag__${name}`, tool_input: input, tool_response: result });
  appendFileSync(join(home, "tools"), `${JSON.stringify({ session: process.env.MAG_SESSION, name, result })}\n`);
};
/** The message that has no answer yet, and the line it follows. */
let open = null;
const turn = async (text) => {
  const command = COMMANDS.exec(text);
  if (command) return run(command);
  open = { text, after: leaf };
  line({ type: "user", message: { role: "user", content: text }, origin: { kind: "human" }, promptSource: "typed" });
  await fire("UserPromptSubmit", { prompt: text });
  // In the middle of its work: it goes on until it is killed, or falls over by itself.
  if (text.includes("CRASH")) process.exit(3);
  if (text.includes("LONG")) return;
  // What it does, when a test says so: calls of tools, and its last words. "\\n" there is a new line.
  const does = existsSync(join(home, "script")) ? JSON.parse(readFileSync(join(home, "script"), "utf8")).find(s => text.includes(s.on)) : undefined;
  for (const [name, input] of does?.calls ?? []) await callTool(name, input);
  if (does?.wait) await sleep(does.wait);
  open = null;
  const said = does?.say ?? `Answer to: ${text}`;
  line({ type: "assistant", message: { id: randomUUID(), role: "assistant", model: "claude-stand-in", content: [{ type: "text", text: said }], usage: { input_tokens: 10 } } });
  await fire("Stop", { last_assistant_message: said, ...(model && { model }) });
};

process.stdin.setRawMode?.(true);
let typed = "";
let aside = "";
process.stdin.on("data", async (data) => {
  // eslint-disable-next-line no-control-regex
  for (const c of data.toString("utf8").replace(/\x1b\[20[01]~/g, "")) {
    // Stopped before it is answered, the message is out of the conversation and in the prompt again.
    if (c === "\x1b") {
      if (!open) continue;
      typed = open.text;
      leaf = open.after;
      open = null;
      await fire("Interrupt", { reason: "stop" });
      continue;
    }
    if (c === "\x13") {
      ;[typed, aside] = typed ? ["", typed] : [aside, ""];
      continue;
    }
    if (c === "\x15") {
      typed = typed.endsWith("\n") ? typed.slice(0, -1) : typed.replace(/[^\n]*$/, "");
      continue;
    }
    if (c !== "\r") {
      typed += c;
      continue;
    }
    const text = typed
    ;[typed, aside] = [aside, ""];
    if (asksFor) {
      const to = asksFor;
      asksFor = "";
      await switchTo(to);
      continue;
    }
    if (text === "/exit") {
      await fire("SessionEnd", { reason: "prompt_input_exit" });
      process.exit(0);
    }
    if (text) await turn(text);
  }
});
if (mode === "asks") {
  process.stdout.write("\x1b[?25l Do you trust this folder?\r\n ❯ 1. Yes\r\n   2. No\r\n\r\n Enter\x1b[1Cto\x1b[1Cconfirm\r\n");
  await sleep(600_000);
}
process.stdout.write("\x1b[?2004h❯ \r\n  auto mode on (shift+tab to cycle)");
await fire("SessionStart", { source: from ? "resume" : "startup" });
if (prompt) await turn(prompt);
