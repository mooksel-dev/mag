// A stand-in for claude in tests: no model and no network, only mag's own hooks. It behaves as the file "mode" in
// STAND_IN says, and writes down every start in "starts" there.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

const home = process.env.STAND_IN;
const args = process.argv.slice(2);
const mode = existsSync(join(home, "mode")) ? readFileSync(join(home, "mode"), "utf8").trim() : "ok";
const arg = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const at = args.indexOf("--");
const prompt = at < 0 ? "" : args[at + 1];
const shown = (at < 0 ? args : args.slice(0, at)).filter((a, i, all) => ![a, all[i - 1]].some(x => x === "--settings" || x === "--mcp-config"));
appendFileSync(join(home, "starts"), `${JSON.stringify({ args: shown, prompt, cwd: process.cwd(), columns: process.stdout.columns })}\n`);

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
/**
 * The usage limit, while the file "limit" is there: every turn is refused, or those with the words `on`. `until`: when it
 * is over, in seconds, in both places of the line or in the one `only` names; without it the line says no time. `steps`:
 * what the turn did before, a step that is done or one without its result. `lateMs`: the line comes so long after the
 * event; `silent`: it never comes.
 */
const limitFor = (order) => {
  const limit = existsSync(join(home, "limit")) ? JSON.parse(readFileSync(join(home, "limit"), "utf8")) : null;
  return limit && order.includes(limit.on ?? "") ? limit : null;
};
const refuse = async ({ until, only, steps = [], lateMs = 0, silent }) => {
  for (const step of steps) {
    const use = `toolu_${randomUUID()}`;
    line({ type: "assistant", message: { id: randomUUID(), role: "assistant", model: "claude-stand-in", content: [{ type: "tool_use", id: use, name: "Bash", input: { command: "count the till" } }], usage: { input_tokens: 10 } } });
    if (step === "done") line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: use, content: "12" }] } });
  }
  open = null;
  const text = "You've hit your weekly limit";
  const write = () => line({
    type: "assistant",
    isApiErrorMessage: true,
    error: "rate_limit",
    apiErrorStatus: 429,
    apiError: "usage_limit_reached",
    ...(until && only !== "params" && { quotaLimits: { resetsAt: until } }),
    ...(until && only !== "quota" && { apiErrorParams: { rate_limit_info: { resetsAt: until, rateLimitType: "seven_day", status: "rejected" } } }),
    message: { id: randomUUID(), role: "assistant", model: "<synthetic>", content: [{ type: "text", text }] },
  });
  if (!lateMs && !silent) write();
  await fire("StopFailure", { error: "rate_limit", last_assistant_message: text });
  if (!lateMs || silent) return;
  await sleep(lateMs);
  write();
};
/** An error ends the turn: its words stand in the conversation, and the hook gets them too. */
const breakOff = (error, text) => {
  open = null;
  line({ type: "assistant", isApiErrorMessage: true, message: { id: randomUUID(), role: "assistant", model: "<synthetic>", content: [{ type: "text", text }] } });
  return fire("StopFailure", { error, last_assistant_message: text });
};
let typed = "";
/** The message that has no answer yet, and the line it follows. */
let open = null;
/** What was said in the conversation, each with the line it follows: the list of /rewind. */
let said = [];
let wentBack = false;
if (from && existsSync(file)) {
  const going = new Set();
  for (const entry of readFileSync(file, "utf8").trim().split("\n").map(l => JSON.parse(l))) {
    if (!entry.uuid) continue;
    if (entry.type === "user" && typeof entry.message.content === "string") said.push({ text: entry.message.content, after: entry.parentUuid });
    for (const block of Array.isArray(entry.message?.content) ? entry.message.content : []) {
      if (block.type === "tool_use") going.add(block.id);
      if (block.type === "tool_result") going.delete(block.tool_use_id);
    }
    leaf = entry.uuid;
  }
  // As the harness does: a call that was cut off gets a line in the place of its result, and its turn an answer.
  if (going.size > 0) {
    const content = [...going].map(use => ({
      type: "tool_result",
      tool_use_id: use,
      is_error: true,
      content: "[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown. Check whether it took effect before relying on it or running it again.]",
    }));
    line({ type: "user", message: { role: "user", content } });
    line({ type: "assistant", message: { id: randomUUID(), role: "assistant", model: "<synthetic>", content: [{ type: "text", text: "No response requested." }] } });
  }
}
/** The list of /rewind while it is open: where its pointer is, and in the question about a message, at which answer. */
let menu = null;
const answersTo = ({ text }) => [...(text.includes("EDIT") ? ["Restore code and conversation", "Restore conversation", "Restore code"] : ["Restore conversation"]), "Summarize from here", "Never mind"];
const draw = () => {
  if (!menu) return process.stdout.write(`\x1b[2J\x1b[H❯ \r\n  ${footer} (shift+tab to cycle)`);
  const row = (isAt, text) => `  ${isAt ? "❯" : " "} ${text}`;
  const at = said[menu.at];
  const lines = menu.answer === null
    ? ["  Restore the code and/or conversation to the point before…", "", ...said.flatMap((s, i) => [row(i === menu.at, s.text.includes("\n") ? `${s.text.split("\n")[0]}…` : s.text), "    No code changes"]), row(menu.at === said.length, "(current)"), "", "  ↑/↓ to navigate · enter to continue · esc to cancel"]
    : ["", "  Restore to the point before you sent this message:", "", ...at.text.split("\n").map(l => `  │ ${l}`), "  │ (1s ago)", "", "  The conversation goes back to before this message.", "", ...answersTo(at).map((a, i) => row(i === menu.answer, `${i + 1}. ${a}`)), "", "  enter to confirm · esc to go back"];
  process.stdout.write(`\x1b[2J\x1b[H${"▔".repeat(60)}\r\n  Rewind\r\n${lines.join("\r\n")}`);
};
const menuKey = (key) => {
  const answers = menu.answer === null ? [] : answersTo(said[menu.at]);
  const step = key === "\x1b[A" ? -1 : key === "\x1b[B" ? 1 : 0;
  if (step && menu.answer === null) menu.at = Math.min(said.length, Math.max(0, menu.at + step));
  else if (step) menu.answer = Math.min(answers.length - 1, Math.max(0, menu.answer + step));
  else if (key === "\x1b") menu = menu.answer === null ? null : { ...menu, answer: null };
  else if (key === "\r" && menu.answer === null) menu = menu.at < said.length ? { ...menu, answer: 0 } : null;
  else if (key === "\r") {
    appendFileSync(join(home, "restores"), `${answers[menu.answer]}\n`);
    const { text, after } = said[menu.at];
    typed = text;
    // Back at the very start there is no line to follow.
    if (menu.at > 0) leaf = after;
    said = said.slice(0, menu.at);
    wentBack = true;
    menu = null;
  }
  draw();
};
/**
 * What it puts up by itself once a turn is over, in the place of its prompt and without a word to its hooks. "offer":
 * a choice whose first answer is picked; "setup": what that one opens, which only Esc closes; "mute": it does not say
 * which keys it takes.
 */
