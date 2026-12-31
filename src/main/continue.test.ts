import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { StoredSession } from "../shared/types.ts";
import { now, settled, starts, until, useStandIn, wait } from "./stand-in/set-up.ts";

// A new session that goes on from a closed one or from a report, and one that takes the place of a closed coordinator.
// With the stand-in for claude in a real terminal, mag's real hooks and its memory.

const { home: HOME } = useStandIn("mag-continue-");

const { createGoOn } = await import("./go-on.ts");
const { hookSettings, startHookServer, toolsConfig } = await import("./hook-server.ts");
const { createMemory } = await import("./memory.ts");
const { openedBy } = await import("./one-mag.ts");
const { createSessions, fixSpawnHelper } = await import("./sessions.ts");
const { conversationAt, createTranscripts } = await import("./transcript.ts");
const { createTopic, ensureWorkspace, sessionsFile } = await import("./workspace.ts");
fixSpawnHelper();

const GATHER_MS = 50;
type Mag = Awaited<ReturnType<typeof open>>;
const RUNNING = new Set<Mag>();

const open = async (root: string) => {
  const { lastOpenAtMs, gone } = openedBy(root);
  const said: (readonly [string, string])[] = [];
  // eslint-disable-next-line no-restricted-syntax -- the list of sessions is asked for before there is a memory
  const made: { memory?: ReturnType<typeof createMemory> } = {};
  const hooks = await startHookServer({
    context() {
      return "";
    },
    event(id, event) {
      sessions.hook(id, event);
      return memory.told(id, event);
    },
    async permission() {
      return null;
    },
    switching() {
      return false;
    },
    async tools() {
      return undefined;
    },
  });
  const sessions = createSessions({
    root,
    settings: hookSettings(hooks.port),
    tools: toolsConfig(hooks.port),
    alone: true,
    lastOpenAtMs,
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
    onPutAway(id, status) {
      memory.stopped(id, "The person closed it before it was done.", status);
    },
    onRemove(id, status) {
      memory.removed(id, status);
    },
    onDeleted(id) {
      memory.deleted(id);
    },
    tookFirst(id) {
      return made.memory?.tookFirst(id) ?? false;
    },
    onSay(session, text, by, from) {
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
      return s.hidden ? "closed by the person" : s.status;
    },
    tell(id, text) {
      said.push([id, text]);
      sessions.send(id, text, "mag");
    },
    gatherMs: GATHER_MS,
  });
  made.memory = memory;
  const goOn = createGoOn({
    sessions,
    memory,
    failed(error) {
      throw error;
    },
    gapMs: 20,
  });
  const mag = {
    root,
    sessions,
    memory,
    goOn,
    /** What mag typed into a session by itself. */
    said,
    quit() {
      goOn.dispose();
      memory.dispose();
      gone();
      sessions.dispose();
      hooks.close();
      RUNNING.delete(mag);
    },
  };
  RUNNING.add(mag);
  return mag;
};

const fresh = async (): Promise<Mag> => {
  const root = mkdtempSync(join(HOME, "shop-"));
  ensureWorkspace(root);
  createTopic(root, "", "Refunds");
  createTopic(root, "", "Warehouse");
  process.env.STAND_IN = root;
  return open(root);
};
const again = async (mag: Mag): Promise<Mag> => {
  mag.quit();
  const next = await open(mag.root);
  next.memory.catchUp();
  next.goOn.start();
  return next;
};
after(() => {
  for (const mag of RUNNING) mag.quit();
  rmSync(HOME, { recursive: true, force: true });
});

const rowOf = (mag: Mag, id: string): StoredSession | undefined => (JSON.parse(readFileSync(sessionsFile(mag.root), "utf8")) as readonly StoredSession[]).find(r => r.id === id);
/** "asks": the next start shows a question of its own and takes nothing; "broken": it does not start. */
const nextStart = (mag: Mag, mode: "ok" | "asks" | "broken") => writeFileSync(join(mag.root, "mode"), mode);

test("what a session takes over is written with its row, and counts once its first message was taken: sent again, or after a restart", async () => {
  const first = await fresh();
  const source = { continues: "old", tookOver: ["child"], tookWork: [{ session: "child", message: "m1" }] };
  nextStart(first, "broken");
  const { id } = first.sessions.start("refunds", "Go on with the refunds", {}, { source });
  await settled(first, id, "closed");
  const taken = (mag: Mag) => ({ continues: now(mag, id).continues, tookOver: now(mag, id).tookOver, tookWork: now(mag, id).tookWork });
  const pending = { continues: "old", tookOver: undefined, tookWork: undefined };
  assert.deepEqual([rowOf(first, id)?.tookOver, rowOf(first, id)?.tookWork, first.sessions.startedFrom(id)], [source.tookOver, source.tookWork, source]);
  assert.deepEqual(taken(first), pending);

  // Another model for it is no message, and still nothing was taken.
  first.sessions.send(id, "/model opus", "owner");
  await settled(first, id, "closed");
  assert.deepEqual(taken(first), pending);

  nextStart(first, "ok");
  first.goOn.sendAgain(id, first.memory.journal.of(id).messages[0]?.id ?? "");
  await until("it answers", () => now(first, id).lastMessage !== "");
  assert.deepEqual(taken(first), source);

  // Closed between the click and the first message: it goes on by itself, and counts then.
  nextStart(first, "asks");
  const other = first.sessions.start("refunds", "And the other half", {}, { source: { continues: "old", tookOver: ["other"] } });
  await until("it is started", () => starts(first).length >= 4);
  await wait(100);
  assert.equal(now(first, other.id).tookOver, undefined);
  nextStart(first, "ok");
  const second = await again(first);
  await until("it answers", () => now(second, other.id).lastMessage !== "");
  assert.deepEqual([now(second, other.id).tookOver, taken(second)], [["other"], source]);
  second.quit();
});
