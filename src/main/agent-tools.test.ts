import { request } from "node:http";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NO_CONNECTORS } from "../shared/connectors.ts";
import { goOnText } from "../shared/process-end.ts";
import { EMPTY_INFO } from "../shared/session-info.ts";
import type { Author } from "../shared/journal.ts";
import type { Chat, ModelChoice, Need, PermissionMode, Session, StartOptions } from "../shared/types.ts";
import { agentTools, chatText, FREE, type AgentToolsDeps } from "./agent-tools.ts";
import { startHookServer, KEY_HEADER } from "./hook-server.ts";
import { answerMcp } from "./mcp.ts";
import { createMemory } from "./memory.ts";
import { createSchedules } from "./schedules.ts";
import type { StartedBy } from "./sessions.ts";
import { createTopic, ensureWorkspace, topicsDir } from "./workspace.ts";

const session = (id: string, patch: Partial<Session> = {}): Session => ({
  id,
  topic: "pay",
  name: `Session ${id}`,
  createdAt: "2026-12-22T08:00:00Z",
  lastActiveAt: "2026-12-22T08:00:00Z",
  status: "your-turn",
  lastMessage: "",
  ...patch,
});

const MODELS: readonly ModelChoice[] = [
  { value: "opus", label: "Opus", description: "", model: "claude-opus-5-6", efforts: ["low", "medium", "high"] },
  { value: "fable", label: "Fable", description: "", model: "claude-fable-5-2", efforts: ["high"] },
  { value: "best", label: "Best", description: "", model: "claude-fable-5-2[1m]", efforts: ["high"] },
  { value: "sonnet", label: "Sonnet", description: "", model: "claude-sonnet-5-6", efforts: ["low"] },
];

type Answer = { readonly result?: { readonly content: readonly { readonly text: string }[]; readonly isError: boolean } };

/** The tools of session "me" in this mode, over a workspace on disk and sessions that only write down what is asked. */
const setUp = (mode: PermissionMode, others: readonly Session[] = [], chat: Partial<Chat> = {}, models = MODELS, own: Partial<Session> = {}) => {
  const root = mkdtempSync(join(tmpdir(), "mag-tools-"));
  ensureWorkspace(root);
  createTopic(root, "", "Pay");
  const me = session("me", { info: { model: "", effort: "", mode, contextSize: 0 }, ...own });
  const log: unknown[] = [];
  const waits = new Map<string, readonly Need[]>(others.map(s => [s.id, s.needs ?? []]));
  const needsOf = (id: string): readonly Need[] => waits.get(id) ?? [];
  const write = (what: string) => (...args: readonly unknown[]) => void log.push([what, ...args]);
  const sessions = {
    list() {
      return [me, ...others].map(s => ({ ...s, needs: needsOf(s.id) }));
    },
    modeOf() {
      return mode;
    },
    start(topic: string, prompt: string, options: StartOptions, from: StartedBy) {
      log.push(["start", topic, prompt, options, from]);
      return session("new", { topic });
    },
    send: write("send"),
    interrupt: write("interrupt"),
    rename: write("rename"),
    move: write("move"),
    putAway: write("putAway"),
    bringBack: write("bringBack"),
    pick: write("pick"),
    async mode(id: string, wanted: PermissionMode) {
      log.push(["mode", id, wanted]);
      return id === "asks" ? "default" : wanted;
    },
    setNeeds(id: string, next: (needs: readonly Need[]) => readonly Need[]) {
      waits.set(id, next(needsOf(id)));
    },
    where(id: string) {
      return { resumeId: id, cwd: root, earlier: [] };
    },
    running() {
      return false;
    },
    quietSince() {
      return "";
    },
  };
  const schedules = createSchedules({
    root,
    stateFile: join(root, "data", "schedules.json"),
    now() {
      return new Date(2026, 11, 22, 8);
    },
    start() {
      return undefined;
    },
    isGoing() {
      return false;
    },
    wasBrokenOff() {
      return false;
    },
    onChange() {
      return undefined;
    },
  });
  const connectors = {
    state() {
      return { ...NO_CONNECTORS, checkedAt: "now" };
    },
    async search() {
      return { entries: [{ id: "linear@official" }], more: 0, others: [{ id: "odd@directory" }], moreOthers: 0 };
    },
    async options() {
      return [{ key: "TOKEN", secret: true }, { key: "REGION", secret: false }];
    },
    async configure(...args: readonly unknown[]) {
      return log.push(["configure", ...args]), true;
    },
    async add(id: string) {
      return log.push(["add", id]), false;
    },
    async addOwn(draft: unknown) {
      return log.push(["addOwn", draft]), true;
    },
  };
  const memory = createMemory({
    root,
    sessions: sessions as never,
    readChat() {
      return {
        stamp: "",
        items: [],
        tokens: 0,
        model: "",
        holds() {
          return false;
        },
        cameBack() {
          return undefined;
        },
      };
    },
    standing() {
      return "its turn ended";
    },
  });
  const deps = {
    root,
    sessions,
    schedules,
    connectors,
    memory,
    asks() {
      return [];
    },
    chatOf() {
      return { stamp: "", items: [], tokens: 0, model: "", ...chat };
    },
    async modelsOf() {
      return models;
    },
    async deleteSession(id: string) {
      log.push(["delete", id]);
    },
    runSchedule() {
      return session("run");
    },
    async deleteSchedule() {
      return undefined;
    },
    reloadConnectors() {
      return 0;
    },
    async lookAtDrawing(code: string) {
      return code.includes("wide") ? ["\"wide\" does not fit"] : [];
    },
  } as unknown as AgentToolsDeps;
  const server = agentTools(deps, me);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<{ readonly text: string; readonly failed: boolean }> => {
    const answer = (await answerMcp(server, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })) as Answer;
    return { text: answer.result?.content[0]?.text ?? "", failed: answer.result?.isError ?? true };
  };
  const said = (text: string, by: Author = "owner", from = "me") => memory.journal.said(from, { topic: "pay", by, text });
  return {
    root,
    server,
    schedules,
    memory,
    log,
    call,
    said,
    needs() {
      return needsOf("me");
    },
    needsOf,
    setNeeds(next: (needs: readonly Need[]) => readonly Need[]) {
      sessions.setNeeds("me", next);
    },
  };
};

