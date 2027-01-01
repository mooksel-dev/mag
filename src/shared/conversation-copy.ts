import { outcomes, PR_COMMAND } from "./session-index.ts";
import { TALK } from "./turns.ts";
import type { CameBack, ChatItem, ChatTool } from "./transcript.ts";

// What mag keeps of a conversation, for when the harness has deleted its transcript: the items of the chat, made small.
// Everything said is there; of what was done only that it was done, so nothing a tool was given or gave back is in a
// copy, except what the person was asked and answered, and the addresses of the pull requests a step made: what came out
// of the work is what the person comes back for.

const baseName = (path: string): string => path.split("/").filter(Boolean).pop() ?? "";

/** What a copy has of what a step was given and gave back. Of one that made pull requests, only as much as `outcomes` finds them by. */
const keptWords = (tool: ChatTool): Pick<ChatTool, "input" | "result"> => {
  if (TALK.has(tool.name)) return { input: tool.input, result: tool.result };
  const made = outcomes([tool]).flatMap(o => (o.kind === "pr" ? [o.url] : [])).reverse();
  return made.length > 0 ? { input: PR_COMMAND, result: made.join("\n") } : { input: "", result: "" };
};

const keptTool = (tool: ChatTool): ChatTool => {
  const { input, result } = keptWords(tool);
  return {
    kind: "tool",
    id: tool.id,
    name: tool.name,
    summary: TALK.has(tool.name) ? tool.summary : tool.description ?? baseName(tool.path),
    input,
    path: tool.path,
    startedAt: tool.startedAt,
    tookMs: tool.tookMs,
    edit: null,
    result,
    failed: tool.failed,
    done: tool.done,
    ...(tool.agent && { agent: tool.agent }),
  };
};

/** An item as a copy has it, field by field, so that a field the chat gets later is not kept unasked; nothing for one that is not kept. */
const keptItem = (item: ChatItem): readonly ChatItem[] => {
  switch (item.kind) {
    case "user": {
      const { kind, id, text, images, at, midTurn, sent } = item;
      return [{ kind, id, text, images, at, ...(midTurn && { midTurn }), ...(sent && { sent }) }];
    }
    case "assistant": {
      const { kind, id, text, at } = item;
      return [{ kind, id, text, at }];
    }
    case "command": {
      const { kind, id, text, at, prompt } = item;
      return [{ kind, id, text, at, ...(prompt && { prompt }) }];
    }
    case "tool":
      return [keptTool(item)];
    case "note": {
      const { kind, id, text, at, task, call, midTurn, stopped, failed, cut, compactionSummary } = item;
      // One without any of these may be what a command printed.
      if (!task && !stopped && !failed && !cut) return [];
      return [{
        kind,
        id,
        text,
        ...(at !== undefined && { at }),
        ...(task && { task }),
        // It says whose turn it began.
        ...(call && { call }),
        ...(midTurn && { midTurn }),
        ...(stopped && { stopped }),
        ...(failed && { failed }),
        ...(cut && { cut }),
        ...(compactionSummary && { compactionSummary }),
      }];
    }
    case "left": {
      const { kind, id, at, items } = item;
      return [{ kind, id, at, items: keptItems(items) }];
    }
  }
};

export const keptItems = (items: readonly ChatItem[]): readonly ChatItem[] => items.flatMap(keptItem);

/** What a transcript holds beside what it shows. */
type Held = {
  /** Whether it has the line or the call with this id. */
  holds(id: string): boolean;
  /** What came back from a call it does not have. */
  cameBack(call: string): CameBack | undefined;
};

/** An answer is a block of its line: "line:0". */
const lineOf = (id: string): string => id.replace(/:\d+$/, "");

const inside = (items: readonly ChatItem[]): readonly ChatItem[] => items.flatMap(item => (item.kind === "left" ? item.items : [item]));

/**
 * What the reader shows of a transcript, with the items of the copy whose lines the transcript no longer holds, each
 * where it stood: behind the one it followed, or before everything. What the transcript holds goes the way the reader
 * says, so that a message the conversation went back from does not come back. Two things only the copy may know, when
 * the end of the transcript is lost: that the conversation went back from an item, which is for good, and what came
 * back from a step.
 */
