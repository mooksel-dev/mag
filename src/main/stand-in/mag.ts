import { mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentToolsDeps } from "../agent-tools.ts";

// mag without its window, over a workspace of its own: its sessions in real terminals with the stand-in, its real hooks
// and its memory. It can be quit, or fall over, and be opened again. To be loaded after useStandIn.

const { agentTools } = await import("../agent-tools.ts");
const { createAsks } = await import("../asks.ts");
const { createGoOn } = await import("../go-on.ts");
const { hookSettings, startHookServer, toolsConfig } = await import("../hook-server.ts");
const { answerMcp } = await import("../mcp.ts");
const { createMemory } = await import("../memory.ts");
const { openedBy } = await import("../one-mag.ts");
const { createSessions, fixSpawnHelper } = await import("../sessions.ts");
const { conversationAt, createTranscripts } = await import("../transcript.ts");
const { createSources } = await import("../sources.ts");
const { ensureWorkspace, sessionsFile } = await import("../workspace.ts");
fixSpawnHelper();

export const GATHER_MS = 50;
const TICK_MS = 50;
/** The note of when mag last had the workspace open. */
export const noteOf = (root: string): string => join(root, ".mag", "journal", ".open");
export type Mag = Awaited<ReturnType<typeof open>>;
/** Those that are open now. */
export const RUNNING = new Set<Mag>();

/**
 * `takenMs`: how long a session has to be silent until it is sure that nothing is on its way there; `goesOnMs`: how long
 * one that mag had go on may be. `isWhole`: its sessions are given their topic and have mag's tools, as in the app.
 */