test("the protocol: a greeting, the list, nothing for a notification, an error for the unknown", async () => {
  const { server } = setUp("default");
  const ask = (message: object) => answerMcp(server, { jsonrpc: "2.0", ...message }) as Promise<{ readonly result?: Record<string, unknown>; readonly error?: { readonly code: number } }>;
  assert.equal((await ask({ id: 0, method: "initialize", params: { protocolVersion: "2025-03-26" } })).result?.protocolVersion, "2025-03-26");
  assert.equal(await ask({ method: "notifications/initialized" }), null);
  assert.equal((await ask({ id: 2, method: "resources/list" })).error?.code, -32601);
  const tools = (await ask({ id: 1, method: "tools/list" })).result?.tools as readonly { readonly name: string; readonly annotations: { readonly readOnlyHint: boolean } }[];
  const looking = tools.filter(t => t.annotations.readOnlyHint).map(t => t.name);
  // Beside those that only look: what keeps the topic's memory, which the person sees, with Undo; and sessions, which
  // open and close by their word only.
  assert.deepEqual(FREE.filter(name => !looking.includes(name)), ["record_decision", "no_decision", "write_state", "write_context", "ask_which_holds", "start_session", "update_session"]);
  assert.deepEqual(looking.filter(name => !FREE.includes(name)), []);
});

test("every tool that is listed is there, and wrong arguments are told", async () => {
  const { server, call } = setUp("default");
  for (const tool of server.tools) assert.doesNotMatch((await call(tool.name)).text, /mag has no tool/);
  assert.deepEqual(await call("read_topic"), { text: "\"topic\" is missing", failed: true });
  assert.match((await call("list_topics", { deep: true })).text, /There is no "deep"/);
  assert.match((await call("start_session", { ...PIECE, mode: "yolo" })).text, /"mode" is one of/);
  assert.match((await call("start_session", { ...PIECE, message: 5 })).text, /has to be a string/);
  assert.match((await call("read_topic", { topic: "nope" })).text, /There is no topic "nope"/);
});

test("a topic made with a folder runs its sessions there, and is told when the folder is not there yet", async () => {
  const { root, call } = setUp("default");
  mkdirSync(join(root, "shop"));
  assert.equal((await call("create_topic", { title: "Shop", folder: "shop" })).text, `Created "shop". Its sessions run in ${join(root, "shop")}. Say what it is about with write_context and \`topic: "shop"\`.`);
  assert.match(readFileSync(join(topicsDir(root), "shop", "context.md"), "utf8"), /^cwd: shop$/m);
  assert.match((await call("read_topic", { topic: "shop" })).text, new RegExp(`sessions run in ${join(root, "shop")}\n`));
  assert.match((await call("create_topic", { title: "Mail", folder: join(root, "mail") })).text, /mail, which is not there yet: until it is, they run in the workspace folder\./);
  assert.equal((await call("create_topic", { title: "Notes" })).text, "Created \"notes\". Say what it is about with write_context and `topic: \"notes\"`.");
  assert.doesNotMatch(readFileSync(join(topicsDir(root), "notes", "context.md"), "utf8"), /^cwd:/m);
});

const RUNS = { model: "opus", effort: "high" };
const WHY = "the rules are not written down";
const PIECE = { name: "Refunds", about: "Looks into refunds", message: "Look into refunds", ...RUNS, why: WHY };
const AGENT_PICK = { ...RUNS, model: "claude-opus-5-6", why: WHY };

test("a session starts by the word of the person: under this one, under another, or by itself in another topic", async () => {
  const { log, call, said, needs, server } = setUp("default", [session("en")]);
  const asked = { session: "me", message: said("Open a session for refunds, and one under it for each country") };
  const quote = "Open a session for refunds";
  await call("start_session", { ...PIECE, quote });
  await call("start_session", { ...PIECE, name: "Poland", under: "en", quote: "under it for each country" });
  await call("start_session", { ...PIECE, name: "Tidy up", topic: "", mode: "plan", quote });
  assert.deepEqual(log, [
    // Its own mode when none is asked for: the settings of Claude Code may say a wider one.
    ["start", "pay", "Look into refunds", { mode: "default", ...RUNS, parent: "me", fork: false }, { name: "Refunds", by: "me", agentPick: AGENT_PICK, asked }],
    ["start", "pay", "Look into refunds", { mode: "default", ...RUNS, parent: "en", fork: false }, { name: "Poland", by: "me", agentPick: AGENT_PICK, asked }],
    ["start", "", "Look into refunds", { mode: "plan", ...RUNS }, { name: "Tidy up", by: "me", agentPick: AGENT_PICK, asked }],
  ]);
  assert.deepEqual(needs(), []);
  assert.match(String(server.tools.find(t => t.name === "start_session")?.input.mode?.description), /Left out: the one this session/);
  assert.match((await call("start_session", { ...PIECE, quote, mode: "auto" })).text, /cannot give "auto"/);
  assert.match((await call("start_session", { ...PIECE, quote, under: "en", topic: "" })).text, /is in its topic/);
});

