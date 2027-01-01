import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import type { Connection, Connectors } from "../shared/connectors.ts";
import { startedAgainWords, stoppedIn, stoppedNote } from "../shared/closing.ts";
import { endedWords } from "../shared/process-end.ts";
import { DRAWING_MAX_CHARS, DRAWING_WIDTH } from "../shared/drawing.ts";
import { isWake } from "../shared/ends.ts";
import type { Message } from "../shared/journal.ts";
import { isGoing, mayGive, runsOf } from "../shared/schedule.ts";
import { fieldsOf, readDrafts } from "../shared/server-draft.ts";
import { isSameModel, modeLabel, modelLabel, modelNamed, tokensLabel } from "../shared/session-info.ts";
import { dollarsLabel, isWarm, PRICES_MONTH, readingPrice } from "../shared/switch-cost.ts";
import { foundText, spokenIn } from "../shared/tail.ts";
import { flatten, isLive, isWithin } from "../shared/tree.ts";
import { isUnder, ownerOf } from "../shared/whose.ts";
import { isOpen, needWords } from "../shared/needs.ts";
import { isCutByStartingAgain } from "../shared/status.ts";
import { EFFORTS, PERMISSION_MODES, type Ask, type Chat, type ModelChoice, type Need, type PermissionMode, type Schedule, type ScheduleDraft, type Session } from "../shared/types.ts";
import { nextTimes, parseWhen, whenLabel } from "../shared/when.ts";
import { untilAbout } from "../shared/time.ts";
import type { ConnectorsHub } from "./connectors.ts";
import type { Args, Tool, ToolServer } from "./mcp.ts";
import type { Schedules } from "./schedules.ts";
import type { Sessions } from "./sessions.ts";
import type { MemoryHub } from "./memory.ts";
import { createTopic, readTopicFiles, renameTopic, resolveCwd, scanTopic, topicPaths } from "./workspace.ts";

// What a session's agent can do in mag: the same as the person in its window, through the same functions. The harness
// asks the person before a tool that changes something, as before any other tool, by the session's permission mode.
//
// Five things stay with the person. An agent does not answer what another session asks. It gives no session and no
// schedule more rights than its own session has. A secret, or a plugin anyone could have published, goes in through the
// Connectors page, where the person sees it. Sessions are opened and closed by their word: the agent quotes it, mag
// looks for it in what they wrote, and without it the person gets a proposal to press or to leave. And so is the
// costliest model given: the agent picks a model and an effort for what it starts, but Fable only by their word.

export type AgentToolsDeps = {
  readonly root: string;
  readonly sessions: Sessions;
  readonly schedules: Schedules;
  readonly connectors: ConnectorsHub;
  readonly memory: MemoryHub;
  asks(): readonly Ask[];
  chatOf(id: string): Chat;
  deleteSession(id: string): Promise<void>;
  runSchedule(id: string): Session;
  deleteSchedule(id: string): Promise<void>;
  /** Has the idle sessions load what changed in the connectors; returns how many. */
  reloadConnectors(): number;
  /** What is wrong with a drawing before the person sees it. */
  lookAtDrawing(code: string): Promise<readonly string[]>;
  /** The models the harness has where the session runs; none when it does not say. */
  modelsOf(id: string): Promise<readonly ModelChoice[]>;
};

const INSTRUCTIONS = [
  "mag is the app this session runs in. Its workspace holds topics (folders of context), sessions like this one, schedules (recipes that start a session by the clock) and connectors (MCP servers and plugins).",
  "These tools do what the person can do in the mag window. Use them when they ask for something in mag: open or steer another session, connect a service, set up something that recurs.",
  "Something recurring that has to outlive this session is a schedule (save_schedule), not a /loop or a cron job of this session.",
  "draw shows the person a picture right in the chat: a diagram, a chart, a mockup of a screen, something small to try. Use it when they ask for one, or when a picture explains what words make long.",
  "Another session's permission requests and questions are the person's to answer.",
].join(" ");

/** Sessions that agents started and that work at the same time: a loop of agents starting agents ends here. */
const AGENT_STARTED_MAX = 10;
/** The harness gives up on a call after a while: a slow one is left to finish by itself. */
const PATIENCE_MS = 50_000;
const READ_MESSAGES = 10;
const READ_CHARS = 20_000;
const FOUND_MESSAGES = 8;
/** What stands before a compaction's summary, and less of it than this says nothing. */
const SUMMARY_HEAD = "  Claude Code's summary of what was before that, nobody's own words:\n";
const SUMMARY_MIN = 500;

const text = (description: string) => ({ type: "string", description });
const flag = (description: string) => ({ type: "boolean", description });
const count = (description: string) => ({ type: "number", description });
const texts = (description: string) => ({ type: "array", items: { type: "string" }, description });
const TOPIC = text("A topic's path from list_topics, e.g. \"payments/refunds\"; \"\" is the workspace itself");
const SESSION = text("A session id from list_sessions");
const MODE = { type: "string", enum: PERMISSION_MODES, description: "Permission mode; not more than this session has itself. Left out: the one this session has" };
const MODEL = text("A model as /model takes it, e.g. \"opus\"; left out: the default one");
const EFFORT = text(`One of ${EFFORTS.join(", ")}; left out: the default`);
const ITS_MODEL = text("The model this work needs, as /model takes it: \"opus\" for most work, \"sonnet\" for a small piece that is described to the end, \"haiku\" for looking things up, \"fable\" only when the person asked for it. What their instructions say about models goes before this. Not the one this session has by habit. Not with `fork`");
const ITS_EFFORT = text("The effort this work needs: low or medium when it is clear what to do, high when it has to be thought through, xhigh or max only for the hardest. Not with `fork`");
const ITS_WHY = text("Why this model and effort, a few words in the language of the person, about the work (\"code from a ready description\"): they see it beside them. Not with `fork`");
const OTHER_MODEL = text("Another model, as /model takes it, when the person asked for it; for \"fable\" with the words in which they name it in `quote`");
const OTHER_EFFORT = text(`Another effort (one of ${EFFORTS.join(", ")}), when the person asked for it`);

const DRAW = [
  "Shows the person a picture in the chat, at this place in the conversation. `code` is one <svg>, or a piece of HTML with inline CSS and JS for what moves or can be tried. It has no network: no links, libraries, fonts or images from outside.",
  `Size: the chat is ${DRAWING_WIDTH} wide. An <svg> has viewBox="0 0 ${DRAWING_WIDTH} H", H as tall as it needs, and no width or height.`,
  "Colours follow the light or dark theme by themselves when you use what mag has and set none of your own. Classes for SVG: <g class=\"node blue\"> holds one <rect rx=\"10\"> (or circle, path) with its <text>s and colours them together; the tones are gray (also without one), blue, green, purple, red, yellow. Text is 14px; class \"t\" is a bold title, \"s\" a small second line. class=\"arrow\" on a <line> or <path> draws a connector with a head at its end (\"arrow both\": at both ends, \"arrow dash\": dashed), \"link\" one without a head. For charts: \"fill\" and \"stroke\" (with \"tone blue\" and so on) for bars and lines, \"grid\" for axes. A node can hold others: draw the outer one first. In HTML the same colours are var(--bg), --surface, --text, --muted, --line, --gray, --blue, --green, --purple, --red, --yellow; class \"card\", buttons, inputs and tables are styled.",
  "Make room: a character is about 8 wide at 14px bold, 7 at 12.5px; leave 14 on each side of the words in a box, 40 and more between boxes, and lead arrows around boxes and words, from edge to edge. A tone says what kind of thing it is, two or three in a picture. Few words, in the language of the conversation; the explanation goes in your message, not in the picture.",
  "mag looks at the picture before it shows it, and tells you when words do not fit or a script fails: mend it and call again.",
].join("\n");

