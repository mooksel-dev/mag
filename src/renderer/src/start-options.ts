import React from "react";
import { picksAbove, picksIn, withPicks, type PicksAbove, type StartPicks } from "../../shared/start-picks.ts";
import type { Picked } from "../../shared/types.ts";

// The key is from when a topic kept only its mode.
const keyOf = (root: string): string => `mag.start-modes:${root}`;

const read = (root: string): StartPicks => JSON.parse(localStorage.getItem(keyOf(root)) ?? "{}") as StartPicks;

/**
 * What the next session in the topic starts with: what was last picked in the topic's box, and under that what the
 * topics above have. A pick is kept at once, for the topic's next sessions and for the topics in it that pick nothing.
 */
export const useStartPicks = (root: string, topic: string): readonly [Picked, PicksAbove, (next: Picked) => void] => {
  const [kept, setKept] = React.useState({ topic, own: picksIn(read(root), topic) });
  const own = kept.topic === topic ? kept.own : picksIn(read(root), topic);
  return [
    own,
    picksAbove(read(root), topic),
    (next) => {
      localStorage.setItem(keyOf(root), JSON.stringify(withPicks(read(root), topic, next)));
      setKept({ topic, own: next });
    },
  ];
};