export const open = async (root: string, alone = true, takenMs?: number, goesOnMs?: number, isWhole = false) => {
  const { lastOpenAtMs, gone } = openedBy(root);
  const said: (readonly [string, string])[] = [];
  const errors: unknown[] = [];
  /** What mag typed into a session by itself, and what a hook told one along with something else. */
  const woke: (readonly [string, string])[] = [];
  const heard: (readonly [string, string])[] = [];
  /** What each session was given of the one it goes on from, at every start of it. */
  const given = new Map<string, readonly string[]>();
  // eslint-disable-next-line no-restricted-syntax -- the list of sessions is asked for before there is a memory
  const made: { memory?: ReturnType<typeof createMemory> } = {};
  const asks = createAsks({
    waitMs: 60_000,
    onChange() {
      return undefined;
    },
    onSession(id, waiting) {
      sessions.asks(id, waiting);
    },
  });
  const hooks = await startHookServer({
    context(id, event, part) {
      if (part !== "source" && part !== "took-over") return isWhole ? memory.context(id, part, () => "", event.session_id, event.source === "compact") : "";
      const text = sources.part(id, part, event);
      given.set(id, [...(given.get(id) ?? []), ...(text ? [text] : [])]);
      return text;
    },
    event(id, event) {
      asks.passed(id, event);
      sessions.hook(id, event, asks.pending(id));
      const text = memory.told(id, event);
      if (text) heard.push([id, text]);
      return text;
    },
    permission(id, event, gone) {
      sessions.hook(id, event, true);
      return asks.ask(id, event, gone);
    },
    switching(id, event) {
      return event.source === "command" && sessions.isSwitching(id);
    },
    async tools(key, message) {
      const me = sessions.ofKey(key);
      const deps = { root, sessions, memory, asks: asks.list } as unknown as AgentToolsDeps;
      return isWhole && me ? answerMcp(agentTools(deps, me), message) : undefined;
    },
  });
  const sessions = createSessions({
    root,
    settings: hookSettings(hooks.port),
    tools: toolsConfig(hooks.port),
    alone,
    lastOpenAtMs,
    ...(takenMs !== undefined && { takenMs }),
    ...(goesOnMs !== undefined && { goesOnMs }),
    cwdOf() {
      return root;
    },
    harnessTitle() {
      return "";
    },
    writtenAt: conversationAt,
    goesByAnother(id) {
      return memory.goesBy(id) !== sessions.list().find(s => s.id === id)?.topic;
    },
    onData() {
      return undefined;
    },
    onChange() {
      return undefined;
    },
    onExit(id) {
      asks.drop(id);
      memory.closed(id);
    },
    onDied(id, status, went) {
      memory.died(id, status, went);
    },
    onStopped(id, status, went) {
      memory.stopped(id, "It was interrupted.", status, went);
    },
    onGoesOnNoMore(id, { after }) {
      memory.goesOnNoMore(id, after);
    },
    onRefusedNoMore(id) {
      memory.ends.look(id);
    },
    onOpenAgain(id) {
      memory.ends.look(id);
    },
    onPutAway(id, status, went) {
      memory.stopped(id, "The person closed it before it was done.", status, went);
    },
    onRemove(id, status, went) {
      memory.removed(id, status, went);
    },
    onDeleted(id) {
      memory.deleted(id);
    },
    tookFirst(id) {
      return made.memory?.tookFirst(id) ?? false;
    },
    onSay(session, text, by, from) {
      said.push([session.id, text]);
      return memory.journal.said(session.id, { topic: session.topic, by, text, ...(from && { from }) });
    },
    onPut(id, message, k, after) {
      return memory.journal.put(id, message, k, after);
    },
  });
  const memory = createMemory({
    root,
    sessions,
    readChat: createTranscripts().read,
    standing(s) {
      return s.status;
    },
    tell(id, text) {
      woke.push([id, text]);
      sessions.send(id, text, "mag");
    },
    atLimit: sessions.atLimit,
    askedToDescribe: sessions.askedToDescribe,
    gatherMs: GATHER_MS,
  });
  made.memory = memory;
  const sources = createSources({
    sessions,
    memory,
    cwdOf() {
      return root;
    },
  });
  const goOn = createGoOn({
    sessions,
    memory,
    failed(error) {
      errors.push(error);
    },
    gapMs: 20,
    isAlone() {
      return ![...RUNNING].some(other => other !== mag && other.root === root);
    },
    now() {
      return new Date(Date.now() + clock.aheadMs);
    },
  });
  /** What the clock of what goes on by itself is ahead: a night need not be waited for. */
  const clock = { aheadMs: 0 };
  const ticking = setInterval(() => goOn.tick(), TICK_MS);
  const close = () => {
    clearInterval(ticking);
    goOn.dispose();
    memory.dispose();
    gone();
    sessions.dispose();
    hooks.close();
    RUNNING.delete(mag);
  };
  const mag = {
    root,
    takenMs,
    isWhole,
    sessions,
    memory,
    asks,
    goOn,
    sources,
    given,
    woke,
    heard,
    clock,
    said,
    errors,
    /** As the app does it, once it knows the environment. */
    begin() {
      memory.catchUp(alone);
      goOn.start();
    },
    quit: close,
    /** Its processes end, and nothing is written down of that. */
    crash() {
      const files = [sessionsFile(root), ...sessions.list().map(s => memory.journal.fileOf(s.id))].map(file => [file, readFileSync(file, "utf8")] as const);
      const { mtime } = statSync(noteOf(root));
      close();
      for (const [file, text] of files) writeFileSync(file, text);
      utimesSync(noteOf(root), mtime, mtime);
    },
  };
  RUNNING.add(mag);
  return mag;
};

export const fresh = async (home: string, takenMs?: number, isWhole = false): Promise<Mag> => {
  const root = mkdtempSync(join(home, "shop-"));
  ensureWorkspace(root);
  process.env.STAND_IN = root;
  return open(root, true, takenMs, undefined, isWhole);
};
export const again = async (mag: Mag, how: "quit" | "crash" = "quit"): Promise<Mag> => {
  mag[how]();
  const next = await open(mag.root, true, mag.takenMs, undefined, mag.isWhole);
  next.begin();
  return next;
};