test("a long state that changed is handed over whole before it can be written over, and as no error, which Claude Code would cut", async () => {
  const { root, server } = setUp("default");
  type Told = { readonly result: { readonly content: readonly { readonly text: string }[]; readonly isError: boolean } };
  const write = async (name: string, args: object) => {
    const { result } = (await answerMcp(server, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })) as Told;
    return { text: result.content[0]?.text ?? "", isError: result.isError };
  };
  const line = (i: number) => `- Parcel ${i} is packed, and the courier comes for it in the morning.`;
  const lines = (count: number) => Array.from({ length: count }, (_, i) => line(i)).join("\n");
  for (const [name, file, field] of [["write_state", "state.md", "state"], ["write_context", "context.md", "description"]] as const) {
    const path = join(topicsDir(root), "pay", file);
    const long = lines(260).replace(line(130), "- Parcel 130 is lost.");
    assert.ok(long.length > 16_000);
    writeFileSync(path, `${long}\n`);
    const refused = await write(name, { [field]: "All sent." });
    assert.equal(refused.isError, false);
    assert.match(refused.text, /^Not written: /);
    assert.ok(refused.text.includes(long), name);
    assert.equal(readFileSync(path, "utf8"), `${long}\n`);
    assert.match((await write(name, { [field]: "All sent but parcel 130." })).text, /^Written/);
    // A short one is an error, as any other refusal.
    writeFileSync(path, "Parcel 7 is back.\n");
    assert.deepEqual((await write(name, { [field]: "All sent." })).isError, true);
    // One that no answer holds is not given in a part, and never counts as given.
    writeFileSync(path, `${lines(1600)}\n`);
    for (const _ of [1, 2]) {
      const { text } = await write(name, { [field]: "All sent." });
      assert.match(text, /^Not written: .*too much to be shown here: read all of .*\.md, and write it with your own Write tool$/);
    }
    assert.match(readFileSync(path, "utf8"), /Parcel 1599/);
    const { result } = (await answerMcp(server, { jsonrpc: "2.0", id: 1, method: "tools/list" })) as { readonly result: { readonly tools: readonly { readonly name: string; readonly _meta?: unknown }[] } };
    assert.deepEqual(result.tools.find(t => t.name === name)?._meta, { "anthropic/alwaysLoad": true, "anthropic/maxResultSizeChars": 100_000 });
  }
});

test("while a session plans, what keeps the memory writes and sorts nothing; the same calls go through once the plan is accepted", async () => {
  const { root, call, memory } = setUp("plan");
  const own = (name: string) => join(topicsDir(root), "pay", name);
  const quote = "Take cents for all prices";
  memory.journal.append("me", { k: "said", id: "m1a2b3", at: "2026-12-22T08:00:00Z", topic: "pay", by: "owner", text: quote, uuid: "u1" });
  memory.journal.append("me", { k: "said", id: "m4d5e6", at: "2026-12-22T08:01:00Z", topic: "pay", by: "owner", text: "Good morning", uuid: "u2" });
  const about = readFileSync(own("context.md"), "utf8");
  const calls = [
    ["record_decision", { decision: "Prices are in cents", reason: "", quote, message: "m1a2b3", place: "mag", replaces: [], amends: [], last: true }],
    ["no_decision", { messages: ["m4d5e6"] }],
    ["write_state", { state: "Prices are next." }],
    ["write_context", { description: "Payments of the shop." }],
  ] as const;
  const sorted = () => memory.journal.of("me").messages.map(m => m.sorted);
  for (const [name, args] of calls) {
    assert.deepEqual(await call(name, args), { failed: true, text: "Nothing was written or sorted, for this session is in plan mode: the message stays to be sorted, and the same call goes through once the mode is over." }, name);
  }
  assert.deepEqual([sorted(), existsSync(own("decisions.md")), existsSync(own("state.md"))], [[false, false], false, false]);
  assert.equal(readFileSync(own("context.md"), "utf8"), about);
  // The call that ended the mode may still name it in its own result.
  memory.told("me", { hook_event_name: "PostToolUse", session_id: "me", tool_name: "ExitPlanMode", permission_mode: "plan" });
  for (const [name, args] of calls) assert.equal((await call(name, args)).failed, false, name);
  assert.deepEqual(sorted(), [true, true]);
  assert.match(readFileSync(own("decisions.md"), "utf8"), /Prices are in cents/);
  assert.equal(readFileSync(own("state.md"), "utf8"), "Prices are next.\n");
  // The next turn plans again.
  memory.told("me", { hook_event_name: "UserPromptSubmit", session_id: "me", prompt: "And the refunds?", permission_mode: "plan" });
  assert.match((await call("write_state", { state: "Refunds are next." })).text, /in plan mode/);
});

