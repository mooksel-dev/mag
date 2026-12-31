import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { goOnLine, isGoOn } from "../../shared/process-end.ts";
import type { HookEvent, StoredSession } from "../../shared/types.ts";
import type { GoesOn } from "../../shared/usage-limit.ts";
import type { Mag } from "./mag.ts";
import { now, until } from "./set-up.ts";

// The usage limit in the stand-in, and how mag stands to a session it refused. To be loaded after useStandIn.

const { fresh } = await import("./mag.ts");
const { createTranscripts } = await import("../transcript.ts");
const { sessionsFile } = await import("../workspace.ts");

/** So long a session is silent until mag is sure that nothing is on its way there. */
export const TAKEN_MS = 300;
export const HOUR_S = 3600;
export const inSeconds = (seconds: number): number => Math.floor(Date.now() / 1000) + seconds;

export type Limit = {
  readonly until?: number;
  readonly only?: "quota" | "params";
  readonly on?: string;
  readonly steps?: readonly ("done" | "open")[];
  readonly lateMs?: number;
  readonly silent?: true;
};
const limitFile = (mag: Mag): string => join(mag.root, "limit");
export const refuses = (mag: Mag, limit: Limit) => writeFileSync(limitFile(mag), JSON.stringify(limit));
export const isOver = (mag: Mag) => rmSync(limitFile(mag), { force: true });

export const waitsFor = (mag: Mag, id: string): GoesOn | undefined => now(mag, id).goesOn;
export const why = (mag: Mag, id: string): string => (waitsFor(mag, id) ? "it goes on" : now(mag, id).leftAtLimit ?? "");
export const broke = (mag: Mag, id: string) => until("its turn broke off", () => now(mag, id).status === "your-turn" && now(mag, id).failed === true);

/** A session whose first turn the limit refused, for an hour. */
export const refused = async (mag: Mag, text = "Count the till", limit: Limit = {}): Promise<string> => {
  refuses(mag, { until: inSeconds(HOUR_S), ...limit });
  const { id } = mag.sessions.start("", text, { model: "opus" });
  await broke(mag, id);
  await until("mag knows what becomes of it", () => why(mag, id) !== "");
  return id;
};
export const shop = async (home: string): Promise<Mag> => {
  const mag = await fresh(home, TAKEN_MS);
  mag.begin();
  return mag;
};

export const heard = (mag: Mag, id: string, event: Partial<HookEvent>) => mag.sessions.hook(id, { hook_event_name: "Notification", session_id: mag.sessions.where(id).resumeId, ...event });
export const DAY_MS = 24 * HOUR_S * 1000;
/** The limit is over, and mag's clock says so. */
export const later = (mag: Mag) => {
  isOver(mag);
  mag.clock.aheadMs = DAY_MS;
};
/** So long mag would have needed to do something by itself. */
export const NOTHING_MS = 700;
/** What was said in the session, the message of mag as the person reads it. */
export const words = (mag: Mag, id: string): readonly string[] => {
  const at = mag.sessions.where(id);
  return createTranscripts().read(at.resumeId, at.cwd).items.flatMap(i => (i.kind === "user" ? [isGoOn(i.text) ? `(${goOnLine(i.text)})` : i.text] : []));
};
export const WENT_ON = "(The usage limit broke this off, and mag had it go on once that was over)";
export const answered = (mag: Mag, id: string) => until("it goes on", () => now(mag, id).status === "your-turn" && now(mag, id).lastMessage.startsWith("Answer to: mag: the usage limit"));
export const rows = (mag: Mag): readonly StoredSession[] => JSON.parse(readFileSync(sessionsFile(mag.root), "utf8"));
export const change = (mag: Mag, id: string, patch: Partial<StoredSession>) =>
  writeFileSync(sessionsFile(mag.root), JSON.stringify(rows(mag).map(r => (r.id === id ? { ...r, ...patch } : r))));
export const footer = (mag: Mag, says: string) => writeFileSync(join(mag.root, "footer"), says);