export const withLost = (now: readonly ChatItem[], copy: readonly ChatItem[], { holds, cameBack }: Held): readonly ChatItem[] => {
  const left = new Set(inside(copy.filter(item => item.kind === "left")).map(item => item.id));
  const done = new Map(inside(copy).flatMap(item => (item.kind === "tool" && item.done ? [[item.id, item] as const] : [])));
  const finished = (item: ChatItem): ChatItem => {
    if (item.kind === "tool") {
      const known = item.done ? undefined : done.get(item.id);
      if (!known) return item;
      return { ...item, input: item.input || known.input, done: true, failed: known.failed, tookMs: known.tookMs, result: known.result, ...(known.agent && { agent: known.agent }) };
    }
    if (item.kind !== "left") return item;
    const items = item.items.map(finished);
    return items.some((inner, i) => inner !== item.items[i]) ? { ...item, items } : item;
  };
  const shown = new Map(inside(now).map(item => [item.id, finished(item)]));
  const stays = now.filter(item => !left.has(item.id)).map(finished);

  /** The item at the top that each item stands in; most are that themselves. */
  const placeOf = new Map(stays.flatMap(top => (top.kind === "left" ? [top, ...top.items] : [top]).map(item => [item.id, top.id] as const)));
  const isLost = (item: ChatItem): boolean =>
    item.kind === "left" ? item.items.every(isLost) : !placeOf.has(item.id) && (shown.has(item.id) || (!holds(item.id) && !holds(lineOf(item.id))));
  /**
   * A question that stood when the transcript was deleted has its answer in the one that came after. Another step has
   * only that it is done: what came back from it is in no copy.
   */
  const answered = (item: ChatItem): ChatItem => {
    const back = item.kind === "tool" && !item.done ? cameBack(item.id) : undefined;
    return item.kind === "tool" && back ? { ...item, ...back, result: TALK.has(item.name) ? back.result : "" } : item;
  };
  const behind = new Map<string, readonly ChatItem[]>();
  const START = "";
  let last = START;
  const put = (item: ChatItem) => behind.set(last, [...(behind.get(last) ?? []), item]);
  for (const item of copy) {
    if (item.kind !== "left") {
      if (isLost(item)) put(answered(item));
      else if (placeOf.has(item.id)) last = item.id;
      continue;
    }
    const items = item.items.map(inner => shown.get(inner.id) ?? inner);
    if (isLost(item)) {
      put({ ...item, items });
      continue;
    }
    const before = last;
    for (const inner of items) {
      // Without one of its neighbours it still is something the conversation went back from.
      if (isLost(inner)) put(last === before ? { ...item, id: `left:${inner.id}`, items: [inner] } : inner);
      else if (placeOf.has(inner.id)) last = inner.id;
    }
    last = placeOf.get(last) ?? last;
  }
  const isAsItWas = behind.size === 0 && stays.length === now.length && stays.every((item, i) => item === now[i]);
  if (isAsItWas) return now;
  const filled = (items: readonly ChatItem[]): readonly ChatItem[] =>
    items.flatMap(item => [item.kind === "left" ? { ...item, items: filled(item.items) } : item, ...(behind.get(item.id) ?? [])]);
  return [...(behind.get(START) ?? []), ...filled(stays)];
};

/** The copy as it is to be now. */
export const nextCopy = (now: readonly ChatItem[], copy: readonly ChatItem[], held: Held): readonly ChatItem[] => withLost(keptItems(now), copy, held);

type Fields = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const areStrings = (value: Fields, ...names: readonly string[]): boolean => names.every(name => typeof value[name] === "string");

/** Whether it has all that an item of its kind has in a copy. */
const isItem = (value: unknown): value is ChatItem => {
  if (!isObject(value) || !areStrings(value, "id")) return false;
  switch (value.kind) {
    case "user":
      return areStrings(value, "text", "at") && typeof value.images === "number";
    case "assistant":
    case "command":
      return areStrings(value, "text", "at");
    case "note":
      return areStrings(value, "text") && (value.at === undefined || areStrings(value, "at"));
    case "tool":
      return areStrings(value, "name", "summary", "input", "path", "startedAt", "result")
        && typeof value.tookMs === "number" && typeof value.failed === "boolean" && typeof value.done === "boolean" && value.edit === null
        && (value.agent === undefined || (isObject(value.agent) && areStrings(value.agent, "id")));
    case "left":
      return areStrings(value, "at") && Array.isArray(value.items) && value.items.every(isItem);
    default:
      return false;
  }
};

/** The items in the text of a copy; null for a text with anything in it that is none, such as what a later mag may write. */
export const parseCopy = (text: string): readonly ChatItem[] | null => {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) && value.every(isItem) ? value : null;
  } catch {
    return null;
  }
};
