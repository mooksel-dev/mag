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
appendFileSync(join(home, "starts"), `${JSON.stringify({ args: shown, prompt, cwd: process.cwd(), columns: process.stdout.columns, pid: process.pid })}\n`);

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
let aside = "";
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
/** What it proposes in an empty prompt: its first letter under the cursor, the rest dim. */
const HINT = "\x1b[7mP\x1b[27m\x1b[2mress up to edit queued messages\x1b[22m";
/** Its prompt with what is typed there, between two rules as the harness draws it. */
const drawPrompt = () => {
  const rule = "─".repeat(60);
  process.stdout.write(`\x1b[2J\x1b[H${aside ? "  draft stashed\r\n" : ""}${rule}\r\n❯ ${typed.replaceAll("\n", "\r\n  ") || HINT}\r\n${rule}\r\n  ${footer} (shift+tab to cycle)`);
};
/** The list of /rewind while it is open: where its pointer is, and in the question about a message, at which answer. */
let menu = null;
const answersTo = ({ text }) => [...(text.includes("EDIT") ? ["Restore code and conversation", "Restore conversation", "Restore code"] : ["Restore conversation"]), "Summarize from here", "Never mind"];
const draw = () => {
  if (!menu) return drawPrompt();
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
  } else return;
  draw();
};
/**
 * What it puts up by itself once a turn is over, in the place of its prompt and without a word to its hooks. "offer":
 * a choice whose first answer is picked; "setup": what that one opens, which only Esc closes; "mute": it does not say
 * which keys it takes.
 */
let dialog = null;
const drawDialog = () => {
  if (!dialog) return drawPrompt();
  const lines = {
    offer: ["  Claude can learn your shop: set it up?", "", ...["Run the setup", "Not now"].map((o, i) => `  ${i === dialog.at ? "❯" : " "} ${o}`), "", "  enter to confirm · esc to cancel"],
    setup: ["  Teach Claude about your shop?", "", "  ❯ Also read the till  on", "    Continue", "", "  ↑/↓ to navigate · space to toggle · esc to cancel"],
    mute: ["  A letter for you"],
  }[dialog.kind];
  process.stdout.write(`\x1b[2J\x1b[H⏺ Done\r\n\r\n${"─".repeat(60)}\r\n${lines.join("\r\n")}`);
};
const dialogKey = (key) => {
  if (key === "\x1b") dialog = null;
  else if (dialog.kind === "offer" && key === "\x1b[A") dialog.at = 0;
  else if (dialog.kind === "offer" && key === "\x1b[B") dialog.at = 1;
  else if (dialog.kind === "offer" && key === "\r") {
    appendFileSync(join(home, "offers"), `${dialog.at === 0 ? "accepted" : "not now"}\n`);
    dialog = dialog.at === 0 ? { kind: "setup" } : null;
  } else return;
  drawDialog();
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
  const answer = does?.say ?? `Answer to: ${text.replace(/<\/?pasted_content[^>]*>\n/g, "").trimEnd()}`;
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
const keepFooter = () => writeFileSync(join(home, own), footer);

process.stdin.setRawMode?.(true);
process.stdin.setEncoding("utf8");
/** Its turns, one after the other. As in the harness, a message typed during one waits for its end, and a command does not. */
let turns = Promise.resolve();
const submit = async () => {
  const text = typed;
  // What was put aside is back once a message is sent. A question that comes up just then keeps it aside, until the next one.
  if (text) [typed, aside] = text.includes("JUST THEN") ? ["", aside] : [aside, ""];
  if (asksFor) {
    const to = asksFor;
    asksFor = "";
    await switchTo(to);
  } else if (text === "/rewind") {
    menu = { at: said.length, answer: null };
    draw();
  } else if (text === "/exit") {
    await fire("SessionEnd", { reason: "prompt_input_exit" });
    process.exit(0);
  } else if (COMMANDS.test(text)) await turn(text);
  else if (text) turns = turns.then(() => turn(text));
};
const DIRECTIONS = /\p{Bidi_Control}/gu;
const press = async (key) => {
  if (menu) return menuKey(key);
  if (dialog) return dialogKey(key);
  if (key === "\x1b[Z") {
    footer = FOOTERS[(FOOTERS.indexOf(footer) + 1) % FOOTERS.length];
    keepFooter();
  } else if (key === "\x1b" && open) {
    // Stopped before it is answered, the message is out of the conversation and in the prompt again.
    typed = open.text;
    leaf = open.after;
    said.pop();
    open = null;
    await fire("Interrupt", { reason: "stop" });
  } else if (key === "\x13") [typed, aside] = typed ? ["", typed] : [aside, ""];
  else if (key === "\x15") typed = typed.endsWith("\n") ? typed.slice(0, -1) : typed.replace(/[^\n]*$/, "");
  // Enter does not send what ends in a backslash (a new line), in the name of a file or a command (a pick in the list
  // that is open for it), nor what has marks of the direction of its text (they are taken out first).
  else if (key === "\r" && typed.endsWith("\\")) typed = `${typed.slice(0, -1)}\n`;
  else if (key === "\r" && /(^|\s)@\S*$|\s\/\S*$/.test(typed)) typed += " ";
  else if (key === "\r" && typed.search(DIRECTIONS) >= 0) typed = typed.replaceAll(DIRECTIONS, "");
  else if (key === "\r") await submit();
  else if (!key.startsWith("\x1b")) typed += key;
};
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\x00-\x09\x0b-\x1f]/g;
/** Words that were not typed: many of them are marked as somebody else's. */
const paste = (text) => {
  if (menu || dialog) return;
  const words = text.replaceAll("\r", "\n").replace(CONTROLS, "");
  typed += words.length > 800 || words.split("\n").length > 3 ? `<pasted_content id="1">\n${words}\n</pasted_content id="1">\n` : words;
};
/**
 * What the harness makes of what it reads in one go, which is much when it was busy meanwhile. Only an escape sequence,
 * also one that means nothing, parts it. From 64 characters on each part is a paste, and an Enter in it is a new line:
 * only a sign that is a part by itself is a key.
 */
