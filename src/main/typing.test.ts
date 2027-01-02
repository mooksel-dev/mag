import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { now, settled, standingStill, until, useStandIn, wait } from "./stand-in/set-up.ts";

// What mag types into the harness goes in as the message it is, also when the harness reads it late. The stand-in makes
// of its keys what Claude Code makes of them.

const { home: HOME } = useStandIn("mag-typing-");
const { fresh, RUNNING } = await import("./stand-in/mag.ts");
const { findTranscript } = await import("./transcript.ts");
after(() => {
  for (const mag of RUNNING) mag.quit();
  rmSync(HOME, { recursive: true, force: true });
});

/** Longer than mag leaves between two messages, and than it would wait with Enter if it went by the clock. */
const STILL_MS = 1000;

const shop = async (takenMs?: number) => {
  const mag = await fresh(HOME, takenMs);
  const { id } = mag.sessions.start("", "hello");
  await settled(mag, id);
  /** What went in after the first message, with the marks the harness puts around words that were not typed. */
  const taken = (): readonly string[] => {
    const { resumeId, cwd } = mag.sessions.where(id);
    const file = findTranscript(resumeId, cwd);
    if (!file) return [];
    const lines = readFileSync(file, "utf8").trim().split("\n").map(l => JSON.parse(l));
    return lines.flatMap(l => (l.type === "user" && typeof l.message.content === "string" ? [l.message.content.trim()] : [])).slice(1);
  };
  return { mag, id, taken };
};

const MESSAGES: Readonly<Record<string, string>> = {
  "two lines": "Order glue\nand paper",
  "words and a file": "What is on this picture of the till, and whose is it?\n@/shop/.mag/journal/pictures/a-1.png",
  "a file alone": "@/shop/.mag/journal/pictures/2026-12-31/the-till-in-the-evening-1.png",
  "the name of a command at its end": "Say in one line what becomes of an order that goes through /refund",
  "a backslash at its end": "Look at C:\\till\\",
  "a question mark alone": "?",
  "many lines": "- glue\n- paper\n- ink\n\n- stamps\n- and a pen that writes",
  "a long one": `${"Слово про клей. ".repeat(200)}Кінець`,
};

for (const isLate of [false, true]) {
  test(`a message goes in by itself and as it is${isLate ? ", also when Claude Code stands still and reads it late" : ""}`, async () => {
    const { mag, id, taken } = await shop();
    for (const [what, text] of Object.entries(MESSAGES)) {
      const had = taken().length;
      const send = () => mag.sessions.send(id, text, "owner");
      if (isLate) await standingStill(mag, STILL_MS, send);
      else send();
      await until(`${what} is in`, () => taken().length > had);
      assert.deepEqual(taken().slice(had), [text], what);
      await settled(mag, id);
    }
  });
}

test("marks of the direction of a text, which nobody sees, do not keep it from going in", async () => {
  const { mag, id, taken } = await shop();
  mag.sessions.send(id, "Order \u2067glue\u2069 \u200Fand paper", "owner");
  await until("it is in", () => taken().length > 0);
  assert.deepEqual(taken(), ["Order glue and paper"]);
});

test("messages sent one after the other while Claude Code stands still go in each by itself", async () => {
  const { mag, id, taken } = await shop();
  const texts = ["Order glue, and look at the till when you are there: what is missing in it?", "Order paper\nand ink", MESSAGES["many lines"] ?? ""];
  await standingStill(mag, STILL_MS, () => texts.forEach(text => mag.sessions.send(id, text, "owner")));
  await until("all are in", () => taken().length === texts.length);
  assert.deepEqual(taken(), texts);
});

