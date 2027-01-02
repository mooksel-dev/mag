import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { endedWords } from "../shared/process-end.ts";
import { whyStopped } from "../shared/results.ts";
import { markOf } from "../shared/status.ts";
import { openNeeds } from "../shared/needs.ts";
import type { Need, Session } from "../shared/types.ts";
import { now, settled, starts, until, useStandIn, wrote } from "./stand-in/set-up.ts";

// The life of a session with a harness that fails: a stand-in for claude (stand-in/claude.mjs) in a real terminal, with
// mag's real hooks. Whatever happens at whatever moment, four things have to hold: there are words that say what
// happened, the message is not lost, the next message works once the cause is gone, and one action makes one start.

const { home: HOME, bin: BIN, program: STAND, config: CONFIG } = useStandIn("mag-life-");
process.env.http_proxy = "http://127.0.0.1:9";

const { hookSettings, startHookServer, toolsConfig } = await import("./hook-server.ts");
const { createSessions, fixSpawnHelper } = await import("./sessions.ts");
const { promptsFrom } = await import("../shared/go-back.ts");
const { takenBackAt } = await import("../shared/transcript.ts");
const { conversationAt, createTranscripts, findTranscript } = await import("./transcript.ts");
const { ensureWorkspace, sessionsFile } = await import("./workspace.ts");
fixSpawnHelper();

const chatOf = (sessions: ReturnType<typeof createSessions>, id: string) => {
  const at = sessions.where(id);
  return createTranscripts().read(at.resumeId, at.cwd).items;
};

type Mag = Awaited<ReturnType<typeof open>>;
const TAKEN_MS = 1500;
const open = async (root: string, alone = true) => {
  const said: string[] = [];
  const saidBy: string[] = [];
  const notices: string[] = [];
  /** The sessions that had been silent for too long when the list was last told of. */
  const silent = new Set<string>();
  // eslint-disable-next-line no-restricted-syntax -- the hooks are made before the sessions they speak of
  const ref: { sessions?: ReturnType<typeof createSessions> } = {};
  const hooks = await startHookServer({
    context(_, __, part) {
      return part === "topic" ? "THE TOPIC" : "";
    },
    event(id, event) {
      ref.sessions?.hook(id, event);
      return "";
    },
    async permission() {
      return null;
    },
    switching(id) {
      return ref.sessions?.isSwitching(id) === true;
    },
    async tools() {
      return undefined;
    },
  });
  const sessions = createSessions({
    root,
    settings: hookSettings(hooks.port),
    tools: toolsConfig(hooks.port),
    alone,
    takenMs: TAKEN_MS,
    cwdOf() {
      return join(root, "now");
    },

    harnessTitle() {
      return "";
    },
    writtenAt: conversationAt,
    onNotice(text) {
      notices.push(text);
    },
    onData() {
      return undefined;
    },
    onChange(list) {
      for (const s of list) if (ref.sessions?.quietSince(s.id)) silent.add(s.id);
    },
    onSay(_, text, by) {
      said.push(text);
      saidBy.push(`${by}: ${text}`);
      return "";
    },
    takenBack(id, at) {
      return takenBackAt(chatOf(sessions, id), at)?.text ?? "";
    },
    promptsFrom(id, message) {
      return promptsFrom(chatOf(sessions, id), message);
    },
  });
  ref.sessions = sessions;
  const quit = () => {
    sessions.dispose();
    hooks.close();
  };
  return { root, sessions, said, saidBy, notices, silent, quit };
};

const OPENED: Mag[] = [];
const fresh = async (): Promise<Mag> => {
  const root = mkdtempSync(join(HOME, "workspace-"));
  ensureWorkspace(root);
  mkdirSync(join(root, "now"));
  process.env.STAND_IN = root;
  const mag = await open(root);
  OPENED.push(mag);
  return mag;
};
after(() => {
  for (const mag of OPENED) mag.quit();
  rmSync(HOME, { recursive: true, force: true });
});

const behave = (mag: Mag, mode: string) => writeFileSync(join(mag.root, "mode"), mode);
const answered = async (mag: Mag, id: string, text: string) => {
  await until(`an answer to ${text}`, () => now(mag, id).lastMessage === `Answer to: ${text}`);
  await wrote(mag, id, `Answer to: ${text}`);
};

