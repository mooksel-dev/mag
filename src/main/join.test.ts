import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readJournal } from "../shared/journal.ts";
import { lookAt } from "./chosen.ts";
import { parseContext } from "./frontmatter.ts";
import { joinProblem, joinWorkspace } from "./join.ts";
import { knownPlace } from "./outside.ts";
import { readList } from "./session-file.ts";
import { createTopic, ensureWorkspace, isWorkspace, projectList, resolveCwd, scanTopic, topicPaths, writtenAt } from "./workspace.ts";

type Row = { readonly id: string; readonly topic: string; readonly status: string; readonly schedule?: string; readonly cwd: string; readonly needs?: readonly { readonly start?: { readonly topic: string } }[] };

const put = (file: string, text: string) => {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
};

/**
 * The shop's work as somebody set it up who opened mag once for every repository: `work/shop-web` is a workspace of its
 * own, with a topic in it, sessions, a journal and a schedule that is on. `work` is the workspace that takes it.
 */
const shop = () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "mag-join-")));
  const work = join(home, "work");
  const web = join(work, "shop-web");
  const topics = join(web, ".mag/topics");
  put(join(web, ".git/HEAD"), "");
  put(join(web, "docs/decisions.md"), "- 2026-12-01 **Prices come from the API.** ^k3v9\n");
  put(join(topics, "context.md"), "---\nsummary: The shop's site\ndecisions: docs/decisions.md\n---\nThe site customers buy from.\n");
  put(join(topics, "decisions.md"), "- 2026-12-02 **Ask before a deploy.** ^a1b2\n");
  put(join(topics, "state.md"), "The cart is done.\n");
  put(join(topics, "cart/context.md"), "---\ntitle: Cart\ncwd: src/cart\n---\nWhat is in the basket.\n");
  put(join(topics, "cart/schedules/weekly.md"), "---\ntitle: Weekly\nwhen: every monday 09:00\n---\nLook at the cart.\n");
  put(join(topics, "cart/checkout/context.md"), "Paying.\n");
  put(join(web, "src/cart/cart.ts"), "");
  const row = (id: string, topic: string, more: object = {}) => ({ id, resumeId: id, topic, name: `Session ${id}`, status: "closed", cwd: topic === "" ? web : join(web, "src/cart"), ...more });
  put(join(web, ".mag/sessions.json"), JSON.stringify([
    row("s-own", ""),
    row("s-cart", "cart", { status: "working", needs: [{ start: { topic: "cart/checkout", name: "Pay" } }] }),
    row("s-run", "cart", { schedule: "cart/schedules/weekly.md" }),
    { id: "s-gone", deleted: true },
  ]));
  const said = { k: "said", id: "m1", at: "2026-12-03T10:00:00.000Z", topic: "cart", by: "owner", text: "Free delivery from 50" };
  const recorded = { k: "recorded", id: "c1", at: "2026-12-03T10:01:00.000Z", message: "m1", topic: "cart", file: join(topics, "cart/decisions.md"), entry: "f5d6" };
  put(join(web, ".mag/journal/s-cart.jsonl"), `${JSON.stringify(said)}\n${JSON.stringify(recorded)}\n`);
  put(join(web, ".mag/journal/.began"), "2026-12-01T08:00:00.000Z");
  put(join(web, ".mag/journal/pictures/p1.png"), "a picture");
  put(join(web, ".mag/journal/left/c9.json"), "[]");
  const copy = join(web, ".mag/journal/copies/s-cart/s-cart.json");
  put(copy, "[]");
  chmodSync(copy, 0o600);
  for (const folder of [join(copy, ".."), join(copy, "../..")]) chmodSync(folder, 0o700);
  put(knownPlace(web, join(topics, "decisions.md")), JSON.stringify({ file: join(topics, "decisions.md"), at: "2026-12-02T00:00:00.000Z", text: "as it was" }));
  ensureWorkspace(work);
  put(join(work, ".mag/sessions.json"), JSON.stringify([{ id: "s-here", resumeId: "s-here", topic: "", name: "Here", status: "closed", cwd: work }]));
  put(join(work, ".mag/journal/.began"), "2026-12-20T08:00:00.000Z");
  const stateFile = join(home, "schedules.json");
  put(stateFile, JSON.stringify({ [web]: { "cart/schedules/weekly.md": { on: true } }, [work]: { "schedules/daily.md": { on: true } } }));
  const deps = {
    stateFile,
    discard(path: string) {
      renameSync(path, `${path}.joined`);
    },
  };
  return { home, work, web, deps };
};