test("the same words sent once more go in by themselves too, also when Claude Code reads the Enter of the first ones late", async () => {
  const { mag, id, taken } = await shop();
  mag.sessions.send(id, "Order glue", "owner");
  while (!mag.sessions.snapshot(id).includes("Order glue")) await wait(1);
  await standingStill(mag, STILL_MS, () => mag.sessions.send(id, "Order glue", "owner"));
  const at = Date.now();
  await until("both are in", () => taken().length === 2);
  assert.ok(Date.now() - at < 5000);
});

test("a message Claude Code does not read for so long that it is said not to have reached it goes in all the same", async () => {
  const { mag, id, taken } = await shop(200);
  await standingStill(mag, 0, async () => {
    mag.sessions.send(id, "Order glue", "owner");
    await until("it is said", () => mag.memory.missed(id) === "lost");
  });
  await until("it is in", () => taken().length > 0);
  await until("it is not said any more", () => mag.memory.missed(id) === "");
  assert.deepEqual(taken(), ["Order glue"]);
});

for (const more of ["", " And count it."]) {
  test(`what Claude Code drew before it stood still is not taken for its having read the message${more && ", nor the same words in a draft"}`, async () => {
    const { mag, id, taken } = await shop();
    const text = "Order glue, and paper for the printer, and ink: what else is missing?";
    if (more) mag.sessions.write(id, `${text}${more}`);
    await wait(200);
    await standingStill(mag, 3 * STILL_MS, async (draw) => {
      mag.sessions.send(id, text, "owner");
      await wait(100);
      draw("*");
    });
    await until("it is in", () => taken().length > 0);
    assert.deepEqual(taken(), [text]);
  });
}

test("the same words in the conversation, on a screen that is still being drawn, are not taken for the prompt", async () => {
  const { mag, id, taken } = await shop();
  const text = "Order glue, and look at the till when you are there: what is missing in it?";
  mag.sessions.send(id, text, "owner");
  await until("the first is in", () => taken().length === 1);
  await settled(mag, id);
  const rule = "─".repeat(40);
  await standingStill(mag, STILL_MS, async (draw) => {
    mag.sessions.send(id, text, "owner");
    // Some time passes before it is typed, as another one was just now.
    await wait(STILL_MS);
    draw(`\x1b[2J\x1b[H❯ ${text}\r\n\r\n⏺ Ordered\r\n${rule}\r\n  and paper\r\n`);
    await wait(40);
    draw(`\r\n${rule}\r\n❯ \r\n${rule}\r\n  auto mode on`);
  });
  await until("the second is in", () => taken().length === 2);
  assert.deepEqual(taken(), [text, text]);
});

test("a long message of an agent is marked as not typed by the person", async () => {
  const { mag, id, taken } = await shop();
  for (const text of [MESSAGES["many lines"] ?? "", `${"Order glue, ".repeat(100)}and paper`]) {
    const had = taken().length;
    mag.sessions.send(id, text, "agent");
    await until("it is in", () => taken().length > had);
    assert.deepEqual(taken().slice(had), [`<pasted_content id="1">\n${text}\n</pasted_content id="1">`]);
    await settled(mag, id);
  }
});

test("what the person has typed in the terminal and not sent does not go in with a message, and is there again after it", async () => {
  const { mag, id, taken } = await shop();
  const draft = "do NOT deploy unless ";
  const first = "The till is mended.\nLook at it, please, and say what is so and what is not.";
  const second = "Order glue, and look at the till when you are there: what is missing in it?";
  // The draft is not read yet either when the first one comes.
  await standingStill(mag, STILL_MS, () => {
    mag.sessions.write(id, draft);
    mag.sessions.send(id, first, "agent");
  });
  await until("the first is in", () => taken().length === 1);
  await standingStill(mag, STILL_MS, () => mag.sessions.send(id, second, "owner"));
  await until("the second is in", () => taken().length === 2);
  // Typed while a question was open, it counts all the same.
  mag.sessions.asks(id, true);
  mag.sessions.write(id, "the till ");
  mag.sessions.asks(id, false);
  mag.sessions.send(id, "The third", "mag");
  await until("the third is in", () => taken().length === 3);
  mag.sessions.write(id, "is closed\r");
  await until("the draft is in", () => taken().length === 4);
  assert.deepEqual(taken(), [first, second, "The third", `${draft}the till is closed`]);
});