const read = async (all) => {
  // It draws only what changes: here there is nothing to take away.
  if (all === "\x7f" && !typed) return;
  // Up just before these keys are taken, which it gets then, as a question of the harness's can be.
  if (/SURPRISE|🎁/u.test(all)) await offer("OFFER");
  // eslint-disable-next-line no-control-regex
  const parts = all.match(/\x1b\[200~[\s\S]*?\x1b\[201~|\x1b\[[\d;]*[A-Za-z~]|\x1b|[^\x1b]+/g) ?? [];
  for (const part of parts) {
    if (part.startsWith("\x1b[200~")) paste(part.slice(6, -6));
    else if (part.startsWith("\x1b")) await press(part);
    else if (all.length >= 64 && part.length > 1) paste(part);
    // The list of its keys.
    else if (part === "?" && !typed) continue;
    else for (const key of part) await press(key);
  }
  // Or right behind them: the words are in the prompt then, which it hides until it is answered.
  if (all.includes("MEANWHILE")) await offer("OFFER");
  if (!menu && !dialog) drawPrompt();
};
if (mode === "asks") {
  process.stdout.write("\x1b[?25l Do you trust this folder?\r\n ❯ 1. Yes\r\n   2. No\r\n\r\n Enter\x1b[1Cto\x1b[1Cconfirm\r\n");
  await sleep(600_000);
}
let come = "";
let isWaking = false;
const readAll = () => {
  // The end of a paste is still to come.
  if (isWaking || come.lastIndexOf("\x1b[200~") > come.lastIndexOf("\x1b[201~")) return;
  const all = come;
  come = "";
  if (all) void read(all);
};
process.stdin.on("data", (data) => {
  come += data;
  // Not at once: when it goes on, it may hear of these keys first and then of its going on.
  setTimeout(readAll, 5);
});
// When it goes on after it stood still, the harness first draws its screen anew, from an empty one.
process.on("SIGCONT", () => {
  isWaking = true;
  process.stdout.write("\x1b[2J\x1b[H");
  setTimeout(() => {
    isWaking = false;
    readAll();
  }, 50);
});
keepFooter();
process.stdout.write("\x1b[?2004h");
drawPrompt();
turns = fire("SessionStart", { source: from ? "resume" : "startup" }).then(() => prompt && turn(prompt));
