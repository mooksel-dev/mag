import React from "react";
import { modeIn, withMode, type StartModes } from "../../shared/start-mode.ts";
import type { StartOptions } from "../../shared/types.ts";

const keyOf = (root: string): string => `mag.start-modes:${root}`;

const read = (root: string): StartModes => JSON.parse(localStorage.getItem(keyOf(root)) ?? "{}") as StartModes;

const startOf = (root: string, topic: string): StartOptions => {
  const mode = modeIn(read(root), topic);
  return mode ? { mode } : {};
};

/** What the next session in the topic starts with: the permission mode last picked there, the rest Claude Code's default. */
export const useStartOptions = (root: string, topic: string): readonly [StartOptions, (next: StartOptions) => void] => {
  const [picked, setPicked] = React.useState({ topic, options: startOf(root, topic) });
  const options = picked.topic === topic ? picked.options : startOf(root, topic);
  return [
    options,
    (next) => {
      if (next.mode !== options.mode) localStorage.setItem(keyOf(root), JSON.stringify(withMode(read(root), topic, next.mode)));
      setPicked({ topic, options: next });
    },
  ];
};
