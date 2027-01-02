import { test } from "node:test";
import assert from "node:assert/strict";
import { openNeeds } from "../shared/needs.ts";
import { EMPTY_INFO } from "../shared/session-info.ts";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HookEvent, Session, StoredSession } from "../shared/types.ts";
import { lesserMode } from "../shared/schedule.ts";
import { asText, createSessions, launchArgs, sessionEnv, startsHidden } from "./sessions.ts";
import { magDir } from "./workspace.ts";

test("a session started from inside a harness session drops what that session set", () => {
  const env = sessionEnv(
    { PATH: "/bin", CLAUDECODE: "1", CLAUDE_CODE_CHILD_SESSION: "1", MCP_SERVER_CONNECTION_BATCH_SIZE: "3", HOME: "/h" },
    { MAG_SESSION: "id" },
  );
  assert.deepEqual(env, { PATH: "/bin", HOME: "/h", MAG_SESSION: "id" });
});

test("a gateway stays with its key, also when mag was started from inside a harness session", () => {
  const own = { ANTHROPIC_BASE_URL: "https://gateway", ANTHROPIC_AUTH_TOKEN: "key", CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CODE_SKIP_BEDROCK_AUTH: "1", CLAUDE_CONFIG_DIR: "/c" };
  assert.deepEqual(sessionEnv({ ...own, CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "parent" }, {}), own);
});

test("outside a harness session the person's own settings stay", () => {
  const env = sessionEnv({ PATH: "/bin", CLAUDE_CODE_USE_BEDROCK: "1", ANTHROPIC_BASE_URL: "http://proxy" }, {});
  assert.deepEqual(env, { PATH: "/bin", CLAUDE_CODE_USE_BEDROCK: "1", ANTHROPIC_BASE_URL: "http://proxy" });
});

test("a session is named by its first message", async () => {
  const { nameFrom } = await import("./sessions.ts");
  assert.equal(nameFrom("\n  Fix the login bug\nmore"), "Fix the login bug");
  assert.equal(nameFrom("x".repeat(80)).length, 60);
});

test("how a session starts: new, on with its own conversation, or with a copy of the parent's", () => {
  const record = { name: "Name", resumeId: "me" };
  assert.deepEqual(launchArgs(record, { kind: "new" }, { model: "opus", effort: "high", mode: "default" }), [
    "--session-id",
    "me",
    "--name",
    "Name",
    "--model",
    "opus",
    "--effort",
    "high",
    "--permission-mode",
    "manual",
  ]);
  assert.deepEqual(launchArgs(record, { kind: "resume" }), ["--resume", "me", "--name", "Name"]);
  assert.deepEqual(launchArgs({ ...record, untitled: true }, { kind: "new" }), ["--session-id", "me"]);
  assert.deepEqual(launchArgs(record, { kind: "fork", from: "them" }), ["--resume", "them", "--fork-session", "--session-id", "me", "--name", "Name"]);
});

test("an imported session is not active until it runs here or is brought back; one put away stays away", () => {
  const old = { id: "s", topic: "", name: "s", createdAt: "", lastActiveAt: "2026-12-01T00:00:00Z", status: "closed" as const, lastMessage: "" };
  const info = EMPTY_INFO;
  assert.equal(startsHidden(old), true);
  assert.equal(startsHidden({ ...old, hidden: false }), true);
  assert.equal(startsHidden({ ...old, info }), false);
  assert.equal(startsHidden({ ...old, info, hidden: true }), true);
});

const stored = (rows: readonly Partial<StoredSession>[], more: Partial<Parameters<typeof createSessions>[0]> = {}) => {
  const root = mkdtempSync(join(tmpdir(), "mag-sessions-"));
  mkdirSync(magDir(root));
  const base = { topic: "t", name: "s", lastActiveAt: "2026-12-24T10:00:00Z", status: "closed", lastMessage: "", cwd: root, info: EMPTY_INFO };
  writeFileSync(join(magDir(root), "sessions.json"), JSON.stringify(rows.map(r => ({ ...base, createdAt: `2026-12-24T10:00:0${r.id}Z`, resumeId: `h${r.id}`, ...r }))));
  return createSessions({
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
    ...more,
  });
};
const event = (hook_event_name: string, session_id: string, extra: Partial<HookEvent> = {}): HookEvent => ({ hook_event_name, session_id, ...extra });

