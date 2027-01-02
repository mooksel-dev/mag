import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { inWords } from "../shared/pictures.ts";
import { isCutOffByMag, lastLines, whyEnded, MID_TURN, type CutOff, type Ended, type LeftToPerson } from "../shared/process-end.ts";
import { EMPTY_INFO, footerInfo, infoFromHook, isMode, isOffered, modelToKeep, runsWith, stripAnsi } from "../shared/session-info.ts";
import { backgroundAfter, comesBack, failedAfter, GOES_ON, isNobodys, isSentAgents, nextStatus, opensAnother, saidLine, statusAfterSentAgent, unreadAfter } from "../shared/status.ts";
import { afterSending, draftAfter, emptying, isDrafting, isPressed, NO_DRAFT, PART, PUT_ASIDE, type Draft } from "../shared/draft.ts";
import { isWake } from "../shared/ends.ts";
import { isNothingNeeded } from "../shared/nothing-needed.ts";
import type { Author, Message, PutLine } from "../shared/journal.ts";
import { lesserMode } from "../shared/schedule.ts";
import { movedPath } from "../shared/tree.ts";
import type { AgentPick, AskedIn, HookEvent, Need, PermissionMode, Repick, Session, SessionInfo, StartedFrom, StartOptions, StoredSession } from "../shared/types.ts";
import { isRefusedAt, whyNotAnyMore, type GoesOn, type LeftAtLimit } from "../shared/usage-limit.ts";
import { draftOn, hasDialog, hasPrompt, promptOn, showsText, type Screen } from "../shared/screen-ask.ts";
import type { Went } from "./ends.ts";
import { goBackIn } from "./go-back.ts";
import { KEY_ENV, SESSION_ENV } from "./hook-server.ts";
import { isCommand, isOwnCommand } from "./journal.ts";
import { failedProc, runProc, type Proc } from "./proc.ts";
import { screenAfter, type Size } from "./screen.ts";
import { forgetRemoval, noteRemoval } from "./removals.ts";
import { asSeen, markDeleted, readList, rowsToShow, rowsToWrite, writeList } from "./session-file.ts";
import { commandOf } from "./login-shell.ts";

// The sessions of a workspace. Each is the harness's own interactive session (claude) in a pseudo-terminal; mag keeps
// only which topic it belongs to, its harness id and folder to resume it, and the status its hooks report. The list
// lives in <workspace>/.mag/sessions.json; the conversations themselves stay where the harness keeps them.
//
// The person never starts or stops a process: a session is created by its first message, and one whose process is
// gone is resumed by the next message (or by opening its terminal), or by mag when it was mag that cut it off. Closing a session (putAway here: "closed" is the
// status of one without a process) ends its process and hides it; its conversation stays where the harness keeps it.
// Deleting one takes it off the list for good.

type SessionRecord = StoredSession;

type SessionsDeps = {
  readonly root: string;
  readonly settings: string;
  /** mag's own tools for the session's agent, as --mcp-config takes them. */
  readonly tools: string;
  cwdOf(topic: string): string;
  /** The title the harness gave the session; "" while it has none. */
  harnessTitle(resumeId: string, cwd: string): string;
  /** When the harness last wrote to that conversation; 0 when it has none by this id (it deletes old ones). */
  writtenAt?(resumeId: string, cwd: string): number;
  /** No other mag has the workspace open: what the file says is at work was cut off. */
  readonly alone?: boolean;
  readonly lastOpenAtMs?: number;
  /** Something the person has to know that is about no session of its own. */
  onNotice?(text: string): void;
  /** How long the harness may take to say that it took a message; for tests. */
  readonly takenMs?: number;
  /** How long a session may be silent after mag had it go on once the usage limit was over; for tests. */
  readonly goesOnMs?: number;
  /** How many compactions of the session came to an end, as its transcript has it. */
  compactions?(id: string): number;
  onData(id: string, data: string): void;
  onChange(sessions: readonly Session[]): void;
  /** The session's process ended. */
  onExit?(id: string): void;
  /**
   * A message is about to go into the session: written down first, and that mag holds it, so that a crash or a dead
   * process cannot lose it. Returns its id.
   */
  onSay?(session: Session, text: string, by: Author, from?: string): string;
  /**
   * A message is held back, or is handed to the harness right after this. `after`: the count of its last such line, as
   * this mag knows it. Returns the count of this one, or false when another mag has the message: it is not sent then.
   */
  onPut?(id: string, message: string, k: PutLine["k"], after: number): number | false;
  /** Whether the harness took the first message of this session: what it took over counts from then on. */
  tookFirst?(id: string): boolean;
  /** The text of the message that was stopped at this time before its answer began, which is no longer in the conversation; "" for none. */
  takenBack?(id: string, at: number): string;
  /** What was said from this message on, the latest first and it last; nothing when one cannot go back to it. */
  promptsFrom?(id: string, message: string): readonly string[];
  /** The session's process ended by itself; `status`: what it was at. Whether anything ended with it is not for this file to say. */
  onDied?(id: string, status: Session["status"], went: Went): void;
  /** The person, or an agent, had a session start again, or stopped one that mag was about to have go on. */
  onStopped?(id: string, status: Session["status"], went?: Went): void;
  /** Whether its process goes by another topic than the one the session stands in since. */
  goesByAnother?(id: string): boolean;
  /** It was to go on by itself after the usage limit, and does not: something else decided. */
  onGoesOnNoMore?(id: string, was: GoesOn): void;
  /** The usage limit would have refused its next turn, and does not any more: it has another model. */
  onRefusedNoMore?(id: string): void;
  /** The person put it away. */
  onPutAway?(id: string, status: Session["status"], went: Went): void;
  /** It was closed by the person, and is not any more. */
  onOpenAgain?(id: string): void;
  /** It is about to be deleted, with all that is written down of it. */
  onRemove?(id: string, status: Session["status"], went: Went): void;
  /** It is deleted, by this mag or by another one. */
  onDeleted?(id: string): void;
};

const SNAPSHOT_LIMIT = 400_000;
/** A terminal's size until it is shown. */
const START_SIZE: Size = { cols: 120, rows: 32 };
/** Resets a terminal: what the process before left on its screen is gone. */
const CLEAR_TERMINAL = "\x1bc";
/** How much of the terminal's latest output is read for its footer (mode, effort). */
const FOOTER_TAIL = 4000;
/** Shift+Tab, as the terminal sends it. */
const SHIFT_TAB = "\x1b[Z";
const MODE_STEP_MS = 350;
/** default, acceptEdits, plan, auto, bypass: at most this many presses go round. */
const MODE_STEPS = 6;
let chosenClaude = "";
/** The person's own choice of a claude, from mag's settings; "" for none. MAG_CLAUDE goes before it. */
export const chooseClaude = (path: string) => {
  chosenClaude = path;
};
/** The claude to run: by path, or the name that PATH is asked for. */
export const claudeBin = (): string => process.env.MAG_CLAUDE || chosenClaude || "claude";

/**
 * node-pty's prebuilt spawn-helper comes without its exec bit from some installs (pnpm among them), and then every
 * spawn fails with "posix_spawnp failed". Put the bit back once, before the first session.
 */
export const fixSpawnHelper = () => {
  if (process.platform === "win32") return;
  // In the packaged app it lies beside the archive, not in it.
  const dir = dirname(createRequire(import.meta.url).resolve("node-pty/package.json")).replace("app.asar/", "app.asar.unpacked/");
  const helpers = [
    join(dir, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper"),
    join(dir, "build", "Release", "spawn-helper"),
  ];
  for (const helper of helpers) {
    if (existsSync(helper) && (statSync(helper).mode & 0o111) === 0) chmodSync(helper, 0o755);
  }
};

/** Variables that send a program's requests through a proxy. */
const PROXIES: readonly string[] = ["http_proxy", "HTTP_PROXY", "https_proxy", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"];
/** mag's hooks and tools are on this computer: through a proxy they would not get back here. */
const HERE = "127.0.0.1,localhost";

const pastProxy = (env: Readonly<Record<string, string>>): Record<string, string> => {
  if (!PROXIES.some(name => env[name])) return {};
  const not = [env.NO_PROXY ?? env.no_proxy, HERE].filter(Boolean).join(",");
  return { NO_PROXY: not, no_proxy: not };
};

// Set by a running harness session for its own children. When mag itself was started from inside one (a terminal
// where claude runs, a Claude Code session), a session mag starts would take them as its own and break: no login,
// no transcript.
const NESTED_MARKER = "CLAUDECODE";
const NESTED_PATTERNS: readonly RegExp[] = [/^CLAUDECODE$/, /^CLAUDE_/, /^AI_AGENT$/, /^MCP_/];
// The person's own, also there: where their requests go and where their harness keeps its files. Without the address of
// a gateway a session would send the gateway's key to Anthropic. Nothing brings these back: what mag has in its own
// environment is all that a session gets.
const OWN_PATTERNS: readonly RegExp[] = [/^CLAUDE_CODE_(USE|SKIP)_/, /^CLAUDE_CONFIG_DIR$/];

const leftByParent = (name: string): boolean =>
  NESTED_PATTERNS.some(p => p.test(name)) && !OWN_PATTERNS.some(p => p.test(name));

/** The environment for a session: the app's own, without what a parent harness session left in it. */
export const sessionEnv = (
  env: Readonly<NodeJS.ProcessEnv>,
  extra: Readonly<Record<string, string>>,
): Record<string, string> => {
  const nested = env[NESTED_MARKER] !== undefined;
  const kept = Object.entries(env).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined && !(nested && leftByParent(entry[0])),
  );
  const own = Object.fromEntries(kept);
  return { ...own, ...pastProxy(own), ...extra };
};

/** What is typed between two PARTs: the break of a line, or some characters of it. */
const RUNS = /\n|[^\n]{1,50}/gu;
/** So much a terminal holds while the harness does not read. Of more it could read a part, with the end in the middle of a key. */
const PORTION_BYTES = 1000;
/** Longer than anyone types: that goes in as the paste it is. */
const BY_HAND_MAX = 30_000;
/** No PART before it: with one, an Enter that is read in one go with the words would be a key by itself, and a yes to a question that has just come up. */
const ENTER = `\r${PART}`;

type Typed = {
  readonly text: string;
  /** The person's own words. */
  readonly own: boolean;
  /** Its id in the journal. */
  readonly id: string | undefined;
  /** The `n` of its last line there on where mag has it. */
  readonly n: number;
  /** It has the session go on after the usage limit: it is typed only while the session is as it was refused then. */
  readonly refusal?: GoesOn;
};

/** A message to send; with the id it has in the journal when it was said before. */
type Outgoing = { readonly text: string; readonly by: Author; readonly from?: string; readonly id?: string; readonly put?: Message["put"] };

/**
 * With these at the end of a message its Enter would not send it: for the name of a file or a command the harness has a
 * list open, where it is a pick, and behind a backslash it is a new line. Nor is "?" alone taken for words. A space after
 * them helps. A command that is the whole message runs as it is.
 */
const KEEPS_ENTER = /(^|\s)@(\S*|"[^"\n]*")$|\s\/\S*$|\\$|^\?$/;

// eslint-disable-next-line no-control-regex
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f\x80-\x9f]/g;
/** Marks of a text's direction, which nobody sees: the harness takes them out and has Enter pressed once more. */
const DIRECTIONS = /\p{Bidi_Control}/gu;

