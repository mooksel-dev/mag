import { mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// mag without its window, over a workspace of its own: its sessions in real terminals with the stand-in, its real hooks
// and its memory. It can be quit, or fall over, and be opened again. To be loaded after useStandIn.

const { createAsks } = await import("../asks.ts");
const { createGoOn } = await import("../go-on.ts");
const { hookSettings, startHookServer, toolsConfig } = await import("../hook-server.ts");
const { createMemory } = await import("../memory.ts");
const { openedBy } = await import("../one-mag.ts");
const { createSessions, fixSpawnHelper } = await import("../sessions.ts");
const { conversationAt, createTranscripts } = await import("../transcript.ts");
const { ensureWorkspace, sessionsFile } = await import("../workspace.ts");
fixSpawnHelper();

export const GATHER_MS = 50;
const TICK_MS = 50;
/** The note of when mag last had the workspace open. */
export const noteOf = (root: string): string => join(root, ".mag", "journal", ".open");
export type Mag = Awaited<ReturnType<typeof open>>;
/** Those that are open now. */
export const RUNNING = new Set<Mag>();

/** `takenMs`: how long a session has to be silent until it is sure that nothing is on its way there; `goesOnMs`: how long one that mag had go on may be. */
export const open = async (root: string, alone = true, takenMs?: number, goesOnMs?: number) => {
  const { lastOpenAtMs, gone } = openedBy(root);
  const said: (readonly [string, string])[] = [];
  const errors: unknown[] = [];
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
    context() {
      return "";
    },
    event(id, event) {
      asks.passed(id, event);
      sessions.hook(id, event, asks.pending(id));
      return memory.told(id, event);
    },
    permission(id, event, gone) {
      sessions.hook(id, event, true);
      return asks.ask(id, event, gone);
    },
    switching(id, event) {
      return event.source === "command" && sessions.isSwitching(id);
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
    onData() {
      return undefined;
    },
    onChange() {
      return undefined;
    },
    onDied(id, status) {
      memory.died(id, status);
    },
    onStoppedWaiting(id) {
      memory.stopped(id, "It was interrupted.", "working");
    },
    onGoesOnNoMore(id, { after }) {
      memory.goesOnNoMore(id, after);
    },
    onPutAway(id, status) {
      memory.stopped(id, "The person closed it before it was done.", status);
    },
    onRemove(id, status) {
      memory.removed(id, status);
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
      sessions.send(id, text, "mag");
    },
    atLimit: sessions.atLimit,
    gatherMs: GATHER_MS,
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
    sessions,
    memory,
    asks,
    goOn,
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

export const fresh = async (home: string, takenMs?: number): Promise<Mag> => {
  const root = mkdtempSync(join(home, "shop-"));
  ensureWorkspace(root);
  process.env.STAND_IN = root;
  return open(root, true, takenMs);
};
export const again = async (mag: Mag, how: "quit" | "crash" = "quit"): Promise<Mag> => {
  mag[how]();
  const next = await open(mag.root, true, mag.takenMs);
  next.begin();
  return next;
};