test("/clear opens another conversation of the same session, and late words of the old one change nothing", () => {
  const sessions = stored([{ id: "1" }]);
  sessions.hook("1", event("SessionStart", "h1", { source: "resume" }));
  sessions.hook("1", event("Stop", "h1", { background_tasks: [{ id: "b", type: "shell", command: "pnpm dev" }] }));
  sessions.hook("1", event("SessionEnd", "h1", { reason: "clear" }));
  assert.equal(sessions.list()[0]?.status, "your-turn");
  sessions.hook("1", event("SessionStart", "h2", { source: "clear" }));
  assert.equal(sessions.list()[0]?.background?.length, 1);
  assert.deepEqual([sessions.where("1").resumeId, sessions.where("1").earlier], ["h2", ["h1"]]);
  sessions.hook("1", event("UserPromptSubmit", "h2"));
  sessions.hook("1", event("Stop", "h1", { last_assistant_message: "late" }));
  assert.deepEqual([sessions.where("1").resumeId, sessions.list()[0]?.status, sessions.list()[0]?.lastMessage], ["h2", "working", ""]);
  // The person went back to it with /resume.
  sessions.hook("1", event("SessionStart", "h1", { source: "resume" }));
  assert.deepEqual([sessions.where("1").resumeId, sessions.where("1").earlier], ["h1", ["h2"]]);
});

test("an event that is no start of anything does not change which conversation the session is on", () => {
  const sessions = stored([{ id: "1" }]);
  sessions.hook("1", event("PostToolUse", "other"));
  sessions.hook("1", event("UserPromptSubmit", "sub", { agent_id: "a" }));
  assert.equal(sessions.where("1").resumeId, "h1");
});

test("what was a topic's own chat is a session like any other, with a name that says what it was", () => {
  const chat = { id: "1", name: "Payments", chat: true };
  const sessions = stored([chat, { id: "2", name: "Payments" }]);
  assert.deepEqual(sessions.list().map(s => [s.name, "chat" in s]), [["Topic chat", false], ["Payments", false]]);
  sessions.move("1", "other");
  sessions.rename("1", "How we take money");
  assert.deepEqual(sessions.list().map(s => [s.topic, s.name])[0], ["other", "How we take money"]);
});

test("a topic that is moved takes its sessions along, those of the topics in it, their schedules and what was proposed to start there", () => {
  const start = { topic: "shop/checkout", message: "Go", options: {} };
  const sessions = stored([
    { id: "1", topic: "shop" },
    { id: "2", topic: "shop/checkout", schedule: "shop/checkout/schedules/digest.md" },
    { id: "3", topic: "shopping", needs: [{ id: "n", kind: "start", text: "Checkout", options: [], at: "", start }] },
    { id: "4", topic: "", schedule: "shop/schedules/weekly.md" },
  ]);
  sessions.moveTopic("shop", "life/shop-2");
  assert.deepEqual(sessions.list().map(s => [s.topic, s.schedule]), [
    ["life/shop-2", undefined],
    ["life/shop-2/checkout", "life/shop-2/checkout/schedules/digest.md"],
    ["shopping", undefined],
    ["", "life/shop-2/schedules/weekly.md"],
  ]);
  assert.equal(sessions.list()[2]?.needs?.[0]?.start?.topic, "life/shop-2/checkout");
  assert.equal(sessions.where("1").cwd, sessions.where("3").cwd);
});

test("when a session said something is kept apart from when it was last active", () => {
  const sessions = stored([{ id: "1", lastMessage: "before mag kept the time" }]);
  const said = () => sessions.list()[0]?.saidAt;
  sessions.hook("1", event("SessionStart", "h1", { source: "resume" }));
  assert.equal(said(), undefined);
  sessions.hook("1", event("Stop", "h1", { last_assistant_message: "Done" }));
  const at = said();
  assert.ok(at);
  sessions.hook("1", event("SessionEnd", "h1", { reason: "other" }));
  assert.deepEqual([said(), sessions.list()[0]?.lastMessage], [at, "Done"]);
});

