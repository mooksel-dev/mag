import { isWake } from "./ends.ts";
import { sameWords } from "./journal.ts";
import { screenAsk } from "./screen-ask.ts";
import { isCompacted, type ChatItem } from "./transcript.ts";

// Going back in a conversation: to before a message of the person's, to say it in other words, or to an answer, to go on
// from there. The harness does it itself, in the menu of its /rewind: a list of what the person said, and then a
// question about the one picked. mag finds the message in the list by its words and goes on only when it reads them
// there. This file says where one can go back to and reads the menu; main/go-back.ts presses the keys.

const isPrompt = (item: ChatItem): item is Extract<ChatItem, { readonly kind: "user" | "command" }> =>
  item.kind === "user" || (item.kind === "command" && !item.text.startsWith("!"));

/**
 * The harness's list reaches back to the last compaction at most, once it was started again. It has nothing of a
 * conversation that is read from mag's copy; that one goes on until the next begins, also over a compaction.
 */
const inReach = (items: readonly ChatItem[]): readonly ChatItem[] => {
  const copy = items.map(i => i.kind === "note" && i.source === "copy").lastIndexOf(true);
  const isNative = copy < 0 || items.slice(copy).some(i => i.kind === "note" && i.cut === true && !isCompacted(i));
  return isNative ? items.slice(items.map(i => i.kind === "note" && i.cut === true).lastIndexOf(true) + 1) : [];
};

/**
 * The items one can go back to, each with the message that is the first to leave the conversation then: a message of the
 * person's leaves it itself, an answer stays, and what was said right after it leaves.
 */
export const placesIn = (items: readonly ChatItem[]): ReadonlyMap<string, string> => {
  const places = new Map<string, string>();
  let answer = "";
  for (const item of inReach(items)) {
    if (item.kind === "left" || (item.kind === "note" && !item.task)) continue;
    if (isPrompt(item)) {
      if (answer) places.set(answer, item.id);
      if (item.kind === "user" && item.images === 0 && !isWake(item.text)) places.set(item.id, item.id);
    }
    answer = item.kind === "assistant" ? item.id : "";
  }
  return places;
};

/** What was said from this message on, the latest first and it last; nothing when one cannot go back to it. */
export const promptsFrom = (items: readonly ChatItem[], id: string): readonly string[] => {
  const reach = inReach(items);
  const from = reach.findIndex(i => i.id === id);
  return from < 0 ? [] : reach.slice(from).filter(isPrompt).map(i => i.text).reverse();
};

const FILE_TOOLS: ReadonlySet<string> = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

/** Whether files were changed from this message on. */
export const changesFiles = (items: readonly ChatItem[], id: string): boolean => {
  const from = items.findIndex(i => i.id === id);
  return from >= 0 && items.slice(from).some(i => i.kind === "tool" && i.done && !i.failed && FILE_TOOLS.has(i.name));
};

/** What the menu shows now: the message its pointer is at, or the question about the one picked; `other`: neither yet, or not any more. */
export type MenuNow =
  | { readonly kind: "list"; readonly said: string; readonly drawn: string }
  | { readonly kind: "ask"; readonly said: string; readonly options: readonly string[]; readonly picked: number; readonly drawn: string }
  | { readonly kind: "other"; readonly drawn: string };

const TITLE = /^\s*Rewind\s*$/;
const RULE = /^\s*[▔─━]{8,}/;
const POINTER = /^\s*❯\s+(\S.*)$/;
/** The message in the question stands behind a line at its side. */
const BESIDE = /^\s*│\s?(.*)$/;

/** The menu on the screen; null when it is not there. */
export const menuIn = (lines: readonly string[]): MenuNow | null => {
  const at = lines.map((l, i) => TITLE.test(l) && RULE.test(lines[i - 1] ?? "")).lastIndexOf(true);
  if (at < 0) return null;
  const menu = lines.slice(at);
  const drawn = menu.join("\n").trimEnd();
  const pointers = menu.flatMap(l => POINTER.exec(l)?.[1] ?? []);
  const beside = menu.flatMap(l => BESIDE.exec(l)?.[1]?.trim() ?? []);
  const said = beside.find(l => l !== "");
  if (said) {
    const ask = screenAsk(menu);
    return ask ? { kind: "ask", said, options: ask.options.map(o => o.label), picked: ask.picked, drawn } : { kind: "other", drawn };
  }
  // Two pointers: it is half drawn.
  return pointers.length === 1 ? { kind: "list", said: pointers[0]?.trim() ?? "", drawn } : { kind: "other", drawn };
};

const CUT = /…$/;

/** Whether the menu's line is of this message: it shows the first line, cut to its width. */
export const isLineOf = (line: string, message: string): boolean => {
  const shown = sameWords(line);
  const whole = sameWords(message);
  return shown === whole || (CUT.test(shown) && shown.length > 1 && whole.startsWith(shown.replace(CUT, "").trimEnd()));
};

/** Whether the question is about this message: its lines stand there one under the other, and this is the first. */
export const isAbout = (line: string, message: string): boolean => {
  const shown = sameWords(line).replace(CUT, "").trimEnd();
  return shown !== "" && sameWords(message).startsWith(shown);
};

/**
 * Follows the pointer up the list: how many of the messages, the latest first, it has passed or reached at this line. A
 * line of a message mag does not know changes nothing.
 */
export const passed = (messages: readonly string[], before: number, line: string): number => {
  const next = messages.findIndex((m, i) => i >= before && isLineOf(line, m));
  return next < 0 ? before : next + 1;
};