/** A message as text only: a control character in it would be a key pressed in the harness, or the end of the paste. */
export const asText = (text: string): string => text.replace(/\r\n?/g, "\n").replace(CONTROLS, "").replace(DIRECTIONS, "");

/**
 * A message as it is typed, in portions. One of the person's goes in key by key: the harness marks a long paste as somebody
 * else's text, which it is not. One of an agent or of mag goes in as the paste it is, but for a command.
 */
const portionsOf = ({ text: said, own }: Typed): readonly string[] => {
  const words = asText(said);
  const text = KEEPS_ENTER.test(words) ? `${words} ` : words;
  const isPaste = own ? text.length > BY_HAND_MAX : !isCommand(text);
  if (isPaste) return [`\x1b[200~${text}\x1b[201~`];
  return (text.match(RUNS) ?? []).reduce<readonly string[]>((portions, run) => {
    const last = portions.at(-1);
    if (last === undefined) return [run];
    const next = `${PART}${run}`;
    return Buffer.byteLength(last + next) > PORTION_BYTES ? [...portions, next] : [...portions.slice(0, -1), last + next];
  }, []);
};

/** Open are the sessions worked with here: not one put away, nor an imported one that has not run here yet. */
export const startsHidden = (s: Session): boolean => s.hidden === true || !s.info;

/** Something is asked of it that is not done. */
const AT_WORK: ReadonlySet<Session["status"]> = new Set(["starting", "working", "needs-you"]);
/** From the harness's word that it started until its prompt takes text. */
const DRAWN_MS = 800;
/** From a message to the next one: a draft that was put aside comes back a moment after the message, and would go with one that is typed before that. */
const TYPE_GAP_MS = 600;
/** How often the screen is looked at for what was typed. */
const SHOWN_LOOK_MS = 8;
/**
 * What does not show as it was typed counts as read this long after something was drawn: another version may draw it in
 * another way. Sooner that says nothing, as it may have been on its way before the keys were read.
 */
const UNSHOWN_MS = 10_000;

/** How long the harness's screen has to stand still before it is looked at, and between two looks at one that has a dialog. */
const LOOK_MS = 300;
/** How long the harness takes at most to draw its screen anew. */
const DRAWING_MS = 60;
/** A prompt that was given a message says so within a moment, on a busy computer within seconds. This long without a word, and it did not take it. */
const TAKEN_MS = 20_000;
/** What the clock and a look at the screen may add to that. */
const AFTER_MS = 1000;

/** How long a process that was told to end may take before it is killed. */
const END_MS = 3000;

/** How long after an Esc the harness is given to say the turn ended. */
const INTERRUPT_MS = 1500;

/** From the harness's word that a turn was stopped until its prompt and its transcript are as they stay. */
const STOPPED_MS = 250;

/** How often a session is looked at that has to be free before its conversation goes back. */
const FREE_LOOK_MS = 50;

/** How often the transcript is asked whether a compaction is over: of one that was cancelled the hooks say nothing. */
const COMPACT_LOOK_MS = 1000;

/** How long after its start a session may take to begin on its first message. */
const OPENING_MS = 20_000;

/** The command that switches the model, and how long after it was sent the harness may take to come to it. */
const SWITCHES = /^\/model\s+\S/;
const SWITCH_MS = 30_000;

/** How often a session that starts is looked at: whether it asks something first, or started without mag hearing it. */
const START_LOOK_MS = 1000;
/** The harness says that it started within a moment. This long without that, and its prompt there: mag does not hear it. */
const DEAF_MS = 8000;
/** A start this long with nothing to be seen of it: the person had better look themself. */
const START_MAX_MS = 45_000;
/** The line on the keys under a question. The harness moves the cursor instead of writing some of its spaces. */
const ASKS_KEYS = /\benter\s*to\s*[a-z]+|\besc\s*to\s*(?!interrupt)[a-z]+/i;

/** The harness's names for the permission modes on its command line. */
const MODE_FLAGS: Readonly<Record<PermissionMode, string>> = {
  default: "manual",
  acceptEdits: "acceptEdits",
  plan: "plan",
  auto: "auto",
  bypassPermissions: "bypassPermissions",
};

/** What mag itself knows about a session it starts, over what the person picks. */
export type StartedBy = {
  readonly name?: string;
  readonly schedule?: string;
  /** A run the person asked for, not the clock. */
  readonly hand?: boolean;
  readonly by?: string;
  readonly proposal?: string;
  readonly agentPick?: AgentPick;
  readonly asked?: AskedIn;
  /** The person had it go on from another session, or take the place of one. */
  readonly source?: StartedFrom;
};

/** How a session's process starts: new, on with its own conversation, or with a copy of its parent's. */
type Launch =
  | { readonly kind: "new" }
  | { readonly kind: "resume" }
  | { readonly kind: "fork"; readonly from: string };

export const launchArgs = (
  record: Pick<StoredSession, "name" | "resumeId" | "untitled">,
  launch: Launch,
  options: StartOptions = {},
): readonly string[] => [
  ...(launch.kind === "new"
    ? ["--session-id", record.resumeId]
    : launch.kind === "resume"
      ? ["--resume", record.resumeId]
      : ["--resume", launch.from, "--fork-session", "--session-id", record.resumeId]),
  // A name given here keeps the harness from finding a title itself.
  ...(record.untitled ? [] : ["--name", record.name]),
  ...(options.model ? ["--model", options.model] : []),
  ...(options.effort ? ["--effort", options.effort] : []),
  ...(options.mode ? ["--permission-mode", MODE_FLAGS[options.mode]] : []),
];

/** What it loses when mag goes, or when it is closed. */
const cutOffOf = ({ status, background = [], hidden, ended, startsFrom }: SessionRecord): CutOff | null => {
  if (hidden || status === "closed") return null;
  // It was about to go on after the last time, and the harness had not been told yet.
  if (ended?.was) return ended.was;
  const at = startsFrom ?? { status, background };
  return AT_WORK.has(at.status) || at.background.length > 0 ? at : null;
};

/** Its process ends now: a run in the middle of a turn did not get to that turn's answer, whatever it said last. */
const cutNow = (s: SessionRecord, status: Session["status"] = s.status): Pick<SessionRecord, "turnsCutAt"> =>
  s.schedule && (status === "working" || status === "needs-you") ? { turnsCutAt: [...(s.turnsCutAt ?? []), new Date().toISOString()] } : {};

/** As it is once mag is gone. */
const withoutMag = (s: SessionRecord, at: string): SessionRecord => {
  const was = cutOffOf(s);
  return { ...s, ...cutNow(s), status: "closed", background: [], startsFrom: undefined, ...(was && { ended: { why: "mag", said: "", at, was } }) };
};

/** One that was to go on by itself after the usage limit does not. What stopped with its process meanwhile is no reason to go on either. */
const leftAtLimit = (s: SessionRecord, why?: LeftAtLimit): SessionRecord => ({ ...s, goesOn: undefined, leftAtLimit: why, ended: undefined });

/** Whatever changed in it, one that waits for the usage limit does so only as it was refused. */
const asRefused = (s: SessionRecord): SessionRecord => {
  const why = whyNotAnyMore(s);
  return why ? leftAtLimit(s, why) : s;
};

const leaveToPerson = (s: SessionRecord, why: LeftToPerson): SessionRecord => ({ ...s, status: "closed", ...(s.ended && { ended: { ...s.ended, leftToPerson: why } }) });

/** A crash this soon after mag had a session go on may be of that session's making: it is not tried again. */
const SOON_MS = 5 * 60_000;

/** A session as it is when mag starts: "starting" when mag has it go on by itself (haveItGoOn). */
const atMagStart = (s: SessionRecord, lastOpenAtMs: number): SessionRecord => {
  const hadItGoOnAt = s.magHadItGoOnAt;
  const wasWaiting = s.ended !== undefined && (hadItGoOnAt === undefined || hadItGoOnAt <= s.ended.at);
  // Its row still says what it did: mag crashed.
  const wasRunning = s.status !== "closed" && !wasWaiting;
  const next = wasRunning ? withoutMag(s, s.lastActiveAt) : { ...s, status: "closed" as const, background: [] };
  // It goes on when the usage limit is over, not because mag was closed.
  if (next.goesOn) return next;
  if (!next.ended || !isCutOffByMag(next.ended) || next.ended.leftToPerson || next.hidden) return next;
  if (wasRunning && hadItGoOnAt !== undefined && lastOpenAtMs - Date.parse(hadItGoOnAt) < SOON_MS) return leaveToPerson(next, "crashed-soon");
  if (next.ended.was === undefined && Date.parse(next.ended.at) < lastOpenAtMs) return leaveToPerson(next, "older");
  return { ...next, status: "starting", ended: { ...next.ended, was: next.ended.was ?? MID_TURN } };
};

/** Up to 0.1.1 a topic had one chat of its own, named as the topic. It is a session like any other now. */
const asSession = ({ chat, ...record }: SessionRecord & { readonly chat?: true }): SessionRecord =>
  chat ? { ...record, name: "Topic chat" } : record;

/** Nothing runs in this mag when it starts: every session is closed until it is opened again, or goes on by itself. */
const atStart = (rows: readonly SessionRecord[], alone: boolean, lastOpenAtMs: number): readonly SessionRecord[] =>
  rows
    .map(asSession)
    .map(s => ({ ...s, hidden: startsHidden(s) }))
    .map(s => (alone ? atMagStart(s, lastOpenAtMs) : { ...s, status: "closed", background: [] }));

/** A session's name from a text: its first line, cut short; "" for no text. */
export const nameFrom = (text: string): string => {
  const line = inWords(text).split("\n").map(l => l.trim()).find(l => l.length > 0) ?? "";
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
};

/** Only these begin a conversation or a turn in it: any other event may come late, from one that is over. */
const OPENS: ReadonlySet<string> = new Set(["SessionStart", "UserPromptSubmit"]);

const isOther = (record: SessionRecord, event: HookEvent): boolean =>
  OPENS.has(event.hook_event_name) && !isSentAgents(event) && Boolean(event.session_id) && event.session_id !== record.resumeId;

