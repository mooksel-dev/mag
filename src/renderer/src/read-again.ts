import React from "react";

// What the window reads again and again (a chat, a topic's page) is also read at once when something here changed it.

const LISTENERS = new Set<() => void>();

export const readAgain = () => {
  for (const listener of LISTENERS) listener();
};

export const useReadAgain = (read: React.RefObject<() => void>) =>
  React.useEffect(() => {
    const listener = () => read.current();
    LISTENERS.add(listener);
    return () => void LISTENERS.delete(listener);
  }, [read]);