const START = [
  "A new session with its first message, for a piece of work the person will come back to; what only its result matters of goes to the Agent tool instead. In this topic it stands under this session, or under the one in `under`; in another topic by itself. You pick its model and effort by what the work needs and say why; the person sees that and can change it. A fork runs with this session's. It works on its own. When its turn ends, mag tells you here, with its last words: do not wait for it, ask after it or set a timer.",
  "Only the person opens sessions. With their words in `quote` it starts now; without them, or when they wrote no such thing, mag puts a proposal before them, which they create or leave.",
].join("\n");

const RECORD = [
  "Writes a decision of the person into the file of the topic it binds, where every later session finds it. For what will matter after today: a choice, a rule, a limit, an option turned down, a preference about how to work. Not for what this task needs now, the next step and who does it, or a wish to look at something. Nor for a way to build that you read out of a complaint: what they say is wrong or missing tells what troubles them. Record what they want to be so in the end; the way to it only when they named it.",
  "It is the person who decides. What you chose, proposed or advised is not a decision until they take it up; then the quote is their \"yes\", and the decision says what they agreed to. When they only took up a part, record that part.",
  "A decision may look like a question or a joke. When they ask what your proposal is for and you drop it, it is turned down (`rejected`). An idea of their own put as \"what if\" is `leaning`. Their question is then the quote. When a later message settles something leaned to, record it as decided in its place.",
  "One call for each separate thing: what may change apart stands apart. A message that settles four things is four calls; a decision that needs a semicolon is two.",
  "The newest word of the person wins, and every session reads the lists as true: so before you record, go through the lists of decisions, of this topic and of the others you were given, for what this makes untrue, also when it is about something else and only one clause of it is. `replaces` names those of which nothing holds any more, `amends` those that go on without that clause. mag keeps the old words in a history. The person sees it under their message at once, with Undo.",
].join("\n");

const WHICH = [
  "Puts two statements before the person that cannot both hold, each with its date, for them to pick one or say that both do. It stops nothing: go on with what does not depend on it.",
  "For what the person's newest word does not settle: decisions of two topics that exclude each other, or a \"yes\" of theirs to a question of yours that rested on something untrue. Not when they simply changed their mind: then record_decision with `replaces`. You propose, they pick.",
].join("\n");

