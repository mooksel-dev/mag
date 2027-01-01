import type { Session } from "./types.ts";
import { ownerOf } from "./whose.ts";

// What a session is to the ones around it. These are apart: it may stand under one, be started by the agent of another,
// and have its work from a third. Mostly they are one and the same, and that one has one row.

export type Role = {
  /** "Works for": of all it is to the session in this row, what says most. */
  readonly is: string;
  /** "" for one that was deleted. */
  readonly session: string;
  /** "" for a name nobody knows any more. */
  readonly name: string;
  /** All it is to that one, a line for each. */
  readonly title: string;
  readonly note?: string;
};

const counted = (n: number, one: string, many: string): string => (n === 0 ? "" : `${n} ${n === 1 ? one : many}`);

export const rolesOf = (session: Session, sessions: readonly Session[]): readonly Role[] => {
  const { by, continues, tookOver, tookWork = [] } = session;
  const waiting = sessions.filter(s => s.id !== session.id && s.waits?.some(w => w.id === session.id));
  const owner = sessions.find(s => s.id === ownerOf(session, sessions));
  const took = [counted(tookOver?.length ?? 0, "session", "sessions"), counted(tookWork.length, "piece of work", "pieces of work")].filter(Boolean).join(" and ");
  // What says most stands first: a row is named by the first that is so.
  const roles = [
    ...waiting.map(s => ({ is: "Works for", of: s.id, title: "This one waits for what comes of its work" })),
    ...(by ? [{ is: "Started by", of: by, title: "The agent of this one started it" }] : []),
    // In another topic it stands by itself.
    ...(owner?.topic === session.topic ? [{ is: "Stands under", of: owner.id, title: "It is listed under this one while that is open" }] : []),
    ...(continues && tookOver ? [{ is: "Took over", of: continues, title: `It took the place of this one${took && `, with ${took}`}` }] : []),
    ...(continues ? [{ is: "Continues", of: continues, title: tookWork.some(w => w.report) ? "It started from a report of this one, and hears what else comes of that work" : "It started from the last words of this one" }] : []),
  ];
  return roles
    .filter(role => role === roles.find(r => r.of === role.of))
    .map(({ is, of }) => {
      const known = sessions.find(s => s.id === of);
      return { is, session: known ? of : "", name: known?.name ?? "", title: roles.filter(r => r.of === of).map(r => r.title).join("\n"), ...(known?.hidden && { note: "closed" }) };
    });
};