test("a compaction keeps what the session runs in the background", () => {
  const sessions = stored([{ id: "1" }]);
  sessions.hook("1", event("Stop", "h1", { background_tasks: [{ id: "b", type: "shell", command: "pnpm dev" }] }));
  sessions.hook("1", event("SessionStart", "h1", { source: "compact" }));
  assert.equal(sessions.list()[0]?.background?.length, 1);
  sessions.hook("1", event("SessionStart", "h1", { source: "resume" }));
  assert.equal(sessions.list()[0]?.background?.length, 0);
});

test("a compaction shows while it runs, also when the harness says nothing of its end", async () => {
  let ended = 0;
  let list: readonly Session[] = [];
  const sessions = stored([{ id: "1" }], {
    compactions() {
      return ended;
    },
    onChange(now) {
      (list = now);
    },
  });
  const seen = () => [list[0]?.status, list[0]?.compacting !== undefined];
  const compact = (trigger: string) => sessions.hook("1", event("PreCompact", "h1", { trigger }));
  sessions.hook("1", event("SessionStart", "h1", { source: "resume" }));
  compact("manual");
  assert.deepEqual(seen(), ["working", true]);
  sessions.hook("1", event("SessionStart", "h1", { source: "compact" }));
  assert.deepEqual(seen(), ["working", true]);
  sessions.hook("1", event("PostCompact", "h1", { trigger: "manual" }));
  assert.deepEqual(seen(), ["your-turn", false]);
  // Cancelled with Esc in the terminal: only the transcript has that.
  compact("manual");
  ended = 1;
  await new Promise(done => setTimeout(done, 1200));
  assert.deepEqual(seen(), ["your-turn", false]);
  // One the harness begins by itself only writes its summary in the background: the turn goes on.
  sessions.hook("1", event("UserPromptSubmit", "h1", { prompt: "Go on" }));
  compact("auto");
  assert.deepEqual(seen(), ["working", false]);
  sessions.hook("1", event("PostCompact", "h1", { trigger: "auto" }));
  assert.deepEqual(seen(), ["working", false]);
});

test("a /compact begins no turn; a message taken before the harness said that it is done does", async () => {
  const sessions = stored([{ id: "1" }]);
  const began = () => sessions.list()[0]?.began;
  sessions.hook("1", event("SessionStart", "h1", { source: "resume" }));
  sessions.hook("1", event("UserPromptSubmit", "h1", { prompt: "Fix the cart" }));
  sessions.hook("1", event("Stop", "h1"));
  const first = began();
  await new Promise(done => setTimeout(done, 5));
  sessions.setNeeds("1", () => [{ id: "n1", kind: "start", text: "The till", at: new Date().toISOString() }]);
  sessions.hook("1", event("PreCompact", "h1", { trigger: "manual" }));
  // It still waits for the person, who may write past it now.
  assert.deepEqual(openNeeds(sessions.list()[0] as Session).map(n => n.text), ["The till"]);
  sessions.hook("1", event("PostCompact", "h1", { trigger: "manual" }));
  assert.equal(began(), first);
  sessions.hook("1", event("PreCompact", "h1", { trigger: "manual" }));
  assert.equal(began(), first);
  sessions.hook("1", event("UserPromptSubmit", "h1", { prompt: "And the till" }));
  assert.ok((began() ?? "") > (first ?? ""), `${first} ${began()}`);
});

test("a session passes on no more than its hooks said, whatever its terminal showed", () => {
  // The mode in its info may be read from the footer: text that anything the session ran can print.
  const sessions = stored([{ id: "1", info: { ...EMPTY_INFO, mode: "bypassPermissions" } }]);
  assert.equal(sessions.modeOf("1"), "default");
  sessions.hook("1", event("UserPromptSubmit", "h1", { permission_mode: "acceptEdits" }));
  assert.equal(sessions.modeOf("1"), "acceptEdits");
  assert.equal(lesserMode("auto", "plan"), "plan");
});

test("a message goes to the harness as text: no key of the terminal, no end of the paste and no mark of its direction in it", () => {
  assert.equal(asText("one\r\ntwo\x1b[201~\x03 three\x7f\ttab \u2067four\u2069\u200F"), "one\ntwo[201~ three\ttab four");
});