test("Fable said earlier in the session above gives none when the newer words here ask for another model", async () => {
  const { log, call, said, needs } = setUp("default", [session("above")], {}, MODELS, { by: "above" });
  said("Open a session for refunds on Fable", "owner", "above");
  const message = said("Open a session for refunds on Opus only");
  const quote = "Open a session for refunds";
  assert.match((await call("start_session", { ...PIECE, model: "fable", quote })).text, /did not name Fable there\. Proposed/);
  assert.deepEqual([log, needs().length], [[], 1]);
  await call("start_session", { ...PIECE, quote });
  assert.deepEqual((log[0] as readonly unknown[]).at(-1), { name: "Refunds", by: "me", agentPick: AGENT_PICK, asked: { session: "me", message } });
});

test("the agent picks the model and the effort of what it starts and says why; a fork goes on with its parent's", async () => {
  const { log, call, said } = setUp("default");
  const asked = { session: "me", message: said("Open a session for refunds") };
  const quote = "Open a session for refunds";
  const { model: _model, effort: _effort, why: _why, ...bare } = PIECE;
  for (const some of [{}, { model: "opus", effort: "high" }, { model: "opus", why: WHY }, { effort: "high", why: WHY }]) {
    assert.match((await call("start_session", { ...bare, ...some, quote })).text, /Pick the `model` and the `effort`/);
  }
  assert.match((await call("start_session", { ...PIECE, model: "opsu", quote })).text, /has no model "opsu" here\. It has opus, fable, best, sonnet/);
  assert.match((await call("start_session", { ...PIECE, effort: "huge", quote })).text, /"effort" is one of low/);
  assert.match((await call("start_session", { ...PIECE, fork: true, quote })).text, /leave `model`, `effort` and `why` out/);
  assert.deepEqual(log, []);
  await call("start_session", { ...bare, fork: true, quote });
  assert.deepEqual(log.at(-1), ["start", "pay", "Look into refunds", { mode: "default", parent: "me", fork: true }, { name: "Refunds", by: "me", asked }]);
  // An older version is in no list, and goes by its full id.
  await call("start_session", { ...PIECE, model: "claude-opus-5-5", quote });
  assert.equal(log.length, 2);
});

test("Fable is the person's to give: named in what they wrote, or pressed by them", async () => {
  const { log, call, said, needs, schedules } = setUp("default", [session("en", { info: { ...EMPTY_INFO, model: "claude-opus-5-6" } })]);
  said("Open a session for refunds");
  for (const model of ["fable", "best", "claude-fable-5-2"]) {
    assert.match((await call("start_session", { ...PIECE, model, quote: "Open a session for refunds" })).text, /did not name Fable there\. Proposed to the person as p[0-9a-f]{6}, not done/);
    assert.match((await call("update_session", { session: "en", model, name: "Other", quote: "Open a session for refunds" })).text, /Only the person gives Fable/);
  }
  assert.deepEqual([log, needs().map(n => [n.start?.options.model, n.start?.agentPick?.model, n.start?.agentPick?.why])], [[], [["claude-fable-5-2", "claude-fable-5-2", WHY]]]);
  // A schedule would start its sessions with it.
  const nightly = { title: "Nightly", when: "0 3 * * *", recipe: "Go" };
  assert.match((await call("save_schedule", { ...nightly, model: "fable" })).text, /Only the person gives Fable/);
  assert.match((await call("save_schedule", { ...nightly, effort: "huge" })).text, /"effort" is one of low/);
  said("Plan the whole move to the new shop with Fable, in a session of its own");
  await call("start_session", { ...PIECE, model: "fable", quote: "in a session of its own" });
  said("А для польської версії візьми фейбл");
  await call("update_session", { session: "en", model: "fable", quote: "візьми фейбл" });
  assert.deepEqual(log.map(l => (l as readonly unknown[])[0]), ["start", "pick"]);
  assert.match((await call("save_schedule", { ...nightly, model: "fable", quote: "візьми фейбл" })).text, /model fable/);
  // What it has already is no new Fable.
  const id = schedules.list()[0]?.id;
  assert.match((await call("save_schedule", { id, when: "0 4 * * *", model: "fable" })).text, /^Saved\./);
  // While Claude Code does not say which models it has, an alias may be Fable too.
  const blind = setUp("default", [], {}, []);
  blind.said("Open a session for refunds");
  await blind.call("start_session", { ...PIECE, model: "best", quote: "Open a session for refunds" });
  assert.deepEqual([blind.log, blind.needs().length], [[], 1]);
});

test("another model or effort for a session that is there: mag types it, and the agent hears what it costs", async () => {
  const info = { ...EMPTY_INFO, model: "claude-opus-5-6", effort: "high" };
  const cached = { at: new Date().toISOString(), minutes: 60 };
  const { log, call } = setUp("default", [session("en", { info }), session("off", { info, status: "closed" }), session("asks", { info, status: "needs-you" })], { tokens: 260_000, cached });
  assert.match((await call("list_sessions")).text, /- en · .* · Opus 5\.6 high/);
  const sonnet = { value: "sonnet", model: "claude-sonnet-5-6" };
  assert.match(
    (await call("update_session", { session: "en", model: "sonnet", effort: "low" })).text,
    /^It goes on with Sonnet 5\.6, effort low\. Its next answer reads the whole conversation anew: 260k tokens, about \$1\.04 at the API prices of .*\. Claude Code takes it for new sessions too/,
  );
  assert.equal((await call("update_session", { session: "off", effort: "low", mode: "plan" })).text, "It goes on with effort low.");
  assert.match((await call("update_session", { session: "asks", mode: "plan" })).text, /^Its permission mode is "default": it cannot be switched while the session starts or asks something/);
  assert.match((await call("update_session", { session: "me", model: "sonnet" })).text, /That is this session itself/);
  // The model it has already is no switch.
  assert.equal((await call("update_session", { session: "en", model: "opus" })).text, "It runs with Opus 5.6 already.");
  assert.deepEqual(log, [["pick", "en", { model: sonnet, effort: "low" }, "mag"], ["pick", "off", { effort: "low" }, "mag"], ["mode", "off", "plan"], ["mode", "asks", "plan"]]);
  for (const message of ["/model fable", "/effort low"]) assert.match((await call("send_message", { session: "en", message })).text, /update_session gives a session/);
  const old = setUp("default", [session("en", { info })], { tokens: 260_000, cached: { ...cached, at: "2026-12-22T08:00:00Z" } });
  assert.doesNotMatch((await old.call("update_session", { session: "en", model: "sonnet" })).text, /anew/);
});

