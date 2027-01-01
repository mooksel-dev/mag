import { chmodSync, existsSync, lstatSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, utimesSync, type Stats } from "node:fs";
import { basename, dirname, join } from "node:path";
import { nextCopy, parseCopy } from "../shared/conversation-copy.ts";
import type { ChatItem } from "../shared/transcript.ts";
import { changeFile } from "./safe-write.ts";
import { isDeletedNow, isId } from "./session-file.ts";
import type { Shown } from "./transcript.ts";
import { journalDir, leadsOutOfJournal } from "./workspace.ts";

// mag's copies of conversations: the harness deletes a transcript some weeks after its last line. They stand beside the
// journal, which git ignores: these are the person's own words, for this computer and their account only. A session has
// a folder with a file for each of its conversations, so that all of it goes when the session is deleted.

const COPIES_FOLDER = "copies";
/** Where a mag up to 0.4 kept what the runs of schedules said. It is read and never written to: such a mag reads it still. */
const RUNS_FOLDER = "left";

export type Copy = {
  readonly items: readonly ChatItem[];
  /** Changes with the file. */
  readonly stamp: string;
  /** What is wrong with the copy, in words for the person; "" for nothing. */
  readonly trouble: string;
};

const NONE: Copy = { items: [], stamp: "", trouble: "" };

const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const cannotRead = (why: string): string => `mag cannot read its copy of this conversation, and leaves it as it is: ${why}`;

const isThere = (path: string): boolean => statSync(path, { throwIfNoEntry: false }) !== undefined;

const allow = (path: string, mode: number) => {
  if (isThere(path) && (statSync(path).mode & 0o777) !== mode) chmodSync(path, mode);
};

/** Something for each conversation of each session. */
const bySession = <T>() => {
  const all = new Map<string, Map<string, T>>();
  return {
    get(session: string, conversation: string): T | undefined {
      return all.get(session)?.get(conversation);
    },
    set(session: string, conversation: string, value: T) {
      all.set(session, (all.get(session) ?? new Map<string, T>()).set(conversation, value));
    },
    delete(session: string, conversation: string) {
      all.get(session)?.delete(conversation);
    },
    forget(session: string) {
      all.delete(session);
    },
  };
};