test("what an agent the session sent says is not said of the session: its turn, its model and what it runs stay", () => {
  const sessions = stored([{ id: "1" }]);
  const sent = { agent_id: "a", agent_type: "general-purpose", model: "claude-haiku-5-5", effort: { level: "low" } };
  sessions.hook("1", event("SessionStart", "h1", { source: "startup", model: "claude-opus-5-6" }));
  sessions.hook("1", event("UserPromptSubmit", "h1", { prompt: "Fix the cart" }));
  sessions.hook("1", event("Stop", "h1", { model: "claude-opus-5-6", last_assistant_message: "On it.", background_tasks: [{ id: "a", type: "subagent", description: "the fix" }] }));
  sessions.hook("1", event("PostToolUse", "h1", sent));
  sessions.hook("1", event("StopFailure", "h1", { ...sent, last_assistant_message: "API Error" }));
  const [now] = sessions.list();
  assert.deepEqual([now?.status, now?.failed, now?.lastMessage, now?.info?.model, now?.info?.effort], ["your-turn", false, "On it.", "claude-opus-5-6", ""]);
  assert.equal(now?.background?.length, 1);
});

test("after a question the session is where it was when the asking began, also when its own turn went on meanwhile", () => {
  const sessions = stored([{ id: "1" }]);
  const sent = { agent_id: "a", agent_type: "general-purpose" };
  sessions.hook("1", event("SessionStart", "h1", { source: "startup" }));
  sessions.hook("1", event("UserPromptSubmit", "h1"));
  sessions.hook("1", event("Stop", "h1", { background_tasks: [{ id: "a", type: "subagent", description: "the fix" }] }));
  // The agent asks to run something, in the chat; the person allows it there.
  sessions.hook("1", event("PermissionRequest", "h1", sent), true);
  assert.equal(sessions.list()[0]?.status, "needs-you");
  sessions.asks("1", false);
  assert.equal(sessions.list()[0]?.status, "your-turn");
  // Its own question, which the harness also gives notice of while the chat holds it: allowed there, it works on.
  sessions.hook("1", event("UserPromptSubmit", "h1"));
  sessions.hook("1", event("PermissionRequest", "h1"), true);
  sessions.hook("1", event("Notification", "h1", { notification_type: "permission_prompt" }), true);
  sessions.asks("1", false);
  assert.equal(sessions.list()[0]?.status, "working");
  sessions.hook("1", event("Stop", "h1", { background_tasks: [{ id: "a", type: "subagent", description: "the fix" }] }));
  // It asks again, and while that is open the session's own turn begins: another task of its ended.
  sessions.hook("1", event("PermissionRequest", "h1", sent), true);
  sessions.hook("1", event("UserPromptSubmit", "h1", { prompt: "<task-notification>\n<task-id>b</task-id>\n</task-notification>" }), true);
  assert.equal(sessions.list()[0]?.status, "needs-you");
  sessions.asks("1", false);
  assert.equal(sessions.list()[0]?.status, "working");
  // Answered in the terminal: the agent's next step says so.
  sessions.hook("1", event("Stop", "h1"));
  sessions.hook("1", event("Notification", "h1", { ...sent, notification_type: "permission_prompt" }));
  assert.equal(sessions.list()[0]?.status, "needs-you");
  sessions.hook("1", event("PostToolUse", "h1", sent));
  assert.equal(sessions.list()[0]?.status, "your-turn");
});

test("a run of a schedule is talked to by someone's words only: not by mag's, the harness's or a timer's own", () => {
  const run = (prompt: string): boolean | undefined => {
    const sessions = stored([{ id: "1", schedule: "t/daily" }]);
    sessions.hook("1", event("SessionStart", "h1", { source: "startup" }));
    sessions.hook("1", event("UserPromptSubmit", "h1", { prompt: "The recipe" }));
    sessions.hook("1", event("Stop", "h1", { last_assistant_message: "Done.", session_crons: [{ id: "c", prompt: "look again" }] }));
    sessions.hook("1", event("UserPromptSubmit", "h1", { prompt }));
    return sessions.list()[0]?.talked;
  };
  assert.equal(run("And the refunds?"), true);
  assert.equal(run("look again"), undefined);
  assert.equal(run("<task-notification>\n<task-id>b</task-id>\n</task-notification>"), undefined);
});
