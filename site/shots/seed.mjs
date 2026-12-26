// Makes the workspace the pictures are taken in. Everything in it is made up: the company, its app, its shop, its
// people. Nothing here is anyone's real project.
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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
  rmSync(home, { recursive: true, force: true });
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

  for (const repo of ["trail-app", "map-shop", "website"]) {
    mkdirSync(join(root, repo, "docs"), { recursive: true });
    execFileSync("git", ["init", "-q", join(root, repo)]);
  }

  topic("", "Work", "A trail map app, its shop, and everything around them");
  topic("trail-app", "Trail app", "Trail maps for iOS and Android", {
    cwd: "trail-app",
    brief: "Trail maps for people who hike where there is no signal. iOS and Android, one codebase.",
    decisions: [
      decided(40, "We support iOS 16 and Android 12, and nothing older.", "Older phones are 2% of our hikers.", "k3v9"),
      decided(31, "The map works without an account.", "", "p7d2"),
    ],
  });
  topic("trail-app/offline-maps", "Offline maps", "Download an area and use it with no signal", {
    brief: "People download an area at home and hike it with no signal. The first version ships in 2.4.",
    state: "**Next:** agree on the smallest version worth shipping.\n",
    list: "trail-app/docs/offline-maps.md",
    decisions: [decided(3, "Ask me before anything that changes what a download costs people.", "", "b9x4")],
    files: [["battery-test.md", "# Battery test\n\nA 200 MB area costs 3% on the oldest phone we support.\n", 14 * HOUR]],
  });
  // What the project itself decided about them stands in its repository.
  const offline = [
    decided(9, "An area shows its size before the download starts.", "Some phones have a gigabyte left.", "h2m8"),
    decided(7, "We keep zoom levels 10 to 15 and leave out 16.", "Level 16 triples the size and shows nothing a hiker needs.", "w5c1"),
  ];
  write(join(root, "trail-app", "docs", "offline-maps.md"), `# Decisions\n\n${offline.join("\n")}\n`);
  topic("trail-app/route-import", "Route import", "Open a GPX file as a route");
  topic("trail-app/release-2-4", "Release 2.4", "What ships, when, and what is left", { brief: "Release 2.4." });
  topic("map-shop", "Map shop", "Printed maps, sold online", { cwd: "map-shop" });
  topic("map-shop/checkout", "Checkout", "From the basket to a paid order");
  topic("support", "Support", "Email from hikers and shop customers", {
    brief: "Email from people who use the app and from customers of the shop.",
  });
  topic("talk", "Meetup talk", "Twenty minutes on maps without a network");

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

  session("trail-app/offline-maps", "First version", "trail-app", [
    [
      16 * HOUR,
      "I want offline maps in 2.4. What is the smallest version worth shipping?",
      [read("docs/roadmap.md"), read("src/map/TileCache.ts"), run("pnpm size tiles", "Measure a typical area")],
      `Three things make it useful on a mountain. The rest can wait for 2.5.

1. **Pick an area and download it**, with its size shown before it starts.
2. **It opens with no signal**, at the zoom levels people hike with.
3. **A list of what you have**, where you can delete an area.

A typical area is about 200 MB. I'd leave out background updates and sharing for now: each is as much work as these three together.`,
      4 * MIN,
    ],
  ]);
  session("trail-app/offline-maps", "Battery test", "trail-app", [
    [14 * HOUR, "Measure what a download costs in battery on the oldest phone we support.", [run("pnpm bench battery", "Measure the battery")], "A 200 MB area costs 3% of charge on the oldest phone we support. The numbers are in battery-test.md.", 22 * MIN],
  ]);
  session("trail-app/route-import", "Files from old watches", "trail-app", [
    [35 * MIN, "Two hikers sent GPX files we can't open. Find out why.", [read("src/import/gpx.ts")], "Both files come from watches that write the time without a zone. We read them now, and both are in the tests.", 8 * MIN],
  ], { unread: true });
  session("trail-app/release-2-4", "Store pictures", "trail-app", [
    [20 * HOUR, "Make the store pictures for 2.4 in all five languages.", [run("pnpm shots", "Take the pictures")], "All forty pictures are ready, eight for each language.", 12 * MIN],
  ]);
  session("map-shop/checkout", "Shorter checkout", "map-shop", [
    [3 * HOUR, "Get the checkout down to one page.", [read("src/checkout/Steps.tsx")], "The checkout is one page now. In the test shop an order takes 40 seconds instead of 95.", 31 * MIN],
  ], { unread: true });
  session("talk", "Outline", "", [
    [26 * HOUR, "Help me outline a twenty minute talk about maps without a network.", [], "The outline has five parts and ends with the hike where the battery died.", 2 * MIN],
  ]);

  const MORNINGS = [
    [0, "Nine emails. Four ask for offline maps, two can't open a GPX file, three are about orders. All nine replies are drafted.", true],
    [1, "Six emails. Three ask for offline maps. One order arrived with the wrong map, so I drafted an apology.", false],
    [2, "Four emails, all about delivery times. The replies are drafted.", false],
    [3, "Eleven emails. Five people can't open files from old watches. That's new, and worth a look.", false],
    [4, "Five emails, nothing unusual. The replies are drafted.", false],
    [5, "Seven emails. Two people say thanks for the winter routes.", false],
  ];
  for (const [days, said, unread] of [...MORNINGS].reverse()) {
    const ago = clockAgo(days, 8, 34);
    if (ago < 0) continue;
    const at = new Date(now - clockAgo(days, 8, 30));
    const name = `Morning inbox, ${at.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} 08:30`;
    session("support", name, "", [
      [ago, "Read the support email since the last run. Group it by what people want, say how many wrote about each, and draft the replies. Send nothing.", [run("mail list --since yesterday", "List the new email")], said, 4 * MIN],
    ], { schedule: digest, unread, hidden: days > 0 });
  }

  write(join(root, ".mag", "sessions.json"), JSON.stringify(sessions, null, 2));
  return { root, config, data };
};
