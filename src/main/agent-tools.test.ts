import { request } from "node:http";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NO_CONNECTORS } from "../shared/connectors.ts";
import { EMPTY_INFO } from "../shared/session-info.ts";
import type { Author } from "../shared/journal.ts";
import type { Chat, Need, PermissionMode, Session, StartOptions } from "../shared/types.ts";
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

type Answer = { readonly result?: { readonly content: readonly { readonly text: string }[]; readonly isError: boolean } };

/** The tools of session "me" in this mode, over a workspace on disk and sessions that only write down what is asked. */
const setUp = (mode: PermissionMode, others: readonly Session[] = []) => {
  const root = mkdtempSync(join(tmpdir(), "mag-tools-"));
  ensureWorkspace(root);
  createTopic(root, "", "Pay");
  const me = session("me", { info: { model: "", effort: "", mode, contextSize: 0 } });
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
    async mode(_id: string, wanted: PermissionMode) {
      return wanted;
    },
    setNeeds(id: string, next: (needs: readonly Need[]) => readonly Need[]) {
      waits.set(id, next(needsOf(id)));
    },
    where(id: string) {
      return { resumeId: id, cwd: root, earlier: [] };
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
      return { stamp: "", items: [], tokens: 0, model: "" };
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
      return { stamp: "", items: [], tokens: 0, model: "" };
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
  const said = (text: string, by: Author = "owner", from = "me") => void memory.journal.said(from, { topic: "pay", by, text });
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
  assert.deepEqual(FREE.filter(name => !looking.includes(name)), ["record_decision", "no_decision", "write_state", "write_context", "ask_which_holds", "needs_person", "start_session", "update_session"]);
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

const PIECE = { name: "Refunds", about: "Looks into refunds", message: "Look into refunds" };

test("a session starts by the word of the person: under this one, under another, or by itself in another topic", async () => {
  const { log, call, said, needs } = setUp("default", [session("en")]);
  said("Open a session for refunds, and one under it for each country");
  const quote = "Open a session for refunds";
  await call("start_session", { ...PIECE, quote });
  await call("start_session", { ...PIECE, name: "Poland", under: "en", quote: "under it for each country" });
  await call("start_session", { ...PIECE, name: "Tidy up", topic: "", mode: "plan", quote });
  assert.deepEqual(log, [
    // Its own mode when none is asked for: the settings of Claude Code may say a wider one.
    ["start", "pay", "Look into refunds", { mode: "default", parent: "me", fork: false }, { name: "Refunds", by: "me" }],
    ["start", "pay", "Look into refunds", { mode: "default", parent: "en", fork: false }, { name: "Poland", by: "me" }],
    ["start", "", "Look into refunds", { mode: "plan" }, { name: "Tidy up", by: "me" }],
  ]);
  assert.deepEqual(needs(), []);
  assert.match((await call("start_session", { ...PIECE, quote, mode: "auto" })).text, /cannot give "auto"/);
  assert.match((await call("start_session", { ...PIECE, quote, under: "en", topic: "" })).text, /is in its topic/);
});

test("without the word of the person a session is only proposed", async () => {
  const { log, call, said, needs } = setUp("auto");
  said("Open a session for refunds");
  said("Shall we open a session for taxes?", "agent");
  said("> Shall I open a session for taxes?\nNo");
  for (const quote of [undefined, "open a session for taxes", "yes"]) {
    const answer = await call("start_session", { ...PIECE, name: "Taxes", ...(quote && { quote }) });
    assert.match(answer.text, /Proposed to the person, not done/);
    assert.equal(answer.failed, false);
  }
  assert.deepEqual(log, []);
  // The same again is the same proposal.
  assert.deepEqual(needs().map(n => [n.kind, n.text, n.about, n.start?.topic]), [["start", "Taxes", "Looks into refunds", "pay"]]);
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

test("what waits for the person is one list, given whole", async () => {
  const { call, needs } = setUp("auto");
  await call("needs_person", { waiting: [{ what: "Which name?", options: ["Teapot", "Kettle"] }, { what: "Pay for the domain" }] });
  const first = needs();
  assert.deepEqual(first.map(n => [n.kind, n.text, n.options]), [["ask", "Which name?", ["Teapot", "Kettle"]], ["ask", "Pay for the domain", []]]);
  await call("needs_person", { waiting: [{ what: "Pay for the domain" }] });
  assert.deepEqual(needs(), [first[1]]);
  assert.match((await call("needs_person", { waiting: [{ what: "x".repeat(400) }] })).text, /300 is the most/);
  await call("needs_person", { waiting: [] });
  assert.deepEqual(needs(), []);
});

test("one the person wrote past is asked again as a new one", async () => {
  const { call, needs, setNeeds } = setUp("auto");
  await call("needs_person", { waiting: [{ what: "Pay for the domain" }] });
  setNeeds(all => all.map(n => ({ ...n, at: "2026-01-01T10:00:00.000Z", past: {} })));
  await call("needs_person", { waiting: [{ what: "Pay for the domain" }] });
  assert.equal(needs()[0]?.past, undefined);
  assert.notEqual(needs()[0]?.at, "2026-01-01T10:00:00.000Z");
});

test("a session takes off what another one waits for, and its own list stays as it is", async () => {
  const domain: Need = { id: "n1", kind: "ask", text: "Pay for the domain", options: [], at: "" };
  const { call, needs, needsOf } = setUp("auto", [session("names", { needs: [domain, { ...domain, id: "n2", text: "Which name?" }] })]);
  await call("needs_person", { waiting: [{ what: "Look at the page" }] });
  assert.match((await call("list_sessions")).text, /"Pay for the domain" \(n1\); "Which name\?" \(n2\)/);
  assert.match((await call("needs_person", { settled: ["n1"] })).text, /Taken off there/);
  assert.deepEqual(needsOf("names").map(n => n.past), [{ settledIn: "Session me" }, undefined]);
  assert.deepEqual(needs().map(n => n.text), ["Look at the page"]);
  assert.match((await call("list_sessions")).text, /waits for the person: "Which name\?" \(n2\)/);
  assert.match((await call("needs_person", { settled: ["n1"] })).text, /No other session waits/);
  assert.match((await call("needs_person", {})).text, /Give `waiting`/);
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

test("a chat as text: the latest messages with their steps", () => {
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
  const next = await record({ decision: "Amounts in cents", reason: "No rounding", quote: "cents everywhere", topic: "" });
  assert.equal(next.failed, false);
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
