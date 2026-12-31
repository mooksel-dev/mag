import { TALK } from "./turns.ts";
import type { ChatItem, ChatTool } from "./transcript.ts";

// What mag keeps of a conversation, for when the harness has deleted its transcript: the items of the chat, made small.
// Everything said is there; of what was done only that it was done, so nothing a tool was given or gave back is in a
// copy, except what the person was asked and answered.

const baseName = (path: string): string => path.split("/").filter(Boolean).pop() ?? "";

const keptTool = (tool: ChatTool): ChatTool => {
  const isAnswered = TALK.has(tool.name);
  return {
    kind: "tool",
    id: tool.id,
    name: tool.name,
    summary: isAnswered ? tool.summary : tool.description ?? baseName(tool.path),
    input: isAnswered ? tool.input : "",
    path: tool.path,
    startedAt: tool.startedAt,
    tookMs: tool.tookMs,
    edit: null,
    result: isAnswered ? tool.result : "",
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
      const { kind, id, text, at, task, midTurn, stopped, failed, cut, compactionSummary } = item;
      // One without any of these may be what a command printed.
      if (!task && !stopped && !failed && !cut) return [];
      return [{
        kind,
        id,
        text,
        ...(at !== undefined && { at }),
        ...(task && { task }),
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
