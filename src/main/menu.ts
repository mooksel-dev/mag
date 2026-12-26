import { Menu } from "electron";

type MenuActions = {
  /** Brings the window back, or forward. */
  readonly open: () => void;
  readonly quit: () => void;
  readonly lookForUpdates: () => void;
};

/** The app's menu: Electron's own, but Quit goes through mag, and a closed window can be opened again. */
export const setMenu = (actions: MenuActions) =>
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        role: "appMenu",
        submenu: [
          { role: "about" },
          { label: "Check for Updates…", click: actions.lookForUpdates },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { label: "Quit mag", accelerator: "Command+Q", click: actions.quit },
        ],
      },
      { role: "fileMenu" },
      { role: "editMenu" },
      { role: "viewMenu" },
      {
        role: "windowMenu",
        submenu: [
          { role: "minimize" },
          { role: "zoom" },
          { type: "separator" },
          { label: "mag", click: actions.open },
          { type: "separator" },
          { role: "front" },
        ],
      },
    ]),
  );