for (const [what, draft, keys, before] of [
  ["takes away", "Count the till", "\x15", []],
  ["takes away a line of", "Count the till\nand the stamps", "\x15", []],
  ["types and takes away", "", "Count the till\x15", []],
  ["sends", "Count the till", "\r", ["Count the till"]],
] as const) {
  test(`what the person ${what} in the terminal just before a message comes does not go in with it`, async () => {
    const { mag, id, taken } = await shop();
    const text = "Order glue, and look at the till when you are there: what is missing in it?";
    mag.sessions.write(id, draft);
    await wait(200);
    await standingStill(mag, STILL_MS, () => {
      mag.sessions.write(id, keys);
      mag.sessions.send(id, text, "owner");
    });
    await until("it is in", () => taken().length > before.length);
    assert.deepEqual(taken(), [...before, text]);
  });
}

const SURPRISES = {
  "a message": "SURPRISE me: what is in the till, and what is missing there since the last time?",
  "a long one": `SURPRISE me. ${"What is in the till? ".repeat(80)}`,
  "one without a letter": "🎁",
};
for (const [what, text] of Object.entries(SURPRISES)) {
  test(`a question that comes up just as ${what} is read gets no Enter from it`, async () => {
    const { mag, id, taken } = await shop();
    await standingStill(mag, STILL_MS, () => mag.sessions.send(id, text, "owner"));
    await until("the question is seen", () => now(mag, id).dialog === true);
    await wait(STILL_MS);
    assert.equal(existsSync(join(mag.root, "offers")), false);
    mag.sessions.send(id, "Order glue", "owner");
    mag.sessions.write(id, "\x1b");
    await until("the next one is in", () => taken().length > 0);
    assert.deepEqual(taken(), ["Order glue"]);
  });
}

test("what the person has typed there does not go out when a question took the message that was typed over it", async () => {
  const { mag, id, taken } = await shop();
  mag.sessions.write(id, "[Image #1] is this the till?");
  await wait(200);
  mag.sessions.send(id, SURPRISES["a message"], "owner");
  await until("the question is seen", () => now(mag, id).dialog === true);
  mag.sessions.write(id, "\x1b");
  await until("it is answered", () => now(mag, id).dialog !== true);
  mag.sessions.send(id, "Order glue", "owner");
  await until("the next one is in", () => taken().length > 0);
  assert.deepEqual(taken(), ["Order glue"]);
});

test("a message that a question hides in the prompt goes in once that is answered", async () => {
  const { mag, id, taken } = await shop();
  const texts = ["MEANWHILE, what is in the till?", `MEANWHILE ${"order glue and paper, ".repeat(80)}please`, "Order ink"];
  texts.forEach(text => mag.sessions.send(id, text, "owner"));
  for (const had of [0, 1]) {
    await until("the question is seen", () => now(mag, id).dialog === true);
    await wait(STILL_MS);
    assert.deepEqual([existsSync(join(mag.root, "offers")), taken().length], [false, had]);
    mag.sessions.write(id, "\x1b");
    await until("it is in", () => taken().length > had);
  }
  await until("the last is in", () => taken().length === texts.length);
  assert.deepEqual(taken(), texts);
});

test("what the person has typed there does not go out either when they answer the question with Enter", async () => {
  const { mag, id, taken } = await shop();
  const texts = ["MEANWHILE, what is in the till?", "Order glue"];
  mag.sessions.write(id, "do NOT deploy");
  await wait(200);
  for (const text of texts) mag.sessions.send(id, text, "owner");
  await until("the question is seen", () => now(mag, id).dialog === true);
  for (const key of ["\x1b[B", "\r"]) mag.sessions.write(id, key);
  await until("both are in", () => taken().length === texts.length);
  assert.deepEqual([taken(), readFileSync(join(mag.root, "offers"), "utf8")], [texts, "not now\n"]);
});

