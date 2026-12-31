import { existsSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join, sep } from "node:path";
import type { MemoryHub } from "./memory.ts";
import { changeFile } from "./safe-write.ts";
import { isDeletedNow } from "./session-file.ts";
import type { Sessions } from "./sessions.ts";
import { conversationFiles, isConversationId } from "./transcript.ts";
import { journalDir } from "./workspace.ts";

// What goes when a session is deleted: the harness's files of its conversations, mag's copies of them and its journal.
// The mark a deleted session leaves in the list names none of its conversations, so these are written down beside the
// journal before the first file goes, and a deletion that was broken off is finished when mag opens the next time.

const REMOVING_FOLDER = "removing";

const dirOf = (root: string): string => join(journalDir(root), REMOVING_FOLDER);
const fileOf = (root: string, session: string): string => join(dirOf(root), `${session}.json`);

/** The conversations in such a file; null when it cannot be read. Each names files of the harness: nothing but an id may stand there. */
const parse = (text: string): readonly string[] | null => {
  try {
    const { conversations } = JSON.parse(text) as { readonly conversations?: unknown };
    return Array.isArray(conversations) && conversations.every(id => typeof id === "string" && isConversationId(id)) ? conversations : null;
  } catch {
    return null;
  }
};

/** Writes down which conversations of a session are to go with it. */
export const noteRemoval = (root: string, session: string, conversations: readonly string[]) => {
  changeFile(fileOf(root, session), () => JSON.stringify({ conversations: conversations.filter(isConversationId) }), { isPrivate: true });
};

export const forgetRemoval = (root: string, session: string) => {
  // Something else may stand in the place of the folder.
  if (existsSync(fileOf(root, session))) rmSync(fileOf(root, session));
};

type RemovalsDeps = {
  readonly root: string;
  readonly sessions: Pick<Sessions, "remove" | "deleted" | "goesOn">;
  readonly memory: Pick<MemoryHub, "copies" | "ownFiles">;
  /** Puts a file or a folder in the Trash. */
  discard(path: string): Promise<void>;
  /** Something could not be finished; the next opening tries again. */
  failed(error: unknown): void;
};

export type Removals = ReturnType<typeof createRemovals>;

export const createRemovals = ({ root, sessions, memory, discard, failed }: RemovalsDeps) => {
  /** A workspace somebody else made may have a link in the place of a folder of the journal: what it leads to is not mag's. */
  const leadsOut = (path: string): boolean =>
    path.startsWith(`${journalDir(root)}${sep}`) && !realpathSync(path).startsWith(`${realpathSync(journalDir(root))}${sep}`);
  /** Nothing of a session goes unless the list on the disk says that it is deleted. */
  const discardAll = async (session: string, paths: readonly string[]) => {
    for (const path of paths) {
      if (!isDeletedNow(root, session)) throw new Error("A session is not marked as deleted, and nothing of it goes to the Trash");
      try {
        if (leadsOut(path)) throw new Error(`${path} leads out of the workspace, and stays where it is`);
        await discard(path);
      } catch (error) {
        // Another mag took it there first: it is where it should be.
        if (existsSync(path)) throw error;
      }
    }
  };
  const discardConversation = (session: string, conversation: string): Promise<void> =>
    discardAll(session, [conversationFiles(conversation), memory.copies.runFileOf(conversation) ?? []].flat());
  const discardOwn = (session: string): Promise<void> => discardAll(session, memory.ownFiles(session));

  return {
    async remove(session: string) {
      try {
        await sessions.remove(session, conversation => discardConversation(session, conversation));
      } finally {
        if (isDeletedNow(root, session)) await discardOwn(session);
      }
      forgetRemoval(root, session);
    },

    /** Finishes the deletions that were broken off. */
    async finish() {
      for (const session of sessions.deleted()) await discardOwn(session).catch(failed);
      const names = existsSync(dirOf(root)) ? readdirSync(dirOf(root)).filter(name => name.endsWith(".json")) : [];
      for (const session of names.map(name => name.slice(0, -".json".length))) {
        // Written a moment before the mark: without that one the session is not deleted.
        if (!sessions.deleted().includes(session)) continue;
        const file = fileOf(root, session);
        try {
          const conversations = parse(readFileSync(file, "utf8"));
          if (!conversations) throw new Error(`${file} cannot be read: what Claude Code still has of a deleted session stays where it is`);
          for (const conversation of conversations) if (!sessions.goesOn(conversation)) await discardConversation(session, conversation);
          forgetRemoval(root, session);
        } catch (error) {
          failed(error);
        }
      }
    },
  };
};