test("there is no claude: it is said, and the message goes in once there is one", async () => {
  const mag = await fresh();
  renameSync(join(BIN, STAND), join(BIN, "away"));
  const asked = { session: "giver", message: "m1a2b3" };
  const { id } = mag.sessions.start("", "hello", { effort: "max", mode: "auto" }, { by: "giver", asked });
  await settled(mag, id, "closed");
  assert.deepEqual((JSON.parse(readFileSync(sessionsFile(mag.root), "utf8")) as readonly Session[]).map(s => s.asked), [asked]);
  renameSync(join(BIN, "away"), join(BIN, STAND));
  const { ended } = now(mag, id);
  assert.equal(ended?.why, "missing");
  assert.match(ended ? endedWords(ended).title : "", /not found/);
  assert.equal(markOf(now(mag, id)), "failed");
  mag.sessions.send(id, "hello", "owner");
  await answered(mag, id, "hello");
  assert.equal(now(mag, id).ended, undefined);
  // What was picked for it was not lost with the start that failed; and it is a start, not a way back to nothing.
  const [start] = starts(mag);
  assert.ok(start?.args.includes("--session-id") && start.args.join(" ").includes("--effort max --permission-mode auto"), start?.args.join(" "));
  assert.equal(mag.sessions.where(id).lost, "");
});

test("claude falls over as it starts: its own words are there, and there is one start for one message", async () => {
  const mag = await fresh();
  behave(mag, "broken");
  const { id } = mag.sessions.start("", "hello");
  await settled(mag, id, "closed");
  await new Promise(done => setTimeout(done, 300));
  assert.equal(starts(mag).length, 1);
  assert.deepEqual([now(mag, id).ended?.why, now(mag, id).ended?.said], ["start", "claude: the disk is full"]);
  // What is typed or drawn for a process that is gone does nothing.
  mag.sessions.write(id, "x");
  mag.sessions.resize(id, 80, 20);
  behave(mag, "ok");
  mag.sessions.send(id, "hello again", "owner");
  await answered(mag, id, "hello again");
});

test("what it proposed in an earlier turn can be answered while it works; what it proposes in this one, after it, also while its process starts for nobody", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello");
  await answered(mag, id, "hello");
  const propose = (text: string) => {
    const need: Need = { id: text, kind: "start", text, at: new Date().toISOString() };
    mag.sessions.setNeeds(id, needs => [...needs, need]);
  };
  const open = () => openNeeds(now(mag, id)).map(n => n.text);
  propose("Names");
  assert.deepEqual(open(), ["Names"]);
  await new Promise(done => setTimeout(done, 5));
  mag.sessions.send(id, "LONG", "owner");
  await settled(mag, id, "working");
  await new Promise(done => setTimeout(done, 5));
  propose("Colours");
  assert.deepEqual(open(), ["Names"]);
  void mag.sessions.interrupt(id);
  await settled(mag, id);
  assert.deepEqual(open(), ["Names", "Colours"]);
  mag.sessions.rest(id);
  mag.sessions.open(id);
  assert.equal(now(mag, id).status, "starting");
  assert.deepEqual(open(), ["Names", "Colours"]);
});

test("killed or fallen over in the middle of its work: it is not done, and goes on with its conversation", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "CRASH");
  await settled(mag, id, "closed");
  assert.deepEqual([now(mag, id).ended?.why, markOf(now(mag, id))], ["work", "failed"]);
  mag.sessions.send(id, "go on", "owner");
  await answered(mag, id, "go on");
  assert.ok(starts(mag)[1]?.args.includes("--resume"));
  assert.equal(markOf(now(mag, id)), "unread");
});

test("the API refuses a turn: the session broke off with the harness's words, and is asked to try again", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "OVERLOAD");
  await settled(mag, id);
  assert.deepEqual([markOf(now(mag, id)), whyStopped(now(mag, id), topic => topic)], ["failed", "API Error: 529 Overloaded. Try again in a moment."]);
  const last = chatOf(mag.sessions, id).at(-1);
  assert.ok(last?.kind === "note" && last.failed && last.text.startsWith("API Error"));
  mag.sessions.send(id, "Try again.", "owner");
  await answered(mag, id, "Try again.");
  assert.equal(markOf(now(mag, id)), "unread");
});

test("/exit in the terminal is no accident: nothing is wrong, and the next message starts it again", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello");
  await answered(mag, id, "hello");
  mag.sessions.write(id, "/exit\r");
  await until("the process ends", () => !mag.sessions.running(id));
  assert.equal(now(mag, id).ended, undefined);
  mag.sessions.send(id, "and more", "owner");
  await answered(mag, id, "and more");
  assert.equal(starts(mag).length, 2);
});

