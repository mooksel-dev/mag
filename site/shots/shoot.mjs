// Takes the pictures of the site from the real app, in both themes:
//   node site/shots/shoot.mjs /Applications/mag.app/Contents/MacOS/mag
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { openMag, sleep } from "./app.mjs";
import { ASK_TILES } from "./script.mjs";

const app = process.argv[2];
if (!app) throw new Error("Which app? node shoot.mjs /Applications/mag.app/Contents/MacOS/mag");
const out = process.argv[3] ?? join(dirname(fileURLToPath(import.meta.url)), "..", "public", "img");
mkdirSync(out, { recursive: true });

const WIDE = [1280, 832];
const NARROW = [960, 864];

const shootIn = async (theme, port) => {
  // By its real path, as a program that runs there sees it: transcripts are kept by the folder's path.
  const home = mkdtempSync(join(realpathSync(tmpdir()), `mag-shots-${theme}-`));
  const m = await openMag({ app, home, port, width: WIDE[0], height: WIDE[1] });
  const topic = path => m.run(p => document.querySelector(`[data-topic="${p}"]`).click(), path);
  const session = name =>
    m.run(n => [...document.querySelectorAll("[data-session]")].find(row => row.textContent.includes(n)).click(), name);
  /** What a picture of the page lacks of the real window, and what it should not show. */
  const dress = () =>
    m.run(() => {
      const style = document.createElement("style");
      style.textContent = "::-webkit-scrollbar-thumb { background: transparent !important } .shots-light { position: fixed; top: 20px; width: 12px; height: 12px; border-radius: 50%; z-index: 99 }";
      document.head.append(style);
      // The window's own buttons are macOS's: they are not on the page the picture is taken of.
      for (const [left, color] of [[18, "#ff5f57"], [38, "#febc2e"], [58, "#28c840"]]) {
        const light = document.createElement("i");
        light.className = "shots-light";
        light.style.left = `${left}px`;
        light.style.background = color;
        document.body.append(light);
      }
    });
  const settle = async () => {
    await m.run((folder) => {
      document.activeElement?.blur();
      // The workspace of the pictures is in a temporary folder; a person's is in their home folder.
      for (const line of document.querySelectorAll(".gline span")) {
        for (const text of line.childNodes) if (text.nodeType === 3) text.nodeValue = text.nodeValue.replace(folder, "~");
      }
    }, home);
    await sleep(500);
  };
  /** The box around everything these selectors find, with some air. */
  const around = (selectors, air = 0) =>
    m.run((list, pad) => {
      const boxes = list.flatMap(s => [...document.querySelectorAll(s)]).map(e => e.getBoundingClientRect()).filter(b => b.width > 0);
      const x = Math.min(...boxes.map(b => b.left)) - pad;
      const y = Math.min(...boxes.map(b => b.top)) - pad;
      return { x, y, width: Math.max(...boxes.map(b => b.right)) + pad - x, height: Math.max(...boxes.map(b => b.bottom)) + pad - y };
    }, selectors, air);
  const save = async (name, clip) => {
    writeFileSync(join(out, `mag-${name}-${theme}.webp`), await m.picture(clip));
    if (clip) sizes[name] = [Math.round(clip.width), Math.round(clip.height)];
  };
  const sizes = {};
  try {
    await m.invoke("theme:set", theme);
    await dress();

    await topic("trail-app/offline-maps");
    await m.until(() => document.querySelector(".composer, textarea") !== null);
    await sleep(600);
    await session("First version");
    const first = (await m.invoke("session:list")).find(s => s.name === "First version");
    await m.invoke("session:send", first.id, ASK_TILES);
    await m.until(async () => {
      const list = await globalThis.mag.invoke("session:list");
      const is = (name, test) => list.some(s => s.name === name && test(s));
      return is("First version", s => s.status === "your-turn") && is("Download screen", s => s.status === "needs-you") && is("Tile storage", s => s.status === "working");
    });
    // A window nobody sees reads its chat again only now and then.
    await m.until(() => document.querySelectorAll(".receipt").length === 2);
    await topic("trail-app/offline-maps");
    await m.until(() => document.querySelector(".tpage .prow.needs") !== null);
    await sleep(1200);
    await settle();
    await save("claude-code-workspace");

    const tree = await around([".tree .row"], 0);
    const rail = await around([".side"], 0);
    await save("topics-tree", { x: 0, y: tree.y - 5, width: rail.x + rail.width - 7, height: tree.height + 14 });

    await m.run(() => document.querySelector(".parts > .folded:last-child h3 > button").click());
    await m.until(() => document.querySelectorAll(".dec em").length === 2);
    await m.run(() => [...document.querySelectorAll(".dec button")].find(b => b.textContent.includes("never deletes")).click());
    await settle();
    const decisions = await m.run(() => {
      const section = [...document.querySelectorAll(".known section")].find(s => s.textContent.startsWith("Decisions"));
      section.scrollIntoView({ block: "start" });
      const { x, y, width } = section.getBoundingClientRect();
      return { x, y, width, height: section.querySelector(".dec.open").getBoundingClientRect().bottom - y };
    });
    await save("decisions-list", { x: decisions.x - 18, y: decisions.y - 14, width: decisions.width + 36, height: decisions.height + 20 });

    const chat = async (name) => {
      await settle();
      const box = await m.run(() => {
        const message = [...document.querySelectorAll(".msg-user")].at(-1);
        const receipts = [...document.querySelectorAll(".receipt")];
        const talk = document.querySelector(".talk").getBoundingClientRect();
        return { x: talk.left, width: talk.width, top: message.getBoundingClientRect().top, bottom: receipts.at(-1).getBoundingClientRect().bottom };
      });
      await save(name, { x: box.x + 1, width: box.width - 2, y: box.top - 13, height: box.bottom - box.top + 30 });
    };
    /** The sheet beside the sidebar, without its edges: down to `height`, or whole. */
    const sheet = async (width = 4000, height = 4000) => {
      const box = await around([".sheet"], -1);
      return { ...box, width: Math.min(width, box.width), height: Math.min(height, box.height) };
    };
    const question = async (name) => {
      await session("Download screen");
      await m.until(() => document.querySelector(".ask-card") !== null);
      await sleep(600);
      await settle();
      await save(name, await sheet());
    };
    const schedule = async (name, height) => {
      await m.run(() => document.querySelector(".of-schedule").click());
      await m.until(() => document.body.textContent.includes("Seven emails"));
      await settle();
      await save(name, await sheet(830, height));
    };
    await schedule("schedule-runs", 680);
    await m.size(...NARROW);
    await session("First version");
    await m.until(() => document.querySelectorAll(".receipt").length === 2);
    await sleep(600);
    await chat("decision-recorded");
    await m.size(NARROW[0], 640);
    await question("session-question");

    // For a phone's screen: the narrowest window mag has, with the sidebar as wide as it goes.
    await m.size(...NARROW);
    await m.run(() => localStorage.setItem("mag.pane.rail", "384"));
    await m.call("Page.reload");
    await sleep(500);
    await m.until(() => document.querySelector("[role=\"treeitem\"]") !== null);
    await dress();
    // The topic's page: the first picture on a phone.
    await topic("trail-app/offline-maps");
    await m.until(() => document.querySelector(".tpage .prow.needs") !== null);
    await sleep(900);
    await settle();
    await save("topic-page", await sheet());
    await session("First version");
    await m.until(() => document.querySelectorAll(".receipt").length === 2);
    await sleep(600);
    await chat("decision-recorded-narrow");
    await schedule("schedule-runs-narrow", 690);
    await m.size(NARROW[0], 660);
    await question("session-question-narrow");
    return sizes;
  } finally {
    await m.close();
    if (!process.env.MAG_SHOTS_KEEP) rmSync(home, { recursive: true, force: true });
  }
};

const done = await Promise.allSettled([shootIn("dark", 9377), shootIn("light", 9378)]);
for (const { reason } of done) if (reason) console.error(reason);
console.log(done[0].value);
process.exit(done.every(d => d.status === "fulfilled") ? 0 : 1);