test("without the word of the person a session is only proposed", async () => {
  const { log, call, said, needs, setNeeds } = setUp("auto");
  said("Open a session for refunds");
  said("Shall we open a session for taxes?", "agent");
  said("> Shall I open a session for taxes?\nNo");
  for (const quote of [undefined, "open a session for taxes", "yes"]) {
    const answer = await call("start_session", { ...PIECE, name: "Taxes", ...(quote && { quote }) });
    assert.match(answer.text, /Proposed to the person as p[0-9a-f]{6}, not done/);
    assert.equal(answer.failed, false);
  }
  assert.deepEqual(log, []);
  // The same again is the same proposal, for as long as it waits; a later one of the same name is another.
  assert.deepEqual(needs().map(n => [n.kind, n.text, n.about, n.start?.topic]), [["start", "Taxes", "Looks into refunds", "pay"]]);
  const first = needs()[0]?.id;
  setNeeds(() => []);
  await call("start_session", { ...PIECE, name: "Taxes" });
  assert.notEqual(needs()[0]?.id, first);
  // A bare "yes" is an answer to what was just asked, not to everything.
  said("Yes");
  await call("start_session", { ...PIECE, name: "Taxes", quote: "yes" });
  assert.equal(log.length, 1);
  said("And the numbers?");
  await call("start_session", { ...PIECE, name: "Numbers", quote: "Yes" });
  assert.equal(log.length, 1);
});

test("one is closed and opened by their word; a message does not open it", async () => {
  const { log, call, said, needs } = setUp("auto", [session("open"), session("gone", { hidden: true })]);
  assert.match((await call("update_session", { session: "open", active: false })).text, /Proposed to the person/);
  assert.deepEqual(needs().map(n => [n.kind, n.target]), [["close", "open"]]);
  assert.match((await call("send_message", { session: "gone", message: "Go on" })).text, /only the person opens it again/);
  assert.match((await call("delete_session", { session: "open", quote: "delete all of it" })).text, /Nothing was deleted/);
  assert.deepEqual(log, []);
  said("Close that one, open the old one again");
  await call("update_session", { session: "open", active: false, quote: "Close that one" });
  await call("update_session", { session: "gone", active: true, quote: "open the old one" });
  assert.deepEqual(log, [["putAway", "open"], ["bringBack", "gone"]]);
});

test("one the person is only asked to open again keeps its permission mode until they have opened it", async () => {
  const { log, call, said, needs } = setUp("auto", [session("gone", { hidden: true })]);
  const { text } = await call("update_session", { session: "gone", active: true, mode: "plan" });
  assert.match(text, /^Proposed to the person[^]+\nIts permission mode is as it was: switch it once they have opened it\.$/);
  assert.deepEqual([needs().map(n => [n.kind, n.target]), log], [[["open", "gone"]], []]);
  said("Open the old one again");
  assert.equal((await call("update_session", { session: "gone", active: true, mode: "plan", quote: "Open the old one" })).text, "Done.");
  assert.deepEqual(log, [["bringBack", "gone"], ["mode", "gone", "plan"]]);
});

test("another session's proposal is told in a line, and a question kept by a mag of before is not", async () => {
  const domain: Need = { id: "n1", kind: "ask", text: "Pay for the domain", options: [], at: "" };
  const { call } = setUp("auto", [session("names", { needs: [domain, { id: "p1", kind: "start", text: "Refunds", at: "" }] })]);
  const listed = (await call("list_sessions")).text;
  assert.match(listed, /its turn ended; proposed to the person: "Start a session “Refunds”\?"/);
  assert.doesNotMatch(listed, /Pay for the domain/);
});

test("a proposal goes when they say it in words instead of pressing the button", async () => {
  const { call, said, needs } = setUp("auto");
  await call("start_session", PIECE);
  await call("start_session", { ...PIECE, name: "Taxes" });
  assert.deepEqual(needs().map(n => n.text), ["Refunds", "Taxes"]);
  said("Open a session for refunds");
  await call("start_session", { ...PIECE, quote: "Open a session for refunds" });
  assert.deepEqual(needs().map(n => n.text), ["Taxes"]);
});

test("agents starting agents end somewhere", async () => {
  const busy = Array.from({ length: 10 }, (_, i) => session(`b${i}`, { by: "me", status: "working" }));
  const { call, said } = setUp("auto", busy);
  said("one more session please");
  assert.match((await call("start_session", { ...PIECE, quote: "one more session" })).text, /working already/);
});

