import type { AppUpdater } from "electron-updater";
import type { UpdateState } from "../shared/types.ts";

// Updates of mag itself, from the GitHub Releases of its repository: electron-updater looks there, downloads a newer
// version in the background and checks its signature against the one that runs. It goes in when mag is quit, or at once
// when the person asks for it: never by itself, as the sessions end with mag.

const FIRST_LOOK_MS = 10_000;
const LOOK_EVERY_MS = 4 * 3600_000;

export type NativeUpdater = {
  /** electron-updater, as far as it is used here. */
  readonly feed: Pick<AppUpdater, "autoDownload" | "autoInstallOnAppQuit" | "on" | "checkForUpdates" | "quitAndInstall">;
  /** Electron's own, which hands the downloaded version to macOS. */
  readonly mac: { on(event: "update-downloaded", listener: () => void): unknown };
};

type Updates = {
  state(): UpdateState;
  /** Looks for a newer version, and says how it stands then. */
  look(): Promise<UpdateState>;
  /** Quits mag, puts the new version in its place and starts it. */
  install(): void;
  dispose(): void;
};

/** `native` is null in a build that takes no updates: one from the sources. */
export const createUpdates = (native: NativeUpdater | null, onChange: (state: UpdateState) => void): Updates => {
  let state: UpdateState = { kind: native ? "latest" : "off" };
  const set = (next: UpdateState) => {
    // One that is downloaded stays ready, whatever a later look comes to.
    if (state.kind === "ready" && next.kind !== "ready") return;
    state = next;
    onChange(state);
  };
  if (!native) return {
    state() {
      return state;
    },
    async look() {
      return state;
    },
    install() {
      return undefined;
    },
    dispose() {
      return undefined;
    },
  };

  const { feed, mac } = native;
  feed.autoDownload = true;
  feed.autoInstallOnAppQuit = true;
  feed.on("update-available", ({ version }) => set({ kind: "downloading", version }));
  feed.on("update-not-available", () => set({ kind: "latest" }));
  // Not electron-updater's own "update-downloaded": that comes before macOS has checked and unpacked the version, and
  // mag quit in between would come back as the old one.
  mac.on("update-downloaded", () => {
    if (state.kind === "downloading") set({ kind: "ready", version: state.version });
  });
  feed.on("error", error => set({ kind: "failed", reason: error.message }));

  let looking: Promise<UpdateState> | null = null;
  const look = (): Promise<UpdateState> => {
    if (state.kind === "ready" || state.kind === "downloading") return Promise.resolve(state);
    looking ??= feed
      .checkForUpdates()
      .catch((error: unknown) => set({ kind: "failed", reason: error instanceof Error ? error.message : String(error) }))
      .then(() => state)
      .finally(() => {
        looking = null;
      });
    return looking;
  };
  const first = setTimeout(() => void look(), FIRST_LOOK_MS);
  const again = setInterval(() => void look(), LOOK_EVERY_MS);
  return {
    state() {
      return state;
    },
    look,
    install() {
      if (state.kind === "ready") feed.quitAndInstall();
    },
    dispose() {
      clearTimeout(first);
      clearInterval(again);
    },
  };
};

/** What the person is told when they asked for the look themself. */
export const updateWords = (state: UpdateState, running: string): { readonly message: string; readonly detail: string } => {
  switch (state.kind) {
    case "off":
      return { message: "This build takes no updates", detail: "It was built from the sources. The released app updates itself." };
    case "latest":
      return { message: "mag is up to date", detail: `Version ${running} is the newest one.` };
    case "downloading":
      return { message: `mag ${state.version} is on its way`, detail: "It is being downloaded. The sidebar says when it is ready." };
    case "ready":
      return { message: `mag ${state.version} is ready`, detail: "It goes in when you quit mag, or now if you restart it." };
    case "failed":
      return { message: "mag could not look for updates", detail: state.reason.split("\n")[0]?.slice(0, 300) ?? "" };
  }
};
