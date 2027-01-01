import React from "react";

// Whether the panel of a session is shown beside its chat: one answer for all sessions.

const KEY = "mag.session-panel";
/** Narrower than this the chat needs the room. */
const ROOM = "(min-width: 1200px)";

type Shown = {
  readonly isShown: boolean;
  /** As the person left it where there was room for it. */
  readonly isWanted: boolean;
};

/** Once the window has room for it, or has none any more. One they asked for without room stays when there is some. */
export const withRoom = ({ isShown, isWanted }: Shown, hasRoom: boolean): Shown =>
  hasRoom ? { isShown: isShown || isWanted, isWanted: isShown || isWanted } : { isShown: false, isWanted };

/** Once the person showed or hid it. Without room that is for now: how they left it where there was some stays. */
export const turned = ({ isWanted }: Shown, isShown: boolean, hasRoom: boolean): Shown => ({ isShown, isWanted: hasRoom ? isShown : isWanted });

const hasRoom = (): boolean => window.matchMedia(ROOM).matches;

export type PanelShown = {
  readonly isShown: boolean;
  show(on: boolean): void;
};

export const usePanelShown = (): PanelShown => {
  const [shown, setShown] = React.useState(() => withRoom({ isShown: false, isWanted: localStorage.getItem(KEY) !== "off" }, hasRoom()));
  React.useEffect(() => {
    const room = window.matchMedia(ROOM);
    const look = () => setShown(now => withRoom(now, room.matches));
    room.addEventListener("change", look);
    return () => room.removeEventListener("change", look);
  }, []);
  React.useEffect(() => localStorage.setItem(KEY, shown.isWanted ? "on" : "off"), [shown.isWanted]);
  return {
    isShown: shown.isShown,
    show(on) {
      const isRoom = hasRoom();
      setShown(now => turned(now, on, isRoom));
    },
  };
};
