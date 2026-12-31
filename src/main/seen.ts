// What each session has of the files it may write anew, a state or a description of any topic: the text as it got it.
// It writes over a file only while the file still says that. Gone with the process: a session that starts is given
// them again.

type Edit = { readonly old_string?: unknown; readonly new_string?: unknown; readonly replace_all?: unknown };

const withEdit = (text: string, { old_string: old, new_string: next, replace_all: all }: Edit): string => {
  if (typeof old !== "string" || typeof next !== "string" || old === "") return text;
  return all === true ? text.replaceAll(old, () => next) : text.replace(old, () => next);
};

/** A text after a call of the harness's Edit or MultiEdit on it. */
const withEdits = (text: string, input: Record<string, unknown>): string =>
  (Array.isArray(input.edits) ? (input.edits as readonly Edit[]) : [input]).reduce(withEdit, text);

export type Seen = ReturnType<typeof createSeen>;

export const createSeen = () => {
  const bySession = new Map<string, ReadonlyMap<string, string>>();
  const has = (session: string, file: string, text: string): boolean => bySession.get(session)?.get(file) === text;
  const got = (session: string, file: string, text: string) => void bySession.set(session, new Map([...(bySession.get(session) ?? []), [file, text]]));

  return {
    has,
    got,

    /** The session begins anew, or is over: it has nothing yet. */
    forget(session: string) {
      bySession.delete(session);
    },

    /** The session changed the file with a tool of the harness: it has what the file says now when nobody else changed it too. */
    edited(session: string, file: string, input: Record<string, unknown>, textNow: () => string) {
      const had = bySession.get(session)?.get(file);
      const after = had === undefined ? undefined : withEdits(had, input);
      if (after !== undefined && after === textNow()) got(session, file, after);
    },

    /** A topic was moved: its files are the same ones under another name. */
    moved(fileNow: (file: string) => string) {
      for (const [session, files] of bySession) bySession.set(session, new Map([...files].map(([file, text]) => [fileNow(file), text])));
    },
  };
};
