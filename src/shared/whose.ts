import type { Session, WorkRef } from "./types.ts";

// Whose a session is, and whose a piece of given work. Both begin with the one that started or gave it, which is never
// rewritten; when the person had a new session take it over, it is that one's from then on. Every reader asks here.

const latestFirst = (a: Session, b: Session): number => b.createdAt.localeCompare(a.createdAt);

/**
 * Those that took the session over, the latest first. A deleted one is in no list, so what it took goes back to the one
 * before. One that takes over is newer than what it takes and was started from none: so no two can stand under each other.
 */
const takersOf = (session: Session, sessions: readonly Session[]): readonly Session[] =>
  sessions.filter(s => s.tookOver?.includes(session.id) && s.createdAt > session.createdAt && !s.parent && !s.by).sort(latestFirst);

/** The session this one stands under, by its id. */
export const ownerOf = (session: Session, sessions: readonly Session[]): string | undefined => takersOf(session, sessions)[0]?.id ?? session.parent ?? session.by;

/** Those that had to know what the person does in the session: its agent began it, or it took it over. The one that has to now is the first. */
export const leadsOf = (session: Session, sessions: readonly Session[]): readonly string[] => [...takersOf(session, sessions).map(s => s.id), ...(session.by ? [session.by] : [])];

/** Whether the session belongs to the other one now: it stands under it, or was begun by its agent. */
export const isOf = (session: Session, above: string, sessions: readonly Session[]): boolean => {
  if (session.id === above) return false;
  const [taker] = takersOf(session, sessions);
  return taker ? taker.id === above : session.parent === above || session.by === above;
};

/**
 * Whether it belongs to the other one now, or did before that one's place was taken: what it wrote there was a report,
 * and stays one.
 */
export const isUnder = (session: Session, above: string, sessions: readonly Session[]): boolean =>
  session.id !== above && (session.parent === above || session.by === above || takersOf(session, sessions).some(s => s.id === above));

/** All the sessions in which the person's words count for this one, besides itself, one step up. */
export const aboveOf = (session: Session, sessions: readonly Session[]): readonly string[] => {
  const first = session.parent ?? session.by;
  return [...takersOf(session, sessions).map(s => s.id), ...(first ? [first] : [])];
};

/** The session that took a piece of given work over last; undefined when it is still the one's that gave it. */
export const workTakerOf = (work: WorkRef, sessions: readonly Session[]): string | undefined =>
  sessions.filter(s => s.tookWork?.some(w => w.session === work.session && w.message === work.message)).sort(latestFirst)[0]?.id;
