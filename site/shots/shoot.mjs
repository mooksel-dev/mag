// Takes the pictures of the site from the real app, in both themes:
//   pnpm run build && node site/shots/shoot.mjs
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openMag, sleep } from "./app.mjs";
import { ASK_PICKUP } from "./script.mjs";

const app = process.argv[2];
const here = dirname(fileURLToPath(import.meta.url));
const out = process.argv[3] ?? join(here, "..", "public", "img");
mkdirSync(out, { recursive: true });

const WIDE = [1160, 720];
const NARROW = [960, 864];

const shootIn = async (theme) => {
  // By its real path, as a program that runs there sees it: transcripts are kept by the folder's path.
  const home = mkdtempSync(join(realpathSync(tmpdir()), `mag-shots-${theme}-`));
  try {
    const m = await openMag({ app, home, width: WIDE[0], height: WIDE[1] });
    try {
      return await pictures(theme, m, home);
    } finally {
      await m.close();
    }
  } finally {
    if (!process.env.MAG_SHOTS_KEEP) rmSync(home, { recursive: true, force: true });
  }
};

const pictures = async (theme, m, home) => {
  const topic = path => m.run(p => document.querySelector(`[data-topic="${p}"]`).click(), path);
  const session = name =>
    m.run(n => [...document.querySelectorAll("[data-session]")].find(row => row.textContent.includes(n)).click(), name);
  const recorded = () => m.until(() => document.querySelector(".msg-user + .receipts")?.textContent.includes("Pickup form"));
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
    await m.run(() => document.activeElement?.blur());
    await sleep(500);
    await m.run((folder) => {
      const shown = document.body.innerText;
      if (shown.includes(folder) || shown.includes("/Users/") || shown.includes("/private/")) throw new Error("A local path is visible");
      if (shown.includes("Claude Code not found")) throw new Error("The stand-in is missing");
    }, home);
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
    // Round the CSS pixels before capturing so each image is exactly twice its size on the page.
    const box = clip && { ...clip, width: Math.round(clip.width), height: Math.round(clip.height) };
    writeFileSync(join(out, `mag-${name}-${theme}.webp`), await m.picture(box));
    sizes[name] = box ? [box.width, box.height] : WIDE;
  };
  const sizes = {};
  await m.invoke("theme:set", theme);
  await dress();

  await topic("map-shop/pickup");
  await m.until(() => document.querySelector(".composer, textarea") !== null);
  await sleep(600);
  await session("First version");
  const first = (await m.invoke("session:list")).find(s => s.name === "First version");
  await m.invoke("session:send", first.id, ASK_PICKUP);
  await m.until(async () => {
    const list = await globalThis.mag.invoke("session:list");
    const is = (name, test) => list.some(s => s.name === name && test(s));
    return is("First version", s => s.status === "your-turn") && is("Pickup form", s => s.status === "needs-you") && is("Stock check", s => s.status === "working");
  });
  // A window nobody sees reads its chat again only now and then.
  await recorded();
  await topic("map-shop/pickup");
  await m.until(() => document.querySelector(".tpage .prow.needs") !== null);
  await sleep(1200);
  await settle();
  await save("claude-code-workspace");

  // A question still shows on the coordinator when its sessions are folded.
  const fold = () => m.run(id => document.querySelector(`[data-session="${id}"] .tw`).click(), first.id);
  await fold();
  await m.until(() => document.querySelector(".tree .signal.needs") !== null);
  await settle();
  const tree = await around([".tree .row"], 0);
  const rail = await around([".side"], 0);
  await save("topics-tree", { x: 0, y: tree.y - 5, width: rail.x + rail.width - 7, height: tree.height + 14 });

  await fold();
  await m.run(() => document.querySelector(".parts > .folded:last-child h3 > button").click());
  await m.until(() => document.querySelectorAll(".dec em").length === 2);
  await m.run(() => [...document.querySelectorAll(".dec button")].find(b => b.textContent.includes("pay at pickup")).click());
  await settle();
  const decisions = await m.run(() => {
    const section = [...document.querySelectorAll(".known section")].find(s => s.textContent.startsWith("Decisions"));
    section.scrollIntoView({ block: "start" });
    const { x, y } = section.getBoundingClientRect();
    return { x, y, height: section.querySelector(".dec.open").getBoundingClientRect().bottom - y };
  });
  await save("decisions-list", { x: decisions.x - 18, y: decisions.y - 14, width: 432, height: decisions.height + 20 });

  const chat = async (name) => {
    await settle();
    const box = await m.run(() => {
      const message = [...document.querySelectorAll(".msg-user")].at(-1);
      const receipts = message.nextElementSibling;
      const talk = document.querySelector(".talk").getBoundingClientRect();
      return { x: talk.left, width: talk.width, top: message.getBoundingClientRect().top, bottom: receipts.getBoundingClientRect().bottom };
    });
    await save(name, { x: box.x + 1, width: box.width - 2, y: box.top - 13, height: box.bottom - box.top + 30 });
  };
  /** The sheet beside the sidebar, without its edges: down to `height`, or whole. */
  const sheet = async (width = 4000, height = 4000) => {
    const box = await around([".sheet"], -1);
    return { ...box, width: Math.min(width, box.width), height: Math.min(height, box.height) };
  };
  const question = async (name) => {
    await session("Pickup form");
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
  await recorded();
  await sleep(600);
  await chat("decision-recorded");
  await m.size(NARROW[0], 640);
  await question("session-question");

  // For a phone, make the sidebar as wide as it goes so the page beside it can be narrower.
  await m.size(...NARROW);
  await m.run(() => localStorage.setItem("mag.pane.rail", "384"));
  await m.call("Page.reload");
  await sleep(500);
  await m.until(() => document.querySelector("[role=\"treeitem\"]") !== null);
  await dress();
  // Leave room for the line about what the sessions know.
  await m.size(1130, 720);
  await topic("map-shop/pickup");
  await m.until(() => document.querySelector(".tpage .prow.needs") !== null);
  await sleep(900);
  await settle();
  await save("topic-page", await sheet());
  await m.size(...NARROW);
  await session("First version");
  await recorded();
  await sleep(600);
  await chat("decision-recorded-narrow");
  await schedule("schedule-runs-narrow", 690);
  await m.size(NARROW[0], 640);
  await question("session-question-narrow");
  // The card uses the same dark window as the page, at the exact size social sites expect.
  if (theme === "dark") {
    const url = pathToFileURL(join(here, "card.html")).href;
    await m.size(1200, 630, 1);
    await m.call("Page.navigate", { url });
    await m.until(() => document.querySelector(".window")?.complete);
    await m.run(async (src) => {
      document.querySelector(".window").src = src;
      await Promise.all([...document.images].map(img => img.decode()));
      await document.fonts.ready;
    }, pathToFileURL(join(out, "mag-claude-code-workspace-dark.webp")).href);
    const { data } = await m.call("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(out, "mag-claude-code-workspace-card.png"), Buffer.from(data, "base64"));
  }
  return sizes;
};

const dark = await shootIn("dark");
const light = await shootIn("light");
if (JSON.stringify(dark) !== JSON.stringify(light)) throw new Error("The pictures have different sizes in the two themes");
console.log(dark);