const SONNET = { value: "sonnet", model: "claude-sonnet-5-6" };

test("another model for a session without a process: it is shown at once, starts nothing, and the next message goes in with it", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello");
  await answered(mag, id, "hello");
  mag.sessions.rest(id);
  mag.sessions.pick(id, { model: SONNET });
  mag.sessions.pick(id, { effort: "low" });
  assert.deepEqual([now(mag, id).info?.model, now(mag, id).info?.effort, now(mag, id).status], ["claude-sonnet-5-6", "low", "closed"]);
  assert.deepEqual([mag.sessions.running(id), starts(mag).length], [false, 1]);
  mag.sessions.send(id, "go on", "owner");
  await answered(mag, id, "go on");
  assert.match(starts(mag).at(-1)?.args.join(" ") ?? "", /--resume .*--model sonnet --effort low/);
  // The harness keeps it with the conversation: said again, it would undo a later switch in the terminal.
  mag.sessions.rest(id);
  mag.sessions.send(id, "and on", "owner");
  await answered(mag, id, "and on");
  assert.equal(starts(mag).at(-1)?.args.includes("--model"), false);
});

/** An event of the session's, with the permission mode it runs in. */
const saysMode = (mag: Mag, id: string, permission_mode: string) =>
  mag.sessions.hook(id, { hook_event_name: "PostToolUse", session_id: mag.sessions.where(id).resumeId, permission_mode });

test("another permission mode for a session without a process: it is shown at once, starts nothing, and the next message goes in with it", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello");
  await answered(mag, id, "hello");
  mag.sessions.rest(id);
  assert.equal(await mag.sessions.mode(id, "plan"), "plan");
  assert.deepEqual([now(mag, id).info?.mode, now(mag, id).status], ["plan", "closed"]);
  assert.deepEqual([mag.sessions.running(id), starts(mag).length], [false, 1]);
  // The process that is gone still had a word on its way.
  saysMode(mag, id, "auto");
  assert.equal(now(mag, id).info?.mode, "plan");
  mag.quit();

  const again = await open(mag.root);
  const goesOnWith = async (text: string): Promise<string> => {
    again.sessions.send(id, text, "owner");
    await answered(again, id, text);
    return givenTo(again, text);
  };
  assert.equal(now(again, id).info?.mode, "plan");
  assert.equal(await goesOnWith("go on"), "- - plan");
  // Each start has it while the session runs with it: what the harness brings back by itself may be what its settings say.
  saysMode(again, id, "plan");
  again.sessions.rest(id);
  assert.equal(await goesOnWith("and on"), "- - plan");
  saysMode(again, id, "acceptEdits");
  assert.equal(now(again, id).info?.mode, "acceptEdits");
  again.sessions.rest(id);
  assert.equal(await goesOnWith("and further"), "- - -");
  again.quit();
});

test("a permission mode is not picked while the session starts, and \"never ask\" not without a process, nor by a row somebody edited", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello", { mode: "plan" });
  assert.equal(await mag.sessions.mode(id, "default"), now(mag, id).info?.mode ?? "");
  await answered(mag, id, "hello");
  assert.equal(now(mag, id).info?.mode, "plan");
  mag.sessions.rest(id);
  assert.equal(await mag.sessions.mode(id, "bypassPermissions"), "plan");
  mag.quit();
  const file = sessionsFile(mag.root);
  writeFileSync(file, JSON.stringify((JSON.parse(readFileSync(file, "utf8")) as readonly Session[]).map(r => ({ ...r, nextMode: "bypassPermissions", info: { ...r.info, mode: "bypassPermissions" } }))));
  const again = await open(mag.root);
  again.sessions.send(id, "go on", "owner");
  assert.equal(await givenTo(again, "go on"), "- - -");
  again.quit();
});

