import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ThemeChoice } from "../shared/types.ts";

// mag's settings on this computer, in the app's data folder: the workspace that is open, the theme, a claude
// chosen by hand. What is turned on is
// in schedules.json beside them, and how the window looks in the window's own storage.

export type Settings = { readonly root?: string; readonly theme?: ThemeChoice; readonly claude?: string };

const SETTINGS_FILE = "settings.json";
/** What the settings were called while the app was "mag v3". */
const OLD_SETTINGS_FILE = "v3.json";
const OLD_BESIDE = ["schedules.json", "Local Storage"] as const;

/** `onBroken`: the file could not be read; it is kept beside the new one. */
export const readSettings = (dir: string, onBroken: () => void): Settings => {
  const file = join(dir, SETTINGS_FILE);
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Settings;
  } catch {
    copyFileSync(file, `${file}.broken`);
    writeFileSync(file, "{}");
    onBroken();
    return {};
  }
};

export const saveSettings = (dir: string, settings: Settings) => writeFileSync(join(dir, SETTINGS_FILE), JSON.stringify(settings));

/**
 * Takes over the settings from the data folder of the app as it was called before, once: when this one has none yet. The
 * old folder stays as it is. Has to run before Electron opens the window's storage. Returns whether it did.
 */
export const takeOver = (old: string, dir: string): boolean => {
  if (existsSync(join(dir, SETTINGS_FILE)) || !existsSync(join(old, OLD_SETTINGS_FILE))) return false;
  mkdirSync(dir, { recursive: true });
  for (const name of OLD_BESIDE) {
    if (existsSync(join(old, name)) && !existsSync(join(dir, name))) cpSync(join(old, name), join(dir, name), { recursive: true });
  }
  // Last: while it is missing, the next start tries again.
  copyFileSync(join(old, OLD_SETTINGS_FILE), join(dir, SETTINGS_FILE));
  return true;
};
