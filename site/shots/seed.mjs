// Makes the workspace the pictures are taken in. Everything in it is made up: the shop, the maps, the customers.
// Nothing here is anyone's real project.
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MODEL } from "./script.mjs";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const now = Date.now();
const iso = ago => new Date(now - ago).toISOString();
const day = ago => iso(ago).slice(0, 10);
/** This time of the day, so many days ago. */
const clockAgo = (days, hours, minutes) => {
  const at = new Date(now - days * DAY);
  at.setHours(hours, minutes, 0, 0);
  return now - at.getTime();
};

export const seed = (home) => {
  const root = join(home, "work");
  const config = join(home, "claude");
  const data = join(home, "data");
  const topics = join(root, ".mag", "topics");
  const write = (file, text, ago = 0) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    if (ago) utimesSync(file, new Date(now - ago), new Date(now - ago));
  };
  const topic = (path, title, summary, more = {}) => {
    const meta = [`title: ${title}`, `summary: ${summary}`, ...(more.cwd ? [`cwd: ${more.cwd}`] : []), ...(more.list ? [`decisions: ${more.list}`] : [])];
    write(join(topics, path, "context.md"), `---\n${meta.join("\n")}\n---\n${more.brief ?? summary}\n`);
    if (more.state) write(join(topics, path, "state.md"), more.state, 2 * HOUR);
    if (more.decisions) write(join(topics, path, "decisions.md"), `# Decisions\n\n${more.decisions.join("\n")}\n`);
    for (const [name, text, ago] of more.files ?? []) write(join(topics, path, name), text, ago);
  };
  const decided = (ago, text, reason, id) => `- ${day(ago * DAY)} **${text}** ${reason} ^${id}`;

  for (const repo of ["map-shop", "catalog"]) {
    mkdirSync(join(root, repo, "docs"), { recursive: true });
    execFileSync("git", ["init", "-q", join(root, repo)], { env: { HOME: home, PATH: "/usr/bin:/bin" } });
  }

  topic("", "Work", "Printed maps for hikers");
  topic("map-shop", "Map shop", "The online store for our printed maps", {
    cwd: "map-shop",
    decisions: [
      decided(40, "We ship only folded maps.", "Rolled maps go by courier.", "k3v9"),
      decided(31, "All prices include tax.", "", "p7d2"),
    ],
  });
  topic("map-shop/pickup", "Pickup", "Reserve a map online and collect it at the shop.", {
    state: "**Next** — agree on the first version.\n",
    list: "map-shop/docs/pickup.md",
    decisions: [decided(3, "Ask before changing how long we hold a reservation.", "", "b9x4")],
    files: [["hours.md", "# Shop hours\n\nMonday to Saturday from 9 to 6. Closed Sundays.\n", 14 * HOUR]],
  });
  const pickup = [
    decided(9, "Show opening hours before someone reserves a map.", "", "h2m8"),
    decided(7, "Hold the last copy for one customer at a time.", "", "w5c1"),
  ];
  write(join(root, "map-shop", "docs", "pickup.md"), `# Decisions\n\n${pickup.join("\n")}\n`);
  topic("map-shop/checkout", "Checkout", "From the basket to a paid order");
  topic("map-shop/delivery", "Delivery", "Shipping rates and delivery times");
  topic("catalog", "Catalog", "The maps on our shelves", { cwd: "catalog" });
  topic("catalog/trails", "Trail maps", "New editions and stock");
  topic("support", "Support", "Email from customers");
  topic("workshops", "Workshops", "Teach hikers to read a map");

  const digest = "support/schedules/morning-inbox.md";
  write(
    join(topics, digest),
    "---\ntitle: Morning inbox\nwhen: 30 8 * * *\nmode: auto\n---\nRead the support email since the last run. Group it by what people want, say how many wrote about each, and draft the replies. Send nothing.\n",
  );
  write(join(data, "schedules.json"), JSON.stringify({ [root]: { [digest]: { allowed: "auto", when: "30 8 * * *", done: iso(0) } } }));
  write(join(data, "settings.json"), JSON.stringify({ root, theme: "dark" }));

  const sessions = [];
  /** A session with the turns it had: [ago, what was written to it, the steps, what it answered]. */
  const session = (path, name, cwd, turns, more = {}) => {
    const id = randomUUID();
    const folder = join(root, cwd);
    const lines = [];
    const line = (at, entry) => lines.push(JSON.stringify({ uuid: randomUUID(), sessionId: id, timestamp: new Date(at).toISOString(), ...entry }));
    const says = (at, content) =>
      line(at, { type: "assistant", message: { id: randomUUID(), role: "assistant", model: MODEL, content, usage: { input_tokens: 61_000 } } });
    for (const [ago, asked, steps, said, took = 3 * MIN] of turns) {
      let at = now - ago - took;
      line(at, { type: "user", message: { role: "user", content: asked }, origin: { kind: "human" }, promptSource: "typed" });
      const each = took / (steps.length + 1);
      for (const [tool, input] of steps) {
        const use = `toolu_${randomUUID()}`;
        says(at + 2000, [{ type: "tool_use", id: use, name: tool, input }]);
        at += each;
        line(at, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: use, content: "ok" }] } });
      }
      says(now - ago, [{ type: "text", text: said }]);
    }
    write(join(config, "projects", folder.replace(/[^a-zA-Z0-9]/g, "-"), `${id}.jsonl`), `${lines.join("\n")}\n`);
    const last = turns.at(-1);
    sessions.push({
      id,
      resumeId: id,
      topic: path,
      name,
      cwd: folder,
      createdAt: iso(turns[0][0] + (turns[0][4] ?? 3 * MIN)),
      lastActiveAt: iso(last[0]),
      looked: iso(0),
      status: "closed",
      lastMessage: last[3].split("\n")[0].replace(/\*\*/g, ""),
      hidden: false,
      info: { model: MODEL, effort: "high", mode: "auto", contextSize: 1_000_000 },
      ...more,
    });
    return id;
  };

  const read = file => ["Read", { file_path: file }];
  const run = (command, description) => ["Bash", { command, description }];

  session("map-shop/pickup", "First version", "map-shop", [
    [
      16 * HOUR,
      "What would we need to offer pickup at the shop?",
      [read("docs/pickup.md"), read("src/stock.ts"), run("pnpm test checkout", "Check the checkout flow")],
      "We need a stock check and a pickup form. I'd let customers reserve a map without an account. Should we take payment online?",
      4 * MIN,
    ],
  ]);
  session("map-shop/pickup", "Shop hours", "map-shop", [
    [14 * HOUR, "Check the hours on the shop page.", [read("src/hours.ts")], "Open Monday to Saturday, 9 to 6. Closed Sundays.", 2 * MIN],
  ]);
  session("catalog/trails", "Spring edition", "catalog", [
    [35 * MIN, "Which maps need new covers?", [read("covers.md")], "The three new covers are ready for review.", 8 * MIN],
  ], { unread: true });
  session("map-shop/delivery", "Postage rates", "map-shop", [
    [20 * HOUR, "Check the postage for a folded map.", [read("src/rates.ts")], "One folded map still fits in a standard envelope.", 12 * MIN],
  ]);
  session("map-shop/checkout", "Guest checkout", "map-shop", [
    [3 * HOUR, "Get the checkout down to one page.", [read("src/checkout/Steps.tsx")], "The checkout is one page now. An order takes 40 seconds in the test shop.", 31 * MIN],
  ], { unread: true });
  session("workshops", "Reading a map", "", [
    [26 * HOUR, "Help me plan a class on reading a map.", [], "The first exercise is finding the shop on a map.", 2 * MIN],
  ]);

  const MORNINGS = [
    [0, "Nine drafts. Four customers asked about pickup.", true],
    [1, "Six emails. One customer received the wrong map.", false],
    [2, "Four emails, all about delivery times. The replies are drafted.", false],
    [3, "Eleven emails. Five asked about the new trail maps.", false],
    [4, "Five emails. Two people asked about the next workshop.", false],
    [5, "Seven emails. Two people said thanks for the winter routes.", false],
  ];
  const latest = clockAgo(0, 8, 34) < 0 ? 1 : 0;
  for (const [days, said, unread] of [...MORNINGS].reverse()) {
    const ago = clockAgo(days + latest, 8, 34);
    const at = new Date(now - clockAgo(days + latest, 8, 30));
    const name = `Morning inbox, ${at.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} 08:30`;
    session("support", name, "", [
      [ago, "Read the support email since the last run. Group it by what people want, say how many wrote about each, and draft the replies. Send nothing.", [run("mail list --since yesterday", "List the new email")], said, 4 * MIN],
    ], { schedule: digest, unread, hidden: days > 0 });
  }

  write(join(root, ".mag", "sessions.json"), JSON.stringify(sessions, null, 2));
  return { root, config, data };
};