const publicView = (record: SessionRecord): Session => {
  const { resumeId: _resumeId, earlier: _earlier, cwd: _cwd, untitled: _untitled, picked: _picked, nextModel: _nextModel, nextMode: _nextMode, lost: _lost, magHadItGoOnAt: _magHadItGoOnAt, startsFrom: _startsFrom, ...session } = record;
  return session;
};

/** Where the harness keeps a session's conversation. */
type Where = {
  readonly resumeId: string;
  readonly cwd: string;
  /** Its ids before /clear, the oldest first. */
  readonly earlier: readonly string[];
  /** The conversation it began anew with, because the harness no longer had the one before; "" for none. */
  readonly lost: string;
};

export type Sessions = ReturnType<typeof createSessions>;

export const createSessions = (deps: SessionsDeps) => {
  const inFile = readList<SessionRecord>(deps.root);
  let list: readonly SessionRecord[] = atStart(inFile.rows, deps.alone ?? false, deps.lastOpenAtMs ?? 0);
  if (inFile.broken) deps.onNotice?.(`The list of sessions could not be read, so mag begins a new one. What was there is kept in ${inFile.broken}`);
  let deleted = inFile.deleted;
  /** The file's rows as this mag last read or wrote them, to tell what another mag changed. */
  let seen = asSeen(inFile.rows);
  const ptys = new Map<string, Proc>();
  const takenMs = deps.takenMs ?? TAKEN_MS;
  const output = new Map<string, string>();
  /**
   * Messages sent while the session was starting or asking something, typed once it goes on: at a question the
   * harness's prompt takes keys as answers, so a message that starts with "1" would allow a command.
   */
  const queued = new Map<string, readonly Typed[]>();
  /** What the person has typed in the terminal and not sent. */
  const drafts = new Map<string, Draft>();
  /** The person's keys in the terminal since the harness last drew something: it may not have read them. */
  const unechoed = new Map<string, string>();
  /** Who waits to hear what became of the message whose turn they stop. */
  const stopping = new Map<string, (isBack: boolean) => void>();
  /** The sessions whose turn mag began, to pass on what ended. */
  const woken = new Set<string>();
  /** Sessions whose harness has not said yet that it is ready: what is typed now would answer its first question. */
  const booting = new Set<string>();
  /** Sessions launched with a message the harness has not taken yet. */
  const opening = new Set<string>();
  /** The latest stretch of each terminal's output, read for its footer. */
  const tails = new Map<string, string>();
  /**
   * What each session's process shows mag's tools to say who it is. New with every start and kept in no file: a
   * session cannot act as another one, which may be allowed more.
   */
  const keys = new Map<string, string>();
  /** What each session did when it began to ask the person something: it is there again once that is past. */
  const askedIn = new Map<string, Session["status"]>();
  /** The permission mode each session's hooks said last. */
  const saidModes = new Map<string, PermissionMode>();
  /** When the next message may be typed there. */
  const freeAt = new Map<string, number>();
  /** The sessions something is typed into now. */
  const typedInto = new Set<string>();
  /** The size of each terminal that is not the one it starts with. */
  const sizes = new Map<string, Size>();
  /** The sessions whose conversation goes back now: what is typed there would go into the harness's menu. */
  const goingBack = new Set<string>();
  /** The sessions whose conversation went back, or lost a message that was stopped: their transcript has that only with the next message. */
  const wentBack = new Set<string>();
  /** The sessions whose process ends for another one, and what was sent there meanwhile. */
  const startingAgain = new Map<string, readonly Typed[]>();
  /** The sessions mag gave a /model to, and when. */
  const switching = new Map<string, number>();
  /** The model each session had until its last switch. */
  const switchedFrom = new Map<string, string>();

  /** Sessions that compact their conversation now because the person asked, and since when. */
  const compacting = new Map<string, string>();
  /** Sessions whose harness said in the middle of its work that it ends: somebody killed it, or it broke. */
  const cutOff = new Set<string>();
  /** What each session was at when its harness said that it ends: its row says nothing of that any more. */
  const leaving = new Map<string, CutOff>();

  /** Sessions whose harness shows something of its own in the place of its prompt: Enter there answers it. */
  const dialogs = new Set<string>();
  /** The next look at each session's screen. */
  const looks = new Map<string, NodeJS.Timeout>();
  /** When each session's process was started. */
  const launched = new Map<string, string>();
  /** Since when each session can have taken the message it was given last. */
  const typedAt = new Map<string, number>();

  /** The messages each session's process was handed, or that are held for it, by their ids in the journal. */
  const carried = new Map<string, ReadonlySet<string>>();
  /** Those of them it was handed since anything was last heard from it. */
  const unheard = new Map<string, readonly Typed[]>();

  /** Of a process that is gone nothing is left. */
  const forget = (id: string) => {
    for (const kept of [keys, askedIn, saidModes, booting, opening, queued, drafts, unechoed, tails, freeAt, typedInto, switching, switchedFrom, compacting, cutOff, leaving, woken, sizes, dialogs, launched, typedAt, carried, unheard, wentBack, startingAgain]) kept.delete(id);
    clearTimeout(looks.get(id));
    looks.delete(id);
  };

  /** The processes that were told to end, until they did. */
  const ending = new Map<string, Promise<void>>();

  /** Ends the session's process, if it runs; done when the process is gone. */
  const end = (id: string): Promise<void> => {
    const pty = ptys.get(id);
    takeBack(id);
    ptys.delete(id);
    output.delete(id);
    forget(id);
    deps.onExit?.(id);
    if (!pty) return Promise.resolve();
    const ended = new Promise<void>((done) => {
      const force = setTimeout(() => pty.kill("SIGKILL"), END_MS);
      pty.onExit(() => {
        clearTimeout(force);
        ending.delete(id);
        done();
      });
      pty.kill();
    });
    ending.set(id, ended);
    return ended;
  };

  /** Brings the list and the file together. This mag speaks for the sessions it runs and those it just changed. */
  const sync = (changed: readonly string[] = []) => {
    const file = readList<SessionRecord>(deps.root);
    // The file's order first, so that two mags do not keep rewriting each other's.
    deleted = new Set([...file.deleted, ...deleted]);
    const gone = [...new Set([...list.map(r => r.id), ...ptys.keys()])].filter(id => deleted.has(id));
    const kept = (r: SessionRecord) => !deleted.has(r.id);
    const mine = new Set([...ptys.keys(), ...changed]);
    const rows = file.rows.filter(kept);
    const own = list.filter(kept);
    const next = rowsToWrite(rows, own, mine);
    list = rowsToShow(rows, own, mine, seen).map(r => (r.hidden === undefined ? { ...r, hidden: startsHidden(r) } : r));
    const same = JSON.stringify(next) === JSON.stringify(file.rows) && deleted.size === file.deleted.size;
    if (!same) writeList(deps.root, { rows: next, deleted });
    seen = asSeen(next);
    deps.onChange(shown());
    // Once the file says so: whatever hears of the end of its process finds it deleted.
    for (const id of gone) {
      if (ptys.has(id)) void end(id);
      deps.onDeleted?.(id);
    }
  };

  /** Its row, without what it took over as long as that does not count. */
  const asCounted = (record: SessionRecord): Session => {
    const { tookOver, tookWork, ...session } = publicView(record);
    if (!tookOver && !tookWork) return session;
    return deps.tookFirst?.(record.id) ? { ...session, ...(tookOver && { tookOver }), ...(tookWork && { tookWork }) } : session;
  };

  /** The sessions as the person sees them. */
  const asShown = (session: Session): Session => {
    const since = compacting.get(session.id);
    return since ? { ...session, compacting: since } : session;
  };
  const withDialog = (session: Session): Session => (dialogs.has(session.id) && ptys.has(session.id) ? { ...session, dialog: true } : session);
  /** Its process starts, and no message is on its way there: somebody only looks at its terminal. */
  const onlyOpens = (id: string): boolean => booting.has(id) && !carried.get(id)?.size && !queued.has(id);
  const withStart = (session: Session): Session => (onlyOpens(session.id) ? { ...session, onlyOpens: true } : session);
  const shown = (): readonly Session[] => list.map(asCounted).map(withDialog).map(withStart).map(asShown);

  /** One whose process starts with no message for Claude has no turn yet, and a compaction the person asked for is none. */
  const hasTurn = (r: SessionRecord): boolean => AT_WORK.has(r.status) && !r.startsFrom && !compacting.has(r.id);
  const begun = (before: SessionRecord, after: SessionRecord): SessionRecord =>
    !hasTurn(before) && hasTurn(after) ? { ...after, began: now() } : after;

  const changed = (before: SessionRecord, after: SessionRecord): SessionRecord => {
    if (after.status === "needs-you" && before.status !== "needs-you") askedIn.set(after.id, before.status);
    // It runs, or does not: what it was at before that is past.
    const isUnderWay = after.status !== "starting" && after.status !== "needs-you";
    return begun(before, isUnderWay && after.startsFrom ? { ...after, startsFrom: undefined } : after);
  };

  const update = (id: string, patch: (r: SessionRecord) => SessionRecord) => {
    const before = list.find(r => r.id === id);
    list = list.map(r => (r.id === id ? asRefused(changed(r, patch(r))) : r));
    sync([id]);
    const after = list.find(r => r.id === id);
    const isOver = before?.goesOn !== undefined && after !== undefined && after.goesOn === undefined;
    if (isOver && after.magHadItGoOnAt === before.magHadItGoOnAt) deps.onGoesOnNoMore?.(id, before.goesOn);
    if (before && after?.refusedUntil && isRefusedAt(before, Date.now()) && !isRefusedAt(after, Date.now())) deps.onRefusedNoMore?.(id);
    if (before?.hidden && after && !after.hidden) deps.onOpenAgain?.(id);
  };

  const find = (id: string): SessionRecord => {
    const record = list.find(r => r.id === id);
    if (!record) throw new Error(`No session ${id}`);
    return record;
  };

  const hasConversation = (resumeId: string, cwd: string): boolean => deps.writtenAt?.(resumeId, cwd) !== 0;

  /** Where it runs: its own folder, or the topic's when that one is not there any more (it was renamed, say). */
  const folderOf = (record: SessionRecord): string => {
    if (record.cwd && existsSync(record.cwd)) return record.cwd;
    const topics = deps.cwdOf(record.topic);
    return existsSync(topics) ? topics : deps.root;
  };

  /**
   * What a session had that the harness does not bring back by itself. Resuming, it restores the permission mode and the
   * model of the last answer, but not the effort, nor a model nothing was answered with yet, nor a mode picked while it
   * had no process; and nothing at all in a new conversation.
   */
  const asItWas = (record: SessionRecord, how: Launch["kind"]): StartOptions => {
    const had: StartOptions = { ...record.picked, ...runsWith(record.info) };
    const isPicked = isOffered(had.mode) && had.mode === record.nextMode;
    const next = { ...(record.nextModel && { model: record.nextModel }), ...(isPicked && { mode: had.mode }) };
    if (how === "new") return { ...had, ...next };
    return { ...(had.effort && { effort: had.effort }), ...next };
  };

  /**
   * What a session started from this one begins with: the model, the effort and the permission mode this one runs with
   * now. An agent passes on no more than its hooks said; started by the person, it gets the mode they see on this one,
   * but "never ask" only when the hooks said that too: the footer is text on the terminal, which anything the session
   * prints can imitate.
   */
  const passesOn = (record: SessionRecord, toAgent: boolean): StartOptions => {
    const { mode: shown, ...rest } = asItWas(record, "new");
    const said = saidModes.get(record.id) ?? "default";
    const mode = toAgent ? lesserMode(said, shown ?? said) : shown === "bypassPermissions" && said !== shown ? undefined : shown;
    return { ...rest, ...(mode && { mode }) };
  };

  /** How to start it, as things are: a conversation that is not there any more cannot be gone on with. */
  const wayOf = (record: SessionRecord, want: Launch): Launch => {
    const from = want.kind === "resume" ? record.resumeId : want.kind === "fork" ? want.from : "";
    return from !== "" && !hasConversation(from, folderOf(record)) ? { kind: "new" } : want;
  };

  /** Starts the process of a session that is there already, with this message or to be looked at. */
  const goOn = (id: string, first?: Typed, behind: readonly Typed[] = []) => {
    if (first && !put(id, first, "handed")) return;
    // Before the row says that a turn begins: what was held before that is not sent by itself any more.
    const held = behind.flatMap(message => put(id, message, "held") ?? []);
    if (held.length > 0) queued.set(id, held);
    const how = wayOf(find(id), { kind: "resume" });
    const beginsTurn = first !== undefined && !isCommand(first.text);
    const hasWork = [...(first ? [first] : []), ...behind].some(m => isForClaude(m.text));
    // Not the id it had: the harness may still have a file by it, with nothing in it to go on from.
    const fresh = randomUUID();
    update(id, r => ({
      ...r,
      status: "starting",
      hidden: false,
      lastActiveAt: now(),
      // One that waits for the usage limit is told then what stopped with its last process.
      ended: r.goesOn && !beginsTurn ? r.ended : undefined,
      ...(beginsTurn && { goesOn: undefined, leftAtLimit: undefined, refusedUntil: undefined }),
      ...(hasWork && { stopped: undefined }),
      startsFrom: hasWork ? undefined : r.startsFrom ?? { status: "your-turn", background: [] },
      ...(how.kind === "new" && {
        goesOn: undefined,
        resumeId: fresh,
        earlier: [...(r.earlier ?? []), r.resumeId],
        // Something was said in it once. A session that never came to start has lost nothing.
        ...((r.lastMessage !== "" || !r.info) && { lost: fresh }),
      }),
    }));
    launch(find(id), how, first, asItWas(find(id), how.kind));
  };

  /** Whether the harness answers it with a turn; it may, when that is not known. */
  const isForClaude = (text: string): boolean => !text.trimStart().startsWith("!") && !isOwnCommand(text, () => false);

  /** Whether nothing goes on in its process, and nothing would be lost with it. */
  const isIdle = (id: string): boolean => {
    const { status, background = [] } = find(id);
    const isTaking = unheard.get(id)?.some(m => isForClaude(m.text)) || (freeAt.get(id) ?? 0) > Date.now();
    const isOnItsWay = isTaking || queued.has(id) || typedInto.has(id);
    return ptys.has(id) && status === "your-turn" && background.length === 0 && !isHeld(id) && !isOnItsWay && !wentBack.has(id) && !isDrafting(drafts.get(id) ?? NO_DRAFT);
  };

  /**
   * Ends the session's process and has a new one go on with the conversation, with this message or none: it is given the
   * topic the session stands in now. Not before the old process is gone, for both write to one transcript, and the last
   * word of the old one is that the session ended.
   */
  const startAgain = async (id: string, first?: Typed) => {
    const waiting = [...(queued.get(id) ?? []), ...(first ? [first] : [])].filter(m => !m.refusal);
    const cut = cutNow(find(id), turnOf(id));
    const { status, background } = goingOn(id);
    const { startsFrom = { status: turnOf(id), background } } = find(id);
    const going = { ...startsFrom, background: startsFrom.background.filter(t => !t.repeats) };
    const hasStopped = AT_WORK.has(going.status) || going.background.length > 0;
    const size = sizes.get(id);
    deps.onStopped?.(id, status, { background, keeps: waiting.flatMap(m => m.id ?? []) });
    const ended = end(id);
    startingAgain.set(id, waiting);
    // Its terminal may be on the screen, and is not sized anew for the next process.
    if (size) sizes.set(id, size);
    // The harness sets the timers that repeat again.
    update(id, r => ({
      ...r,
      ...cut,
      status: "starting",
      background: background.filter(t => t.repeats),
      startsFrom: waiting.some(m => isForClaude(m.text)) ? undefined : startsFrom,
      ...(hasStopped && { stopped: { ...going, at: now(), how: "started-again" } }),
    }));
    await ended;
    const messages = startingAgain.get(id);
    startingAgain.delete(id);
    // It was closed or deleted meanwhile, or mag was closed.
    if (!messages || !list.some(r => r.id === id)) return;
    const [next, ...behind] = messages;
    deps.onData(id, CLEAR_TERMINAL);
    goOn(id, next, behind);
    // Another mag was first to send it.
    if (!ptys.has(id)) update(id, r => ({ ...r, status: "closed" }));
  };

  /** Whether its harness runs, by its terminal and its transcript. */
  const isUp = (id: string): boolean => {
    const record = find(id);
    const footer = footerInfo(tails.get(id) ?? "");
    return footer.mode !== undefined || footer.effort !== undefined || (deps.writtenAt?.(record.resumeId, folderOf(record)) ?? 0) > Date.parse(launched.get(id) ?? "");
  };

  /**
   * Looks at a session that starts until it says that it did. What it asks first (whether to trust the folder) it does
   * not report; nor does it report anything when its hooks are off, though it runs.
   */
  const watchStart = (id: string, pty: Proc) => {
    const began = Date.now();
    const timer: NodeJS.Timeout = setInterval(() => {
      if (ptys.get(id) !== pty || !booting.has(id)) return clearInterval(timer);
      const record = find(id);
      const tail = tails.get(id) ?? "";
      if (isUp(id) && Date.now() - began > DEAF_MS) {
        clearInterval(timer);
        booting.delete(id);
        opening.delete(id);
        update(id, r => ({ ...r, deaf: true, status: "your-turn", ended: undefined }));
        // Nothing would say whether it went on.
        goesOnNoMore(id, "failed");
        return void flush(id);
      }
      const waits = ASKS_KEYS.test(stripAnsi(tail)) || Date.now() - began > START_MAX_MS;
      if (waits && record.status === "starting") update(id, r => ({ ...r, status: "needs-you" }));
    }, START_LOOK_MS).unref();
  };

  /** Starts the session's process; a prompt goes in as the harness's own first message. */
  const launch = (record: SessionRecord, how: Launch, first?: Typed, options?: StartOptions) => {
    const prompt = first?.text;
    if (record.deaf) list = list.map(r => (r.id === record.id ? { ...r, deaf: undefined } : r));
    const args = [
      claudeBin(),
      ...launchArgs(record, how, options),
      "--mcp-config",
      deps.tools,
      "--settings",
      deps.settings,
      ...(prompt ? ["--", prompt] : []),
    ];
    const key = randomUUID();
    keys.set(record.id, key);
    const run = (): Proc => {
      try {
        const env = sessionEnv(process.env, { [SESSION_ENV]: record.id, [KEY_ENV]: key, TERM: "xterm-256color", COLORTERM: "truecolor" });
        const command = commandOf(args, env);
        return runProc(command.file, command.args, {
          name: "xterm-256color",
          ...(sizes.get(record.id) ?? START_SIZE),
          cwd: folderOf(record),
          env,
        });
      } catch (error) {
        return failedProc(error instanceof Error ? error.message : String(error));
      }
    };
    const pty = run();
    ptys.set(record.id, pty);
    launched.set(record.id, now());
    booting.add(record.id);
    tails.delete(record.id);
    if (prompt) noteSent(record.id, prompt);
    // A command of the harness's own is no turn, and nothing says that it is done. One that is a turn says so itself.
    if (prompt && !isCommand(prompt)) opening.add(record.id);
    watchStart(record.id, pty);
    output.set(record.id, "");
    pty.onData((data) => {
      // What a process still says after it was told to end is nobody's: its session may be deleted.
      if (ptys.get(record.id) !== pty) return;
      const text = (output.get(record.id) ?? "") + data;
      output.set(record.id, text.length > SNAPSHOT_LIMIT ? text.slice(text.length - SNAPSHOT_LIMIT) : text);
      unechoed.delete(record.id);
      deps.onData(record.id, data);
      readFooter(record.id, data);
      if (dialogs.has(record.id) || find(record.id).status === "your-turn") lookSoon(record.id);
    });
    pty.onExit((code) => {
      // Put away, or already started again: this process is not the session's any more.
      if (ptys.get(record.id) !== pty) return;
      const did = cutOff.has(record.id) ? "working" : doing(record.id);
      const wentOn = goingOn(record.id);
      const inTurn = compacting.has(record.id) ? "your-turn" : did;
      const wasReady = !booting.has(record.id);
      const left = output.get(record.id) ?? "";
      if (!wasReady) takeBack(record.id);
      ptys.delete(record.id);
      forget(record.id);
      deps.onExit?.(record.id);
      const before = list.find(r => r.id === record.id);
      if (!before) return;
      const isCut = AT_WORK.has(did) || comesBack(before.background ?? []);
      const why = whyEnded(code, wasReady);
      // One that waits for the usage limit and does not start would be tried again and again.
      const isLeft = !wasReady && before.goesOn !== undefined;
      if (isLeft) goesOnNoMore(record.id, "failed");
      // One that was to go on and did not come to it still has to.
      const was = isLeft ? undefined : before.ended?.was ?? (why === "work" ? { status: did, background: before.background ?? [] } : undefined);
      const ended: Ended = { why, said: why === "start" ? lastLines(left) : "", at: now(), ...(was && { was }) };
      update(record.id, r => ({ ...r, ...cutNow(r, inTurn), status: "closed", background: [], ...(isCut && { ended }) }));
      deps.onDied?.(record.id, wentOn.status, { background: wentOn.background });
    });
  };

  const now = () => new Date().toISOString();

  /** Notes what the harness is about to ask about, because mag sent it. */
  const noteSent = (id: string, text: string) => {
    if (SWITCHES.test(text)) switching.set(id, Date.now());
  };

  /** Its status; "starting" also while the harness asks something before it starts, which the list shows as a question. */
  const doing = (id: string): Session["status"] => (booting.has(id) ? "starting" : (list.find(r => r.id === id)?.status ?? "closed"));
  /** What there is to end with its process. One that is only opened to be looked at has nothing to do. */
  const goingOn = (id: string): CutOff =>
    leaving.get(id) ?? { status: onlyOpens(id) ? "your-turn" : doing(id), background: list.find(r => r.id === id)?.background ?? [] };
  /** The same for whether a turn of it is cut off: a compaction the person asked for is none. */
  const turnOf = (id: string): Session["status"] => (compacting.has(id) ? "your-turn" : doing(id));

  /** The turn is the person's if the session is not heard from for this long; `then`: what else comes of that. */
  const freeIfSilent = (id: string, ms: number, then?: () => void) => {
    const heard = find(id).lastActiveAt;
    setTimeout(() => {
      const record = list.find(r => r.id === id);
      if (record?.status !== "working" || record.lastActiveAt !== heard) return;
      compacting.delete(id);
      update(id, r => ({ ...r, status: "your-turn" }));
      then?.();
    }, ms).unref();
  };

  /**
   * Notes that a compaction the person asked for runs, until the harness goes on with anything else or the transcript
   * has its end. One the harness begins by itself is no news: it writes the summary in the background, and the turn goes on.
   */
  const noteCompaction = (id: string, event: HookEvent) => {
    const { hook_event_name: name } = event;
    // It starts the conversation again just before it says that it is done.
    if (name === "Notification" || (name === "SessionStart" && event.source === "compact")) return;
    if (name !== "PreCompact" || event.trigger !== "manual") return void compacting.delete(id);
    const since = now();
    const before = deps.compactions?.(id) ?? 0;
    compacting.set(id, since);
    const timer = setInterval(() => {
      if (compacting.get(id) !== since) return clearInterval(timer);
      if ((deps.compactions?.(id) ?? 0) <= before) return;
      clearInterval(timer);
      compacting.delete(id);
      update(id, r => ({ ...r, status: r.status === "working" ? "your-turn" : r.status }));
    }, COMPACT_LOOK_MS).unref();
  };

  const setNeeds = (id: string, next: (needs: readonly Need[]) => readonly Need[]) => {
    const before = list.find(r => r.id === id)?.needs ?? [];
    const after = next(before);
    if (list.some(r => r.id === id) && JSON.stringify(before) !== JSON.stringify(after)) {
      update(id, r => ({ ...r, needs: after.length > 0 ? after : undefined }));
    }
  };

  /** A session was closed or opened, whoever did it: nobody has to be asked for that any more. */
  const isDone = (kind: "close" | "open", target: string) => {
    for (const r of list) if (r.needs?.some(n => n.kind === kind && n.target === target)) setNeeds(r.id, needs => needs.filter(n => n.kind !== kind || n.target !== target));
  };

  const setInfo = (id: string, next: (info: SessionInfo) => SessionInfo) => {
    const record = list.find(r => r.id === id);
    if (!record) return;
    const before = record.info ?? EMPTY_INFO;
    const after = next(before);
    if (JSON.stringify(before) !== JSON.stringify(after)) update(id, r => ({ ...r, info: after }));
  };

  const readFooter = (id: string, data: string) => {
    const tail = ((tails.get(id) ?? "") + data).slice(-FOOTER_TAIL);
    tails.set(id, tail);
    const seen = footerInfo(tail);
    if (seen.mode || seen.effort) setInfo(id, info => ({ ...info, ...seen }));
  };

  const carry = (id: string, { id: message }: Typed) => {
    if (message) carried.set(id, new Set([...(carried.get(id) ?? []), message]));
  };

  /** Writes down where the message is now; null when another mag has it. */
  const put = (id: string, message: Typed, k: PutLine["k"]): Typed | null => {
    if (!message.id) return message;
    const n = deps.onPut?.(id, message.id, k, message.n) ?? message.n;
    if (n === false) return null;
    const next = { ...message, n };
    carry(id, next);
    if (k === "handed") unheard.set(id, [...(unheard.get(id) ?? []), next]);
    return next;
  };

  /**
   * The process ends. What it was handed and answered with no word at all, it did not begin on: every turn begins with a
   * hook. After any word, whatever it was about, that is not certain, and what was handed stays so. A session that is
   * deleted has nothing to be sent again.
   */
  const takeBack = (id: string) => {
    const record = list.find(r => r.id === id);
    if (!record) return;
    const isSilent = record.deaf || (booting.has(id) && isUp(id));
    if (!isSilent) for (const message of unheard.get(id) ?? []) put(id, message, "held");
  };

  /** Types what was sent there, one message after the other, for as long as the prompt takes them. */
  const flush = async (id: string) => {
    const pty = ptys.get(id);
    if (!pty || typedInto.has(id)) return;
    typedInto.add(id);
    try {
      while (queued.has(id)) {
        const screen = await freeScreen(id, pty);
        if (!screen) return;
        const [next, ...rest] = queued.get(id) ?? [];
        if (rest.length > 0) queued.set(id, rest);
        else queued.delete(id);
        if (next && !isCalledOff(id, next)) await type(id, pty, next, screen);
      }
    } finally {
      if (ptys.get(id) === pty) typedInto.delete(id);
    }
  };

  /** What a terminal of the session's size shows after this. */
  const screenOf = (id: string, text: string): Promise<Screen> => screenAfter(text, sizes.get(id) ?? START_SIZE);

  /** What its terminal shows now. Caught in the middle of a drawing, it can be without its prompt for a moment. */
  const screenNow = async (id: string): Promise<Screen> => {
    const screen = await screenOf(id, output.get(id) ?? "");
    if (hasPrompt(screen.lines)) return screen;
    await sleep(DRAWING_MS);
    return screenOf(id, output.get(id) ?? "");
  };

  /**
   * Looks at the session's screen: what stands there in the place of the prompt is the person's to answer, and what was
   * held back for it goes in once it is gone. The harness puts such things up by itself, also long after a turn, and no
   * hook says so. Returns what it saw.
   */
  const look = async (id: string): Promise<Screen> => {
    const pty = ptys.get(id);
    const screen = await screenNow(id);
    const on = hasDialog(screen.lines);
    // Its own first question, and the menu mag itself has open there, are known.
    if (!pty || ptys.get(id) !== pty || booting.has(id) || goingBack.has(id) || on === dialogs.has(id)) return screen;
    if (on) {
      dialogs.add(id);
      // It may have gone while it was looked at, with nothing more to come.
      lookSoon(id);
    } else {
      dialogs.delete(id);
      // What was typed before it can be taken only from now on.
      typedAt.set(id, Date.now());
      askIfTaken(id);
    }
    deps.onChange(shown());
    if (!on) void flush(id);
    return screen;
  };

  const lookSoon = (id: string) => {
    // One that goes on drawing beside its dialog never stands still.
    if (looks.has(id) && dialogs.has(id)) return;
    clearTimeout(looks.get(id));
    looks.set(id, setTimeout(() => {
      looks.delete(id);
      void look(id);
    }, LOOK_MS).unref());
  };

  /** Something else takes the keys there, and what is sent waits until that is over. */
  const isHeld = (id: string): boolean =>
    booting.has(id) || goingBack.has(id) || dialogs.has(id) || list.find(r => r.id === id)?.status === "needs-you";

  /** Once the message before is in: the screen, when its prompt takes the next one. A question would take it for its answer. */
  const freeScreen = async (id: string, pty: Proc): Promise<Screen | null> => {
    for (let at = freeAt.get(id) ?? 0; at > Date.now(); at = freeAt.get(id) ?? 0) await sleep(at - Date.now());
    const screen = isHeld(id) ? null : await look(id);
    return !isHeld(id) && ptys.get(id) === pty ? screen : null;
  };

  /** Has the list looked at again once it is known whether the harness took what it was given. */
  const askIfTaken = (id: string) => {
    const typing = Math.max(0, (freeAt.get(id) ?? 0) - Date.now());
    setTimeout(() => ptys.has(id) && deps.onChange(shown()), typing + takenMs + AFTER_MS).unref();
  };

  /**
   * Whether a message that has the session go on after the usage limit is not to be typed any more: it got another model or
   * mode, asked something or began a turn since mag decided to send it. The session is then left to the person.
   */
  const isCalledOff = (id: string, { refusal }: Typed): boolean => {
    const record = list.find(r => r.id === id);
    if (!refusal || !record) return false;
    if (record.leftAtLimit) return true;
    const why = whyNotAnyMore({ ...record, goesOn: refusal });
    if (record.failed && !why) return false;
    const isInTurn = !record.failed;
    update(id, r => ({ ...leftAtLimit(r, isInTurn ? undefined : why ?? undefined), status: !isInTurn && r.status === "working" ? "your-turn" : r.status }));
    deps.onGoesOnNoMore?.(id, refusal);
    return true;
  };

  /** Waits until no dialog is there any more, and says whether this text got into the prompt before one hid it. */
  const isBehindDialog = async (id: string, pty: Proc, text: string, before: string): Promise<boolean> => {
    while (ptys.get(id) === pty) {
      await sleep(LOOK_MS);
      if (dialogs.has(id)) continue;
      const { lines } = await screenNow(id);
      // The next one is up already.
      if (hasDialog(lines)) continue;
      const prompt = promptOn(lines);
      return prompt !== before && showsText(prompt, text, before);
    }
    return false;
  };

  /**
   * Types some keys and waits until their text stands in the prompt, however long the harness does not read them: it would
   * take what is typed on top of them for a part of them. Says whether the prompt takes more.
   */
  const typeKeys = async (id: string, pty: Proc, keys: string): Promise<boolean> => {
    const text = asText(stripAnsi(keys));
    const before = output.get(id) ?? "";
    pty.write(keys);
    const prompt = promptOn((await screenOf(id, before)).lines);
    let seen = before;
    let end = Infinity;
    while (Date.now() < end) {
      await sleep(SHOWN_LOOK_MS);
      if (ptys.get(id) !== pty) return false;
      const drawn = output.get(id) ?? "";
      if (drawn === seen) continue;
      seen = drawn;
      const { lines } = await screenNow(id);
      if (hasDialog(lines)) {
        // In a turn nothing else has the person see it.
        await look(id);
        return keys !== ENTER && (await isBehindDialog(id, pty, text, prompt));
      }
      const shown = promptOn(lines);
      if (shown !== prompt && showsText(shown, text, prompt)) return true;
      end = Math.min(end, Date.now() + UNSHOWN_MS);
    }
    return true;
  };

  /** What the person is writing there themself is put aside first, else it would be sent with it. */
  const type = async (id: string, pty: Proc, message: Typed, screen: Screen) => {
    // One that could be called off until now was said to nobody yet.
    if (!put(id, message.refusal ? asTyped(id, { text: message.text, by: "mag" }) : message, "handed")) return;
    noteSent(id, message.text);
    typedAt.set(id, Date.now());
    askIfTaken(id);
    const [first, ...rest] = portionsOf(message);
    // Nothing of it is left as text.
    if (first === undefined) return;
    const draft = drafts.get(id) ?? NO_DRAFT;
    if (!isDrafting(draft)) drafts.set(id, afterSending(draft));
    // What the screen shows, and on top of it the keys that nothing was drawn for yet: they may be read one by one, or all
    // as a paste. In an empty prompt Ctrl+S brings back what is aside, and with nothing aside it does nothing: then it is
    // enough that there may be something.
    const unread = unechoed.get(id) ?? "";
    const there = draftAfter(draftOn(screen), unread);
    const putsAside = isDrafting(there) || (!there.aside && (unread !== "" || isDrafting(draft)));
    // Of what it reads in one go the harness handles the first at once, and a question that has just come up takes the
    // rest. So nothing stands before the words but what keeps them apart from keys that are not read yet.
    const start = putsAside ? `${PART}${PUT_ASIDE}${PART}` : unread ? PART : "";
    for (const portion of [`${start}${first}`, ...rest]) {
      if (await typeKeys(id, pty, portion)) continue;
      // A dialog came up and took them. The message is not sent then, and is said to be missed; what of it got into the
      // prompt before stands there as a draft.
      if (ptys.get(id) === pty) drafts.set(id, { ...NO_DRAFT, text: message.text });
      return;
    }
    // Waited for as well, until the words are gone: the next ones would be typed behind them.
    await typeKeys(id, pty, ENTER);
    freeAt.set(id, Math.max(freeAt.get(id) ?? 0, Date.now() + TYPE_GAP_MS));
    askIfTaken(id);
  };

  const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms));

  /**
   * A turn was stopped. When its answer had not begun, the harness takes the message out of the conversation and puts it
   * into its own prompt, where the next one would be typed behind it. Stopped from the chat it goes back there, so the
   * prompt is emptied; stopped in the terminal it stands where the person is, as a draft of theirs.
   */
  const stopped = (id: string) => {
    const pty = ptys.get(id);
    const tell = stopping.get(id);
    stopping.delete(id);
    const at = Date.now();
    if (pty) freeAt.set(id, Math.max(freeAt.get(id) ?? 0, at + STOPPED_MS + TYPE_GAP_MS));
    setTimeout(() => {
      const text = pty && ptys.get(id) === pty ? deps.takenBack?.(id, at) ?? "" : "";
      if (pty && text) {
        wentBack.add(id);
        if (tell) empty(id, pty, text);
        else drafts.set(id, { ...NO_DRAFT, text });
      }
      tell?.(text !== "");
    }, STOPPED_MS);
  };

  const empty = (id: string, pty: Proc, text: string) => {
    // Also when that is more than a terminal holds: the letters a key leaves there that was read in two go with the next ones.
    pty.write(emptying(text));
    freeAt.set(id, Math.max(freeAt.get(id) ?? 0, Date.now() + TYPE_GAP_MS));
  };

  /**
   * Sends a message, as if typed: resumes the session with it when its process is gone, and holds it until the
   * harness is ready when the process is still starting.
   */
  const send = (id: string, text: string, by: Author, from?: string) => pass(id, asTyped(id, { text, by, ...(from && { from }) }));

  /** Written down now, with its first line on where mag has it, unless it was when it was said. */
  const asTyped = (id: string, { text, by, from, id: known, put: last }: Outgoing): Typed => {
    const own = by === "owner";
    return known ? { text, own, id: known, n: last?.n ?? 0 } : { text, own, id: deps.onSay?.(publicView(find(id)), text, by, from), n: 1 };
  };

  const pass = (id: string, message: Typed) => {
    if (find(id).startsFrom && isForClaude(message.text)) update(id, r => ({ ...r, startsFrom: undefined }));
    const sent = startingAgain.get(id);
    if (sent) return void startingAgain.set(id, [...sent, message]);
    const pty = ptys.get(id);
    if (!pty) return goOn(id, message);
    if (isForClaude(message.text) && deps.goesByAnother?.(id) && isIdle(id)) return void startAgain(id, message);
    carry(id, message);
    queued.set(id, [...(queued.get(id) ?? []), message]);
    void flush(id);
  };

  /** It is shown as starting and has no process: mag has it go on in a moment. */
  const waitsToGoOn = (id: string): boolean => !ptys.has(id) && !startingAgain.has(id) && list.some(r => r.id === id && r.status === "starting" && r.ended !== undefined);

  /** One that waits for the usage limit does not go on by itself; nothing for any other. */
  const goesOnNoMore = (id: string, why?: LeftAtLimit) => {
    if (list.some(r => r.id === id && r.goesOn)) update(id, r => leftAtLimit(r, why));
  };

  const interrupt = (id: string): Promise<boolean> => {
    const waiting = list.find(r => r.id === id && r.goesOn);
    goesOnNoMore(id, "stopped");
    // Its turn is over: an Esc in its terminal would be for something else there.
    if (waiting && waiting.status !== "working") return Promise.resolve(false);
    if (waitsToGoOn(id)) {
      update(id, r => leaveToPerson(r, "stopped"));
      deps.onStopped?.(id, "working");
    }
    const pty = ptys.get(id);
    if (!pty) return Promise.resolve(false);
    return new Promise((done) => {
      stopping.get(id)?.(false);
      stopping.set(id, done);
      setTimeout(() => {
        // Heard by now: what became of the message is told in a moment.
        if (stopping.get(id) !== done) return;
        stopping.delete(id);
        done(false);
      }, INTERRUPT_MS).unref();
      pty.write("\x1b");
      freeIfSilent(id, INTERRUPT_MS);
    });
  };

  /** Waits until the session's prompt takes text and nothing goes on; says whether it came to that. */
  const isFree = async (id: string): Promise<boolean> => {
    for (const end = Date.now() + START_MAX_MS; Date.now() < end; await sleep(FREE_LOOK_MS)) {
      const status = doing(id);
      if (status === "closed" || dialogs.has(id) || (status !== "working" && find(id).status === "needs-you")) return false;
      if (status === "your-turn" && !typedInto.has(id) && (freeAt.get(id) ?? 0) <= Date.now()) return true;
    }
    return false;
  };

  /** That the harness asks too (its own notice of the permission) says nothing of the turn. */
  const turnUnderAsk = (id: string, event: HookEvent) => {
    const turn = nextStatus(askedIn.get(id) ?? "working", event);
    if (turn !== "needs-you") askedIn.set(id, turn);
  };

  /** An agent the session sent did something: the session's turn is where it was, and so is all that its own events say. */
  const heardSentAgent = (id: string, event: HookEvent, asking: boolean) => {
    const before = askedIn.get(id) ?? "working";
    update(id, r => ({ ...r, deaf: undefined, status: asking ? "needs-you" : statusAfterSentAgent(r.status, event, before), lastActiveAt: now() }));
    if (GOES_ON.has(event.hook_event_name) && find(id).status !== "needs-you") void flush(id);
  };

  /** An event of another conversation in the same process: the session goes on in that one. */
  const follow = (record: SessionRecord, event: HookEvent): SessionRecord => {
    if (!isOther(record, event)) return record;
    return {
      ...record,
      // What the usage limit broke off is not in this one.
      goesOn: undefined,
      leftAtLimit: undefined,
      resumeId: event.session_id,
      earlier: [...(record.earlier ?? []).filter(own => own !== event.session_id), record.resumeId],
    };
  };

  /** The file changed: takes what another mag wrote, and puts back what its older copy left out of this one's. */
  const reread = () => {
    const file = readList<SessionRecord>(deps.root).rows;
    if (file.length !== seen.size || file.some(r => seen.get(r.id) !== JSON.stringify(r))) sync();
  };

  /** Whether a session has this conversation, or had it, as the list says at this moment. */
  const goesOn = (conversation: string): boolean => {
    reread();
    return list.some(r => r.resumeId === conversation || r.earlier?.includes(conversation));
  };

  // Written down at once: the next time mag starts it could not tell any more.
  if (deps.alone) sync(list.filter(r => r.ended?.leftToPerson || r.goesOn || waitsToGoOn(r.id)).map(r => r.id));

  return {
    list: shown,
    shown,

    /** For good: a session that is only not in the list may be back with the next look at the file. */
    isDeleted(id: string): boolean {
      return deleted.has(id);
    },

    reread,

    /**
     * A new session, started by its first message. A child runs in its parent's topic and, when no other is picked for
     * it, in its folder; a fork takes the parent's conversation with it (the parent may be working: the harness copies
     * what is there). What is not picked for it is as the session it is started from has it: the one whose agent
     * started it, else its parent. Started from none (a topic's page, a schedule), it is the harness's own default. One
     * that goes on from another session takes nothing from that by itself: all of it is on the box it is sent from.
     */
    start(topicPath: string, prompt: string, picked: StartOptions = {}, from: StartedBy = {}): Session {
      const id = randomUUID();
      const parent = picked.parent ? find(picked.parent) : null;
      const startedFrom = list.find(r => r.id === from.by) ?? parent;
      const named = Object.fromEntries(Object.entries(picked).filter(([, value]) => value !== undefined && value !== "")) as StartOptions;
      const options: StartOptions = { ...(startedFrom && passesOn(startedFrom, startedFrom.id === from.by)), ...named };
      const topic = parent?.topic ?? topicPath;
      // With no transcript left there is nothing to copy: it is a clean child.
      const isFork = options.fork === true && parent !== null && hasConversation(parent.resumeId, folderOf(parent));
      const record: SessionRecord = {
        id,
        resumeId: id,
        topic,
        name: from.name || nameFrom(prompt) || "Session",
        createdAt: now(),
        lastActiveAt: now(),
        status: "starting",
        lastMessage: "",
        // A folder picked for this one session; a copy of a conversation stays where the conversation is kept.
        cwd: named.cwd && !isFork && existsSync(named.cwd) ? named.cwd : parent ? folderOf(parent) : deps.cwdOf(topic),
        hidden: false,
        // What it is started with, until its hooks say what it has.
        info: { ...EMPTY_INFO, model: from.agentPick?.model ?? options.model ?? "", effort: options.effort ?? "", mode: options.mode ?? "" },
        ...((options.model || options.effort || options.mode) && {
          picked: { ...(options.model && { model: options.model }), ...(options.effort && { effort: options.effort }), ...(options.mode && { mode: options.mode }) },
        }),
        ...(options.model && { nextModel: options.model }),
        // A fork's transcript starts with its parent's title.
        ...(isFork || from.name ? {} : { untitled: true }),
        ...(parent && { parent: parent.id, fork: isFork }),
        ...(from.schedule && { schedule: from.schedule }),
        ...(from.hand && { hand: true as const }),
        ...(from.by && { by: from.by }),
        ...(from.proposal && { proposal: from.proposal }),
        ...(from.agentPick && { agentPick: from.agentPick }),
        ...(from.asked && { asked: from.asked }),
        ...from.source,
      };
      list = [...list, record];
      const first = asTyped(id, { text: prompt, by: from.schedule ? "schedule" : from.by ? "agent" : "owner", ...(from.by && { from: from.by }) });
      // Listed before it runs: a crash in between would leave its message with a session nobody sees.
      sync([id]);
      put(id, first, "handed");
      const how = wayOf(record, parent && isFork ? { kind: "fork", from: parent.resumeId } : { kind: "new" });
      launch(record, how, first, options);
      return publicView(record);
    },

    /** What the row says it starts from, also while that does not count yet: it is told of it before its first message. */
    startedFrom(id: string): StartedFrom {
      const { continues, tookOver, tookWork } = find(id);
      return { continues, tookOver, tookWork };
    },

    /** Makes sure the session's process runs (to show its terminal): resumes it if it is gone. */
    open(id: string): Session {
      // One that goes on by itself starts in a moment, with what it is told.
      if (!ptys.has(id) && !waitsToGoOn(id) && !startingAgain.has(id)) goOn(id);
      return asShown(publicView(find(id)));
    },

    /** The latest active first. */
    toGoOn(): readonly Session[] {
      return list.filter(r => waitsToGoOn(r.id)).map(publicView).sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
    },

    /**
     * The usage limit broke off its last turn: writes down when it goes on by itself, or why it does not. Says whether it
     * does: not one that began another turn or was closed meanwhile. `until`: when the limit is over, "" when nobody knows.
     */
    atLimit(id: string, then: Pick<GoesOn, "at" | "after"> | LeftAtLimit, until: string): boolean {
      const { failed, hidden, status, info = EMPTY_INFO } = find(id);
      if (!failed || hidden || AT_WORK.has(status)) return false;
      const goesOn = typeof then === "string" ? undefined : { ...then, model: info.model, mode: info.mode };
      const refusedUntil = until ? { at: until, model: info.model } : undefined;
      update(id, r => ({ ...r, goesOn, leftAtLimit: typeof then === "string" ? then : undefined, refusedUntil }));
      return goesOn !== undefined;
    },

    goesOnNoMore,

    /**
     * The usage limit is over, and its process is told so. First its row says that mag had it go on and that it works, in
     * one write: when mag falls over right after that, it is left to the person.
     */
    goOnAfterLimit(id: string, text: string) {
      const { goesOn } = find(id);
      update(id, ({ ended, ...r }) => ({
        ...r,
        goesOn: undefined,
        magHadItGoOnAt: now(),
        status: "working",
        // Until it was told: mag may be closed again before that.
        ...(ended && { ended: { ...ended, was: { status: "working", background: ended.was?.background ?? [] } } }),
      }));
      freeIfSilent(id, deps.goesOnMs ?? OPENING_MS, () => {
        update(id, r => leftAtLimit(r, "failed"));
        if (goesOn) deps.onGoesOnNoMore?.(id, goesOn);
      });
      pass(id, { text, own: false, id: undefined, n: 0, refusal: goesOn });
    },

    couldNotGoOn(id: string, why: LeftToPerson) {
      if (waitsToGoOn(id)) update(id, r => leaveToPerson(r, why));
    },

    /** With no messages its process only starts: the harness then sets the timers that repeat again. */
    haveItGoOn(id: string, messages: readonly Outgoing[]) {
      const { ended } = find(id);
      const [first, ...rest] = messages.map(m => asTyped(id, m));
      goOn(id, first, rest);
      // Another mag was first to send it.
      if (!ptys.has(id)) return;
      // `ended` stays until the harness was told: mag may be closed again before that.
      update(id, r => ({ ...r, ended, magHadItGoOnAt: now(), background: (ended?.was?.background ?? []).filter(t => t.repeats) }));
    },

    running(id: string): boolean {
      return ptys.has(id);
    },

    /** Whether the process that runs was handed this message, or it is held for that one. */
    carries(id: string, message: string): boolean {
      return ptys.has(id) && carried.get(id)?.has(message) === true;
    },

    /** When the session's process began; "" when it has none. What it ran before that, it runs no more. */
    runningSince(id: string): string {
      return ptys.has(id) ? (launched.get(id) ?? "") : "";
    },

    /**
     * The permission mode the session may pass on to another. Only what its hooks said counts for more: the footer is
     * text on the terminal, which anything the session prints can imitate, so it can only lower the mode.
     */
    modeOf(id: string): PermissionMode {
      const said = saidModes.get(id) ?? "default";
      return lesserMode(said, list.find(r => r.id === id)?.info?.mode || said);
    },

    /** The session whose process has this key; null for none. */
    ofKey(key: string): Session | null {
      const id = [...keys].find(([, k]) => k === key)?.[0];
      const record = list.find(r => r.id === id);
      return record ? publicView(record) : null;
    },

    write(id: string, data: string) {
      ptys.get(id)?.write(data);
      if (isPressed(data)) unechoed.set(id, `${unechoed.get(id) ?? ""}${data}`);
      // Also what answers a question counts: it is not told apart from words typed behind it, and costs nothing.
      drafts.set(id, draftAfter(drafts.get(id) ?? NO_DRAFT, data));
    },

    resize(id: string, cols: number, rows: number) {
      if (cols <= 0 || rows <= 0) return;
      sizes.set(id, { cols, rows });
      ptys.get(id)?.resize(cols, rows);
    },

    snapshot(id: string): string {
      return output.get(id) ?? "";
    },

    /** The harness's id for the session and the folder it runs in: where its conversation is kept; with its ids before /clear. */
    where(id: string): Where {
      const record = find(id);
      return { resumeId: record.resumeId, cwd: folderOf(record), earlier: record.earlier ?? [], lost: record.lost ?? "" };
    },

    send,

    /** Sends a message once more that was said before: it stays the one it is in the journal. */
    sendAgain(id: string, again: Outgoing) {
      // At once, and not only when it is typed: pressed a second time it is on its way.
      const message = put(id, asTyped(id, again), "held");
      if (message) pass(id, message);
    },

    /**
     * Another model or effort for the session. It is shown at once; a harness that runs takes it as a command, also in
     * the middle of a turn, and one that does not is not started for it: the next message starts it so. `by`: "mag" when
     * an agent asked for it, for what "owner" sends is kept as the person's own words.
     */
    pick(id: string, { model, effort }: Repick, by: "owner" | "mag" = "owner") {
      const runs = ptys.has(id);
      // What the footer said until now is not so any more.
      if (runs && !booting.has(id)) tails.delete(id);
      update(id, r => ({
        ...r,
        info: { ...(r.info ?? EMPTY_INFO), ...(model && { model: model.model }), ...(effort && { effort }) },
        ...(model && !runs && { nextModel: model.value }),
      }));
      if (model && runs) send(id, `/model ${model.value}`, by);
      if (effort && runs) send(id, `/effort ${effort}`, by);
    },

    /**
     * Whether the switch of the model the harness is about to make is one mag sent. While its cache is warm the harness
     * asks in its terminal whether to go on; nobody would see that, and the next message would be taken for the answer.
     */
    isSwitching(id: string): boolean {
      const sent = switching.get(id) ?? 0;
      switching.delete(id);
      return Date.now() - sent < SWITCH_MS;
    },

    /** The session goes on in the conversation this event is from. Before anything is told to it, which is about that one. */
    follow(id: string, event: HookEvent) {
      const record = list.find(r => r.id === id);
      if (record && isOther(record, event)) update(id, r => follow(r, event));
    },

    /** Closes the session: ends its process and hides it. The person's message opens it again. */
    putAway(id: string) {
      const { goesOn } = find(id);
      const going = (onlyOpens(id) ? null : cutOffOf(find(id))) ?? (goesOn && { status: "your-turn", background: [] });
      goesOnNoMore(id);
      const cut = cutNow(find(id), turnOf(id));
      const wentOn = goingOn(id);
      void end(id);
      isDone("close", id);
      update(id, r => ({
        ...r,
        ...cut,
        status: "closed",
        background: [],
        unread: false,
        hidden: true,
        ended: undefined,
        needs: undefined,
        ...(going && { stopped: { ...going, at: now(), how: "closed", ...(goesOn && { goesOnAt: goesOn.at }) } }),
      }));
      // Not before its row says so: what is said of one still at work is held back.
      deps.onPutAway?.(id, wentOn.status, { background: wentOn.background });
    },

    isIdle,

    /** Has a session whose process goes by another topic go by the one it stands in now. What goes on in it stops. */
    async startAgain(id: string) {
      if (ptys.has(id) && !goingBack.has(id)) await startAgain(id);
    },

    /** Ends the session's process and leaves everything else: its row, and that it was not read. A message goes on with it. */
    rest(id: string) {
      void end(id);
      update(id, r => ({ ...r, status: "closed", background: [] }));
    },

    /**
     * Deletes the session. The list says so before anything goes: from then on no mag shows, finds or copies anything of
     * it, also when the rest is broken off. Then its process ends, and `discard` does away with its conversations once
     * nothing writes to them; one that another session here goes on with stays.
     */
    async remove(id: string, discard: (resumeId: string, cwd: string) => Promise<void>) {
      const record = find(id);
      const cwd = folderOf(record);
      const conversations = [record.resumeId, ...(record.earlier ?? [])];
      try {
        // Before the mark, which does not name them: broken off right after it, the rest could not be found.
        noteRemoval(deps.root, id, conversations);
        markDeleted(deps.root, id);
      } catch (error) {
        // Nothing has changed here yet, and nothing of it may go: it is not deleted.
        forgetRemoval(deps.root, id);
        throw new Error(`"${record.name}" is not deleted: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
      const { status, background } = goingOn(id);
      deps.onRemove?.(id, status, { background });
      deleted = new Set([...deleted, id]);
      sync();
      isDone("close", id);
      isDone("open", id);
      await ending.get(id);
      for (const own of conversations) if (!goesOn(own)) await discard(own, cwd);
    },

    goesOn,

    /** The ids of those that were deleted. */
    deleted(): readonly string[] {
      return [...deleted];
    },

    /** Open for good, also one that has not run here yet. */
    bringBack(id: string) {
      isDone("open", id);
      return update(id, r => ({ ...r, hidden: false, info: r.info ?? EMPTY_INFO }));
    },

    rename(id: string, name: string) {
      const next = nameFrom(name);
      if (name.trim()) update(id, r => ({ ...r, name: next, untitled: undefined }));
    },

    /**
     * Lists the session under another topic. It goes on in its folder, and its process by the topic it started in.
     * `describes`: the topic was made of it, so it is asked to write what that is.
     */
    move(id: string, topic: string, describes = false) {
      return update(id, r => (r.topic === topic ? r : { ...r, topic, describes: describes || undefined }));
    },

    /** It was asked to write what its topic is: that is asked once. */
    askedToDescribe(id: string) {
      if (list.some(r => r.id === id && r.describes)) update(id, r => ({ ...r, describes: undefined }));
    },

    /**
     * The topic `from` is `to` now, with the topics in it: their sessions are listed there, a run finds its schedule under
     * the id it has now, and a session somebody proposed to start begins where the topic is. They go on in their folders.
     */
    moveTopic(from: string, to: string) {
      const now = (path: string): string => movedPath(path, from, to);
      const moved = (r: SessionRecord): SessionRecord => ({
        ...r,
        topic: now(r.topic),
        ...(r.schedule !== undefined && { schedule: now(r.schedule) }),
        ...(r.needs && { needs: r.needs.map(n => (n.start ? { ...n, start: { ...n.start, topic: now(n.start.topic) } } : n)) }),
      });
      const changed = list.filter(r => JSON.stringify(moved(r)) !== JSON.stringify(r)).map(r => r.id);
      list = list.map(r => (changed.includes(r.id) ? moved(r) : r));
      sync(changed);
    },

    /** What the session waits for the person with, changed. */
    setNeeds,

    seen(id: string) {
      if (list.some(r => r.id === id && r.unread)) update(id, r => ({ ...r, unread: false }));
    },

    /** The person went away from it. */
    left(id: string) {
      if (list.some(r => r.id === id)) update(id, r => ({ ...r, looked: new Date().toISOString() }));
    },

    /**
     * Presses Esc in the session. The turn is the person's once nothing more is heard from it. Says whether the message
     * was taken back: its answer had not begun, and it is no longer in the conversation.
     */
    interrupt,

    /**
     * Takes the conversation back to before a message, as the harness's own /rewind does; `files`: what it changed in
     * files since then too. A turn that goes on is stopped, a session without a process is started. Returns why it could
     * not, "" when it did: the next message goes on from there.
     */
    async goBack(id: string, message: string, files: boolean): Promise<string> {
      if (goingBack.has(id)) return "It is going back already.";
      if (startingAgain.has(id)) return "The session is just starting again. Try again in a moment.";
      if (isDrafting(drafts.get(id) ?? NO_DRAFT)) return "Something is typed in the session's terminal and not sent. Send it or take it away first.";
      const messages = deps.promptsFrom?.(id, message) ?? [];
      if (messages.length === 0) return "That message is no longer in the conversation.";
      goesOnNoMore(id, "stopped");
      goingBack.add(id);
      try {
        const isNew = !ptys.has(id);
        if (isNew) goOn(id);
        // Stopped before its answer began, the last message is out of the conversation already.
        const gone = doing(id) === "working" && (await interrupt(id)) ? 1 : 0;
        if (gone === messages.length) {
          wentBack.add(id);
          return "";
        }
        if (!(await isFree(id)) || hasDialog((await screenNow(id)).lines)) return "Claude Code is not ready to go back. Look in the terminal.";
        if (isNew) await sleep(DRAWN_MS);
        const pty = ptys.get(id);
        if (!pty) return "Claude Code is not running.";
        const why = await goBackIn(pty, { seen: output.get(id) ?? "", size: sizes.get(id) ?? START_SIZE, messages: messages.slice(gone), files });
        if (why) return why;
        wentBack.add(id);
        // The harness puts the message into its prompt, to be sent again as it was.
        empty(id, pty, messages.at(-1) ?? "");
        return "";
      } finally {
        goingBack.delete(id);
        void flush(id);
      }
    },

    /**
     * Since when what the person said there has to be in the conversation, or was not taken: nothing goes on, nothing
     * is held back, and the harness has been silent for longer than it needs. "" while that cannot be said.
     */
    quietSince(id: string): string {
      const record = list.find(r => r.id === id);
      if (!record || !ptys.has(id) || record.deaf || record.status !== "your-turn" || isHeld(id)) return "";
      const heard = Math.max(typedAt.get(id) ?? 0, freeAt.get(id) ?? 0, Date.parse(record.lastActiveAt));
      return Date.now() - heard > takenMs ? (launched.get(id) ?? "") : "";
    },

    /** The session this one was started from, while it is known. */
    parentOf(id: string): Session | null {
      const parent = list.find(r => r.id === find(id).parent);
      return parent ? publicView(parent) : null;
    },

    /**
     * Switches the permission mode as Shift+Tab does, pressing it until the footer shows the mode or it went round;
     * returns the mode it got to. A mode the session does not offer (bypass, unless allowed) is never reached. A session
     * without a process is not started for it: the next message starts it so.
     */
    async mode(id: string, target: PermissionMode): Promise<PermissionMode | ""> {
      if (isOffered(target) && list.some(r => r.id === id && r.status === "closed")) {
        update(id, r => ({ ...r, info: { ...(r.info ?? EMPTY_INFO), mode: target }, nextMode: target }));
      }
      const pty = ptys.get(id);
      const current = () => list.find(r => r.id === id)?.info?.mode ?? "";
      // At a question Shift+Tab is an answer ("allow all edits"), not the mode.
      if (!pty || booting.has(id) || goingBack.has(id) || dialogs.has(id) || find(id).status === "needs-you") return current();
      for (let step = 0; step < MODE_STEPS && current() !== target; step++) {
        pty.write(SHIFT_TAB);
        await sleep(MODE_STEP_MS);
      }
      return current();
    },

    /** The chat holds a question for the person, or holds none any more: the session is then where it was before. */
    asks(id: string, waiting: boolean) {
      const status = waiting ? "needs-you" : (askedIn.get(id) ?? "working");
      if (list.some(r => r.id === id && r.status !== status && r.status !== "closed")) update(id, r => ({ ...r, status }));
    },

    /** `asking`: the session still waits for an answer mag holds, whatever else the event says. */
    hook(id: string, event: HookEvent, asking = false) {
      // The process that ends for another one has nothing more to say of the session.
      if (startingAgain.has(id)) return;
      unheard.delete(id);
      const known = list.find(r => r.id === id);
      // What the conversation from before /clear still had to say is not about the one that goes on.
      if (!known || (known.earlier?.includes(event.session_id) && !OPENS.has(event.hook_event_name))) return;
      if (isSentAgents(event)) return heardSentAgent(id, event, asking);
      if (isMode(event.permission_mode)) saidModes.set(id, event.permission_mode);
      const prompt = event.hook_event_name === "UserPromptSubmit" ? (event.prompt ?? "") : null;
      if (prompt !== null) {
        wentBack.delete(id);
        if (isWake(prompt)) woken.add(id);
        else woken.delete(id);
      }
      if (event.hook_event_name === "SessionEnd" && event.reason === "other" && AT_WORK.has(known.status)) cutOff.add(id);
      if (event.hook_event_name === "SessionEnd" && !opensAnother(event)) leaving.set(id, goingOn(id));
      const compacted = compacting.has(id);
      noteCompaction(id, event);
      // While the chat holds a question, the turn under it goes on with the session's own events.
      if (asking && known.status === "needs-you") turnUnderAsk(id, event);
      const pending = queued.get(id);
      if (event.hook_event_name === "SessionStart") booting.delete(id);
      const opens = event.hook_event_name === "SessionStart" && (opening.delete(id) || (pending ?? []).some(m => !isCommand(m.text)));
      if (event.hook_event_name === "SessionStart" && pending) {
        // The harness reports its start before its prompt is drawn.
        freeAt.set(id, Date.now() + DRAWN_MS);
        void flush(id);
      }
      if (event.to_model) switchedFrom.set(id, event.from_model ?? "");
      else if (event.model && event.model !== switchedFrom.get(id)) switchedFrom.delete(id);
      const listed = find(id).background ?? [];
      const background = backgroundAfter(listed, event);
      // The first message of a run is its recipe; one after its first answer is someone's, unless mag or the harness wrote it.
      const talked = (r: SessionRecord) => r.schedule !== undefined && r.lastMessage !== "" && prompt !== null && !isWake(prompt) && !isNobodys(prompt, listed);
      const failed = failedAfter(known.failed ?? false, event);
      // What a process that is gone still says is from before the pick.
      const inMode = known.nextMode && !ptys.has(id) ? known.nextMode : event.permission_mode;
      update(id, r => ({
        ...follow(r, event),
        ...(talked(r) && { talked: true }),
        // A message taken before the harness said that the compaction is done: it works on, in a turn of its own.
        ...(compacted && prompt !== null && { began: now() }),
        ...(!failed && { goesOn: undefined, leftAtLimit: undefined, refusedUntil: undefined }),
        deaf: undefined,
        ended: opens || (r.goesOn && failed) ? r.ended : undefined,
        background,
        info: infoFromHook(r.info ?? EMPTY_INFO, { ...event, permission_mode: inMode }, switchedFrom.get(id)),
        nextModel: modelToKeep(r.nextModel, event),
        // Given with each start while it is so: after "Ask first" the harness would resume in the mode its settings name.
        nextMode: isMode(inMode) && inMode !== r.nextMode ? undefined : r.nextMode,
        status: asking ? "needs-you" : nextStatus(r.status, event, opens),
        unread: unreadAfter(r.unread ?? false, event, woken.has(id)),
        failed,
        // A reminder that the session waits is not work in it.
        lastActiveAt: event.hook_event_name === "Notification" ? r.lastActiveAt : now(),
        ...(event.last_assistant_message
          && !(woken.has(id) && isNothingNeeded(event.last_assistant_message)) && { lastMessage: saidLine(event.last_assistant_message), saidAt: now() }),
      }));
      if (opens) freeIfSilent(id, OPENING_MS);
      const record = find(id);
      const title = record.untitled ? nameFrom(deps.harnessTitle(record.resumeId, record.cwd ?? "")) : "";
      if (title) update(id, r => ({ ...r, name: title, untitled: undefined }));
      if (event.hook_event_name === "Interrupt") stopped(id);
      if (GOES_ON.has(event.hook_event_name) && record.status !== "needs-you") void flush(id);
      // What was typed in the middle of the turn is taken now, or never.
      if (typedAt.has(id) && record.status === "your-turn") askIfTaken(id);
    },

    dispose() {
      const ran = [...ptys.keys(), ...startingAgain.keys(), ...list.map(r => r.id).filter(waitsToGoOn)];
      for (const [id, pty] of ptys) {
        takeBack(id);
        pty.kill();
      }
      ptys.clear();
      startingAgain.clear();
      keys.clear();
      if (ran.length === 0) return;
      // A switch that still waited for its moment.
      const modelFor = (id: string): string | undefined => queued.get(id)?.flatMap(m => /^\/model (\S+)/.exec(m.text)?.[1] ?? []).at(-1);
      list = list.map(r => (ran.includes(r.id) ? { ...withoutMag(r, now()), nextModel: modelFor(r.id) ?? r.nextModel } : r));
      sync(ran);
    },
  };
};
