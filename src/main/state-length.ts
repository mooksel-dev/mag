import { read, writtenAt } from "./workspace.ts";

// Whoever makes a state long hears what that costs. Through mag's tool that comes with its answer. Of a call of the
// harness's own tools mag sees only what it was given: Edit and Write name the file they wrote to, a command may write
// anywhere. So after a command it is said when the state became long meanwhile, whoever wrote it: it is true either way.

type Look = { readonly file: string; readonly at: string; readonly isLong: boolean };

export const createStateLength = (short: number, noteOf: (file: string, text: string) => string) => {
  /** The state of each session's topic as it was when mag last heard of the session. */
  const looks = new Map<string, Look>();
  /** The states whose length each session heard of. */
  const told = new Map<string, ReadonlySet<string>>();

  const withoutTold = (session: string, file: string): readonly string[] => [...(told.get(session) ?? [])].filter(f => f !== file);
  const isLongNow = (text: string): boolean => text.trim().length > short;
  const look = (session: string, file: string): Look => {
    const before = looks.get(session);
    const at = writtenAt(file);
    if (before?.file === file && before.at === at) return before;
    const next = { file, at, isLong: isLongNow(read(file)) };
    looks.set(session, next);
    // Once it is short again, whoever makes it long hears of that anew.
    if (!next.isLong) told.set(session, new Set(withoutTold(session, file)));
    return next;
  };

  return {
    look,

    /** The session begins anew: what it heard before, it may not have any more. */
    began(session: string, file: string) {
      told.delete(session);
      look(session, file);
    },

    /** Whether the state became long since mag last heard of the session. */
    grew(session: string, file: string): boolean {
      const before = looks.get(session);
      return look(session, file).isLong && before?.file === file && !before.isLong;
    },

    /** What there is to say of the length of a state to the session that wrote it, once, until it is short again; else "". */
    noteFor(session: string, file: string, text: string): string {
      const isLong = isLongNow(text);
      const isTold = told.get(session)?.has(file) === true;
      told.set(session, new Set([...withoutTold(session, file), ...(isLong ? [file] : [])]));
      return isLong && !isTold ? noteOf(file, text) : "";
    },

    moved(fileNow: (file: string) => string) {
      for (const [session, seen] of looks) looks.set(session, { ...seen, file: fileNow(seen.file) });
      for (const [session, files] of told) told.set(session, new Set([...files].map(fileNow)));
    },

    forget(session: string) {
      looks.delete(session);
      told.delete(session);
    },
  };
};