test("another model while it runs: the harness takes it without a question that only its terminal shows", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello", { model: "opus" });
  await answered(mag, id, "hello");
  assert.equal(now(mag, id).info?.model, "opus");
  mag.sessions.pick(id, { model: SONNET });
  assert.deepEqual([now(mag, id).info?.model, now(mag, id).status], ["claude-sonnet-5-6", "your-turn"]);
  await until("the harness switched", () => now(mag, id).info?.model === "sonnet");
  assert.equal(now(mag, id).status, "your-turn");
  // Asked there, it would take this message for the answer, and Claude would never see it.
  mag.sessions.send(id, "and more", "owner");
  await answered(mag, id, "and more");
  assert.equal(starts(mag).length, 1);
  // An agent asked for it: what is the person's own word is kept for good, and this is not.
  mag.sessions.pick(id, { model: { value: "opus", model: "claude-opus-5-6" }, effort: "low" }, "mag");
  assert.deepEqual(mag.saidBy.slice(-2), ["mag: /model opus", "mag: /effort low"]);
  await until("the harness switched back", () => now(mag, id).info?.model === "opus");
});

test("a model that has not answered yet is asked for again when the session starts anew, and no more once it has", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello", { model: "opus" });
  await answered(mag, id, "hello");
  const modelOfStart = async (text: string): Promise<string> => {
    mag.sessions.rest(id);
    mag.sessions.send(id, text, "owner");
    await answered(mag, id, text);
    return (await givenTo(mag, text)).split(" ")[0] ?? "";
  };
  assert.equal(await modelOfStart("Claude Code knows it"), "-");
  mag.sessions.pick(id, { model: SONNET });
  await until("the harness switched", () => now(mag, id).info?.model === "sonnet");
  assert.equal(await modelOfStart("after the switch"), "sonnet");
  assert.equal(await modelOfStart("after its answer"), "-");
});

test("a switch the person types in the terminal is asked about there, where they see it", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello", { model: "opus" });
  await answered(mag, id, "hello");
  mag.sessions.write(id, "/model sonnet\r");
  await new Promise(done => setTimeout(done, 500));
  assert.equal(now(mag, id).info?.model, "opus");
  mag.sessions.write(id, "\r");
  await until("the harness switched", () => now(mag, id).info?.model === "sonnet");
});

/** The model, effort and permission mode the session with this first message was started with, as its command line has them. */
const givenTo = async (mag: Mag, prompt: string): Promise<string> => {
  const start = () => starts(mag).find(s => s.prompt === prompt);
  await until(`a start with "${prompt}"`, () => start() !== undefined);
  const args = start()?.args ?? [];
  return `${["--model", "--effort", "--permission-mode"].map(flag => (args.includes(flag) ? args[args.indexOf(flag) + 1] : "-")).join(" ")}${args.includes("--fork-session") ? " fork" : ""}`;
};

test("a session started from another one runs as that one does now: a child, a fork, one its agent starts", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello", { model: "opus", effort: "high", mode: "auto" });
  await answered(mag, id, "hello");
  const child = mag.sessions.start("", "a child", { parent: id });
  assert.equal(await givenTo(mag, "a child"), "opus high auto");
  await answered(mag, child.id, "a child");
  // What is picked for it goes first, each for itself.
  mag.sessions.start("", "another child", { parent: id, effort: "max", mode: "plan" });
  assert.equal(await givenTo(mag, "another child"), "opus max plan");
  // As the parent runs now, not as it started.
  mag.sessions.pick(id, { model: SONNET });
  mag.sessions.pick(id, { effort: "low" });
  await until("the harness switched", () => now(mag, id).info?.model === "sonnet");
  mag.sessions.start("", "a fork", { parent: id, fork: true });
  assert.equal(await givenTo(mag, "a fork"), "sonnet low auto fork");
  // An agent's session is started from the session of that agent, wherever it stands: under another one, or in another topic.
  mag.sessions.start("", "its own", { parent: child.id, mode: "default" }, { name: "Its own", by: id });
  assert.equal(await givenTo(mag, "its own"), "sonnet low manual");
  // What the agent picked for it goes first, and is kept with the reason.
  const agentPick = { model: "opus", effort: "high", why: "the rules are not written down" };
  const picked = mag.sessions.start("", "picked", { mode: "default", model: "opus", effort: "high" }, { name: "Picked", by: id, proposal: "p0a1b2c", agentPick });
  // It is shown with that before its hooks say anything.
  assert.deepEqual([picked.info?.model, picked.info?.effort], ["opus", "high"]);
  assert.equal(await givenTo(mag, "picked"), "opus high manual");
  assert.deepEqual([now(mag, picked.id).agentPick, now(mag, picked.id).proposal], [agentPick, "p0a1b2c"]);
  // And a child of the child has what the child has.
  mag.sessions.start("", "a grandchild", { parent: child.id });
  assert.equal(await givenTo(mag, "a grandchild"), "opus high auto");
  // One started from no session has what is picked for it, the rest is the harness's own.
  mag.sessions.start("", "by itself", { effort: "medium" });
  assert.equal(await givenTo(mag, "by itself"), "- medium -");
});