test("a workspace that is joined is a topic with all that was in it, and no workspace any more", async () => {
  const { work, web, deps } = shop();
  const lists = [projectList(web, "")?.file, projectList(web, "cart")?.file];
  const joined = await joinWorkspace(work, web, deps);
  assert.deepEqual(joined, { topic: "shop-web", title: "shop-web", from: web, topics: 3, sessions: 3 });
  assert.equal(isWorkspace(web), false);
  assert.ok(existsSync(join(web, ".mag.joined/topics/context.md")), "what was there is put aside, not deleted");

  const tree = scanTopic(work);
  assert.deepEqual(tree.children.map(t => t.path), ["shop-web"]);
  assert.deepEqual(tree.children[0]?.children.map(t => [t.path, t.title]), [["shop-web/cart", "Cart"]]);
  assert.deepEqual(tree.children[0]?.children[0]?.children.map(t => t.path), ["shop-web/cart/checkout"]);
  assert.equal(tree.children[0]?.summary, "The shop's site");
  // Its own topic says where its sessions ran without being asked, and what it is called.
  const own = parseContext(readFileSync(join(work, ".mag/topics/shop-web/context.md"), "utf8"));
  assert.equal(own.meta.cwd, "shop-web");
  assert.equal(own.meta.title, "shop-web");
  assert.equal(own.body, "The site customers buy from.");
  assert.equal(resolveCwd(work, "shop-web"), web);
  // What a context.md named from the workspace folder is the same folder and the same file.
  assert.equal(resolveCwd(work, "shop-web/cart"), join(web, "src/cart"));
  assert.equal(resolveCwd(work, "shop-web/cart/checkout"), join(web, "src/cart"));
  assert.equal(topicPaths(work, "shop-web").decisions, join(web, "docs/decisions.md"));
  // Decisions about the project go where they went.
  assert.deepEqual([projectList(work, "shop-web")?.file, projectList(work, "shop-web/cart")?.file], lists);
  assert.equal(lists[0], join(web, "docs/decisions.md"));
  assert.equal(readFileSync(join(work, ".mag/topics/shop-web/state.md"), "utf8"), "The cart is done.\n");
  assert.equal(existsSync(join(work, ".mag/topics/.joining-shop-web")), false);
});

test("its sessions come under the topics they have now, with what was deleted staying deleted", async () => {
  const { work, web, deps } = shop();
  await joinWorkspace(work, web, deps);
  const list = readList<Row>(work);
  assert.deepEqual(list.rows.map(r => [r.id, r.topic, r.status]), [["s-here", "", "closed"], ["s-own", "shop-web", "closed"], ["s-cart", "shop-web/cart", "closed"], ["s-run", "shop-web/cart", "closed"]]);
  assert.deepEqual([...list.deleted], ["s-gone"]);
  const cart = list.rows.find(r => r.id === "s-cart");
  // They go on in the folders they ran in: the conversation of each is found by that folder.
  assert.equal(cart?.cwd, join(web, "src/cart"));
  assert.equal(cart?.needs?.[0]?.start?.topic, "shop-web/cart/checkout");
  assert.equal(list.rows.find(r => r.id === "s-run")?.schedule, "shop-web/cart/schedules/weekly.md");
  // What was on is on, under the id the schedule has now; what was on here stays.
  assert.deepEqual(JSON.parse(readFileSync(deps.stateFile, "utf8")), { [work]: { "shop-web/cart/schedules/weekly.md": { on: true }, "schedules/daily.md": { on: true } } });
});

