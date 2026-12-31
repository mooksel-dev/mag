import type { Session } from "./types.ts";
import { ownerOf } from "./whose.ts";

// What a session is to the ones around it. These are apart: it may stand under one, be started by the agent of another,
// and have its work from a third.

export type Role = {
  /** "Stands under" */
  readonly is: string;
  /** "" for one that was deleted. */
  readonly session: string;
  /** Its name, or how much it was; "" for a name nobody knows any more. */
  readonly name: string;
  readonly title: string;
  readonly note?: string;
};

const counted = (n: number, one: string, many: string): string => (n === 0 ? "" : `${n} ${n === 1 ? one : many}`);

export const rolesOf = (session: Session, sessions: readonly Session[]): readonly Role[] => {
  const nameOf = (id: string): string => sessions.find(s => s.id === id)?.name ?? "";
  const role = (is: string, id: string | undefined, title: string, note = ""): readonly Role[] => (id ? [{ is, session: sessions.some(s => s.id === id) ? id : "", name: nameOf(id), title, ...(note && { note }) }] : []);
  const { continues, tookOver, tookWork = [] } = session;
  const took = [counted(tookOver?.length ?? 0, "session", "sessions"), counted(tookWork.length, "piece of work", "pieces of work")].filter(Boolean).join(", ");
  const owner = sessions.find(s => s.id === ownerOf(session, sessions));
  return [
    // In another topic it stands by itself.
    ...(owner?.topic === session.topic ? role("Stands under", owner.id, "It is listed under this one while that is open", owner.hidden ? "closed" : "") : []),
    ...role("Started by", session.by, "The agent of this one started it"),
    ...sessions.filter(s => s.id !== session.id && s.waits?.some(w => w.id === session.id)).flatMap(s => role("Works for", s.id, "This one waits for what comes of its work")),
    ...role("Continues", continues, tookWork.some(w => w.report) ? "It started from a report of this one" : "It started from the last words of this one"),
    // From a report it took over the work alone, and from the one whose words it continues.
    ...(tookOver || tookWork.length > 0 ? role("Took over", continues, tookOver ? "It took the place of this one" : "What comes of this one's work is told here").map(r => ({ ...r, name: took || r.name })) : []),
  ];
};
