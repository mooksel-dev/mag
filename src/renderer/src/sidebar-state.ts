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
 * The value as it was when the person came to the list, so no row moves from under them; the newest again when they
 * leave it, or when `release` says their own action needs it.
 */
export const useHeld = <T>(value: T, isAtIt: boolean, release: (held: T) => boolean): T => {
  const held = React.useRef(value);
  if (!isAtIt || release(held.current)) held.current = value;
  return held.current;
};