test("messages say who wrote them; a session does not end itself or one that works", async () => {
  const { log, call, said } = setUp("auto", [session("other"), session("busy", { status: "working" })]);
  said("Delete the other one");
  const quote = "Delete the other one";
  await call("send_message", { session: "other", message: "Done with the API" });
  await call("send_message", { session: "other", message: "/compact" });
  assert.deepEqual(log, [
    ["send", "other", "[Written by the agent of the session \"Session me\", not by the person]\n\nDone with the API", "agent", "me"],
    ["send", "other", "/compact", "agent", "me"],
  ]);
  const free = session("free");
  const { call: write } = setUp("auto", [{ ...free, info: { ...EMPTY_INFO, mode: "bypassPermissions" } }]);
  assert.match((await write("send_message", { session: "free", message: "rm it" })).text, /writes to it themselves/);
  assert.match((await call("delete_session", { session: "me", quote })).text, /this session itself/);
  assert.match((await call("delete_session", { session: "busy", quote })).text, /is working/);
  assert.match((await call("update_session", { session: "busy", active: false })).text, /is working/);
  assert.equal((await call("delete_session", { session: "other", quote })).failed, false);
  assert.deepEqual(log.at(-1), ["delete", "other"]);
});

test("a schedule: made and turned on, changed in part, within the rights of who makes it", async () => {
  const { root, schedules, call } = setUp("auto");
  const made = await call("save_schedule", { title: "Digest", when: "0 9 * * 1-5", recipe: "What is new?", mode: "auto" });
  assert.match(made.text, /Weekdays at 09:00/);
  const id = "pay/schedules/digest.md";
  assert.equal(schedules.find(id).on, true);
  await call("save_schedule", { id, when: "0 10 * * *" });
  assert.match(readFileSync(join(root, ".mag/topics", id), "utf8"), /when: 0 10 \* \* \*\nmode: auto\n---\n\nWhat is new\?/);
  assert.equal(schedules.find(id).on, true);
  assert.match((await call("save_schedule", { id, when: "noon" })).text, /five fields/);
  assert.match((await call("save_schedule", { title: "No time", recipe: "Go" })).text, /needs a title, a recipe and when/);
  assert.match((await call("save_schedule", { title: "All", when: "", recipe: "Go", mode: "bypassPermissions" })).text, /cannot give/);
  assert.equal(schedules.list().length, 1);
  await call("save_schedule", { id, on: false });
  assert.equal(schedules.find(id).on, false);
});

test("a schedule with more rights than the session has: not turned on, not run while off", async () => {
  const { schedules, call } = setUp("default");
  const id = schedules.save("pay", { title: "Deploy", when: "0 9 * * *", recipe: "Deploy", mode: "auto" }, undefined, true);
  assert.match((await call("save_schedule", { id, on: true })).text, /cannot give "auto"/);
  assert.match((await call("run_schedule", { id })).text, /cannot give "auto"/);
  schedules.turn(id, true);
  assert.equal((await call("run_schedule", { id })).failed, false);
  assert.match((await call("save_schedule", { title: "Look", when: "0 9 * * *", recipe: "Look" })).text, /stops at the first permission/);
  assert.equal(schedules.find("pay/schedules/look.md").mode, "default");
  const open = schedules.save("pay", { title: "Open", when: "", recipe: "Go" }, undefined, false);
  assert.match((await call("run_schedule", { id: open })).text, /no permission mode of its own/);
  assert.match((await setUp("auto").call("save_schedule", { title: "Mine", when: "0 9 * * *", recipe: "Go" })).text, /mode auto/);
});

test("connectors: secrets, blanks and the open directory stay with the person", async () => {
  const { log, call } = setUp("auto");
  assert.match((await call("add_connector", { plugin: "odd@directory" })).text, /open directory/);
  assert.match((await call("add_connector", { plugin: "none@official" })).text, /has no "none@official"/);
  assert.match((await call("add_connector", { server: "claude mcp add x -e API_KEY=YOUR_API_KEY -- npx -y x-mcp" })).text, /still needs API_KEY/);
  assert.match((await call("update_connector", { key: "x", options: { TOKEN: "abc" } })).text, /is a secret/);
  assert.deepEqual(log, []);
  await call("add_connector", { plugin: "linear@official" });
  await call("add_connector", { server: "https://mcp.linear.app/mcp" });
  await call("update_connector", { key: "x", options: { REGION: "eu" } });
  assert.deepEqual(log.map(l => (l as readonly unknown[])[0]), ["add", "addOwn", "configure"]);
});

test("a chat as text: the latest messages with their steps, each under who wrote it", () => {
  const chat = {
    stamp: "",
    tokens: 0,
    model: "",
    items: [
      { kind: "user", id: "1", text: "Old", images: 0, at: "" },
      { kind: "assistant", id: "2", text: "Old answer", at: "" },
      { kind: "user", id: "3", text: "New", images: 0, at: "" },
      { kind: "tool", id: "4", name: "Bash", summary: "pnpm test" },
      { kind: "assistant", id: "5", text: "Passed", at: "" },
    ],
  } as unknown as Chat;
  assert.equal(chatText(chat, 2), "Person: New\n  · Bash: pnpm test\nAgent: Passed");
  const goesOn = goOnText({ why: "mag", said: "", at: "" }, { gaveWork: false });
  assert.equal(chatText({ ...chat, items: [{ kind: "user", id: "6", text: goesOn, images: 0, at: "" }] }, 1), goesOn);
});