test("a mode is passed on as far as it is sure: an agent gives what its hooks said, and nobody gets \"never ask\" from a footer", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello", { mode: "auto" });
  await answered(mag, id, "hello");
  // Its footer says auto; its hooks said nothing.
  mag.sessions.start("", "an agent's", {}, { name: "Its own", by: id });
  assert.equal(await givenTo(mag, "an agent's"), "- - manual");
  const says = (in_: Mag, permission_mode: string) => in_.sessions.hook(id, { hook_event_name: "PostToolUse", session_id: in_.sessions.where(id).resumeId, permission_mode });
  says(mag, "auto");
  mag.sessions.start("", "an agent's, as said", {}, { name: "Its own", by: id });
  assert.equal(await givenTo(mag, "an agent's, as said"), "- - auto");
  // Without a process only its row says how it ran: enough for the person's child, but not for "never ask".
  mag.sessions.rest(id);
  mag.sessions.start("", "a child", { parent: id });
  assert.equal(await givenTo(mag, "a child"), "- - auto");
  mag.quit();
  const file = join(mag.root, ".mag", "sessions.json");
  writeFileSync(file, JSON.stringify((JSON.parse(readFileSync(file, "utf8")) as Session[]).map(r => (r.id === id ? { ...r, info: { ...r.info, mode: "bypassPermissions" } } : r))));
  const again = await open(mag.root);
  assert.equal(now(again, id).info?.mode, "bypassPermissions");
  again.sessions.start("", "a child of never ask", { parent: id });
  assert.equal(await givenTo(mag, "a child of never ask"), "- - -");
  says(again, "bypassPermissions");
  again.sessions.start("", "a child of what is sure", { parent: id });
  assert.equal(await givenTo(mag, "a child of what is sure"), "- - bypassPermissions");
  again.quit();
});

test("a command is no turn: a session that starts for one is not at work after it", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello");
  await answered(mag, id, "hello");
  mag.sessions.rest(id);
  mag.sessions.send(id, "/context", "owner");
  await until("it started", () => now(mag, id).status !== "starting");
  assert.equal(now(mag, id).status, "your-turn");
});

test("the conversation is not there any more: the chat begins anew, says so, and knows its topic", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello", { effort: "high" });
  await answered(mag, id, "hello");
  mag.sessions.rest(id);
  rmSync(join(CONFIG, "projects"), { recursive: true });
  mag.sessions.send(id, "a month later", "owner");
  await answered(mag, id, "a month later");
  const last = starts(mag).at(-1);
  assert.ok(last?.args.includes("--session-id") && last.args.join(" ").includes("--effort high"), last?.args.join(" "));
  const at = mag.sessions.where(id);
  assert.equal(at.lost, at.resumeId);
  assert.equal(createTranscripts().read(at.resumeId, at.cwd).items.length, 2);
});

test("its folder was renamed: it goes on in the one the topic has now, with its conversation", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello");
  await answered(mag, id, "hello");
  mag.sessions.rest(id);
  const before = mag.sessions.where(id).cwd;
  renameSync(before, `${before}-old`);
  mkdirSync(`${before}-other`);
  mag.sessions.send(id, "still there?", "owner");
  await answered(mag, id, "still there?");
  assert.ok(starts(mag).at(-1)?.args.includes("--resume"));
  assert.equal(starts(mag).at(-1)?.cwd.endsWith(mag.root.split("/").at(-1) ?? ""), true);
});

