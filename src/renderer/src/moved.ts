import { movedDraft } from "../../shared/kept-drafts.ts";
import { movedKeys } from "../../shared/tree.ts";
import { moveDrafts } from "./drafts.ts";

// What the window keeps by a topic's path, after the topic `from` became `to`: the model, effort and permission mode
// a topic's next session starts with, when the person was at its page last, and what is written there and not sent.
// What is folded is the sidebar's own to carry over, as it holds that itself.

const BY_TOPIC = ["mag.start-modes", "mag.visits"];

export const carryOver = (root: string, from: string, to: string) => {
  for (const name of BY_TOPIC) {
    const key = `${name}:${root}`;
    const raw = localStorage.getItem(key);
    if (raw !== null) localStorage.setItem(key, JSON.stringify(movedKeys(JSON.parse(raw) as Readonly<Record<string, unknown>>, from, to)));
  }
  moveDrafts(key => movedDraft(key, root, from, to));
};