test("a chat as text has the summary of its last compaction, as nobody's words and as far as there is room", () => {
  const compaction = (id: string, compactionSummary: string) => ({ kind: "note", id, text: "Compacted", cut: true, compactionSummary });
  const chat = (said: string, summary: string) => ({
    stamp: "",
    tokens: 0,
    model: "",
    items: [
      { kind: "user", id: "1", text: "Order paper", images: 0, at: "" },
      compaction("2", "The first summary"),
      { kind: "tool", id: "3", name: "Bash", summary: "" },
      compaction("4", summary),
      { kind: "assistant", id: "5", text: said, at: "" },
    ],
  }) as unknown as Chat;
  const head = "  (Compacted)\n  Claude Code's summary of what was before that, nobody's own words:\n";
  assert.equal(chatText(chat("Done", "Paper is wanted."), 2), `Person: Order paper\n  (Compacted)\n  · Bash\n${head}Paper is wanted.\nAgent: Done`);
  const long = chatText(chat("Done", "x".repeat(50_000)), 2);
  assert.ok(long.startsWith("Person: Order paper\n") && long.endsWith("x…\nAgent: Done") && long.length <= 20_001);
  assert.doesNotMatch(chatText(chat("y".repeat(19_800), "Paper is wanted."), 2), /summary of what/);
});

test("the server: only with a key of a session, never for a page in a browser", async () => {
  const { server } = setUp("auto");
  const hooks = await startHookServer({
    context() {
      return "";
    },
    event() {
      return "";
    },
    async permission() {
      return null;
    },
    switching() {
      return false;
    },
    async tools(key, message) {
      return key === "good" ? answerMcp(server, message) : undefined;
    },
  });
  const post = (headers: Record<string, string>, message: object) =>
    fetch(`http://127.0.0.1:${hooks.port}/mcp`, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...message }) }).then(r => r.status);
  try {
    assert.equal(await post({ [KEY_HEADER]: "good" }, { id: 1, method: "ping" }), 200);
    assert.equal(await post({ [KEY_HEADER]: "good" }, { method: "notifications/initialized" }), 202);
    assert.equal(await post({ [KEY_HEADER]: "bad" }, { id: 1, method: "ping" }), 403);
    assert.equal(await post({ [KEY_HEADER]: "good", origin: "http://evil.example" }, { id: 1, method: "ping" }), 403);
    assert.equal((await fetch(`http://127.0.0.1:${hooks.port}/mcp`, { headers: { [KEY_HEADER]: "good" } })).status, 405);
    // A hook's event from a page: it says where it is from, or it reached mag under another name.
    const event = (headers: Record<string, string>, host: string) =>
      new Promise<number>((done, fail) => {
        const req = request({ host: "127.0.0.1", port: hooks.port, path: "/event", method: "POST", headers: { "x-mag-session": "me", ...headers }, setHost: false }, res => done(res.statusCode ?? 0));
        req.on("error", fail);
        req.setHeader("host", host);
        req.end(JSON.stringify({ hook_event_name: "Stop", session_id: "h" }));
      });
    assert.equal(await event({}, `127.0.0.1:${hooks.port}`), 200);
    assert.equal(await event({}, `evil.example:${hooks.port}`), 403);
    assert.equal(await event({ origin: "http://evil.example" }, `127.0.0.1:${hooks.port}`), 403);
  } finally {
    hooks.close();
  }
});