test("a session can start in another folder than its topic's: its child runs there too, a fork stays with the conversation", async () => {
  const mag = await fresh();
  const shop = join(mag.root, "shop");
  const mail = join(mag.root, "mail");
  mkdirSync(shop);
  mkdirSync(mail);
  const { id } = mag.sessions.start("", "hello", { cwd: shop });
  await answered(mag, id, "hello");
  assert.equal(mag.sessions.where(id).cwd, shop);
  assert.equal(starts(mag).at(-1)?.cwd.endsWith("/shop"), true);
  // It goes on there: that is where the harness keeps its conversation.
  mag.sessions.rest(id);
  mag.sessions.send(id, "still there?", "owner");
  await answered(mag, id, "still there?");
  assert.equal(starts(mag).at(-1)?.cwd.endsWith("/shop"), true);
  const child = mag.sessions.start("", "a child", { parent: id });
  await answered(mag, child.id, "a child");
  assert.equal(mag.sessions.where(child.id).cwd, shop);
  const other = mag.sessions.start("", "a child elsewhere", { parent: id, cwd: mail });
  await answered(mag, other.id, "a child elsewhere");
  assert.equal(mag.sessions.where(other.id).cwd, mail);
  const fork = mag.sessions.start("", "a fork", { parent: id, fork: true, cwd: mail });
  await answered(mag, fork.id, "a fork");
  assert.equal(mag.sessions.where(fork.id).cwd, shop);
  // A folder that is not there is no folder to run in: the topic's it is.
  const lost = mag.sessions.start("", "nowhere", { cwd: join(mag.root, "gone") });
  await answered(mag, lost.id, "nowhere");
  assert.equal(mag.sessions.where(lost.id).cwd, join(mag.root, "now"));
});

test("a fork of a session whose transcript is gone starts as a clean child", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello");
  await answered(mag, id, "hello");
  mag.sessions.rest(id);
  const at = mag.sessions.where(id);
  rmSync(findTranscript(at.resumeId, at.cwd) ?? "");
  const child = mag.sessions.start("", "take stock", { parent: id, fork: true });
  assert.equal((await givenTo(mag, "take stock")).endsWith(" fork"), false);
  assert.deepEqual([child.parent, child.fork], [id, false]);
});

test("nobody is asked any more whether to close a session that was closed by hand", async () => {
  const mag = await fresh();
  const [{ id }, { id: other }] = [mag.sessions.start("", "hello"), mag.sessions.start("", "hello")];
  await answered(mag, id, "hello");
  await answered(mag, other, "hello");
  const need = (kind: "close" | "open", target: string): Need => ({ id: `${kind} ${target}`, kind, text: "It", target, options: [], at: "" });
  mag.sessions.setNeeds(id, () => [need("close", other), need("close", "another"), need("open", other)]);
  mag.sessions.putAway(other);
  assert.deepEqual(now(mag, id).needs?.map(n => n.id), ["close another", `open ${other}`]);
  mag.sessions.bringBack(other);
  assert.deepEqual(now(mag, id).needs?.map(n => n.id), ["close another"]);
});

test("it asks something before it starts: it needs the person, and nothing is typed into the question", async () => {
  const mag = await fresh();
  behave(mag, "asks");
  const { id } = mag.sessions.start("", "hello");
  await settled(mag, id, "needs-you");
  mag.sessions.send(id, "1 is what I say", "owner");
  assert.equal(starts(mag).length, 1);
  mag.sessions.putAway(id);
});

test("its hooks are off: mag says that it does not hear it, and what is sent still goes in", async () => {
  const mag = await fresh();
  behave(mag, "deaf");
  const { id } = mag.sessions.start("", "hello");
  mag.sessions.send(id, "the second", "owner");
  await until("it is known to be deaf", () => now(mag, id).deaf === true);
  assert.equal(now(mag, id).status, "your-turn");
  const at = mag.sessions.where(id);
  await until("both are answered", () => createTranscripts().read(at.resumeId, at.cwd).items.filter(i => i.kind === "assistant").length === 2);
});

test("mag is closed or crashes in the middle of the work: the session is not done when mag is there again", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "LONG");
  await settled(mag, id, "working");
  // As the file is when mag crashes; another mag that has the workspace open may still run it.
  const other = await open(mag.root, false);
  assert.deepEqual([now(other, id).status, now(other, id).ended], ["closed", undefined]);
  other.quit();
  // It goes on by itself in a moment (go-on.test.ts): nothing broke that the person has to look at.
  const again = await open(mag.root);
  assert.deepEqual([now(again, id).ended?.why, markOf(now(again, id))], ["mag", "working"]);
  again.quit();
  mag.quit();
  assert.equal(now(mag, id).ended?.why, "mag");
});

test("the topic reaches a session also when the person has a proxy", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello");
  await answered(mag, id, "hello");
  assert.match(readFileSync(join(mag.root, "context"), "utf8"), /THE TOPIC/);
});

test("a list of sessions that cannot be read is put aside, and mag opens", async () => {
  const mag = await fresh();
  const file = join(mag.root, ".mag", "sessions.json");
  writeFileSync(file, "<<<<<<< HEAD\n[]");
  const again = await open(mag.root);
  assert.deepEqual(again.sessions.list(), []);
  assert.match(again.notices[0] ?? "", /sessions\.json\.broken/);
  assert.match(readFileSync(`${file}.broken`, "utf8"), /HEAD/);
  again.quit();
});

