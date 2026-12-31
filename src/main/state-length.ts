import { writtenAt } from "./workspace.ts";

// Whoever makes a state long hears what that costs. Through mag's tool that comes with its answer. Of a call of the
// harness's own tools mag sees only what it was given: Edit and Write name the file they wrote to; a command may write
// to a file it names or only read it, so there the file has to be another one than it was.

type Look = { readonly file: string; readonly at: string };

export const createStateLength = (short: number, noteOf: (file: string, text: string) => string) => {
  /** The state of each session's topic as it was when mag last heard of the session. */
  const looks = new Map<string, Look>();
  /** When each state was written by a call whose session is known: it is nobody else's. */
  const writes = new Map<string, string>();
  /** The states whose length each session heard of. */
  const told = new Map<string, ReadonlySet<string>>();

  const look = (session: string, file: string) => void looks.set(session, { file, at: writtenAt(file) });

  return {
    looked: look,

    /** The session begins anew: what it heard before, it may not have any more. */
    began(session: string, file: string) {
      told.delete(session);
      look(session, file);
    },

    /** Whether the state is another one since mag last heard of the session, by nobody known. */
    isOther(session: string, file: string): boolean {
      const before = looks.get(session);
      look(session, file);
      const at = looks.get(session)?.at;
      return before?.file === file && before.at !== at && writes.get(file) !== at;
    },

    /** The session wrote it: what there is to say of its length, once, until it is short again; else "". */
    wrote(session: string, file: string, text: string): string {
      writes.set(file, writtenAt(file));
      const files = new Set(told.get(session));
      const isTold = files.delete(file);
      const isLong = text.trim().length > short;
      told.set(session, isLong ? files.add(file) : files);
      return isLong && !isTold ? noteOf(file, text) : "";
    },

    moved(fileNow: (file: string) => string) {
      for (const [session, look] of looks) looks.set(session, { ...look, file: fileNow(look.file) });
      for (const [session, files] of told) told.set(session, new Set([...files].map(fileNow)));
      for (const [file, at] of [...writes]) {
        writes.delete(file);
        writes.set(fileNow(file), at);
      }
    },

    forget(session: string) {
      looks.delete(session);
      told.delete(session);
    },
  };
};