test("a decision goes into the topic it binds, and the answer names what else is in force", async () => {
  const { call, memory, root } = setUp("default");
  memory.journal.said("me", { topic: "pay", by: "owner", text: "Yes, Postgres. And cents everywhere.", answers: "Postgres or SQLite?" });
  const record = (args: object) => call("record_decision", { place: "mag", replaces: [], amends: [], ...args });
  const first = await record({ decision: "Postgres for the ledger", reason: "", quote: "Yes, Postgres" });
  assert.match(first.text, /^Recorded in "Pay" as \^\w{4}: Postgres for the ledger/);
  assert.equal(memory.journal.of("me").messages[0]?.sorted, false);
  const next = await record({ decision: "Amounts in cents", reason: "No rounding", quote: "cents everywhere", topic: "", last: true });
  assert.equal(next.failed, false);
  assert.equal(memory.journal.of("me").messages[0]?.sorted, true);
  assert.match(readFileSync(join(topicsDir(root), "pay", "decisions.md"), "utf8"), /Postgres for the ledger/);
  assert.match(readFileSync(join(topicsDir(root), "decisions.md"), "utf8"), /Amounts in cents/);
  const third = await record({ decision: "SQLite for the ledger", reason: "", quote: "Postgres", replaces: ["nope"] });
  assert.match(third.text, /there is no decision "nope"/);
  assert.match((await record({ decision: "x", reason: "", quote: "y", replaces: "nope" })).text, /has to be an array/);
  assert.match((await record({ decision: "x", reason: "", quote: "Oracle" })).text, /wrote nothing like that/);
  assert.match((await call("record_decision", { decision: "x", reason: "", place: "mag", quote: "Postgres" })).text, /"replaces" is missing/);
  assert.match((await record({ decision: "x", reason: "", quote: "Postgres", amends: ["nope"] })).text, /has to be an array of objects/);
  assert.match((await record({ decision: "x", reason: "", quote: "Postgres", amends: [{ entry: "nope" }] })).text, /has "entry", an id, and "now"/);
  assert.match((await call("no_decision", { messages: ["m000000"] })).text, /There is no message/);
  assert.match((await record({ decision: "Migrations by hand", reason: "Few of them", yours: true })).text, /^Recorded/);
  assert.match((await record({ decision: "x", reason: "" })).text, /wrote nothing like that/);
  assert.match(readFileSync(join(topicsDir(root), "pay", "decisions.md"), "utf8"), /Migrations by hand\.\*\* Few of them\. \(Claude, /);
});

/** A session with messages of the person that wait, and the tools it records with. */
const recording = (...messages: readonly string[]) => {
  const { call, memory } = setUp("default");
  messages.forEach((text, i) => memory.journal.append("me", { k: "said", id: `m00000${i + 1}`, at: new Date(Date.UTC(2030, 0, 1, 10, i)).toISOString(), topic: "pay", by: "owner", text, uuid: `u${i + 1}` }));
  const record = async (decision: string, quote: string, more: object = {}) => (await call("record_decision", { place: "mag", decision, reason: "", quote, replaces: [], amends: [], ...more })).text;
  const waits = () => memory.journal.of("me").messages.filter(m => !m.sorted).map(m => m.id);
  return { call, memory, record, waits };
};
const REFUSED = /A call before this one was refused, so `last` did not sort its message m000001: when everything in it is recorded, give its id to no_decision/;

test("a decision that was refused, for whatever reason, keeps its message waiting until no_decision, though the last one went through", async () => {
  for (const wrong of [{ replaces: ["nope"] }, { topic: "nowhere" }, { amends: [{ entry: "nope" }] }, { replaces: "nope" }, { size: 1 }, { message: "m000001", quote: "Oracle" }]) {
    const { call, record, waits } = recording("Take Postgres. Prices in euros. Keep receipts for a year.");
    await record("Postgres for the ledger", "Take Postgres");
    assert.doesNotMatch(await record("Prices are in euros", "Prices in euros", wrong), /^Recorded/);
    assert.match(await record("Receipts are kept for a year", "Keep receipts", { last: true }), REFUSED);
    // Whether it came in after all only the session can say.
    assert.match(await record("Prices are in euros", "Prices in euros", { last: true }), REFUSED);
    assert.deepEqual(waits(), ["m000001"], JSON.stringify(wrong));
    assert.equal((await call("no_decision", { messages: ["m000001"] })).text, "Noted.");
    assert.deepEqual(waits(), []);
  }
});

test("several decisions in one, refused and then told apart, end with no_decision, as the answer says", async () => {
  const { call, record, waits } = recording("Take Postgres. Prices in euros.");
  assert.match(await record("Postgres for the ledger; prices are in euros", "Take Postgres", { last: true }), /several decisions in one/);
  await record("Postgres for the ledger", "Take Postgres");
  assert.match(await record("Prices are in euros", "Prices in euros", { last: true }), REFUSED);
  await call("no_decision", { messages: ["m000001"] });
  assert.deepEqual(waits(), []);
});

test("a refusal holds up its own message only; one that names no message holds up the turn", async () => {
  const wrong = { replaces: ["nope"] };
  const { call, memory, record, waits } = recording("Take Postgres", "Prices in euros", "Keep receipts", "Open on Sunday");
  await record("Postgres for the ledger", "Take Postgres", wrong);
  assert.doesNotMatch(await record("Prices are in euros", "Prices in euros", { last: true }), /refused/);
  assert.deepEqual(waits(), ["m000001", "m000003", "m000004"]);
  await record("Oracle for the ledger", "Take Oracle");
  assert.match(await record("Receipts are kept", "Keep receipts", { last: true }), /did not sort its message m000003/);
  // no_decision for one message says nothing of another's refusal, but ends the one that named none.
  await call("no_decision", { messages: ["m000003"] });
  assert.match(await record("Postgres for the ledger", "Take Postgres", { last: true }), REFUSED);
  await record("The shop is open on Sunday", "Open on Sunday", { last: true });
  assert.deepEqual(waits(), ["m000001"]);
  // The turn is over, and with it what was refused in it.
  memory.told("me", { hook_event_name: "Stop", session_id: "x" });
  assert.match(await record("Postgres for the ledger", "Take Postgres", { last: true }), /already/);
  assert.deepEqual(waits(), []);
});

test("a refusal that comes after its message was sorted says that nothing will bring it up", async () => {
  const { record, waits } = recording("Take Postgres. Prices in euros.");
  await record("Postgres for the ledger", "Take Postgres", { last: true });
  assert.match(await record("Prices are in euros", "Prices in euros", { replaces: ["nope"] }), /there is no decision "nope"[^\n]*\nIts message m000001 is sorted already, so mag will not bring this up: record it again when it is right\.$/);
  assert.match(await record("Prices are in euros", "Prices in euros", { last: true }), /^Recorded/);
  assert.deepEqual(waits(), []);
});

test("a drawing is shown once nothing is wrong with it, or when it is meant to be so", async () => {
  const { call } = setUp("default");
  assert.ok(FREE.includes("draw"));
  assert.match((await call("draw", { title: "Flow", code: "<svg></svg>" })).text, /Shown in the chat/);
  const wrong = await call("draw", { title: "Flow", code: "<svg>wide</svg>" });
  assert.equal(wrong.failed, true);
  assert.match(wrong.text, /"wide" does not fit/);
  assert.equal((await call("draw", { title: "Flow", code: "<svg>wide</svg>", as_is: true })).failed, false);
  assert.match((await call("draw", { title: "Flow", code: "x".repeat(200_001) })).text, /200000 is the most/);
});
