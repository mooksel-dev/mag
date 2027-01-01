// What the made-up sessions say and do. A turn is found by words in its message. A step is a tool, its input, its
// result and how long it took; "mag:…" is a call of mag's own tool, and what comes of it is real; "say" is said on the
// way; AskUserQuestion is asked through the hook, as Claude Code asks, and waits for the answer.

export const MODEL = "claude-opus-5-6";
const efforts = ["low", "medium", "high", "xhigh", "max"];
export const MODELS = [
  { value: "default", displayName: "Default", description: "", resolvedModel: MODEL, supportedEffortLevels: efforts },
  { value: "opus", displayName: "Opus", description: "", resolvedModel: MODEL, supportedEffortLevels: efforts },
];

const SESSIONS = "Start one session for stock checks and one for the pickup form.";

export const ASK_PICKUP = `Yes, let people reserve a map without an account. They should pay at pickup. Some want to check the scale before they buy.

${SESSIONS}`;

export const SCRIPT = [
  {
    on: "Yes, let people reserve",
    minutes: 3,
    steps: [
      ["mag:record_decision", {
        decision: "Customers pay at pickup.",
        reason: "Some want to check the scale of the map before they buy.",
        quote: "They should pay at pickup.",
        place: "project",
        replaces: [],
        amends: [],
      }],
      ["mag:record_decision", {
        decision: "Anyone can reserve a map without an account.",
        reason: "",
        quote: "let people reserve a map without an account",
        place: "project",
        replaces: [],
        amends: [],
        last: true,
      }],
      ["Read", { file_path: "src/stock.ts" }, "export const available = …", 900],
      ["Read", { file_path: "docs/pickup.md" }, "# Decisions…", 700],
      ["mag:start_session", {
        name: "Stock check",
        about: "Set a map aside when someone reserves it.",
        message: "Keep reserved maps out of the stock we sell online. Test what happens when two people ask for the last copy.",
        quote: SESSIONS,
        model: "opus",
        effort: "high",
        why: "Two reservations can come in at the same time.",
      }],
      ["mag:start_session", {
        name: "Pickup form",
        about: "Let shoppers reserve a map.",
        message: "Build the pickup form. Show when the shop opens and how long we can hold a map.",
        quote: SESSIONS,
        model: "opus",
        effort: "medium",
        why: "The form can reuse the checkout fields.",
      }],
      ["mag:write_state", {
        state: "**Done** — checked opening hours.\n\n**Next** — try reserving the last copy from two phones.",
      }],
    ],
    say: "Both started.",
  },
  {
    on: "Keep reserved maps",
    minutes: 2,
    steps: [
      ["Read", { file_path: "src/stock.ts" }, "export const available = …", 800],
      ["Grep", { pattern: "available", path: "src" }, "src/stock.ts", 300],
      ["Write", { file_path: "src/reserve.ts", content: "export const reserve = …" }, "ok", 900],
      ["Bash", { command: "pnpm test stock", description: "Test two requests for the last copy" }, null],
    ],
  },
  {
    on: "Build the pickup form",
    minutes: 2,
    steps: [
      ["Read", { file_path: "src/Checkout.tsx" }, "export const Checkout = …", 700],
      ["Read", { file_path: "src/hours.ts" }, "export const hours = …", 500],
      ["Write", { file_path: "src/Pickup.tsx", content: "export const Pickup = …" }, "ok", 1200],
      ["Edit", { file_path: "src/Checkout.tsx", old_string: "<Shipping />", new_string: "<Shipping />\n<Pickup />" }, "ok", 600],
      ["Bash", { command: "pnpm test pickup", description: "Run the pickup tests" }, "12 passed", 9000],
      ["say", `The form asks for a name and email. It says **Pay at pickup** and shows the shop hours. Customers can reserve a map without signing in.

We close on Sundays. If someone reserves a map on Saturday afternoon, a 24-hour hold would expire before we reopen.`],
      ["AskUserQuestion", {
        questions: [{
          question: "How long should we hold a map?",
          header: "Pickup",
          multiSelect: false,
          options: [
            { label: "Through the next business day", description: "A Saturday reservation lasts until Monday evening." },
            { label: "48 hours", description: "A Saturday afternoon reservation lasts until Monday afternoon." },
          ],
        }],
      }],
    ],
  },
];