test("its journal names the topics and their files as they are called now", async () => {
  const { work, web, deps } = shop();
  await joinWorkspace(work, web, deps);
  const journal = readJournal("s-cart", readFileSync(join(work, ".mag/journal/s-cart.jsonl"), "utf8"));
  assert.deepEqual(journal.messages.map(m => [m.topic, m.text]), [["shop-web/cart", "Free delivery from 50"]]);
  assert.ok(readFileSync(join(work, ".mag/journal/s-cart.jsonl"), "utf8").includes(JSON.stringify(join(work, ".mag/topics/shop-web/cart/decisions.md"))));
  assert.equal(readFileSync(join(work, ".mag/journal/pictures/p1.png"), "utf8"), "a picture");
  assert.ok(existsSync(join(work, ".mag/journal/left/c9.json")));
  // The copies of conversations are still for the person's own account only.
  const modes = ["copies", "copies/s-cart", "copies/s-cart/s-cart.json"].map(name => (statSync(join(work, ".mag/journal", name)).mode & 0o777).toString(8));
  assert.deepEqual(modes, ["700", "700", "600"]);
  // The journal that began first says since when the person's words are kept.
  assert.equal(readFileSync(join(work, ".mag/journal/.began"), "utf8"), "2026-12-01T08:00:00.000Z");
  const known = JSON.parse(readFileSync(knownPlace(work, join(work, ".mag/topics/shop-web/decisions.md")), "utf8")) as { readonly file: string; readonly text: string };
  assert.deepEqual([known.file, known.text], [join(work, ".mag/topics/shop-web/decisions.md"), "as it was"]);
});

test("a topic that was only made for the folder gives its place; one that was worked in keeps it", async () => {
  const blank = shop();
  createTopic(blank.work, "", "shop-web", blank.web);
  assert.equal((await joinWorkspace(blank.work, blank.web, blank.deps)).topic, "shop-web");
  assert.deepEqual(scanTopic(blank.work).children.map(t => t.path), ["shop-web"]);

  const used = shop();
  const topic = createTopic(used.work, "", "shop-web", used.web);
  put(join(used.work, ".mag/topics", topic, "state.md"), "Something was done here.\n");
  assert.equal((await joinWorkspace(used.work, used.web, used.deps)).topic, "shop-web-2");
  assert.deepEqual(scanTopic(used.work).children.map(t => t.path), ["shop-web", "shop-web-2"]);
  assert.equal(readFileSync(join(used.work, ".mag/topics/shop-web/state.md"), "utf8"), "Something was done here.\n");
});

test("a workspace as mag made it: the line that only said how a folder is named names the folder", async () => {
  const { work, deps } = shop();
  const api = join(work, "shop-api");
  ensureWorkspace(api);
  await joinWorkspace(work, api, deps);
  const text = readFileSync(join(work, ".mag/topics/shop-api/context.md"), "utf8");
  assert.deepEqual(parseContext(text).meta, { title: "shop-api", summary: "", cwd: "shop-api" });
  assert.equal(text.includes("my-repo"), false);
});

test("what cannot be joined is refused before anything is written", async () => {
  const { work, web, deps } = shop();
  assert.equal(joinProblem(work, join(work, "notes")), "notes is no workspace");
  assert.equal(joinProblem(web, web), "shop-web cannot be joined to itself");
  assert.equal(joinProblem(work, web), "");
  await assert.rejects(joinWorkspace(work, join(work, "notes"), deps), /no workspace/);
  assert.deepEqual(scanTopic(work).children, []);
});

test("a repository that is a workspace of its own is found as one", () => {
  const { home, work } = shop();
  assert.deepEqual(lookAt(work, home).repositories.map(r => [r.name, r.workspace]), [["shop-web", true]]);
});

test("what was written a month ago is still a month old, also where the join mends a name in it", async () => {
  const { work, web, deps } = shop();
  const old = new Date("2026-11-30T10:11:12.345Z");
  const files = ["topics/state.md", "topics/decisions.md", "topics/context.md", "topics/cart/context.md", "topics/cart/checkout/context.md", "journal/s-cart.jsonl"];
  for (const file of files) utimesSync(join(web, ".mag", file), old, old);
  const before = files.map(file => readFileSync(join(web, ".mag", file), "utf8"));
  await joinWorkspace(work, web, deps);
  const now = files.map(file => join(work, ".mag", file.replace("topics/", "topics/shop-web/")));
  assert.deepEqual(now.map(writtenAt), files.map(() => old.toISOString()));
  assert.deepEqual(now.map((file, i) => readFileSync(file, "utf8") === before[i]), [true, true, false, false, true, false]);
});