test("stopped before its answer began, a message is not in front of the next one, nor in the chat", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello");
  await answered(mag, id, "hello");
  const words = () => chatOf(mag.sessions, id).flatMap(i => (i.kind === "user" ? [i.text] : []));
  // From the chat: the words go back there, and the prompt is empty.
  mag.sessions.send(id, "LONG work\n\non the shop", "owner");
  await until("it works on it", () => words().length === 2);
  assert.equal(await mag.sessions.interrupt(id), true);
  mag.sessions.send(id, "something else", "owner");
  await answered(mag, id, "something else");
  assert.deepEqual(words(), ["hello", "something else"]);
  // In the terminal: the words stay where the person is, as a draft that mag's own message does not take along.
  mag.sessions.send(id, "LONG again", "owner");
  await until("it works on that", () => words().length === 3);
  mag.sessions.write(id, "\x1b");
  await settled(mag, id);
  mag.sessions.send(id, "a word from mag", "mag");
  await answered(mag, id, "a word from mag");
  assert.deepEqual(words(), ["hello", "something else", "a word from mag"]);
  // Nothing goes on: there is nothing to take back.
  assert.equal(await mag.sessions.interrupt(id), false);
});

test("a conversation goes back to before a message, in the harness's own menu, and on from there", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "Order paper", {}, {});
  await answered(mag, id, "Order paper");
  const say = async (text: string) => {
    mag.sessions.send(id, text, "owner");
    await until(`an answer to ${text}`, () => now(mag, id).status === "your-turn" && talk().at(-1) === `Answer to: ${text}` && talk().at(-2) === text);
  };
  type Shown = string | readonly Shown[];
  const shown = (items: ReturnType<typeof chatOf>): readonly Shown[] => items.flatMap((i): readonly Shown[] => (i.kind === "left" ? [shown(i.items)] : i.kind === "user" || i.kind === "assistant" ? [i.text] : []));
  const talk = () => shown(chatOf(mag.sessions, id));
  const find = (text: string) => chatOf(mag.sessions, id).filter(i => i.kind === "user" && i.text === text).at(-1)?.id ?? "";
  const restores = () => (existsSync(join(mag.root, "restores")) ? readFileSync(join(mag.root, "restores"), "utf8").trim().split("\n") : []);
  await say("yes");
  await say("EDIT the list\nand sort it");
  await say("yes");

  // The same word was said twice: it is the first one that is meant. What another sends meanwhile waits.
  const back = mag.sessions.goBack(id, find("EDIT the list\nand sort it"), true);
  mag.sessions.send(id, "How is it going?", "agent");
  assert.equal(await back, "");
  await answered(mag, id, "How is it going?");
  assert.deepEqual(restores(), ["Restore code and conversation"]);
  const left = ["EDIT the list\nand sort it", "Answer to: EDIT the list\nand sort it", "yes", "Answer to: yes"];
  assert.deepEqual(talk(), ["Order paper", "Answer to: Order paper", "yes", "Answer to: yes", left, "How is it going?", "Answer to: How is it going?"]);

  // Files it has no copy of: nothing is changed, the menu is closed, and the next message is a message.
  assert.match(await mag.sessions.goBack(id, find("yes"), true), /no copy of the files/);
  assert.match(await mag.sessions.goBack(id, "nobody", false), /no longer in the conversation/);
  await say("Go on");
  assert.equal(talk().at(-2), "Go on");
  assert.equal(restores().length, 1);

  // Without a process it is started for it; while it works it is stopped.
  mag.sessions.rest(id);
  await settled(mag, id, "closed");
  assert.equal(await mag.sessions.goBack(id, find("Go on"), false), "");
  mag.sessions.send(id, "A LONG one", "owner");
  await until("it works", () => now(mag, id).status === "working");
  assert.equal(await mag.sessions.goBack(id, find("A LONG one"), false), "");
  await say("A short one");
  assert.deepEqual(talk().slice(-3), [["Go on", "Answer to: Go on"], "A short one", "Answer to: A short one"]);
  // To the very first message there is nothing left before the new one.
  assert.equal(await mag.sessions.goBack(id, find("Order paper"), false), "");
  await say("Order glue");
  assert.deepEqual(talk().slice(1), ["Order glue", "Answer to: Order glue"]);
});