const TOOLS: readonly Tool[] = [
  {
    name: "draw",
    title: "Draw in the chat",
    looks: true,
    description: DRAW,
    input: {
      title: text("What it shows, in a few words"),
      code: text("The <svg> or the HTML"),
      as_is: flag("Show it although mag found something wrong: only for what is meant to be so"),
    },
    required: ["title", "code"],
  },
  {
    name: "record_decision",
    title: "Record a decision",
    free: true,
    description: RECORD,
    input: {
      decision: text("What they decided, one sentence that will be understood without this conversation, in their language. Names and numbers as they gave them. Call a thing by its name, not \"the current one\" or \"the new one\": later those words mean something else"),
      reason: text("Why, in a sentence, when they said it or your question did; \"\" when nobody gave a reason"),
      quote: text("The words of the person it rests on, letter for letter: a few that follow one another in one message of theirs. When they only agreed, that is their \"yes\". Left out only with `yours`"),
      yours: flag("You decided it yourself and nobody was asked: an important choice that a later session would otherwise undo or make another way. The list then says it is yours, and the word of the person always goes before it"),
      place: { type: "string", enum: ["project", "mag"], description: "project: somebody who opens the repository without mag has to know it, so it goes to the list in the repository; commit that file with the work. mag: how the person works here, or the topic is about no repository" },
      topic: text("The topic it binds, by its path from list_topics: a topic above when it holds for everything there, another one when it is about that one. Left out: this topic"),
      kind: { type: "string", enum: ["decided", "rejected", "leaning"], description: "decided (when left out); rejected: an option they turned down; leaning: they tend to it and said it is not settled" },
      replaces: texts("Ids of the entries of which nothing holds any more because of it, as they stand after ^ in the lists of decisions; [] when there is none"),
      amends: {
        type: "array",
        description: "Entries of which only a part is no longer true because of it, in any topic; [] when there is none",
        items: {
          type: "object",
          properties: {
            entry: text("Its id"),
            now: text("The whole entry as it reads from now on, with its reason and without its date: what still holds in its own words, the untrue part gone or as it is now"),
          },
          required: ["entry", "now"],
        },
      },
      section: text("The heading to put it under, when the file has several"),
      message: text("The id of the message, when mag gave you one"),
      last: flag("true when nothing more of that message is left to record: with its only decision, or with the last one, after the calls for the others came back. Without it mag brings the message up again, for the rest"),
      entry: text("The id of an entry you recorded and got something wrong in: it is written anew"),
    },
    required: ["decision", "reason", "place", "replaces", "amends"],
  },
  {
    name: "no_decision",
    title: "Nothing to record",
    free: true,
    description: "Tells mag that these messages of the person settle nothing that lasts, or nothing more than was recorded from them already, so that it stops bringing them up. All of them in one call.",
    input: { messages: texts("Message ids, as mag gave them") },
    required: ["messages"],
  },
  {
    name: "write_state",
    title: "Write where the work stands",
    free: true,
    long: true,
    description: "Rewrites the topic's state.md: what is done, what is open, what is next, in a few short lines that a new session can start from. The whole text goes in; what it leaves out is gone from it. Decisions do not belong here, nor how other sessions and subtopics stand: mag shows that as it is at the moment. mag refuses it when the file changed since you last saw it, and shows you what it says.",
    input: { state: text("The whole new text, markdown"), topic: text("Left out: this topic") },
    required: ["state"],
  },
  {
    name: "write_context",
    title: "Write what the topic is",
    free: true,
    long: true,
    description: "Rewrites the topic's context.md: what it is, and in the first paragraph what it is for, for whom, and what it must not be or look like. Every new session here and in the subtopics reads it first, so all of it has to be true now. The whole text goes in, without the front matter; what it leaves out is gone. Not for decisions, quotes of the person, or where the work stands and what is aimed at just now: those have files of their own. The person sees what changed, with Undo, so it needs no question. mag refuses it when the file says something you have not seen, and shows you what.",
    input: {
      description: text("The whole new text, markdown"),
      summary: text("One line for the lists of topics, when the one it has is not right any more"),
      topic: text("Left out: this topic"),
    },
    required: ["description"],
  },
  {
    name: "ask_which_holds",
    title: "Ask which of two holds",
    free: true,
    description: WHICH,
    input: {
      entry: text("The id of the decision, as it stands after ^"),
      other: text("The id of the decision it does not agree with"),
      found: text("Instead of `other`: what you found to be so, one sentence"),
      source: text("With `found`: where it stands (a file, a page, a message)"),
      date: text("With `found`: from when it is, YYYY-MM-DD, when you know it"),
      why: text("Why both cannot hold, a sentence or two in the language of the person"),
      proposal: text("Which one you would keep and why, one sentence. It is shown as your advice"),
    },
    required: ["entry", "why", "proposal"],
  },
  { name: "list_topics", title: "List topics", looks: true, description: "Every topic of the workspace: its path, title, summary and folder.", input: {} },
  {
    name: "read_topic",
    title: "Read a topic",
    looks: true,
    description: "The text a new session of the topic starts with (its context, state, decisions, neighbours), and where its files are.",
    input: { topic: TOPIC },
    required: ["topic"],
  },
  {
    name: "create_topic",
    title: "Create a topic",
    description: "A new topic: a folder with a context.md. Say what it is about with write_context; every session there starts with it. When the topic is about a repository or another folder of its own, name it as `folder`: its sessions run there, and Claude Code takes that folder's CLAUDE.md, skills and memory.",
    input: {
      title: text("Its name"),
      parent: text("The topic it goes under; left out: the top"),
      folder: text("The folder its sessions run in, from the workspace folder or absolute; left out: where those of the topic above run"),
    },
    required: ["title"],
  },
  {
    name: "rename_topic",
    title: "Rename a topic",
    description: "Another title for a topic. Its folder keeps its name.",
    input: { topic: TOPIC, title: text("The new title") },
    required: ["topic", "title"],
  },
  {
    name: "list_sessions",
    title: "List sessions",
    looks: true,
    description: "The sessions of the workspace: id, topic, name, how each stands, its last answer in a line.",
    input: { topic: text("Only at or below this topic"), all: flag("Also closed ones") },
  },
  {
    name: "read_session",
    title: "Read a session",
    looks: true,
    description: "How a session stands and its latest messages; with `find`, the messages of its whole conversation that hold these words, also from before it was compacted or cleared. What Claude Code deleted of it comes from the copy mag keeps, which has what was said and only a line of each step. Works for this session itself too.",
    input: { session: SESSION, last: count(`How many messages; ${READ_MESSAGES} when left out`), find: text("A word or a few, in the language of the conversation; a stem finds more than a whole word") },
    required: ["session"],
  },
  {
    name: "start_session",
    title: "Start a session",
    free: true,
    description: START,
    input: {
      name: text("What it is called in their list, a few words in their language: the piece of work, not the task (\"English version\")"),
      about: text("What it will do, one sentence in their language: they see it with a proposal"),
      message: text("Its first message. It does not see this conversation: say all it needs"),
      quote: text("The words of the person that ask for this session, letter for letter: a few that follow one another in one message of theirs. Left out: you propose it"),
      under: text("The id of the session it stands under, for a tree of them; left out: this one"),
      topic: text("Where, when it is not this topic"),
      fork: flag("Start it with a copy of this conversation, in this topic"),
      mode: MODE,
      model: ITS_MODEL,
      effort: ITS_EFFORT,
      why: ITS_WHY,
    },
    required: ["name", "about", "message"],
  },
  {
    name: "send_message",
    title: "Message a session",
    description: "Sends a message to another session, as if typed there; it is told that this session wrote it. When it has answered, mag tells you here. The session that gave you your work needs no message from you at the end: mag tells it. A slash command goes as it is; the model and the effort are update_session's.",
    input: { session: SESSION, message: text("The message") },
    required: ["session", "message"],
  },
  { name: "interrupt_session", title: "Interrupt a session", description: "Stops what a session does now, as Esc does. It can go on with the next message.", input: { session: SESSION }, required: ["session"] },
  {
    name: "update_session",
    title: "Change a session",
    free: true,
    description: "Renames a session, moves it to another topic, switches its permission mode, model or effort, closes it or opens it again. Only the person closes and opens: with their words in `quote` it is done now, without them mag asks them. Another model reads the whole conversation anew, which costs, unless the session said nothing for an hour; another effort does not.",
    input: {
      session: SESSION,
      name: text("A new name"),
      topic: text("The topic to move it to"),
      mode: MODE,
      model: OTHER_MODEL,
      effort: OTHER_EFFORT,
      active: flag("false closes it (its conversation is kept), true opens it again"),
      quote: text("With `active`, or for Fable: the words of the person that ask for it, letter for letter"),
    },
    required: ["session"],
  },
  { name: "delete_session", title: "Delete a session", deletes: true, description: "Takes a session out of mag; its conversation goes to the Trash. Only when the person asked for just that.", input: { session: SESSION, quote: text("The words of the person that ask for it, letter for letter") }, required: ["session", "quote"] },
  {
    name: "list_schedules",
    title: "List schedules",
    looks: true,
    description: "The schedules of the workspace: when each runs, with what, whether it is on, its latest runs.",
    input: { topic: text("Only at or below this topic") },
  },
  {
    name: "save_schedule",
    title: "Save a schedule",
    description:
      "Makes a schedule, or changes the one with this id (what is left out stays). At its times mag starts a new session in its topic with the recipe as the first message; a run knows what the ones before it said, and nothing of this conversation. It runs while mag is open; a missed time is made up once.",
    input: {
      id: text("The schedule to change, from list_schedules; left out: a new one"),
      topic: text("Where a new one goes; left out: this topic"),
      title: text("A short name"),
      when: text("Local time. A cron line (\"0 9 * * 1-5\"), one moment (\"2026-12-24 09:00\"), or \"\" to run it only by hand"),
      recipe: text("What each run does, as a message to a new session. \"/name\" at the start runs a skill, command or saved workflow"),
      mode: { ...MODE, description: "Permission mode of its runs; not more than this session has itself. Left out: a new one gets the one this session has. In any but auto and bypassPermissions a run stops at the first permission and waits for the person" },
      model: MODEL,
      effort: EFFORT,
      quote: text("For \"fable\": the words of the person in which they name it, letter for letter"),
      on: flag("Turn it on or off. Left out: a new one is turned on, another stays as it is"),
    },
  },
  { name: "run_schedule", title: "Run a schedule now", description: "Starts a run of the schedule now, whatever its times.", input: { id: text("From list_schedules") }, required: ["id"] },
  { name: "delete_schedule", title: "Delete a schedule", deletes: true, description: "Its file goes to the Trash; the sessions it started stay.", input: { id: text("From list_schedules") }, required: ["id"] },
  { name: "list_connectors", title: "List connectors", looks: true, description: "The MCP servers and plugins the person's Claude Code has, with how each stands.", input: { check: flag("Ask the servers again; takes a while") } },
  {
    name: "search_connectors",
    title: "Search the plugin catalog",
    looks: true,
    description: "Finds plugins to add in the marketplaces Claude Code knows.",
    input: { query: text("Words from the name or the description, e.g. \"linear\"") },
    required: ["query"],
  },
  {
    name: "add_connector",
    title: "Add a connector",
    description: "Adds a plugin by its id from search_connectors, or an MCP server by what its guide gives. It is added for the person, for every folder. If it needs a sign-in, that opens in their browser.",
    input: { plugin: text("\"linear@claude-plugins-official\""), server: text("An address, a `claude mcp add …` line, a command that runs it, or its JSON") },
  },
  {
    name: "update_connector",
    title: "Change a connector",
    description: "Turns a plugin on or off, or fills in what it asks for. A secret is the person's to fill in, on the Connectors page.",
    input: { key: text("From list_connectors"), on: flag("On or off"), options: { type: "object", description: "Values by option", additionalProperties: { type: "string" } } },
    required: ["key"],
  },
  { name: "remove_connector", title: "Remove a connector", deletes: true, description: "Takes a plugin or a server out of the person's Claude Code, in every folder.", input: { key: text("From list_connectors") }, required: ["key"] },
  {
    name: "sign_in_connector",
    title: "Sign in to a connector",
    description: "Opens the sign-in of a server in the person's browser, or signs out of it.",
    input: { server: text("The server's name from list_connectors"), out: flag("Sign out instead") },
    required: ["server"],
  },
  {
    name: "reload_connectors",
    title: "Reload connectors in open sessions",
    description: "Has the open sessions that do nothing now load what changed. Each then reads its conversation once more in full, which costs usage: only when the person wants it.",
    input: {},
  },
];

