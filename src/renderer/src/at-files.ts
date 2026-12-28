import React from "react";
import { api } from "../../preload/api.ts";
import type { FilesFound, FolderOf } from "../../shared/types.ts";

// The files for what is typed after "@" in the message box. The main process lists the folder and ranks its files;
// here is only which answer belongs to what is typed now.

type Answer = { readonly place: string; readonly query: string; readonly found: FilesFound };

export type Offered = FilesFound & {
  /** It answers what is typed now; else it is still the answer to what was typed a key before. */
  readonly fresh: boolean;
};

const NONE: FilesFound = { paths: [], more: 0, all: 0 };

/** The files of that folder for the name being typed; null: none is being typed. */
export const useFiles = (from: FolderOf | undefined, query: string | null): Offered => {
  const session = from?.session ?? "";
  const topic = from?.topic;
  const place = session ? `session:${session}` : topic === undefined ? "" : `topic:${topic}`;
  const [answer, setAnswer] = React.useState<Answer | null>(null);
  const known = answer?.place === place && query !== null ? answer : null;
  // What fits a name fits its beginning too: when nothing did, nothing will, and the main process is not asked.
  const isOver = known !== null && query !== null && query.startsWith(known.query) && (known.found.all === 0 || (known.query.trim() !== "" && known.found.paths.length === 0));
  React.useEffect(() => {
    if (query === null) {
      // The next name starts from what the folder has then.
      setAnswer(null);
      return;
    }
    if (place === "" || isOver) return;
    let alive = true;
    api()
      .invoke("file:find", session ? { session } : { topic }, query)
      .then(found => alive && setAnswer({ place, query, found }))
      .catch(() => alive && setAnswer({ place, query, found: NONE }));
    // An answer to what was typed before must not take the place of a later one.
    return () => void (alive = false);
  }, [place, session, topic, query, isOver]);
  if (!known) return { ...NONE, fresh: false };
  if (known.query === query) return { ...known.found, fresh: true };
  return isOver ? { ...NONE, all: known.found.all, fresh: true } : { ...known.found, fresh: false };
};