let dialog = null;
const drawDialog = () => {
  if (!dialog) return process.stdout.write(`\x1b[2J\x1b[H${"─".repeat(60)}\r\n❯ \r\n${"─".repeat(60)}\r\n  ${footer} (shift+tab to cycle)`);
  const lines = {
    offer: ["  Claude can learn your shop: set it up?", "", ...["Run the setup", "Not now"].map((o, i) => `  ${i === dialog.at ? "❯" : " "} ${o}`), "", "  enter to confirm · esc to cancel"],
    setup: ["  Teach Claude about your shop?", "", "  ❯ Also read the till  on", "    Continue", "", "  ↑/↓ to navigate · space to toggle · esc to cancel"],
    mute: ["  A letter for you"],
  }[dialog.kind];
  process.stdout.write(`\x1b[2J\x1b[H⏺ Done\r\n\r\n${"─".repeat(60)}\r\n${lines.join("\r\n")}`);
};
const dialogKey = (keys) => {
  // eslint-disable-next-line no-control-regex
  for (const key of keys.match(/\x1b\[[AB]|[\s\S]/g) ?? []) {
    if (!dialog) return;
    if (key === "\x1b") dialog = null;
    else if (dialog.kind === "offer" && key === "\x1b[A") dialog.at = 0;
    else if (dialog.kind === "offer" && key === "\x1b[B") dialog.at = 1;
    else if (dialog.kind === "offer" && key === "\r") {
      appendFileSync(join(home, "offers"), `${dialog.at === 0 ? "accepted" : "not now"}\n`);
      dialog = dialog.at === 0 ? { kind: "setup" } : null;
    } else continue;
    drawDialog();
  }
};
const offer = async (order) => {
  if (!/OFFER|MUTE/.test(order)) return;
  await sleep(100);
  dialog = { kind: order.includes("OFFER") ? "offer" : "mute", at: 0 };
  drawDialog();
};
const turn = async (text) => {
  // What mag quotes of the work of another session is no order to this one.
  const order = text.replace(/, asked ".*?"/g, "");
  const command = COMMANDS.exec(text);
  if (command) return run(command);
  open = { text, after: leaf };
  said.push(open);
  line({ type: "user", message: { role: "user", content: text }, origin: { kind: "human" }, promptSource: "typed" });
  if (wentBack) appendFileSync(file, `${JSON.stringify({ type: "last-prompt", leafUuid: "0", explicit: true, sessionId: id })}\n`);
  wentBack = false;
  await fire("UserPromptSubmit", { prompt: text });
  // In the middle of its work it falls over by itself.
  if (order.includes("CRASH")) process.exit(3);
  const limit = limitFor(order);
  if (limit) {
    await refuse(limit);
    return offer(order);
  }
  // The API refused: the harness writes its own words in the place of an answer, and the turn is over.
  if (order.includes("OVERLOAD")) return breakOff("overloaded", "API Error: 529 Overloaded. Try again in a moment.");
  // The script that gives it a key failed: Claude Code's own words for it, which name no reason.
  if (order.includes("NOKEY")) {
    return breakOff("authentication_failed", "Your apiKeyHelper script is failing · This usually means you need to re-authenticate with your provider · Run /status to see the script's error output");
  }
  if (/PERMIT|What you had asked the person was not answered/.test(order)) {
    const answer = await fire("PermissionRequest", { tool_name: "Write", tool_input: { file_path: "order.txt" } });
    if (!answer.includes("allow")) return;
  }
  // What it does, when a test says so: calls of tools, words on its way (`first`), its last words, and what it leaves running. "\\n" there is a new line.
  const does = existsSync(join(home, "script")) ? JSON.parse(readFileSync(join(home, "script"), "utf8")).find(s => order.includes(s.on)) : undefined;
  for (const [name, input] of does?.calls ?? []) await callTool(name, input);
  const says = (said, more = {}) => line({ ...more, type: "assistant", message: { id: randomUUID(), role: "assistant", model: "claude-stand-in", content: [{ type: "text", text: said }], usage: { input_tokens: 10 } } });
  if (does?.first) says(does.first);
  const end = Date.now() + (order.includes("LONG") ? Infinity : does?.wait ?? 0);
  while (open && Date.now() < end) await sleep(20);
  if (!open) return;
  open = null;
  const answer = does?.say ?? `Answer to: ${text}`;
  // As the harness does: the last words are in the file only once its hooks have heard of the end, with the time they were said.
  const timestamp = new Date().toISOString();
  await fire("Stop", { last_assistant_message: answer, ...(model && { model }), ...does?.leaves });
  says(answer, { timestamp });
  await offer(order);
};

/** What the footer says of the permission mode, in the order Shift+Tab goes through them; the file "footer" names the first. */
const FOOTERS = ["auto mode on", "manual mode on", "accept edits on", "plan mode on"];
const asked = { auto: FOOTERS[0], manual: FOOTERS[1], acceptEdits: FOOTERS[2], plan: FOOTERS[3] }[arg("--permission-mode")];
/** The one its conversation had last: resumed without a mode it goes on in that, as the harness does. */
const own = `footer-${id}`;
const footerIn = name => (existsSync(join(home, name)) ? readFileSync(join(home, name), "utf8").trim() : undefined);
let footer = footerIn("footer") ?? asked ?? footerIn(own) ?? FOOTERS[0];
const drawFooter = () => {
  writeFileSync(join(home, own), footer);
  process.stdout.write(`\x1b[?2004h❯ \r\n  ${footer} (shift+tab to cycle)`);
};

process.stdin.setRawMode?.(true);
let aside = "";
/** Its turns, one after the other. As in the harness, a message typed during one waits for its end, and a command does not. */
let turns = Promise.resolve();
process.stdin.on("data", async (data) => {
  if (menu) return menuKey(data.toString("utf8"));
  if (dialog) return dialogKey(data.toString("utf8"));
  if (data.toString("utf8") === "\x1b[Z") {
    footer = FOOTERS[(FOOTERS.indexOf(footer) + 1) % FOOTERS.length];
    return drawFooter();
  }
  // eslint-disable-next-line no-control-regex
  for (const c of data.toString("utf8").replace(/\x1b\[20[01]~/g, "")) {
    // Stopped before it is answered, the message is out of the conversation and in the prompt again.
    if (c === "\x1b") {
      if (!open) continue;
      typed = open.text;
      leaf = open.after;
      said.pop();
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
    if (text === "/rewind") {
      menu = { at: said.length, answer: null };
      draw();
      continue;
    }
    if (text === "/exit") {
      await fire("SessionEnd", { reason: "prompt_input_exit" });
      process.exit(0);
    }
    if (COMMANDS.test(text)) await turn(text);
    else if (text) turns = turns.then(() => turn(text));
  }
});
if (mode === "asks") {
  process.stdout.write("\x1b[?25l Do you trust this folder?\r\n ❯ 1. Yes\r\n   2. No\r\n\r\n Enter\x1b[1Cto\x1b[1Cconfirm\r\n");
  await sleep(600_000);
}
drawFooter();
turns = fire("SessionStart", { source: from ? "resume" : "startup" }).then(() => prompt && turn(prompt));