for (const [then, answer, keys, draft] of [
  ["", ["\x1b"], [], "do NOT deploy"],
  [", and they typed something else", ["\x1b"], ["nor ink"], "nor ink"],
  [", and they pressed a key that nothing was drawn for", ["\x1b"], ["\x7f"], "do NOT deploy"],
  [", and they brought it back themself", ["\x1b[B", "\r"], ["\x13"], "do NOT deploy"],
] as const) {
  test(`nor with the next message, when a question came up just as it was to be put back${then}`, async () => {
    const { mag, id, taken } = await shop();
    const texts = ["OFFER, JUST THEN: what is in the till?", "Order glue", "Order ink"];
    mag.sessions.write(id, "do NOT deploy");
    await wait(200);
    mag.sessions.send(id, texts[0] ?? "", "owner");
    await until("the question is seen", () => now(mag, id).dialog === true);
    for (const key of answer) mag.sessions.write(id, key);
    await until("it is answered", () => now(mag, id).dialog !== true);
    for (const key of keys) mag.sessions.write(id, key);
    await wait(200);
    for (const text of texts.slice(1)) mag.sessions.send(id, text, "owner");
    await until("all are in", () => taken().length >= texts.length);
    await settled(mag, id);
    mag.sessions.write(id, "\r");
    await until("the draft is sent", () => taken().length > texts.length);
    assert.deepEqual(taken(), [...texts, draft]);
  });
}

for (const [when, before, other] of [
  ["after they had put something aside themself", ["do NOT deploy", "\x13"], ""],
  ["when something else was drawn since", [], " "],
] as const) {
  test(`nor does what they typed just before it, which is not read yet, ${when}`, async () => {
    const { mag, id, taken } = await shop();
    for (const keys of before) mag.sessions.write(id, keys);
    await wait(200);
    await standingStill(mag, STILL_MS, async (draw) => {
      mag.sessions.write(id, "nor give money back");
      draw(other);
      await wait(100);
      mag.sessions.send(id, "Order glue", "owner");
    });
    await until("it is in", () => taken().length > 0);
    await settled(mag, id);
    mag.sessions.write(id, "\r");
    await until("the draft is sent", () => taken().length > 1);
    assert.deepEqual(taken(), ["Order glue", "nor give money back"]);
  });
}

test("a message that waits behind a question waits behind the next one too", async () => {
  const { mag, id, taken } = await shop();
  const text = "MEANWHILE, what is in the till?";
  mag.sessions.send(id, text, "owner");
  await until("the question is seen", () => now(mag, id).dialog === true);
  const rule = "─".repeat(60);
  await standingStill(mag, STILL_MS, async (draw) => {
    draw(`\x1b[2J\x1b[H${rule}\r\n❯ ${text}\r\n${rule}\r\n`);
    while (now(mag, id).dialog) await wait(1);
    draw(`\x1b[2J\x1b[H${rule}\r\n  May I?\r\n\r\n  enter to confirm · esc to cancel`);
    await wait(50);
    draw("\r\n");
  });
  await until("the next one is seen", () => now(mag, id).dialog === true);
  mag.sessions.write(id, "\x1b");
  await until("it is in", () => taken().length > 0);
  assert.deepEqual([taken(), existsSync(join(mag.root, "offers"))], [[text], false]);
});

test("a question that comes up in a turn just as a message is read is shown to the person", async () => {
  const { mag, id } = await shop();
  mag.sessions.send(id, "LONG work", "owner");
  await until("it works", () => now(mag, id).status === "working");
  await standingStill(mag, STILL_MS, () => mag.sessions.send(id, SURPRISES["a message"], "owner"));
  await until("the question is seen", () => now(mag, id).dialog === true);
});
