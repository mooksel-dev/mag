// Stands in for Claude Code while the pictures of the site are taken: no model, no network, nobody's account. It writes
// a transcript as Claude Code does, fires the hooks mag gave it, and calls mag's own tools, so everything mag shows in
// the pictures (decisions, sessions, questions) is what mag made of it. What it says and does is in script.mjs.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { MODEL, MODELS, SCRIPT } from "./script.mjs";

const args = process.argv.slice(2);
const arg = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const sleep = ms => new Promise(done => setTimeout(done, ms));

// mag checks that Claude Code is there and ready for work.
if (args[0] === "--version") {
  process.stdout.write("2.1.0 (stand-in)\n");
  process.exit(0);
}
if (args[0] === "auth") {
  process.stdout.write("{\"loggedIn\":true}\n");
  process.exit(0);
}

// mag asks for the models and commands of a folder.
if (args.includes("-p")) {
  process.stdin.once("data", () => {
    const response = { models: MODELS, commands: [] };
    process.stdout.write(`${JSON.stringify({ type: "control_response", response: { request_id: "catalog", response } })}\n`);
  });
  await sleep(5000);
  process.exit(0);
}
if (args[0] === "mcp") process.exit(0);
if (args[0] === "plugin") {
  process.stdout.write("[]\n");
  process.exit(0);
}

const at = args.indexOf("--");
const prompt = at < 0 ? "" : args[at + 1];
const from = arg("--resume");
const id = arg("--session-id") ?? from;
const dir = join(process.env.CLAUDE_CONFIG_DIR, "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"));
const file = join(dir, `${id}.jsonl`);
const mode = arg("--permission-mode") ?? "auto";

const hooks = JSON.parse(arg("--settings") ?? "{}").hooks ?? {};
const about = { model: MODEL, effort: { level: arg("--effort") ?? "high" }, permission_mode: mode, context_window: { context_window_size: 1_000_000 } };
const fire = async (name, more = {}) => {
  const event = JSON.stringify({ hook_event_name: name, session_id: id, cwd: process.cwd(), ...about, ...more });
  for (const hook of (hooks[name] ?? []).flatMap(group => group.hooks)) {
    if (hook.type === "command") spawnSync("/bin/sh", ["-c", hook.command], { input: event, encoding: "utf8" });
    else {
      const headers = { "content-type": "application/json", "x-mag-session": process.env.MAG_SESSION };
      await fetch(hook.url, { method: "POST", headers, body: event }).catch(() => undefined);
    }
  }
};

/** The time in the transcript. A turn begins some minutes ago, so that it took as long as such work takes. */
let clock = Date.now();
/** Between two steps: what the model takes to think. */
let pace = 700;
const line = (entry) => {
  mkdirSync(dir, { recursive: true });
  appendFileSync(file, `${JSON.stringify({ uuid: randomUUID(), sessionId: id, timestamp: new Date(clock).toISOString(), ...entry })}\n`);
};
const says = content =>
  line({ type: "assistant", message: { id: randomUUID(), role: "assistant", model: MODEL, content, usage: { input_tokens: 84_000 } } });

const callMag = async (name, input) => {
  const server = JSON.parse(arg("--mcp-config") ?? "{}").mcpServers?.mag;
  const headers = Object.fromEntries(Object.entries(server.headers).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_, key) => process.env[key] ?? "")]));
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } });
  const answer = await (await fetch(server.url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body })).json();
  const result = answer.result?.content?.[0]?.text ?? JSON.stringify(answer.error);
  process.stderr.write(`${name}: ${result}\n`);
  appendFileSync(join(process.env.CLAUDE_CONFIG_DIR, "tools.log"), `${name}: ${result}\n\n`);
  return result;
};

const step = async ([name, input, result = "ok", took = 2000]) => {
  if (name === "say") return says([{ type: "text", text: input }]);
  const use = `toolu_${randomUUID()}`;
  const isMag = name.startsWith("mag:");
  const tool = isMag ? `mcp__mag__${name.slice(4)}` : name;
  says([{ type: "tool_use", id: use, name: tool, input }]);
  // Claude Code asks the person through this hook, and goes on with the answer: the pictures are taken while it waits.
  if (name === "AskUserQuestion") await fire("PermissionRequest", { tool_name: tool, tool_input: input });
  const said = isMag ? await callMag(name.slice(4), input) : result;
  // The last step of a session that is still at work has no result yet.
  if (said === null) return;
  clock += isMag ? 400 : took;
  line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: use, content: said }] } });
  await fire("PostToolUse", { tool_name: tool, tool_input: input, tool_response: said });
  clock += pace;
};

const turn = async (text) => {
  const does = SCRIPT.find(s => text.includes(s.on)) ?? { say: "Done." };
  clock = Date.now() - (does.minutes ?? 0) * 60_000;
  pace = ((does.minutes ?? 0) * 50_000) / ((does.steps ?? []).length + 1);
  line({ type: "user", message: { role: "user", content: text }, origin: { kind: "human" }, promptSource: "typed" });
  await fire("UserPromptSubmit", { prompt: text });
  await sleep(300);
  clock += 4000;
  for (const one of does.steps ?? []) await step(one);
  if (!does.say) return;
  clock = Math.max(clock, Date.now() - 1000);
  says([{ type: "text", text: does.say }]);
  await fire("Stop", { last_assistant_message: does.say });
};

process.stdin.setRawMode?.(true);
let typed = "";
/** mag presses Enter once it sees its words in the prompt. */
const drawPrompt = () => {
  const rule = "─".repeat(60);
  process.stdout.write(`\x1b[2J\x1b[H${rule}\r\n❯ ${typed.replaceAll("\n", "\r\n  ")}\r\n${rule}\r\n`);
};
process.stdin.on("data", async (data) => {
  // eslint-disable-next-line no-control-regex
  for (const c of data.toString("utf8").replace(/\x1b\[\d+~/g, "")) {
    if (c !== "\r") {
      typed += c;
      continue;
    }
    const text = typed;
    typed = "";
    if (text) await turn(text);
  }
  drawPrompt();
});
process.stdout.write("\x1b[?2004h");
drawPrompt();
await fire("SessionStart", { source: from ? "resume" : "startup" });
if (prompt) await turn(prompt);
