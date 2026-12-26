import React from "react";

/** View state that outlives the window, per workspace. */
export const useStored = <T>(key: string, start: T): readonly [T, (next: T) => void] => {
  const [value, setValue] = React.useState<T>(() => {
    const raw = localStorage.getItem(key);
    return raw === null ? start : (JSON.parse(raw) as T);
  });
  return [
    value,
    (next) => {
      localStorage.setItem(key, JSON.stringify(next));
      setValue(next);
    },
  ];
};

/**
 * The value as it was when the pointer came over the list, so no row moves from under it; the newest again when the
 * pointer leaves, or when `release` says the person's own action needs it.
 */
export const useHeld = <T>(value: T, over: boolean, release: (held: T) => boolean): T => {
  const held = React.useRef(value);
  if (!over || release(held.current)) held.current = value;
  return held.current;
};
