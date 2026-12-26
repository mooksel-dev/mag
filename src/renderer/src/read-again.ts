import React from "react";

// What the window reads again and again (a chat, a topic's page) is also read at once when something here changed it.

const listeners = new Set<() => void>();

export const readAgain = () => {
  for (const listener of listeners) listener();
};

export const useReadAgain = (read: React.RefObject<() => void>) =>
  React.useEffect(() => {
    const listener = () => read.current();
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, [read]);
