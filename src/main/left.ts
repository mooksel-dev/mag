import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ChatItem } from "../shared/transcript.ts";
import { changeFile } from "./safe-write.ts";
import { journalDir } from "./workspace.ts";

// Copies of what the runs of schedules said, for their history: the harness deletes a conversation some weeks after its
// last line. They stand beside the journal, which git ignores: these are the person's own words, for this computer.

const DIR = "left";

/** A copy that cannot be read is as good as none. */
const parse = (text: string): readonly ChatItem[] => {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? (value as readonly ChatItem[]) : [];
  } catch {
    return [];
  }
};

export const createLeft = (root: string) => {
  const dir = join(journalDir(root), DIR);
  const pathOf = (conversation: string): string => join(dir, `${conversation}.json`);
  const known = new Map<string, readonly ChatItem[]>();

  return {
    keep(conversation: string, items: readonly ChatItem[]) {
      changeFile(pathOf(conversation), () => JSON.stringify(items));
      known.set(conversation, items);
    },
    read(conversation: string): readonly ChatItem[] {
      const before = known.get(conversation);
      if (before) return before;
      const file = pathOf(conversation);
      const items = existsSync(file) ? parse(readFileSync(file, "utf8")) : [];
      known.set(conversation, items);
      return items;
    },
    fileOf(conversation: string): string | null {
      return existsSync(pathOf(conversation)) ? pathOf(conversation) : null;
    },
  };
};
