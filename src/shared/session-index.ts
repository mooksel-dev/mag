import { isWake } from "./ends.ts";
import { isNothingNeeded } from "./nothing-needed.ts";
import { inWords } from "./pictures.ts";
import { AGENT_WROTE } from "./tail.ts";
import type { ChatItem, ChatTool } from "./transcript.ts";
import type { Chat } from "./types.ts";

// What a session holds, for its index: the files and pull requests that came out of it, and the person's own messages.

type Outcome =
  | { readonly kind: "file"; readonly path: string; readonly name: string }
  | { readonly kind: "pr"; readonly url: string; readonly name: string };

const WRITES: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const PR_URL = /https:\/\/[\w.-]+\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g;

const isTool = (item: ChatItem): item is ChatTool => item.kind === "tool";

/** What a command that makes a pull request has in it. */
export const PR_COMMAND = "gh pr create";

/** What the session made, the latest first, each once. */
export const outcomes = (items: readonly ChatItem[]): readonly Outcome[] => {
  // Also what came out of a part the conversation went back from: that is still there.
  const all = items.flatMap(i => (i.kind === "left" ? i.items : [i]));
  const found = all.filter(isTool).flatMap((tool): readonly Outcome[] => {
    if (!tool.done || tool.failed) return [];
    if (WRITES.has(tool.name) && tool.path) {
      return [{ kind: "file", path: tool.path, name: tool.path.split("/").pop() ?? tool.path }];
    }
    if (tool.name !== "Bash" || !/\bgh\s+pr\s+create\b/.test(tool.input)) return [];
    return [...tool.result.matchAll(PR_URL)].map(m => ({ kind: "pr" as const, url: m[0], name: `${m[1]}#${m[2]}` }));
  });
  const keyOf = (o: Outcome): string => (o.kind === "file" ? o.path : o.url);
  const last = new Map(found.map((o, i) => [keyOf(o), i]));
  return found.filter((o, i) => last.get(keyOf(o)) === i).reverse();
};

/** `mine`: the person typed it. Another session's agent, or a program, writes where they do, and is not them. */
export type Said = { readonly id: string; readonly text: string; readonly mine: boolean; readonly at: string };

export const saidOf = (item: ChatItem): readonly Said[] =>
  // What mag begins a turn with (work ended, it is to go on), and "nothing needed" to it, is nothing anybody said.
  (item.kind === "user" && !isWake(item.text)) || (item.kind === "assistant" && !isNothingNeeded(item.text))
    ? [
        item.kind === "user"
          ? { id: item.id, text: inWords(item.text).replace(AGENT_WROTE, "").trim(), mine: !item.sent && !AGENT_WROTE.test(item.text), at: item.at }
          : { id: item.id, text: item.text.trim(), mine: false, at: item.at },
      ]
    : [];

/** Of a schedule's recipe, or of work another session gave, only the notes tell that the person did not write it. */
const saidIn = (items: readonly ChatItem[], notes: Chat["notes"]): readonly Said[] =>
  items.flatMap(saidOf).map(said => ({ ...said, mine: said.mine && (notes?.[said.id]?.by ?? "owner") === "owner" }));

/** The person's messages, the latest first. */
export const myMessages = (items: readonly ChatItem[], notes?: Chat["notes"]): readonly Said[] =>
  saidIn(items, notes).filter(s => s.mine && s.text.length > 0).reverse();

const SNIPPET_BEFORE = 24;
const SNIPPET = 120;

/** Messages of either side that hold the words, the latest first, cut to the place that matched. */
export const findMessages = (items: readonly ChatItem[], query: string, notes?: Chat["notes"]): readonly Said[] => {
  const word = query.trim().toLowerCase();
  if (!word) return [];
  return saidIn(items, notes)
    .flatMap((said) => {
      const at = said.text.toLowerCase().indexOf(word);
      if (at < 0) return [];
      const from = Math.max(0, at - SNIPPET_BEFORE);
      const text = said.text.slice(from, from + SNIPPET).replace(/\s+/g, " ");
      return [{ ...said, text: from > 0 ? `…${text}` : text }];
    })
    .reverse();
};
