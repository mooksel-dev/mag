import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { buildCompacted, buildContext, contextText, CONTEXT_PARTS, fitUnsorted, lastRunNote, lostNote, PART_MAX, relationNote, runNote, UNSORTED_SHARE, type Context, type ContextInput } from "./context.ts";
import { aboutFile, readFileView, runsWhenOpened } from "./files.ts";
import { firstProse, parseContext, withBody, withTitle } from "./frontmatter.ts";
import { createTopic, cwdText, cwdTopic, ensureWorkspace, folderName, movedFile, moveTopic, readContextInput, readTopicFiles, renameTopic, resolveCwd, scanTopic, setTopicFolder, topicPaths } from "./workspace.ts";

const workspace = (): string => {
  const root = mkdtempSync(join(tmpdir(), "mag-"));
  const put = (path: string, text: string) => {
    const file = join(root, ".mag", "topics", path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  };
  put("context.md", "---\ntitle: Acme\n---\nThe shop workspace.");
  put("payments/context.md", "---\ntitle: Payments\ncwd: ~/code/payments\nsummary: Billing and refunds\n---\n# Payments\nThe billing service.");
  put("payments/refunds/context.md", "Refunds flow.");
  put("payments/refunds/state.md", "Stopped at the retry policy.");
  put("payments/refunds/decisions.md", "2026-12-01 Retries are idempotent: one charge per key.");
  put("payments/ledger/context.md", "---\ncwd: ledger-repo\n---\nThe ledger.");
  put("payments/notes/readme.md", "not a topic: no context.md");
  put(".hidden/context.md", "never a topic");
  return root;
};

/** What a session of the topic starts with. */
const topicContext = (root: string, topic: string, situation: Partial<ContextInput> = {}): Context => buildContext({ ...readContextInput(root, topic), ...situation });

test("front matter: keys, quotes and body", () => {
  const doc = parseContext("---\nTitle: \"Hello\"\ncwd: ~/x\n# a comment\n---\n\nBody");
  assert.deepEqual(doc.meta, { title: "Hello", cwd: "~/x" });
  assert.equal(doc.body, "Body");
  assert.deepEqual(parseContext("no front matter").meta, {});
  assert.equal(firstProse("# Head\n\nFirst line\nSecond"), "First line");
});

test("the tree is the folders with a context.md, without hidden ones", () => {
  const tree = scanTopic(workspace());
  assert.equal(tree.title, "Acme");
  assert.deepEqual(tree.children.map(t => t.path), ["payments"]);
  const payments = tree.children[0];
  assert.equal(payments.summary, "Billing and refunds");
  assert.deepEqual(payments.children.map(t => [t.path, t.title]), [["payments/ledger", "ledger"], ["payments/refunds", "refunds"]]);
});

test("cwd comes from the nearest context.md that names one, from the workspace folder", () => {
  const root = workspace();
  assert.ok(resolveCwd(root, "payments/refunds").endsWith("/code/payments"));
  assert.equal(resolveCwd(root, "payments/ledger"), join(root, "ledger-repo"));
  assert.equal(resolveCwd(root, ""), root);
});

test("a context.md names a folder from the workspace folder, from the home folder, or in full", () => {
  const root = workspace();
  assert.equal(cwdText(root, join(root, "shop", "web")), "shop/web");
  assert.equal(cwdText(root, "shop"), "shop");
  assert.equal(cwdText(root, root), ".");
  assert.equal(cwdText(root, join(homedir(), "code", "shop")), "~/code/shop");
  assert.equal(cwdText(root, "~/code/shop/"), "~/code/shop");
  assert.equal(cwdText(root, "/srv/shop"), "/srv/shop");
  // A folder beside the workspace that only begins with its name is not in it.
  assert.equal(cwdText("/srv/acme", "/srv/acme-old/shop"), "/srv/acme-old/shop");
});

test("a topic made in a folder runs its sessions there, and so do the topics under it", () => {
  const root = workspace();
  const shop = createTopic(root, "", "Shop", join(root, "shop"));
  assert.equal(parseContext(readFileSync(join(root, ".mag", "topics", shop, "context.md"), "utf8")).meta.cwd, "shop");
  assert.equal(resolveCwd(root, shop), join(root, "shop"));
  const cart = createTopic(root, shop, "Cart");
  assert.equal(parseContext(readFileSync(join(root, ".mag", "topics", cart, "context.md"), "utf8")).meta.cwd, undefined);
  assert.equal(resolveCwd(root, cart), join(root, "shop"));
  assert.equal(cwdTopic(root, cart), shop);
  assert.equal(cwdTopic(root, shop), shop);
  const notes = createTopic(root, "", "Notes");
  assert.equal(resolveCwd(root, notes), root);
  assert.equal(cwdTopic(root, notes), null);
});

test("a topic's folder is set and taken away in its context.md, and nothing else in it changes", () => {
  const root = workspace();
  const file = join(root, ".mag", "topics", "payments", "refunds", "context.md");
  setTopicFolder(root, "payments/refunds", join(root, "refunds-repo"));
  assert.equal(readFileSync(file, "utf8"), "---\ncwd: refunds-repo\n---\n\nRefunds flow.");
  assert.equal(resolveCwd(root, "payments/refunds"), join(root, "refunds-repo"));
  setTopicFolder(root, "payments/refunds", join(homedir(), "code", "refunds"));
  assert.equal(parseContext(readFileSync(file, "utf8")).meta.cwd, "~/code/refunds");
  setTopicFolder(root, "payments/refunds", null);
  assert.equal(readFileSync(file, "utf8"), "---\n---\n\nRefunds flow.");
  // Back to the folder of the topic above.
  assert.ok(resolveCwd(root, "payments/refunds").endsWith("/code/payments"));
  const ledger = join(root, ".mag", "topics", "payments", "ledger", "context.md");
  setTopicFolder(root, "payments/ledger", null);
  assert.equal(readFileSync(ledger, "utf8"), "---\n---\nThe ledger.");
  setTopicFolder(root, "payments/ledger", null);
  assert.equal(readFileSync(ledger, "utf8"), "---\n---\nThe ledger.");
});

test("a folder becomes a workspace once: .mag/topics and its own context.md, named after the folder", () => {
  const root = mkdtempSync(join(tmpdir(), "mag-empty-"));
  ensureWorkspace(root);
  assert.equal(scanTopic(root).title, root.split("/").pop());
  assert.deepEqual(scanTopic(root).children, []);
});

test("a topic's context carries its ancestors, its files and its neighbours", () => {
  const root = workspace();
  const context = topicContext(root, "payments/refunds");
  assert.match(context.topic, /topic "Acme › Payments › refunds"/);
  assert.match(context.topic, /### What it is\nRefunds flow\./);
  assert.match(context.topic, /Beside it:\n- ledger — The ledger\./);
  assert.match(context.above, /## Acme\nThe shop workspace\./);
  assert.match(context.above, /## Payments\n# Payments\nThe billing service\./);
  assert.match(context.decisions, /Retries are idempotent: one charge per key\. \^h\w{5}/);
  assert.match(context.state, /Stopped at the retry policy/);
});

test("an empty topic is told nothing it does not have", () => {
  const root = workspace();
  const context = topicContext(root, "payments/ledger");
  // What every session of every topic pays for.
  assert.ok(context.ways.length < 2500, String(context.ways.length));
  assert.equal(context.decisions, "");
  assert.equal(context.state, "");
  assert.doesNotMatch(contextText(context), /backlog/);
});

test("no part goes over the hook's cap, whatever the files hold, and no decision is lost", () => {
  const root = workspace();
  const topics = join(root, ".mag/topics");
  const decisions = (name: string) => Array.from({ length: 90 }, (_, i) => `- 2026-0${1 + Math.floor(i / 28)}-${String(1 + (i % 28)).padStart(2, "0")} **${name} number ${i}.** ${"Тому що так краще. ".repeat(20)}`).join("\n");
  writeFileSync(join(topics, "context.md"), `---\ntitle: Acme\n---\n${"Правило для всіх. ".repeat(900)}`);
  writeFileSync(join(topics, "payments/decisions.md"), decisions("Above"));
  writeFileSync(join(topics, "payments/refunds/decisions.md"), decisions("Own"));
  writeFileSync(join(topics, "payments/refunds/state.md"), "Стан справ. ".repeat(3000));
  const work = Array.from({ length: 80 }, (_, i) => `- session ${i} works on something`);
  const unsorted = Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, session: "x", name: `m${i}@${"x".repeat(36)}`, text: "слово ".repeat(400), answers: "питання ".repeat(400), recorded: Array.from({ length: 90 }, (_, n) => ({ entry: `a${n}`, lead: "рішення ".repeat(40) })), where: "x", shown: 0 }));
  const lastRun = lastRunNote({ at: "2030-01-07", session: "r".repeat(36), transcript: `/${"x".repeat(200)}.jsonl` }, { kind: "answer", text: "Повернення спізнилося. ".repeat(900) });
  const context = topicContext(root, "payments/refunds", { work, unsorted: fitUnsorted(unsorted, UNSORTED_SHARE).lines, lastRun });
  for (const name of CONTEXT_PARTS.filter(n => !n.startsWith("said"))) assert.ok(context[name].length > 0 && context[name].length <= PART_MAX + 200, `${name}: ${context[name].length}`);
  for (let i = 0; i < 90; i++) {
    assert.ok(`${context.above}${context["above-2"]}`.includes(`Above number ${i}.`), `above ${i}`);
    assert.ok(`${context.decisions}${context["decisions-2"]}`.includes(`Own number ${i}.`), `own ${i}`);
  }
  assert.ok(buildCompacted("a", unsorted).length <= PART_MAX);
});

test("the decisions recorded from a message all keep their ids; what does not fit is counted", () => {
  const lineOf = (count: number, lead: string) => {
    const recorded = Array.from({ length: count }, (_, n) => ({ entry: n === 1 ? "" : `d${String(n).padStart(3, "0")}`, lead: `${n} ${lead}` }));
    const one = { id: "m1", session: "x", name: "m1@x", text: "word ".repeat(400), answers: "ask ".repeat(400), recorded, where: "x", shown: 0 };
    const [line = ""] = fitUnsorted([one], UNSORTED_SHARE).lines;
    assert.ok(line.length <= UNSORTED_SHARE);
    return line.slice(line.indexOf("recorded from it already"));
  };
  const nine = lineOf(9, "is kept in the ledger of the shop for a year".repeat(3));
  assert.deepEqual(nine.match(/\^d\d{3}/g), [0, 2, 3, 4, 5, 6, 7, 8].map(n => `^d00${n}`));
  assert.match(nine, /"1 is [^"]*" \(the person took it back\)/);
  assert.doesNotMatch(nine, / more$/);
  const many = lineOf(60, "is kept in the ledger of the shop for a year");
  const named = many.match(/\^d\d{3}|took it back/g) ?? [];
  assert.ok(named.length > 8);
  assert.match(many, new RegExp(` and ${60 - named.length} more$`));
  assert.equal(lineOf(3, "short"), "recorded from it already: ^d000 \"0 short\", \"1 short\" (the person took it back), ^d002 \"2 short\"");
});

test("a topic can name files a project has already", () => {
  const root = workspace();
  mkdirSync(join(root, "repo/docs"), { recursive: true });
  writeFileSync(join(root, "repo/docs/decisions.md"), "- **Rust.**\n");
  writeFileSync(join(root, "repo/docs/state.md"), "Half done.");
  writeFileSync(join(root, ".mag/topics/payments/refunds/context.md"), "---\ndecisions: repo/docs/decisions.md\nstate: repo/docs/state.md\n---\nRefunds.");
  assert.equal(topicPaths(root, "payments/refunds").history, join(root, "repo/docs/decisions-history.md"));
  const context = topicContext(root, "payments/refunds");
  assert.match(context.decisions, /Rust/);
  assert.match(context.state, /Half done/);
  assert.ok(context.topic.includes(join(root, "repo/docs/state.md")));
});

test("a new topic gets a free folder and a context.md", () => {
  const root = workspace();
  assert.equal(folderName("  Нова фіча: Checkout! "), "нова-фіча-checkout");
  assert.equal(createTopic(root, "payments", "Refunds"), "payments/refunds-2");
  assert.equal(scanTopic(root).children[0].children.find(t => t.path === "payments/refunds-2")?.title, "Refunds");
});

test("a topic moves with all that is in its folder, under a free name, and takes the folder its sessions run in from above", () => {
  const root = workspace();
  createTopic(root, "", "Refunds");
  assert.equal(resolveCwd(root, "payments/refunds"), join(homedir(), "code/payments"));
  assert.equal(moveTopic(root, "payments/refunds", { at: "in", by: "" }), "refunds-2");
  assert.deepEqual(scanTopic(root).children.map(t => t.path), ["payments", "refunds", "refunds-2"]);
  assert.equal(readTopicFiles(root, "refunds-2").state, "Stopped at the retry policy.");
  assert.equal(existsSync(join(root, ".mag/topics/payments/refunds")), false);
  assert.equal(resolveCwd(root, "refunds-2"), root);
  assert.equal(moveTopic(root, "payments", { at: "in", by: "refunds" }), "refunds/payments");
  assert.match(readTopicFiles(root, "refunds/payments/ledger").context, /The ledger/);
  const now = movedFile(root, "payments", "refunds/payments");
  assert.equal(now(join(root, ".mag/topics/payments/ledger/decisions.md")), join(root, ".mag/topics/refunds/payments/ledger/decisions.md"));
  assert.equal(now(join(root, ".mag/topics/payments-old/decisions.md")), join(root, ".mag/topics/payments-old/decisions.md"));
  assert.equal(now(join(root, "shop/docs/decisions.md")), join(root, "shop/docs/decisions.md"));
});

test("a topic does not move into itself, to where it is, or to no topic; the workspace's own never moves", () => {
  const root = workspace();
  assert.throws(() => moveTopic(root, "", { at: "in", by: "payments" }), /cannot be moved/);
  assert.throws(() => moveTopic(root, "payments", { at: "in", by: "payments/refunds" }), /into itself/);
  assert.throws(() => moveTopic(root, "payments", { at: "in", by: "payments" }), /into itself/);
  assert.throws(() => moveTopic(root, "payments/refunds", { at: "in", by: "payments" }), /there already/);
  assert.throws(() => moveTopic(root, "payments/refunds", { at: "in", by: "payments/notes" }), /No topic payments\/notes/);
  assert.throws(() => moveTopic(root, "nothing", { at: "in", by: "" }), /No topic nothing/);
  assert.deepEqual(scanTopic(root).children[0]?.children.map(t => t.path), ["payments/ledger", "payments/refunds"]);
});

test("the topics in one stand in the person's order: a new one after them, the archive last", () => {
  const root = workspace();
  const titles = () => scanTopic(root).children.map(t => t.path);
  for (const name of ["api", "site", "archive", "Їжа"]) createTopic(root, "", name);
  assert.deepEqual(titles(), ["api", "payments", "site", "їжа", "archive"]);
  assert.equal(moveTopic(root, "site", { at: "before", by: "api" }), "site");
  assert.deepEqual(titles(), ["site", "api", "payments", "їжа", "archive"]);
  moveTopic(root, "api", { at: "after", by: "їжа" });
  assert.deepEqual(titles(), ["site", "payments", "їжа", "api", "archive"]);
  const context = () => readFileSync(join(root, ".mag/topics/context.md"), "utf8");
  assert.equal(context(), "---\ntitle: Acme\norder: site / payments / їжа / api\n---\nThe shop workspace.");
  // The disk may have a letter in two parts where the order has it in one.
  assert.equal("\u0457", "\u0456\u0308".normalize());
  writeFileSync(join(root, ".mag/topics/context.md"), context().replace("\u0457", "\u0456\u0308"));
  assert.deepEqual(titles(), ["site", "payments", "їжа", "api", "archive"]);
  createTopic(root, "", "aaa");
  assert.deepEqual(titles(), ["site", "payments", "їжа", "api", "aaa", "archive"]);
  moveTopic(root, "archive", { at: "before", by: "site" });
  assert.deepEqual(titles(), ["archive", "site", "payments", "їжа", "api", "aaa"]);
});

test("a topic goes beside one under another topic, with its folder, and a name in the order that has no folder counts for nothing", () => {
  const root = workspace();
  createTopic(root, "", "Refunds");
  assert.equal(moveTopic(root, "refunds", { at: "before", by: "payments/refunds" }), "payments/refunds-2");
  assert.deepEqual(scanTopic(root).children[0]?.children.map(t => t.path), ["payments/ledger", "payments/refunds-2", "payments/refunds"]);
  assert.equal(moveTopic(root, "payments/refunds-2", { at: "before", by: "payments" }), "refunds-2");
  assert.deepEqual(scanTopic(root).children.map(t => t.path), ["refunds-2", "payments"]);
  assert.deepEqual(scanTopic(root).children[1]?.children.map(t => t.path), ["payments/ledger", "payments/refunds"]);
  assert.throws(() => moveTopic(root, "payments", { at: "after", by: "payments/ledger" }), /into itself/);
  assert.throws(() => moveTopic(root, "payments", { at: "after", by: "payments" }), /into itself/);
  assert.throws(() => moveTopic(root, "payments", { at: "after", by: "" }), /beside the workspace/);
  assert.throws(() => moveTopic(root, "payments", { at: "after", by: "gone" }), /No topic gone/);
});

test("renaming changes the title only", () => {
  const root = workspace();
  renameTopic(root, "payments", "  Billing\n");
  renameTopic(root, "payments/refunds", "Refunds");
  const payments = scanTopic(root).children[0];
  assert.deepEqual([payments.path, payments.title, payments.summary], ["payments", "Billing", "Billing and refunds"]);
  assert.equal(payments.children[1].title, "Refunds");
  assert.match(readTopicFiles(root, "payments/refunds").context, /\nRefunds flow\.$/);
  assert.equal(withTitle("---\ncwd: x\n---\nBody", "T"), "---\ntitle: T\ncwd: x\n---\nBody");
});

test("a child learns about its parent, and a fork of a working one not to repeat it", () => {
  const root = workspace();
  const relation = relationNote({ parent: "Fix it", session: "s1", hasLost: false, fork: false, busy: false, transcripts: ["/t.jsonl"] });
  assert.match(topicContext(root, "payments", { relation }).topic, /started from the session "Fix it" and starts clean.*\/t\.jsonl/);
  assert.match(relationNote({ parent: "Fix it", session: "s1", hasLost: false, fork: true, busy: true, transcripts: [] }), /Do not run it again/);
  assert.doesNotMatch(relationNote({ parent: "Fix it", session: "s1", hasLost: false, fork: true, busy: false, transcripts: [] }), /Do not run it again/);
});

test("a fork learns that what stands above its beginning was its parent's, and stays with it", () => {
  const fresh = relationNote({ parent: "Fix it", session: "s1", hasLost: false, fork: true, here: true, since: "2026-03-01 10:00 UTC", busy: false, transcripts: [] });
  assert.match(fresh, /fork of the session "Fix it", and it begins here\. Everything above this point is a copy/);
  assert.match(fresh, /was the original's.*what it asked the person and waits for.*stay with it\. What is this session's own begins with the next message\.$/);
  // Started again later, or compacted: where it began is no longer the end of what it has.
  const later = relationNote({ parent: "Fix it", session: "s1", hasLost: false, fork: true, here: false, since: "2026-03-01 10:00 UTC", busy: false, transcripts: [] });
  assert.match(later, /fork of the session "Fix it", made at 2026-03-01 10:00 UTC\. What its conversation holds from before that is a copy/);
  assert.doesNotMatch(later, /begins here|the next message/);
});

test("open tasks are told, when there are some", () => {
  const root = workspace();
  writeFileSync(join(root, ".mag/topics/payments/refunds/backlog.md"), "- One");
  assert.match(contextText(topicContext(root, "payments/refunds")), /### Open tasks\n- One/);
});

test("a file for the viewer: relative to the folder, with a line number, binary, missing", () => {
  const root = mkdtempSync(join(tmpdir(), "mag-file-"));
  writeFileSync(join(root, "a.ts"), "const a = 1");
  writeFileSync(join(root, "b.bin"), Buffer.from([1, 0, 2]));
  assert.deepEqual([readFileView("a.ts:12", [root]).text, readFileView("b.bin", [root]).kind, readFileView("no.ts", [root]).kind, readFileView(".", [root]).kind], ["const a = 1", "binary", "missing", "folder"]);
  // From the first of the folders that has it: a topic's file names files of its project too.
  mkdirSync(join(root, "project/docs"), { recursive: true });
  writeFileSync(join(root, "project/docs/правило.md"), "Так");
  assert.equal(readFileView("docs/правило.md", [join(root, "topic"), join(root, "project")]).text, "Так");
  assert.equal(readFileView("docs", [join(root, "topic"), join(root, "project")]).text, "правило.md");
});

test("a context.md cannot point the topic's files outside the workspace and the folder its sessions run in", () => {
  const root = workspace();
  const own = join(root, ".mag/topics/payments");
  const elsewhere = mkdtempSync(join(tmpdir(), "mag-elsewhere-"));
  const named = (lines: string) => {
    writeFileSync(join(own, "context.md"), `---\n${lines}\n---\nPayments.`);
    return topicPaths(root, "payments");
  };
  assert.equal(named(`state: ${elsewhere}/state.md`).state, join(own, "state.md"));
  assert.equal(named("state: ../outside/state.md").state, join(own, "state.md"));
  assert.equal(named("decisions: ~/decisions.md").decisions, join(own, "decisions.md"));
  // Inside the workspace, but no file of notes.
  assert.equal(named("backlog: shop/.env").backlog, join(own, "backlog.md"));
  assert.equal(named("backlog: shop/docs/backlog.md").backlog, join(root, "shop/docs/backlog.md"));
  // A project that lies elsewhere is the topic's cwd: its files can be named.
  assert.equal(named(`cwd: ${elsewhere}\nstate: ${elsewhere}/docs/state.md`).state, join(elsewhere, "docs/state.md"));
});

test("a title is one line of the front matter, whatever is typed", () => {
  const root = workspace();
  const made = createTopic(root, "", "Shop\ncwd: /\nstate: elsewhere.md");
  const { meta } = parseContext(readFileSync(join(root, ".mag/topics", made, "context.md"), "utf8"));
  assert.deepEqual([meta.title, meta.cwd, meta.state], ["Shop cwd: / state: elsewhere.md", undefined, undefined]);
  renameTopic(root, made, "Shop\nstate: other.md");
  assert.equal(topicPaths(root, made).state, join(root, ".mag/topics", made, "state.md"));
});

test("a body that opens with a fence does not become the front matter of a file that had none", () => {
  const written = withBody("Old words.", "---\ncwd: /\n---\nNew words.");
  assert.deepEqual(parseContext(written).meta, {});
  assert.match(parseContext(written).body, /New words/);
});

test("what would run when opened is told from what only opens", () => {
  const dir = mkdtempSync(join(tmpdir(), "mag-open-"));
  writeFileSync(join(dir, "notes.md"), "Notes.");
  writeFileSync(join(dir, "deploy"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(join(dir, "script.sh"), "#!/bin/sh\n", { mode: 0o755 });
  const runs = (name: string) => runsWhenOpened(join(dir, name));
  assert.deepEqual(["notes.md", "deploy", "script.sh", "Tool.app", "Tool.app/", "run.command", "link.webloc", "gone"].map(runs), [false, true, false, true, true, true, true, false]);
  assert.equal(runsWhenOpened(dir), false);
});

test("a file put to a message is told by its size, a folder as a folder, and one that is gone as gone", () => {
  const dir = mkdtempSync(join(tmpdir(), "mag-put-"));
  writeFileSync(join(dir, "receipts.zip"), "12345");
  assert.deepEqual(aboutFile(join(dir, "receipts.zip")), { size: 5, folder: false });
  assert.equal(aboutFile(dir)?.folder, true);
  assert.equal(aboutFile(join(dir, "gone.zip")), null);
});

test("a session is told of a transcript while there is one, and of the session and read_session when there is none", () => {
  const relation = (transcripts: readonly string[], hasLost: boolean) => relationNote({ parent: "Shop", session: "s1", fork: false, busy: false, transcripts, hasLost });
  assert.doesNotMatch(relation(["/t.jsonl"], false), /read_session/);
  assert.match(relation([], true), /you do not have that conversation\. When you need something from it, look it up with read_session \(session "s1", `find`/);
  assert.match(relation(["/t.jsonl"], true), /search its transcript, which can be long: \/t\.jsonl .* A part of it is in no transcript any more: look that up with read_session \(session "s1"/);

  const schedule = { title: "Digest", when: "0 9 * * *", file: "/digest.md" };
  const run = { at: "2030-01-01", said: "Nothing new", session: "r1" };
  const last = { ...run, at: "2030-01-02", session: "r2", transcript: null };
  assert.match(runNote(schedule, [last, { ...run, transcript: "/r.jsonl" }]), /- 2030-01-01: Nothing new \(transcript: \/r\.jsonl\)$/);
  assert.match(runNote(schedule, [last, { ...run, transcript: null }]), /- 2030-01-01: Nothing new \(read_session has it, as session "r1"\)$/);
  assert.match(lostNote("s1"), /you do not have it, only the topic's files\. mag may have kept .* read_session \(session "s1", `find`/);
});