test("after a turn claude asks something of its own and tells no hook: what is sent is no answer to it, and goes in after it", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello");
  await answered(mag, id, "hello");
  mag.sessions.rest(id);
  mag.sessions.send(id, "OFFER", "owner");
  await answered(mag, id, "OFFER");
  // Nothing was sent yet, and it is known to wait for the person.
  await until("the dialog is seen", () => now(mag, id).dialog === true);
  assert.deepEqual([now(mag, id).status, markOf(now(mag, id))], ["your-turn", "needs"]);
  mag.sessions.send(id, "let us do it so\nand then the next", "owner");
  mag.sessions.send(id, "why so silent?", "owner");
  await new Promise(done => setTimeout(done, TAKEN_MS + 500));
  assert.equal(existsSync(join(mag.root, "offers")), false);
  // They wait, and are not lost.
  assert.equal(mag.sessions.quietSince(id), "");
  mag.sessions.write(id, "\x1b[B");
  mag.sessions.write(id, "\r");
  await answered(mag, id, "why so silent?");
  assert.equal(readFileSync(join(mag.root, "offers"), "utf8"), "not now\n");
  assert.equal(now(mag, id).dialog, undefined);
  assert.deepEqual(chatOf(mag.sessions, id).flatMap(i => (i.kind === "user" ? [i.text] : [])).slice(-2), ["let us do it so\nand then the next", "why so silent?"]);
});

test("a message sent the moment the dialog comes up is held too", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "OFFER");
  await until("the dialog is drawn", () => mag.sessions.snapshot(id).includes("Run the setup"));
  assert.equal(now(mag, id).dialog, undefined);
  mag.sessions.send(id, "Order paper", "owner");
  await until("the dialog is seen", () => now(mag, id).dialog === true);
  await new Promise(done => setTimeout(done, 500));
  assert.equal(existsSync(join(mag.root, "offers")), false);
  mag.sessions.write(id, "\x1b");
  await answered(mag, id, "Order paper");
});

test("a dialog that comes up while a message is typed does not get its Enter, and the message is known to be missed", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello");
  await answered(mag, id, "hello");
  mag.sessions.send(id, `SURPRISE me ${"and more ".repeat(400)}`, "owner");
  await until("the dialog is seen", () => now(mag, id).dialog === true);
  await new Promise(done => setTimeout(done, 1000));
  assert.equal(existsSync(join(mag.root, "offers")), false);
  mag.sessions.write(id, "\x1b");
  await until("it is missed", () => mag.sessions.quietSince(id) !== "");
  mag.sessions.send(id, "Order glue", "owner");
  await answered(mag, id, "Order glue");
});

test("a message that waits behind a dialog is not said to be missed once that is answered, and until then nothing goes back", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "hello", {}, {});
  await answered(mag, id, "hello");
  mag.sessions.send(id, "MEANWHILE, what is in the till?", "owner");
  await until("the dialog is seen", () => now(mag, id).dialog === true);
  await new Promise(done => setTimeout(done, TAKEN_MS + 500));
  const at = Date.now();
  const hello = chatOf(mag.sessions, id).find(i => i.kind === "user")?.id ?? "";
  assert.match(await mag.sessions.goBack(id, hello, false), /not ready to go back/);
  assert.ok(Date.now() - at < 5000);
  mag.sessions.write(id, "\x1b");
  await until("the dialog is gone", () => now(mag, id).dialog !== true);
  assert.equal(mag.silent.has(id), false);
  await answered(mag, id, "MEANWHILE, what is in the till?");
});

test("what mag does not know for a dialog takes a message: it is known that it was not taken", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "MUTE");
  await answered(mag, id, "MUTE");
  await new Promise(done => setTimeout(done, 300));
  mag.sessions.send(id, "Order paper", "owner");
  assert.equal(mag.sessions.quietSince(id), "");
  await until("the list is told that it was silent for too long", () => mag.silent.has(id));
  assert.equal(now(mag, id).lastMessage, "Answer to: MUTE");
});

test("a session that is deleted while it starts is gone with its process, and its message is not held for it", async () => {
  const mag = await fresh();
  const { id } = mag.sessions.start("", "A LONG one");
  await mag.sessions.remove(id, async () => undefined);
  assert.deepEqual([mag.sessions.running(id), mag.sessions.list().some(s => s.id === id), mag.sessions.deleted()], [false, false, [id]]);
});