/**
 * What the harness runs without asking the person: tools that only look; those that keep the topic's memory, which they
 * see and can undo; and those where mag itself has them say it first.
 */
export const FREE: readonly string[] = TOOLS.filter(t => t.looks || t.free).map(t => t.name);

const str = (args: Args, name: string): string => (typeof args[name] === "string" ? (args[name] as string) : "");
const maybe = (args: Args, name: string): string | undefined => str(args, name).trim() || undefined;

/** The promise's result, or the words for "it goes on without you". */
const patiently = async (work: Promise<string>, later: string): Promise<string> => {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<string>((done) => {
    timer = setTimeout(() => done(later), PATIENCE_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

export const standing = (session: Session, asks: readonly Ask[]): string => {
  if (session.hidden) {
    const stopped = stoppedIn(session);
    return `closed by the person${stopped ? `. ${stoppedNote(stopped)}` : ""}`;
  }
  if (session.status === "needs-you") {
    const ask = asks.find(a => a.session === session.id);
    return `waits for the person${ask ? ` (${ask.tool})` : ""}`;
  }
  if (session.dialog) return "waits for the person: Claude Code has something open in its terminal";
  if (session.status === "working" || session.status === "starting") return "working";
  if (session.missed) return `waits for the person: a message sent there ${session.missed === "lost" ? "did not reach Claude" : "may not have reached Claude"}`;
  if (session.goesOn) return `stopped at the usage limit ${untilAbout(session.goesOn.at)}; then it goes on by itself`;
  if (session.ended) return `stopped: ${endedWords(session.ended).title}`;
  if (isCutByStartingAgain(session)) return `stopped: ${startedAgainWords()}`;
  if (session.failed) return "stopped on an error";
  const behind = (session.background ?? []).map(t => `${t.type} "${t.label}"`);
  const needs = (session.needs ?? []).filter(isOpen);
  if (needs.length > 0) return `its turn ended; proposed to the person: ${needs.map(n => `"${needWords(n)}"`).join("; ")}`;
  return behind.length > 0 ? `its turn ended; still has ${behind.join(", ")}` : "its turn ended";
};

/** The latest messages of a chat, a step in a line, cut from the front when long. */
export const chatText = (chat: Chat, last: number): string => {
  const items = chat.items.filter(i => i.kind !== "left");
  const spoken = items.flatMap((item, i) => (item.kind === "user" || item.kind === "assistant" ? [i] : []));
  const from = spoken.length > last ? spoken[spoken.length - last] ?? 0 : 0;
  const lines = items.slice(from).map((item) => {
    switch (item.kind) {
      case "user":
        // mag's own message begins with its name.
        return isWake(item.text) ? item.text : `Person: ${item.text}`;
      case "assistant":
        return `Agent: ${item.text}`;
      case "tool":
        return `  · ${item.name}${item.summary ? `: ${item.summary}` : ""}`;
      default:
        return `  (${item.text})`;
    }
  });
  // The summary of the last compaction gets the room that what was said leaves.
  const compaction = items.slice(from).map(i => i.kind === "note" && i.compactionSummary !== undefined).lastIndexOf(true);
  const compacted = items.slice(from)[compaction];
  const room = READ_CHARS - lines.join("\n").length - SUMMARY_HEAD.length - "\n…".length;
  if (compacted?.kind === "note" && compacted.compactionSummary && room > SUMMARY_MIN) {
    const { compactionSummary: summary } = compacted;
    lines[compaction] = `${lines[compaction]}\n${SUMMARY_HEAD}${summary.length > room ? `${summary.slice(0, room)}…` : summary}`;
  }
  const whole = lines.join("\n");
  return whole.length > READ_CHARS ? `…${whole.slice(-READ_CHARS)}` : whole;
};

const connectionLine = (c: Connection, state: Connectors): string => {
  const servers = c.servers.map(s => `${s.name}: ${s.state}${s.detail ? ` (${s.detail})` : ""}`);
  const wants = [...c.keys.map(k => `needs ${k} in the environment`), ...c.errors, state.failures[c.key] ?? ""].filter(Boolean);
  return `- ${c.key} · ${c.title} · ${c.origin}${c.on ? "" : " · off"}${servers.length > 0 ? ` · ${servers.join("; ")}` : ""}${wants.length > 0 ? ` · ${wants.join("; ")}` : ""}`;
};

/** What keeps the topic's memory: in plan mode nothing is written. */
const KEEPS: ReadonlySet<string> = new Set(["record_decision", "no_decision", "write_state", "write_context"]);
const WHILE_PLANNING = "Nothing was written or sorted, for this session is in plan mode: the message stays to be sorted, and the same call goes through once the mode is over.";

/** mag's tools for the agent of the session `me`. */
export const agentTools = (deps: AgentToolsDeps, me: Session): ToolServer => {
  const { root, sessions, schedules, connectors } = deps;
  const own = (): PermissionMode => sessions.modeOf(me.id);

  const standingOf = (session: Session): string => standing({ ...session, missed: deps.memory.missed(session.id) || undefined }, deps.asks());

  const topicAt = (path: string): string => {
    const clean = path.replace(/^\/+|\/+$/g, "");
    if (!flatten(scanTopic(root)).some(t => t.path === clean)) throw new Error(`There is no topic "${path}": list_topics has them`);
    return clean;
  };
  const topicOr = (args: Args, name: string, other: string): string => (args[name] === undefined ? other : topicAt(str(args, name)));
  /** The topic a call is about that reads or records: the named one, or the one this session goes by. `instead`: what to do when that one is gone. */
  const topicFor = (args: Args, instead = "name the one this belongs to in `topic`, by its path from list_topics"): string => {
    if (args.topic !== undefined) return topicAt(str(args, "topic"));
    const topic = deps.memory.goesBy(me.id);
    if (topic === null || !existsSync(topicPaths(root, topic).dir)) throw new Error(`Nothing was written: the topic this session goes by is not there any more, and until the session starts again it has no other. So ${instead}`);
    return topic;
  };

  /** Said while this session stands in another topic than the one it goes by: its rules and its files are still those of that one. */
  const stillGoesBy = (): string => {
    const { topic } = sessionAt(me.id);
    const old = deps.memory.goesBy(me.id);
    if (old === topic) return "";
    const by = old === null ? "the topic it started in, which is not there any more" : JSON.stringify(old);
    return `This session stands in ${JSON.stringify(topic)} now. Until it starts again it still reads and records by ${by}`;
  };
  /** The topic a whole file is written in: in the wrong one it would take the place of what stands there, so between two it is named. */
  const topicOfWhole = (args: Args): string => {
    const topic = topicFor(args);
    const still = args.topic === undefined && stillGoesBy();
    if (still) throw new Error(`Nothing was written. ${still}. Send this again with \`topic\`, the one of them it is about.`);
    return topic;
  };

  const sessionAt = (id: string): Session => {
    const found = sessions.list().find(s => s.id === id);
    if (!found) throw new Error(`There is no session "${id}": list_sessions has them`);
    return found;
  };
  const another = (id: string): Session => {
    if (id === me.id) throw new Error("That is this session itself");
    return sessionAt(id);
  };
  const notWorking = (session: Session): Session => {
    if (isGoing(session)) throw new Error(`"${session.name}" is ${standingOf(session)}: interrupt it first, if the person wants that`);
    return session;
  };

  const modeIn = (args: Args): PermissionMode | undefined => maybe(args, "mode") as PermissionMode | undefined;
  const allowed = (mode: PermissionMode | undefined): PermissionMode | undefined => {
    if (mayGive(own(), mode)) return mode;
    throw new Error(
      mode
        ? `This session runs in "${own()}" and cannot give "${mode}", which allows more. The person can set it in mag, or switch this session's mode first`
        : `It has no permission mode of its own, so its runs get what the settings of Claude Code say, which may allow more than this session has ("${own()}"). Give it a mode with save_schedule, or the person can do this in mag`,
    );
  };

  const line = (s: Session, all = sessions.list()): string => {
    const runs = [s.info?.model && modelLabel(s.info.model), s.info?.effort].filter(Boolean).join(" ");
    const owner = ownerOf(s, all);
    const notes = [runs, s.id === me.id ? "this session" : "", s.schedule ? `run of ${s.schedule}` : "", owner ? `child of ${owner}` : ""].filter(Boolean);
    return `- ${s.id} · ${s.topic || "(workspace)"} · "${s.name}" · ${standingOf(s)} · ${s.lastActiveAt}${notes.length > 0 ? ` · ${notes.join(", ")}` : ""}${s.lastMessage ? `\n  ${s.lastMessage}` : ""}`;
  };

  const scheduleText = (s: Schedule): string => {
    const times = s.on && !s.problem ? nextTimes(parseWhen(s.when), new Date(), 3).map(t => t.toLocaleString("en-GB")) : [];
    const runs = runsOf(s, sessions.list()).slice(0, 3);
    return [
      `- ${s.id} · "${s.title}" · ${s.problem ? s.when : whenLabel(s.when)} (${s.when || "no time"}) · ${s.on ? "on" : "off"}`,
      `  runs with: mode ${s.mode ?? "default of the settings"}, model ${s.model ?? "default"}, effort ${s.effort ?? "default"}`,
      ...(s.problem ? [`  cannot run: ${s.problem}`] : []),
      ...(s.held ? ["  held: its permissions changed since the person turned it on; it has to be turned on again"] : []),
      ...(times.length > 0 ? [`  next: ${times.join(", ")}`] : []),
      ...(s.note ? [`  last time: ${s.note}`] : []),
      ...runs.map(r => `  run ${r.id} · ${r.createdAt} · ${standingOf(r)}${r.lastMessage ? ` · ${r.lastMessage}` : ""}`),
      `  file: ${s.file}`,
    ].join("\n");
  };

  const saveSchedule = async (args: Args): Promise<string> => {
    const id = maybe(args, "id");
    const before = id ? schedules.find(id) : null;
    const topic = before?.topic ?? topicOr(args, "topic", me.topic);
    if (!before && !(maybe(args, "title") && maybe(args, "recipe") && args.when !== undefined)) throw new Error("A new schedule needs a title, a recipe and when");
    const given = modeIn(args);
    const mode = given ? allowed(given) : before ? before.mode : own();
    const model = maybe(args, "model") ?? before?.model;
    // What it has already may come back with another change.
    if (model !== before?.model && isUnaskedFable(await modelIn(args, me.id), args)) throw new Error(FABLE_IS_THEIRS);
    const effort = effortIn(args) ?? before?.effort;
    const draft: ScheduleDraft = {
      title: maybe(args, "title") ?? before?.title ?? "",
      when: args.when === undefined ? before?.when ?? "" : str(args, "when"),
      recipe: maybe(args, "recipe") ?? before?.recipe ?? "",
      ...(mode && { mode }),
      ...(model && { model }),
      ...(effort && { effort }),
    };
    const on = args.on === undefined ? (before ? undefined : true) : args.on === true;
    if (on) allowed(mode);
    const saved = schedules.save(topic, draft, id, mayGive(own(), mode));
    if (on !== undefined) schedules.turn(saved, on);
    const alone = mode === "auto" || mode === "bypassPermissions";
    return [
      `Saved.\n${scheduleText(schedules.find(saved))}`,
      ...(alone ? [] : [`Tell the person: in this permission mode${mode ? ` (${modeLabel(mode)})` : ""} a run stops at the first permission and waits for them. They can pick Auto on the schedule's page.`]),
    ].join("\n");
  };

  const addConnector = async (args: Args): Promise<string> => {
    const plugin = maybe(args, "plugin");
    if (plugin) {
      const known = await connectors.search({ text: plugin.split("@")[0] ?? "", all: true, limit: 1000 });
      if (known.others.some(e => e.id === plugin)) {
        throw new Error("That one is from the open directory, where anyone can publish. The person adds it on the Connectors page, after a look at its code");
      }
      if (!known.entries.some(e => e.id === plugin)) throw new Error(`The catalog has no "${plugin}": search_connectors gives the ids`);
      const asks = await connectors.add(plugin);
      const failure = connectors.state().failures[plugin];
      if (failure) throw new Error(failure);
      return asks
        ? `Added. It needs something filled in: ${(await connectors.options(plugin)).filter(o => !o.set).map(o => `${o.key}${o.secret ? " (a secret: the person fills it in on the Connectors page)" : ""}`).join(", ")}`
        : "Added. New sessions have it; reload_connectors gives it to the open ones. If it needs a sign-in, that is open in the browser.";
    }
    const [draft, ...more] = readDrafts(str(args, "server"));
    if (!draft) throw new Error("Give a plugin id, or a server as its guide has it: an address, a `claude mcp add` line, a command or JSON");
    if (more.length > 0) throw new Error("One server at a time");
    const open = fieldsOf(draft.config).filter(f => f.value === "" && (f.hint !== "" || f.required));
    if (open.length > 0) throw new Error(`It still needs ${open.map(f => f.label).join(", ")}. The person pastes the same into the Connectors page and fills that in there`);
    if (!(await connectors.addOwn(draft))) throw new Error(connectors.state().failures[`new:${draft.name}`] ?? "Claude Code did not add it");
    return `Added as ${draft.name}. Sessions started from now on have it.`;
  };

  const updateConnector = async (args: Args): Promise<string> => {
    const key = str(args, "key");
    const options = args.options as Readonly<Record<string, string>> | undefined;
    if (options) {
      const known = await connectors.options(key);
      const bad = Object.keys(options).find(k => !known.some(o => o.key === k));
      if (bad) throw new Error(`It has no option "${bad}": ${known.map(o => o.key).join(", ") || "it has none"}`);
      const secret = known.find(o => o.secret && o.key in options);
      if (secret) throw new Error(`"${secret.key}" is a secret: the person fills it in on the Connectors page`);
      if (!(await connectors.configure(key, options))) throw new Error(connectors.state().failures[key] ?? "It was not saved");
    }
    if (args.on !== undefined) await connectors.turn(key, args.on === true);
    const failure = connectors.state().failures[key];
    if (failure) throw new Error(failure);
    return "Done. New sessions have it; reload_connectors gives it to the open ones.";
  };

  const draw = async (args: Args): Promise<string> => {
    const code = str(args, "code");
    if (code.length > DRAWING_MAX_CHARS) throw new Error(`It is ${code.length} characters long; ${DRAWING_MAX_CHARS} is the most`);
    const wrong = args.as_is === true ? [] : await deps.lookAtDrawing(code);
    if (wrong.length > 0) throw new Error(`Not shown yet:\n${wrong.map(w => `- ${w}`).join("\n")}\nMend it and draw again, or pass as_is when it is meant to be so.`);
    return "Shown in the chat. The person sees it: do not describe it again.";
  };

  const list = (args: Args, name: string): readonly string[] => (Array.isArray(args[name]) ? (args[name] as readonly string[]) : []);
  const amendsIn = (args: Args): readonly { readonly entry: string; readonly now: string }[] =>
    (Array.isArray(args.amends) ? (args.amends as readonly Args[]) : []).map((a) => {
      if (typeof a.entry !== "string" || typeof a.now !== "string") throw new Error("Nothing was written: each of \"amends\" has \"entry\", an id, and \"now\", the whole entry as it reads from now on");
      return { entry: a.entry, now: a.now };
    });
  /** The message of the person with the words the call quotes; null when they said no such thing. */
  const quotedFrom = (args: Args): Message | null => {
    const quote = maybe(args, "quote");
    return quote ? deps.memory.personSaid(me.id, quote) : null;
  };
  /** Why the person's word for it is not there; "" when they said it. */
  const notSaid = (args: Args): string => {
    if (quotedFrom(args)) return "";
    return maybe(args, "quote") ? "Those words are in no message of the person that this could rest on. " : " ";
  };
  /** Puts it before the person, for a press of a button; the same again changes the one that waits. */
  const propose = (what: Pick<Need, "kind" | "text" | "about" | "start" | "target">, why: string): string => {
    const asked = sessionAt(me.id).needs?.find(n => n.kind === what.kind && (n.target ?? n.text) === (what.target ?? what.text));
    const id = asked?.id ?? `p${randomBytes(3).toString("hex")}`;
    sessions.setNeeds(me.id, needs => [...needs.filter(n => n.id !== id), { ...what, id, at: new Date().toISOString() }]);
    return `${why}Proposed to the person as ${id}, not done: they see "${needWords({ ...what, id, at: "" })}" with a button at the end of this chat. mag tells you what they chose. Do not ask it again in your answer.`.trim();
  };
  const effortIn = (args: Args): string | undefined => {
    const effort = maybe(args, "effort");
    if (effort && !EFFORTS.includes(effort)) throw new Error(`"effort" is one of ${EFFORTS.join(", ")}`);
    return effort;
  };
  /** The model that is asked for, with its full name; one that Claude Code does not have is refused, when it says which it has. */
  const modelIn = async (args: Args, session: string): Promise<{ readonly value: string; readonly model: string } | undefined> => {
    const value = maybe(args, "model");
    if (!value) return undefined;
    const models = await deps.modelsOf(session);
    const known = modelNamed(models, value);
    // An older version is not in the list and can still be had.
    const isFullId = value.includes("-");
    if (!known && !isFullId && models.length > 0) throw new Error(`Claude Code has no model "${value}" here. It has ${models.map(m => m.value).join(", ")}`);
    return { value, model: known?.model ?? value };
  };
  const FABLE_IS_THEIRS = "Only the person gives Fable: `quote` has to hold words of a message in which they name it";
  /** Fable, and the words the agent quotes are of no message in which the person names it, also as it sounds. */
  const isUnaskedFable = (model: { readonly model: string } | undefined, args: Args): boolean => {
    // "best" stays an alias while Claude Code does not say which models it has.
    if (!model || !/\bfable\b|^best$/.test(model.model)) return false;
    return !/\bfable\b|фейбл/i.test(quotedFrom(args)?.text ?? "");
  };

  /** What a switch to this model makes the session read again; "" when that costs nothing on top. */
  const costOf = (session: Session, model: string): string => {
    const chat = deps.chatOf(session.id);
    if (!isWarm(chat, Date.now())) return "";
    const price = readingPrice(chat, model);
    return ` Its next answer reads the whole conversation anew: ${tokensLabel(chat.tokens)} tokens${price === undefined ? "" : `, about ${dollarsLabel(price)} at the API prices of ${PRICES_MONTH}`}.`;
  };
  /** Gives the session another model or effort, and says what comes of it; "" when neither is asked for. */
  const repick = async (session: Session, args: Args): Promise<string> => {
    const effort = effortIn(args);
    const model = await modelIn(args, session.id);
    if (!model && !effort) return "";
    if (isUnaskedFable(model, args)) throw new Error(FABLE_IS_THEIRS);
    const other = model && !isSameModel(session.info?.model ?? "", model.model) ? model : undefined;
    if (!other && !effort) return `It runs with ${modelLabel(model?.model ?? "")} already.`;
    const cost = other ? costOf(session, other.model) : "";
    sessions.pick(session.id, { ...(other && { model: other }), ...(effort && { effort }) }, "mag");
    const picked = [model && modelLabel(model.model), effort && `effort ${effort}`].filter(Boolean).join(", ");
    const more = session.status === "closed" ? "" : " Claude Code takes it for new sessions too, where nothing else is picked.";
    return `It goes on with ${picked}.${cost}${more}`;
  };
  const KINDS = { decided: "force", rejected: "dropped", leaning: "leaning" } as const;

  const run: Readonly<Record<string, (args: Args) => string | Promise<string>>> = {
    draw,
    record_decision(args) {
      const section = maybe(args, "section");
      const message = maybe(args, "message");
      const entry = maybe(args, "entry")?.replace(/^\^/, "");
      return deps.memory.record(me.id, {
        decision: str(args, "decision"),
        reason: str(args, "reason"),
        quote: args.yours === true ? "" : str(args, "quote"),
        ...(args.yours === true && { by: "claude" as const }),
        ...((args.place === "project" || args.place === "mag") && { place: args.place }),
        topic: topicFor(args),
        kind: KINDS[(maybe(args, "kind") ?? "decided") as keyof typeof KINDS],
        replaces: list(args, "replaces"),
        amends: amendsIn(args),
        ...(section && { section }),
        ...(message && { message }),
        ...(entry && { entry }),
      }, args.last === true);
    },
    ask_which_holds(args) {
      const other = maybe(args, "other");
      const found = maybe(args, "found");
      const source = maybe(args, "source");
      const date = maybe(args, "date");
      return deps.memory.askWhich(me.id, topicFor({}, "put the two before the person in your answer"), {
        entry: str(args, "entry"),
        why: str(args, "why"),
        proposal: str(args, "proposal"),
        ...(other && { other }),
        ...(found && { found }),
        ...(source && { source }),
        ...(date && { date }),
      });
    },
    no_decision(args) {
      return deps.memory.settle(me.id, list(args, "messages"));
    },
    write_state(args) {
      return deps.memory.writeState(me.id, topicOfWhole(args), str(args, "state"));
    },
    write_context(args) {
      return deps.memory.writeContext(me.id, topicOfWhole(args), str(args, "description"), maybe(args, "summary"));
    },
    list_topics() {
      const own = deps.memory.goesBy(me.id);
      return [
        `Workspace: ${root}`,
        ...flatten(scanTopic(root)).map(t => `- ${JSON.stringify(t.path)} · ${t.title}${t.path === own ? " (this topic)" : ""}${t.summary ? ` · ${t.summary}` : ""}`),
      ].join("\n");
    },
    read_topic(args) {
      const topic = topicAt(str(args, "topic"));
      const files = readTopicFiles(root, topic);
      return `Files in ${files.dir}; sessions run in ${files.cwd}\n\n${deps.memory.startsWith(topic)}`;
    },
    create_topic(args) {
      const folder = maybe(args, "folder");
      const path = createTopic(root, topicOr(args, "parent", ""), str(args, "title"), folder);
      const runs = folder ? resolveCwd(root, path) : "";
      const where = runs ? ` Its sessions run in ${runs}${existsSync(runs) ? "" : ", which is not there yet: until it is, they run in the workspace folder"}.` : "";
      return `Created "${path}".${where} Say what it is about with write_context and \`topic: ${JSON.stringify(path)}\`.`;
    },
    rename_topic(args) {
      const topic = topicAt(str(args, "topic"));
      const before = deps.memory.decisions.titleOf(topic);
      renameTopic(root, topic, str(args, "title"));
      return [`Renamed "${topic}"; its path stays.`, deps.memory.renamed(topic, before)].filter(Boolean).join(" ");
    },
    list_sessions(args) {
      const topic = topicOr(args, "topic", "");
      const all = sessions.list();
      const found = all.filter(s => isWithin(topic, s.topic) && (args.all === true || isLive(s)));
      return found.length > 0 ? found.map(s => line(s, all)).join("\n") : "None.";
    },
    read_session(args) {
      const session = sessionAt(str(args, "session"));
      const last = typeof args.last === "number" ? Math.max(1, args.last) : READ_MESSAGES;
      const words = maybe(args, "find");
      if (words) return foundText(spokenIn(deps.chatOf(session.id).items), words, typeof args.last === "number" ? last : FOUND_MESSAGES);
      return `${line(session)}\n\n${chatText(deps.chatOf(session.id), last) || "Nothing is said yet."}`;
    },
    async start_session(args) {
      const name = maybe(args, "name") ?? "";
      const message = str(args, "message");
      if (!name || !message.trim()) throw new Error("A session starts with a name and a message");
      const fork = args.fork === true;
      const under = maybe(args, "under") ? sessionAt(str(args, "under")) : me;
      if (under.id !== me.id && fork) throw new Error("A copy of this conversation stands under this session: leave `under` out");
      if (under.hidden) throw new Error(`"${under.name}" is closed: nothing goes under it`);
      const isUnderOne = fork || args.topic === undefined || topicAt(str(args, "topic")) === under.topic;
      if (!isUnderOne && maybe(args, "under")) throw new Error(`A session under "${under.name}" is in its topic: leave \`topic\` out`);
      const topic = isUnderOne ? under.topic : topicAt(str(args, "topic"));
      // Never none: the settings of Claude Code may give more than this session has.
      const mode = allowed(modeIn(args) ?? own());
      const effort = effortIn(args);
      const why = maybe(args, "why");
      const asked = await modelIn(args, me.id);
      const agentPick = asked && effort && why ? { model: asked.model, effort, why } : undefined;
      // A fork has the parent's conversation, which another model would read anew.
      if (fork && (asked || effort)) throw new Error("A fork goes on with the model and effort of this session: leave `model`, `effort` and `why` out");
      if (!fork && !agentPick) throw new Error("Pick the `model` and the `effort` this work needs, and say `why` in a few words");
      const options = { ...(mode && { mode }), ...(asked && { model: asked.value }), ...(effort && { effort }), ...(isUnderOne && { parent: under.id, fork }) };
      const unsaid = notSaid(args) || (isUnaskedFable(asked, args) ? "The person did not name Fable there. " : "");
      if (unsaid) return propose({ kind: "start", text: name, about: str(args, "about"), start: { topic, message, options, ...(agentPick && { agentPick }) } }, unsaid);
      if (sessions.list().filter(s => s.by && isGoing(s)).length >= AGENT_STARTED_MAX) {
        throw new Error(`${AGENT_STARTED_MAX} sessions that agents started are working already: wait for one of them`);
      }
      const words = quotedFrom(args);
      const started = sessions.start(topic, message, options, {
        name,
        by: me.id,
        ...(agentPick && { agentPick }),
        ...(words && { asked: { session: words.session, message: words.id } }),
      });
      // They said it in words instead of pressing the button.
      sessions.setNeeds(me.id, needs => needs.filter(n => n.kind !== "start" || n.text !== name));
      return [`Started ${started.id} in ${topic || "the workspace"}. You are told here when its turn ends.`, deps.memory.behind(topic)].filter(Boolean).join("\n");
    },
    send_message(args) {
      const target = another(str(args, "session"));
      const message = str(args, "message").trim();
      if (!message) throw new Error("The message is empty");
      if (/^\/(?:model|effort)\b/.test(message)) throw new Error("update_session gives a session another model or effort");
      if (target.hidden) throw new Error(`"${target.name}" is closed, and only the person opens it again: update_session with \`active\` and their words does it, or asks them`);
      if (target.info?.mode === "bypassPermissions" && own() !== "bypassPermissions") {
        throw new Error(`"${target.name}" does anything without asking, and this session may not: the person writes to it themselves`);
      }
      sessions.send(target.id, message.startsWith("/") ? message : `[Written by the agent of the session "${me.name}", not by the person]\n\n${message}`, "agent", me.id);
      if (target.status === "needs-you" || target.dialog) return "It goes in once the person has answered what the session asks.";
      return isUnder(me, target.id, sessions.list()) ? "Sent." : "Sent. You are told here when its turn ends.";
    },
    async interrupt_session(args) {
      const isBack = await sessions.interrupt(another(str(args, "session")).id);
      return isBack ? "Interrupted before it began to answer: it does not have its last message in the conversation any more." : "Interrupted.";
    },
    async update_session(args) {
      const session = sessionAt(str(args, "session"));
      const topic = args.topic === undefined ? undefined : topicAt(str(args, "topic"));
      const given = modeIn(args);
      const mode = given && allowed(given);
      if (args.active === false) notWorking(another(session.id));
      if (args.model !== undefined || args.effort !== undefined) another(session.id);
      const switched = await repick(session, args);
      if (maybe(args, "name")) sessions.rename(session.id, str(args, "name"));
      if (topic !== undefined) sessions.move(session.id, topic);
      const turns = args.active !== undefined && (args.active === true) === (session.hidden === true);
      const unsaid = turns ? notSaid(args) : "";
      if (turns && !unsaid) {
        if (args.active === false) sessions.putAway(session.id);
        else sessions.bringBack(session.id);
      }
      const proposed = unsaid ? propose({ kind: args.active === false ? "close" : "open", text: session.name, target: session.id }, unsaid) : "";
      // One the person may leave closed stays in the mode they left it in.
      const isStillClosed = unsaid !== "" && args.active === true;
      const got = isStillClosed ? undefined : mode && (await sessions.mode(session.id, mode));
      const unchanged = isStillClosed
        ? "Its permission mode is as it was: switch it once they have opened it."
        : `Its permission mode is "${got || "unknown"}": it cannot be switched while the session starts or asks something, nor to a mode Claude Code does not offer there.`;
      const hasOther = got === mode ? "" : unchanged;
      const still = session.id === me.id && topic !== undefined && stillGoesBy();
      const nowNamed = still ? `${still}: what belongs to ${JSON.stringify(topic)} is written with \`topic: ${JSON.stringify(topic)}\`.` : "";
      return [proposed, switched, hasOther, nowNamed].filter(Boolean).join("\n") || "Done.";
    },
    async delete_session(args) {
      const session = notWorking(another(str(args, "session")));
      const unsaid = notSaid(args);
      if (unsaid) throw new Error(`${unsaid}Nothing was deleted: ask them, or close it instead`);
      try {
        await deps.deleteSession(session.id);
      } catch (error) {
        if (sessions.list().some(s => s.id === session.id)) throw error;
        return "Deleted, but not all of it could go to the Trash: mag tries again when it opens.";
      }
      return "Deleted; its conversation is in the Trash.";
    },
    list_schedules(args) {
      const topic = topicOr(args, "topic", "");
      const found = schedules.list().filter(s => isWithin(topic, s.topic));
      return found.length > 0 ? found.map(scheduleText).join("\n") : "None.";
    },
    save_schedule: saveSchedule,
    run_schedule(args) {
      const schedule = schedules.find(str(args, "id"));
      // What the person turned on has their word for its permissions.
      if (!schedule.on) allowed(schedule.mode);
      const started = deps.runSchedule(schedule.id);
      return `Started ${started.id}. read_session shows how it goes.`;
    },
    async delete_schedule(args) {
      await deps.deleteSchedule(schedules.find(str(args, "id")).id);
      return "Deleted; its file is in the Trash.";
    },
    list_connectors(args) {
      return patiently(
        (async () => {
          if (args.check === true || !connectors.state().checkedAt) await connectors.refresh();
          const state = connectors.state();
          if (state.error) throw new Error(state.error);
          return [...state.connections.map(c => connectionLine(c, state)), ...state.notes].join("\n") || "Nothing is connected.";
        })(),
        "Still checking: call it again in a moment.",
      );
    },
    search_connectors(args) {
      return patiently(
        connectors.search({ text: str(args, "query"), all: true, limit: 15 }).then(found =>
          [
            ...found.entries.map(e => `- ${e.id} · ${e.title}${e.service ? " · connects a service" : ""} · ${e.description}`),
            ...found.others.slice(0, 5).map(e => `- ${e.id} · open directory: only the person can add it · ${e.description}`),
          ].join("\n") || "Nothing is called that. If the service has an MCP server, add_connector takes its address."),
        "Still reading the catalog: call it again in a moment.",
      );
    },
    add_connector(args) {
      return patiently(addConnector(args), "Still being added: list_connectors will show it.");
    },
    update_connector(args) {
      return patiently(updateConnector(args), "Still being changed: list_connectors will show it.");
    },
    remove_connector(args) {
      return patiently(
        connectors.remove(str(args, "key")).then(() => {
          const failure = connectors.state().failures[str(args, "key")];
          if (failure) throw new Error(failure);
          return "Removed.";
        }),
        "Still being removed: list_connectors will show it.",
      );
    },
    async sign_in_connector(args) {
      const server = str(args, "server");
      if (!connectors.state().connections.some(c => c.servers.some(s => s.name === server))) throw new Error(`There is no server "${server}": list_connectors has them`);
      if (args.out === true) {
        await connectors.signOut(server);
        return "Signed out.";
      }
      connectors.signIn(server);
      return "The sign-in is open in the person's browser; list_connectors shows when it is done.";
    },
    reload_connectors() {
      return `Asked ${deps.reloadConnectors()} sessions to reload.`;
    },
  };

  return {
    instructions: INSTRUCTIONS,
    tools: TOOLS,
    async call(name, args) {
      const tool = run[name];
      if (!tool) throw new Error(`mag has no tool "${name}"`);
      if (KEEPS.has(name) && deps.memory.plans(me.id)) throw new Error(WHILE_PLANNING);
      return tool(args);
    },
    refused(name, args) {
      // A call that only came too early leaves nothing behind: the same one sorts its message later.
      if (name !== "record_decision" || args.yours === true || deps.memory.plans(me.id)) return "";
      const message = maybe(args, "message");
      const entry = maybe(args, "entry")?.replace(/^\^/, "");
      return deps.memory.refuse(me.id, { quote: str(args, "quote"), ...(message && { message }), ...(entry && { entry }) });
    },
  };
};
