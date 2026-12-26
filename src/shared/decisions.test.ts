import assert from "node:assert/strict";
import { test } from "node:test";
import { closestTo, diffEntries, pastLead, readEntries, respoken, spoken, takenFrom, withEntry, withIds, withoutEntry, withTaken, withWords, type NewEntry } from "./decisions.ts";

const REC: NewEntry = { decision: "Postgres for the ledger", reason: "SQLite locks under load", date: "2026-12-24", id: "k3fa", kind: "force" };

const DOCS = `# Рішення

> Єдине місце для рішень.

Три розділи не змішувати.

## Вирішив власник

### Продукт

- **Перша версія лише для вебу.** Телефони потім. (19.12)
- **Каталог має три розділи.** Перший це чай.
  - Другий це посуд.
  - Третій це набори. (21.12)

### Продаж

- Доставка 7 євро по місту. Оплата у Stripe. (22.12)

## Відкинуто

| Що | Чому | Хто |
|---|---|---|
| PayPal | Дорого | власник, 19.12 |

## Поради Claude, на які власник ще не відповів

- **Спробувати знижку гуртом.** Так роблять усі. (23.12)
`;

test("reads sections, nested items, tables and dates of a hand-written file", () => {
  const list = readEntries(DOCS, "2026-12-24");
  assert.deepEqual(list.map(e => [e.lead, e.kind, e.date, e.path.at(-1)]), [
    ["Перша версія лише для вебу.", "force", "2026-12-19", "Продукт"],
    ["Каталог має три розділи.", "force", "2026-12-21", "Продукт"],
    ["Доставка 7 євро по місту.", "force", "2026-12-22", "Продаж"],
    ["PayPal", "dropped", "2026-12-19", "Відкинуто"],
    ["Спробувати знижку гуртом.", "other", "2026-12-23", "Поради Claude, на які власник ще не відповів"],
  ]);
  assert.equal(list[1]?.text.split("\n").length, 3);
  assert.equal(new Set(list.map(e => e.id)).size, 5);
});

test("reads what mag wrote before: dated bullets and dated lines", () => {
  const list = readEntries("# Decisions\n\n- 2026-11-25 **Domain model.** See 0002.\n2026-12-01 Keep it local\n- 2026-12-22 — Ціни з податком, суми в копійках.\n");
  assert.deepEqual(list.map(e => [e.date, e.lead, e.kind]), [
    ["2026-11-25", "Domain model.", "force"],
    ["2026-12-01", "Keep it local", "force"],
    ["2026-12-22", "Ціни з податком, суми в копійках.", "force"],
  ]);
});

test("a year is taken from today: December seen in January is the last one", () => {
  assert.equal(readEntries("- Так. (30.12)", "2027-01-02")[0]?.date, "2026-12-30");
});

test("code blocks, quotes and prose are no entries", () => {
  assert.equal(readEntries("Intro 2026-12-01\n\n> - no\n\n```\n- no\n```\n\n- yes\n").length, 1);
});

