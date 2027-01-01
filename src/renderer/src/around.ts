import React from "react";
import { seenUntil } from "../../shared/status.ts";
import type { Session } from "../../shared/types.ts";

// What every part of the window may need to know of the rest: which session the person is looking at, and what the
// sessions are called, for an id says nothing to anybody.

type AroundValue = {
  /** The session the person is looking at right now; null while the window is in the background. */
  readonly viewed: string | null;
  /** A session's name; "" for one mag does not have. */
  nameOf(id: string): string;
  readonly sessions: readonly Session[];
};

export const Around = React.createContext<AroundValue>({
  viewed: null,
  nameOf() {
    return "";
  },
  sessions: [],
});

/** The time the person was away from a session: from when they left it until they came back. */
export type Away = { readonly from: string; readonly until: string };

const HERE_ALL_ALONG: Away = { from: "", until: "" };

/**
 * What came between these two is new to the person. It stays so while they are here: what comes under their eyes is not
 * new, and the line does not jump while they read.
 */
export const useAway = (session: Session): Away => {
  const { viewed } = React.useContext(Around);
  const id = session.id;
  const isViewed = viewed === id;
  const kept = React.useRef<{ readonly id: string; readonly viewed: boolean; readonly away: Away }>({ id: "", viewed: false, away: HERE_ALL_ALONG });
  const last = kept.current;
  if (last.id !== id || last.viewed !== isViewed) {
    const from = isViewed ? seenUntil(session) : "";
    const away = from ? { from, until: new Date().toISOString() } : last.id === id ? last.away : HERE_ALL_ALONG;
    kept.current = { id, viewed: isViewed, away };
  }
  return kept.current.away;
};

const visitsKey = (root: string): string => `mag.visits:${root}`;
const visits = (root: string): Readonly<Record<string, string>> => JSON.parse(localStorage.getItem(visitsKey(root)) ?? "{}") as Readonly<Record<string, string>>;

/** When the person was at a topic's page last before this time; "" for never. What was decided since is new to them. */
export const useLastVisit = (root: string, topic: string): string => {
  const [before] = React.useState(() => visits(root)[topic] ?? "");
  React.useEffect(() => {
    const note = () => localStorage.setItem(visitsKey(root), JSON.stringify({ ...visits(root), [topic]: new Date().toISOString() }));
    note();
    return note;
  }, [root, topic]);
  return before;
};

const ID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g;

/** A line with the names of sessions in place of their ids. */
export const withNames = (text: string, nameOf: (id: string) => string): string =>
  text.replace(ID, (id) => {
    const name = nameOf(id);
    return name ? `“${name}”` : "a session";
  });
