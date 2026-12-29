import { movedKeys, movedPath } from "../../shared/tree.ts";
import { moveDrafts } from "./drafts.ts";

// What the window keeps by a topic's path, after the topic `from` became `to`: which topics were made lately, the
// model, effort and permission mode a topic's next session starts with, when the person was at its page last, and what
// is written there and not sent. What is folded is the sidebar's own to carry over, as it holds that itself.

const BY_TOPIC = ["mag.fresh", "mag.start-modes", "mag.visits"];

export const carryOver = (root: string, from: string, to: string) => {
  for (const name of BY_TOPIC) {
    const key = `${name}:${root}`;
    const raw = localStorage.getItem(key);
    if (raw !== null) localStorage.setItem(key, JSON.stringify(movedKeys(JSON.parse(raw) as Readonly<Record<string, unknown>>, from, to)));
  }
  // As topic-view.tsx names the box of a topic's page.
  const draft = `topic:${root}\n`;
  moveDrafts(key => (key.startsWith(draft) ? `${draft}${movedPath(key.slice(draft.length), from, to)}` : key));
};