/** `failed`: something is wrong with the folder of the copies, which is said once and not for each of them. */
export const createCopies = (root: string, failed: (error: unknown) => void = () => undefined) => {
  const dir = join(journalDir(root), COPIES_FOLDER);
  const folderOf = (session: string): string => join(dir, session);
  const pathOf = (session: string, conversation: string): string => join(folderOf(session), `${conversation}.json`);
  const runPathOf = (conversation: string): string => join(journalDir(root), RUNS_FOLDER, `${conversation}.json`);
  /** The copies as they were read last: each good for as long as the file is as it was. */
  const known = bySession<Copy>();
  /** Why a copy could not be written the last time. */
  const unwritten = bySession<string>();
  let isToldOfLink = false;

  /** Nothing is written, nor its mode changed, where a link leads out of the journal: that is not mag's. */
  const mustStayIn = (file: string) => {
    if (!leadsOutOfJournal(root, file)) return;
    const error = new Error(`${file} leads out of the workspace, and nothing is written there`);
    if (!isToldOfLink) failed(error);
    isToldOfLink = true;
    throw error;
  };

  const inFile = (session: string, conversation: string): Copy => {
    if (!isId(conversation)) return NONE;
    try {
      const file = [pathOf(session, conversation), runPathOf(conversation)].find(isThere);
      if (!file) {
        known.delete(session, conversation);
        return NONE;
      }
      const info = statSync(file);
      // The time of its last change too: a program can set back the time it was written, and not that one.
      const stamp = [basename(dirname(file)), info.size, info.mtimeMs, info.ctimeMs].join(":");
      const before = known.get(session, conversation);
      if (before?.stamp === stamp) return before;
      const items = parseCopy(readFileSync(file, "utf8"));
      const copy: Copy = { items: items ?? [], stamp, trouble: items ? "" : cannotRead(`${file} is not a copy it knows`) };
      known.set(session, conversation, copy);
      return copy;
    } catch (error) {
      known.delete(session, conversation);
      return { ...NONE, trouble: cannotRead(wordsOf(error)) };
    }
  };

  return {
    read(session: string, conversation: string): Copy {
      const copy = inFile(session, conversation);
      return copy.trouble ? copy : { ...copy, trouble: unwritten.get(session, conversation) ?? "" };
    },

    /**
     * Closes to others the copies that came here open to them with a copy of the workspace, also those nothing writes to
     * any more. Whatever else lies there is not mag's, nor is a link and what it leads to.
     */
    closeAll() {
      let problem: unknown;
      /** What cannot be closed does not keep the rest open. */
      const trying = (act: () => void) => {
        try {
          act();
        } catch (error) {
          // Nothing is there yet, or another mag has just taken it away.
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") problem ??= error;
        }
      };
      const close = (path: string, mode: number) =>
        trying(() => {
          if ((lstatSync(path).mode & 0o077) === 0) return;
          chmodSync(path, mode);
          // This gave it a new time of change, which `isUpTo` goes by: the copy is made once more.
          utimesSync(path, new Date(), new Date());
        });
      const isCopy = (name: string): boolean => name.endsWith(".json") && isId(basename(name, ".json"));
      trying(() => {
        if (!lstatSync(dir).isDirectory()) return;
        close(dir, 0o700);
        for (const session of readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory() && isId(entry.name))) {
          const folder = folderOf(session.name);
          close(folder, 0o700);
          trying(() => {
            for (const copy of readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isFile() && isCopy(entry.name))) close(join(folder, copy.name), 0o600);
          });
        }
      });
      if (problem) failed(problem);
    },

    /** Whether it was made from all of the transcript as it is. A copy made so has the time the transcript was written. */
    isUpTo(session: string, conversation: string, transcript: Stats): boolean {
      const copy = statSync(pathOf(session, conversation), { throwIfNoEntry: false });
      // A file's time is set to a microsecond. A program can set that one back, and not the time of the last change.
      return copy !== undefined && Math.abs(copy.mtimeMs - transcript.mtimeMs) < 0.002 && transcript.ctimeMs <= copy.ctimeMs;
    },

    /**
     * Brings the copy up to what its transcript shows now. One that cannot be read is left as it is, and nothing is
     * written; nor is anything of a session that is deleted, also by another mag a moment ago.
     */
    keep(session: string, conversation: string, shown: Shown) {
      unwritten.delete(session, conversation);
      if (!isId(conversation)) return;
      const before = inFile(session, conversation);
      if (before.trouble) return;
      const file = pathOf(session, conversation);
      let isNew = false;
      try {
        mustStayIn(file);
        // They may have come here with a copy of the workspace, which made them for everyone.
        for (const folder of [dir, folderOf(session)]) allow(folder, 0o700);
        allow(file, 0o600);
        changeFile(
          file,
          (text) => {
            const items = text === "" ? before.items : parseCopy(text);
            if (!items) throw new Error("another program has just written something else there");
            isNew = text === "";
            const next = nextCopy(shown.items, items, shown);
            return next.length === 0 || isDeletedNow(root, session) ? null : JSON.stringify(next);
          },
          { isPrivate: true },
        );
        // Also when nothing in it changed. One written without this is read for once more.
        if (shown.whole && isThere(file)) {
          utimesSync(file, new Date(), shown.whole.writtenAt / 1000);
          // Written to since it was read, and maybe given its old time again.
          if (!shown.whole.isStill()) utimesSync(file, new Date(), new Date());
        }
        // Deleted while this was on its way. One that was there before goes to the Trash with its folder.
        if (isNew && isThere(file) && isDeletedNow(root, session)) {
          rmSync(file);
          if (readdirSync(folderOf(session)).length === 0) rmdirSync(folderOf(session));
        }
      } catch (error) {
        unwritten.set(session, conversation, `mag could not write its copy of this conversation: ${wordsOf(error)}`);
      }
    },

    /** The folder with a session's copies; null for none. */
    folderOf(session: string): string | null {
      return existsSync(folderOf(session)) ? folderOf(session) : null;
    },

    /** What a mag up to 0.4 kept of a conversation; null for nothing. */
    runFileOf(conversation: string): string | null {
      return isId(conversation) && existsSync(runPathOf(conversation)) ? runPathOf(conversation) : null;
    },

    /** The session is deleted: nothing of it is held in memory. */
    forget(session: string) {
      known.forget(session);
      unwritten.forget(session);
    },
  };
};