test("the first decision makes the file, the next ones follow", () => {
  const one = withEntry("", REC);
  assert.equal(one, "# Decisions\n\n- **Postgres for the ledger.** SQLite locks under load. (2026-12-24) ^k3fa\n");
  const two = withEntry(one, { ...REC, id: "aaaa", decision: "No Redis", reason: "" });
  assert.equal(two.split("\n")[3], "- **No Redis.** (2026-12-24) ^aaaa");
  const three = withEntry(two, { ...REC, id: "bbbb", decision: "Mongo", reason: "no joins", kind: "dropped" });
  assert.match(three, /\n\n## Dropped\n\n- \*\*Mongo\.\*\* no joins\. \(2026-12-24\) \^bbbb\n$/);
  assert.deepEqual(readEntries(three).map(e => [e.id, e.kind]), [["k3fa", "force"], ["aaaa", "force"], ["bbbb", "dropped"]]);
});

test("a leaning is told apart from a decision", () => {
  const text = withEntry("", { ...REC, kind: "leaning" });
  assert.match(text, /\(leaning, 2026-12-24\)/);
  assert.equal(readEntries(text)[0]?.kind, "leaning");
});

test("goes into a hand-written file in its own style, and touches nothing else", () => {
  const next = withEntry(DOCS, { ...REC, decision: "Доставка 9 євро по місту", reason: "Дорожче пальне", section: "Продаж" });
  const added = next.split("\n").filter(l => !DOCS.split("\n").includes(l));
  assert.deepEqual(added, ["- **Доставка 9 євро по місту.** Дорожче пальне. (24.12) ^k3fa"]);
  assert.equal(readEntries(next).find(e => e.id === "k3fa")?.path.at(-1), "Продаж");
  assert.equal(next.split("\n").filter(l => l !== added[0]).join("\n"), DOCS);
});

test("without a named section it stands by the closest entries", () => {
  const next = withEntry(DOCS, { ...REC, decision: "Оплата лише через Stripe", reason: "" });
  assert.equal(readEntries(next).find(e => e.id === "k3fa")?.path.at(-1), "Продаж");
});

test("what is dropped goes into the table the file keeps for it", () => {
  const next = withEntry(DOCS, { ...REC, decision: "Kafka", reason: "Забагато | для одного сервера", kind: "dropped" });
  assert.match(next, /\| PayPal \| Дорого \| власник, 19\.12 \|\n\| Kafka \| Забагато \\\| для одного сервера \| власник, 24\.12 \^k3fa \|\n/);
  const entry = readEntries(next, "2026-12-24").find(e => e.id === "k3fa");
  assert.deepEqual([entry?.lead, entry?.kind, entry?.date], ["Kafka", "dropped", "2026-12-24"]);
});

test("follows a file that writes the date first", () => {
  const next = withEntry("# Decisions\n\n- 2026-12-22 — Ціни з податком.\n- 2026-12-22 — Склад один.\n", { ...REC, decision: "Замовлення без реєстрації", reason: "" });
  assert.match(next, /\n- 2026-12-24 — \*\*Замовлення без реєстрації\.\*\* \^k3fa\n$/);
});

test("an entry taken out goes back to the same place", () => {
  for (const entry of readEntries(DOCS)) {
    const taken = takenFrom(DOCS, entry.id);
    assert.ok(taken);
    const without = withoutEntry(DOCS, entry.id);
    assert.equal(readEntries(without).length, 4);
    assert.equal(withTaken(without, taken), DOCS);
    assert.ok(readEntries(withTaken(without, taken)).some(e => e.id === entry.id));
  }
});

test("other words keep the place and the id", () => {
  const file = withEntry(DOCS, { ...REC, section: "Продаж" });
  const next = withWords(file, "k3fa", "**Postgres.** Because.");
  assert.match(next, /\n- \*\*Postgres\.\*\* Because\. \^k3fa\n/);
  assert.equal(next.split("\n").length, file.split("\n").length);
  const row = readEntries(DOCS).find(e => e.row);
  assert.match(withWords(DOCS, row?.id ?? "", "PayPal · Зовсім дорого · власник, 24.12"), /\| PayPal \| Зовсім дорого \| власник, 24\.12 \|/);
});

test("Windows line ends stay", () => {
  const file = DOCS.replace(/\n/g, "\r\n");
  const next = withEntry(file, { ...REC, section: "Продаж" });
  assert.equal(next.replace(/\r\n/g, "").includes("\n"), false);
});

test("the closest entries are the ones that share its rare words, not the ones everybody uses", () => {
  const all = ["The app asks for the sum on the screen", "The app shows a badge on the screen", "The app keeps mail on the phone", "The sync button of the app"];
  assert.equal(closestTo("The sync of the app starts on the screen with a pull", all, t => t)[0], "The sync button of the app");
  assert.deepEqual(closestTo("x", [], (t: string) => t), []);
});

test("tells what was added, what is gone and what reads otherwise", () => {
  const before = readEntries(DOCS);
  const edited = DOCS.replace("Доставка 7 євро по місту.", "Доставка 8 євро по місту.").replace(/- \*\*Перша.*\n/, "- **Спершу лише телефони.** Бо так.\n");
  const diff = diffEntries(before, readEntries(edited));
  assert.deepEqual(diff.gone.map(e => e.lead), ["Перша версія лише для вебу."]);
  assert.deepEqual(diff.added.map(e => e.lead), ["Спершу лише телефони."]);
  assert.deepEqual(diff.changed.map(c => c.after.lead), ["Доставка 8 євро по місту."]);
  assert.deepEqual(diffEntries(before, before), { added: [], gone: [], changed: [] });
});

test("shows ids to the model without changing the file", () => {
  const shown = withIds(withEntry(DOCS, { ...REC, section: "Продаж" }));
  assert.equal(shown.match(/\^k3fa/g)?.length, 1);
  assert.equal(shown.match(/ \^h\w{5}/g)?.length, 5);
});

test("with only turned-down entries left, a decision goes above their heading, and comes back there", () => {
  const start = withEntry("", { decision: "Postgres", reason: "", date: "2026-12-24", id: "aaaa", kind: "force" });
  const both = withEntry(start, { decision: "Floats", reason: "", date: "2026-12-24", id: "bbbb", kind: "dropped" });
  const taken = takenFrom(both, "aaaa");
  const left = withoutEntry(both, "aaaa");
  assert.ok(taken);
  assert.equal(withTaken(left, taken), both);
  const next = withEntry(left, { decision: "SQLite", reason: "", date: "2026-12-24", id: "cccc", kind: "force" });
  assert.deepEqual(readEntries(next).map(e => [e.lead, e.kind]), [["SQLite.", "force"], ["Floats.", "dropped"]]);
  assert.match(next, /^# Decisions\n\n- \*\*SQLite/);
  assert.deepEqual(readEntries(withEntry("## Dropped\n\n- Floats\n", { decision: "SQLite", reason: "", date: "2026-12-24", id: "cccc", kind: "force" })).map(e => e.kind), ["force", "dropped"]);
});

test("the person changes the words, and the date and the bold stay", () => {
  const own = "**Postgres.** SQLite locks. (2026-12-24)";
  assert.equal(spoken(own), "Postgres. SQLite locks.");
  assert.equal(respoken(own, "Postgres 17. SQLite locks."), "**Postgres 17.** SQLite locks. (2026-12-24)");
  assert.equal(respoken("2026-12-24 — text here", "other text"), "2026-12-24 — other text");
  assert.equal(respoken("**Чернетки.** Бо так. (схиляється, 24.12)", "Без чернеток"), "**Без чернеток** (схиляється, 24.12)");
  assert.equal(spoken("Plain (with brackets)"), "Plain (with brackets)");
});

test("a first sentence does not end at an abbreviation, and a name beside the date says whose it is", () => {
  const [a, b, c, d] = readEntries("- Доставка лише по місту, напр. Києву. Далі дорого. (Claude, 2026-12-01)\n- Use one queue, e.g. Redis Streams. It is there. (leaning, Olena K., 2026-12-01)\n- Версія 2.0 виходить першою. Так вирішено. (власник, 21.12)\n- Plain. (see the page, 2026-12-01)", "2026-12-24");
  assert.deepEqual([a?.lead, a?.by], ["Доставка лише по місту, напр. Києву.", "Claude"]);
  assert.deepEqual([b?.lead, b?.by, b?.kind], ["Use one queue, e.g. Redis Streams.", "Olena K.", "leaning"]);
  assert.deepEqual([c?.lead, c?.by, d?.by], ["Версія 2.0 виходить першою.", "", ""]);
});

test("an open decision says what its line does not, and nothing twice", () => {
  const past = (line: string): string => pastLead(readEntries(`# Decisions\n\n- ${line}\n`)[0]!);
  assert.equal(past("2026-12-24 **Postgres for the `ledger`.** SQLite locks under load. ^k3fa"), "SQLite locks under load.");
  assert.equal(past("2026-12-24 Delivery is 7 euros. Paid with Stripe. ^k3fb"), "Paid with Stripe.");
  assert.equal(past("**Postgres for the ledger.** ^k3fc"), "");
  const long = `**${"A rule that goes on and on ".repeat(20)}**`;
  assert.match(past(long), /^\*\*A rule/, "a line that was cut opens to all of it");
});

test("a heading says what its entries are by its words, not by letters inside other words", () => {
  const kinds = (heading: string) => readEntries(`## ${heading}\n\n- **Postgres for the ledger.**\n`).map(e => e.kind);
  assert.deepEqual(kinds("Rejected"), ["dropped"]);
  assert.deepEqual(kinds("Open questions"), ["other"]);
  assert.deepEqual(kinds("Відхилено"), ["dropped"]);
  assert.deepEqual(kinds("Project"), ["force"]);
  assert.deepEqual(kinds("Prehistory of the shop"), ["force"]);
});
