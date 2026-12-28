// What the made-up sessions say and do. A turn is found by words in its message. A step is a tool, its input, its
// result and how long it took; "mag:…" is a call of mag's own tool, and what comes of it is real; "say" is said on the
// way; AskUserQuestion is asked through the hook, as Claude Code asks, and waits for the answer.

export const MODEL = "claude-opus-5-6";
const efforts = ["low", "medium", "high", "xhigh", "max"];
export const MODELS = [
  { value: "default", displayName: "Default", description: "", resolvedModel: MODEL, supportedEffortLevels: efforts },
  { value: "opus", displayName: "Opus", description: "", resolvedModel: MODEL, supportedEffortLevels: efforts },
];

export const ASK_TILES = `Good, do that. One rule: we never delete a downloaded area on our own, even when the phone is full. Someone may be on a ridge with no signal.

Start a session for the tile storage and one for the download screen.`;

const SESSIONS = "Start a session for the tile storage and one for the download screen.";

export const SCRIPT = [
  {
    on: "Good, do that. One rule",
    minutes: 3,
    steps: [
      ["mag:record_decision", {
        decision: "The app never deletes a downloaded area on its own, even when the phone is full.",
        reason: "Someone may be on a ridge with no signal.",
        quote: "we never delete a downloaded area on our own, even when the phone is full",
        place: "project",
        replaces: [],
        amends: [],
      }],
      ["mag:record_decision", {
        decision: "2.4 ships with three things: download an area, open it offline, delete it.",
        reason: "Background updates and sharing an area wait for 2.5.",
        quote: "Good, do that.",
        place: "project",
        replaces: [],
        amends: [],
      }],
      ["Read", { file_path: "src/map/TileCache.ts" }, "export const createTileCache = …", 900],
      ["Read", { file_path: "docs/offline-battery.md" }, "# Battery\n…", 700],
      ["mag:start_session", {
        name: "Tile storage",
        about: "Keeps downloaded areas on the phone, separate from the cache.",
        message: "Build the tile storage for offline areas. Keep it separate from the cache, so that clearing the cache never touches an area.",
        quote: SESSIONS,
      }],
      ["mag:start_session", {
        name: "Download screen",
        about: "Pick an area, see its size, download it.",
        message: "Build the download screen: pick an area on the map, see its size before it starts, watch it load.",
        quote: SESSIONS,
      }],
      ["mag:write_state", {
        state: "**Now:** tile storage and the download screen are being built, each in its own session.\n\n**Done:** the battery test. A 200 MB area costs 3% on the oldest phone we support.\n\n**Next:** the list of saved areas, then a real walk in flight mode.",
      }],
    ],
    say: `Both sessions are running, and your rule is in their brief: when the phone is full, a download stops and says so. Nothing already saved is touched.

The battery test is back too. A 200 MB area costs **3% of battery** on the oldest phone we support, so I wouldn't ask people to plug in first.

Next is the list of saved areas. It needs the storage, so I'll start on it when that session reports back.`,
  },
  {
    on: "Build the tile storage",
    minutes: 2,
    steps: [
      ["Read", { file_path: "src/map/TileCache.ts" }, "export const createTileCache = …", 800],
      ["Grep", { pattern: "clearCache", path: "src" }, "src/settings/Storage.tsx\nsrc/map/TileCache.ts", 300],
      ["Write", { file_path: "src/offline/areaStore.ts", content: "export const createAreaStore = …" }, "ok", 900],
      ["Bash", { command: "pnpm test offline", description: "Run the offline tests" }, null],
    ],
  },
  {
    on: "Build the download screen",
    minutes: 2,
    steps: [
      ["Read", { file_path: "src/map/MapScreen.tsx" }, "export const MapScreen = …", 700],
      ["Read", { file_path: "src/ui/Sheet.tsx" }, "export const Sheet = …", 500],
      ["Write", { file_path: "src/offline/DownloadScreen.tsx", content: "export const DownloadScreen = …" }, "ok", 1200],
      ["Edit", { file_path: "src/map/MapScreen.tsx", old_string: "<MapToolbar />", new_string: "<MapToolbar />\n<DownloadButton area={visibleArea} />" }, "ok", 600],
      ["Bash", { command: "pnpm test offline", description: "Run the offline tests" }, "12 passed", 9000],
      ["say", `The screen works: you move the map, the sheet shows the size of what's in view, and **Download** starts it. It keeps going when you leave the screen.

One thing is your call. A typical area is about 200 MB, and abroad that can cost people real money on mobile data. I'd wait for Wi-Fi and offer "Download now anyway" next to it.`],
      ["AskUserQuestion", {
        questions: [{
          question: "Wait for Wi-Fi by default?",
          header: "Downloads",
          multiSelect: false,
          options: [
            { label: "Wait for Wi-Fi", description: "With \"Download now anyway\" next to it" },
            { label: "Start on any network", description: "And say how much data it takes" },
          ],
        }],
      }],
    ],
  },
];
