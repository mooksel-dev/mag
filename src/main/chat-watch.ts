import { existsSync, watch, type FSWatcher } from "node:fs";

// Says when the files a chat is read from were written to, so that the window reads it then and not by the clock. Only
// the chats the window asks for are watched, and one it stopped asking for is let go of. A folder is watched like a
// file: it is told of when something in it is written to.

/** What is written in one go comes as several events: they are told of once. */
const TOGETHER_MS = 25;
/** A file that is not there yet (a session's first message is on its way) is looked for this often. */
const LOOK_MS = 250;
/** A chat nobody read for this long is not watched any more. */
const UNREAD_MS = 20_000;

/** A watch begins a moment after it is asked for: what was written in between is read then. */
const BEGUN_MS = 50;

type Watched = {
  readonly files: readonly string[];
  readonly watchers: readonly FSWatcher[];
  readonly looking?: ReturnType<typeof setInterval>;
};

export const createChatWatch = (tell: (id: string) => void, clock: () => number = Date.now, together = TOGETHER_MS) => {
  const watched = new Map<string, Watched>();
  /** When the window last read each chat, and the word to it that is on its way. */
  const read = new Map<string, number>();
  const telling = new Map<string, ReturnType<typeof setTimeout>>();

  const drop = (id: string) => {
    const known = watched.get(id);
    if (!known) return;
    clearTimeout(telling.get(id));
    telling.delete(id);
    clearInterval(known.looking);
    for (const watcher of known.watchers) watcher.close();
    watched.delete(id);
  };

  const forget = (id: string) => {
    drop(id);
    read.delete(id);
  };

  const changed = (id: string, ms = together) => {
    if (telling.has(id)) return;
    telling.set(id, setTimeout(() => {
      telling.delete(id);
      tell(id);
    }, ms));
  };

  const begin = (id: string, files: readonly string[]) => {
    const there = files.filter(f => existsSync(f));
    // A file put in the place of the watched one is another file, and so is one that came to be.
    const again = () => {
      if (watched.get(id)?.files !== files) return;
      drop(id);
      begin(id, files);
    };
    const watchers = there.flatMap((file) => {
      try {
        return [watch(file, event => (event === "rename" ? again() : changed(id))).on("error", again)];
      } catch {
        // Gone since it was looked for.
        return [];
      }
    });
    const looking = watchers.length < files.length
      ? setInterval(() => {
          if (clock() - (read.get(id) ?? 0) > UNREAD_MS) forget(id);
          else if (files.some(f => existsSync(f) !== there.includes(f))) again();
        }, LOOK_MS)
      : undefined;
    watched.set(id, { files, watchers, looking });
    changed(id, BEGUN_MS);
  };

  return {
    /** The window reads this chat, from these files: from now on it is told when one of them changes or comes to be. */
    read(id: string, files: readonly string[]) {
      const at = clock();
      for (const other of [...watched.keys()]) if (other !== id && at - (read.get(other) ?? 0) > UNREAD_MS) forget(other);
      read.set(id, at);
      if (watched.get(id)?.files.join("\n") === files.join("\n")) return;
      drop(id);
      begin(id, files);
    },
    close() {
      for (const id of [...watched.keys()]) forget(id);
    },
  };
};
