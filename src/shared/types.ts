import type { Connectors, PluginOption } from "./connectors.ts";
import type { CatalogFound, CatalogQuery } from "./plugin-catalog.ts";
import type { ServerDraft } from "./server-draft.ts";
import type { Entry } from "./decisions.ts";
import type { Stopped } from "./closing.ts";
import type { CutOff, Ended } from "./process-end.ts";
import type { GoesOn, LeftAtLimit, RefusedUntil } from "./usage-limit.ts";
import type { Author, Choice } from "./journal.ts";
import type { AgentChat, AgentsNow } from "./agents.ts";
import type { Spot } from "./tree.ts";
import type { Cached, ChatItem } from "./transcript.ts";

// What the main process and the window share: the workspace's tree, sessions and the IPC surface.

/** A topic: a folder under <workspace>/.mag/topics that has a context.md. The root is the workspace itself. */
export type Topic = {
  /** Relative to <workspace>/.mag/topics, with "/" separators; "" for the workspace's own topic. */
  readonly path: string;
  readonly title: string;
  /** One line about the topic, shown to its neighbours' sessions and in the tree. */
  readonly summary: string;
  readonly children: readonly Topic[];
};

export type Workspace = {
  readonly root: string;
  readonly tree: Topic;
};

/** A repository right inside a folder the person chose. */
export type FoundRepository = {
  /** Its folder's name. */
  readonly name: string;
  readonly path: string;
  /** The file it keeps its rules for Claude Code in: "CLAUDE.md", "AGENTS.md", or "" for none. */
  readonly rules: string;
  /** It is a workspace of its own: as a topic it comes with its topics, decisions and sessions. */
  readonly workspace: boolean;
};

/** A folder above the chosen one that could be the workspace instead. */
export type FolderAbove = {
  readonly root: string;
  readonly name: string;
};

/**
 * A folder the person chose, as mag sees it before it opens it: there is one workspace for all of a person's work, so
 * they are told what they chose, and what in it could be a topic.
 */
export type ChosenFolder = {
  readonly root: string;
  readonly name: string;
  /** It is a workspace already: it opens as it is. */
  readonly isWorkspace: boolean;
  /** It is one repository itself. */
  readonly isRepository: boolean;
  /** The repositories right inside it, by name. */
  readonly repositories: readonly FoundRepository[];
  /** The workspace it lies in, the nearest above: there it is a topic, not a workspace of its own. */
  readonly inside: FolderAbove | null;
  /** The folder above it, when that holds more repositories: with the names of those. */
  readonly above: (FolderAbove & { readonly repositories: readonly string[] }) | null;
};

/** A workspace that became a topic of another one, with all that was in it. */
export type JoinedWorkspace = {
  /** The topic it is now. */
  readonly topic: string;
  readonly title: string;
  /** The folder it was the workspace of. */
  readonly from: string;
  /** How many topics came, its own among them, and how many sessions. */
  readonly topics: number;
  readonly sessions: number;
};

/** A workspace that was opened, and the topics made for it on the way. */
export type OpenedWorkspace = {
  readonly workspace: Workspace;
  /** The topics that are new in it: one for each folder, also those that came as a workspace of their own. */
  readonly made: readonly string[];
  readonly joined: readonly JoinedWorkspace[];
};

export type TopicFiles = {
  readonly dir: string;
  readonly context: string;
  readonly state: string;
  readonly backlog: string;
  readonly decisions: string;
  /** Where the topic's sessions run, resolved from the nearest context.md that names one. */
  readonly cwd: string;
};

/**
 * A folder sessions run in, and what Claude Code takes from it as far as its files say: mag reads them to tell the
 * person, Claude Code finds them itself.
 */
export type Folder = {
  readonly path: string;
  /** False when nothing is there: a session meant for it runs in the workspace folder. */
  readonly exists: boolean;
  /** It is the workspace folder itself. */
  readonly whole: boolean;
  /** The checkout git keeps it in, by its path: itself or a folder above; "" when it is in none. */
  readonly repo: string;
  /** How many folders stand right in it, when it is the workspace folder and no checkout; else 0. */
  readonly holds: number;
  /** The files of instructions it has itself, by name: CLAUDE.md and the like. */
  readonly rules: readonly string[];
  /** The folders above it that have such files, the nearest first, by name. */
  readonly rulesAbove: readonly string[];
  readonly skills: number;
  readonly agents: number;
  readonly commands: number;
  /** MCP servers its .mcp.json names. */
  readonly servers: number;
  readonly hooks: boolean;
  /** The notes in Claude Code's own memory for it, which every session that runs there shares. */
  readonly notes: number;
};

/** The folder a topic's sessions run in. */
export type TopicFolder = Folder & {
  /** The topic whose context.md names it: this one or one above; null when none does, and it is the workspace folder. */
  readonly namedBy: string | null;
};

/** Where a session runs, and where one started in its topic now would; with the workspace folder, to name them from. */
export type SessionFolder = { readonly path: string; readonly topics: string; readonly root: string };

/** A topic above, with what it says that holds below too. */
export type Above = {
  readonly topic: string;
  readonly title: string;
  readonly rules: string;
  readonly rulesFile: string;
  readonly decisions: readonly Entry[];
  readonly decisionsFile: string;
};

/** A message of the person that no session has sorted to its end yet. */
export type Waiting = {
  readonly id: string;
  readonly session: string;
  /** The message in the session's chat. */
  readonly item: string;
  readonly text: string;
  readonly at: string;
};

/** The words of the person a decision rests on, and the message they stand in; no words when Claude made it. */
export type Origin = { readonly quote: string; readonly session: string; readonly item: string; readonly at: string };

/** The files a topic can keep somewhere else than in its own folder. */
export type FileKey = "decisions" | "state";

/** All the topic's page shows of its files, read as they are now. */
/** A file somebody put into a topic's folder: a report, a note. */
export type TopicFile = { readonly topic: string; readonly path: string; /** From the topic's folder. */ readonly name: string; readonly at: string };

export type OnlyYou = { readonly topic: string; readonly text: string };

/** What work given to a session came to, waiting for the one that gave it, which the person closed. */
export type Report = {
  readonly id: string;
  /** The session that did the work, and the answer the report is; "" for one that was deleted. */
  readonly session: string;
  readonly item: string;
  readonly name: string;
  /** The closed session that gave the work, and the topic it is in: the report stands on that one's page. */
  readonly to: string;
  readonly toName: string;
  readonly topic: string;
  /** The first words of the work. */
  readonly asked: string;
  readonly said: string;
  readonly at: string;
};

export type TopicPage = {
  readonly stamp: string;
  readonly dir: string;
  readonly brief: string;
  readonly briefFile: string;
  readonly state: string;
  readonly stateFile: string;
  /** When the state was last written; "" without one. */
  readonly stateAt: string;
  /** What only the person can do, outside mag, as sessions wrote it down here and in the topics under this one. */
  readonly onlyYou: readonly OnlyYou[];
  readonly decisions: readonly Entry[];
  /** The lists they stand in, those that are there: the project's, then mag's own. */
  readonly decisionsFiles: readonly string[];
  /** Where each that mag recorded comes from, by its id. */
  readonly origins: Readonly<Record<string, Origin>>;
  /** What was replaced, beside each list. */
  readonly historyFiles: readonly string[];
  readonly above: readonly Above[];
  readonly waiting: readonly Waiting[];
  /** Files the topic's project keeps already, for a topic that has none of its own. */
  readonly offers: readonly { readonly key: FileKey; readonly path: string }[];
  /** Open questions about statements that do not agree, one of them from here. */
  readonly questions: readonly Disagreement[];
  /** What waits for sessions that the person closed, here and in the topics under this one. */
  readonly reports: readonly Report[];
  readonly elsewhere: Elsewhere | null;
  /** The files it keeps its decisions, its state and its backlog in that cannot be read now. */
  readonly unreadable: readonly string[];
  /** What else stands in its folder, the latest first. */
  readonly files: readonly TopicFile[];
  readonly cwd: string;
};

/** Work a session left running when its turn ended, as the harness's Stop hook lists it. */
export type BackgroundTask = {
  readonly id: string;
  /** The harness's word for it: "shell", "subagent", "monitor", "workflow"…; "timer" for a prompt it is to get later. */
  readonly type: string;
  readonly label: string;
  /** When a timer goes off next. */
  readonly next?: string;
  readonly repeats?: true;
};

/**
 * Where a session stands, read from the harness's own hooks.
 * - starting: launched, its SessionStart has not come yet
 * - working: the agent is busy (a prompt was sent, a tool ran)
 * - needs-you: the harness waits on you: a permission, a question form
 * - your-turn: the agent's turn ended (Stop)
 * - closed: no process; open it again to resume
 */
export type SessionStatus = "starting" | "working" | "needs-you" | "your-turn" | "closed";

/**
 * Something a session proposed that only the person's word does: a session to start, close or open again. What the
 * agent asks them is not kept here: it stands in its answer, or in the harness's own question form.
 */
export type Need = {
  readonly id: string;
  /** start, close, open: the session it would start, close or open again. ask, seen: a question, in a file of before; it marks nothing. */
  readonly kind: "start" | "close" | "open" | "ask" | "seen";
  /** The name of the session. */
  readonly text: string;
  /** Of a question of before: the answers to pick from. */
  readonly options?: readonly string[];
  readonly at: string;
  /** Of a session to start: what it is for, and how it starts. */
  readonly about?: string;
  readonly start?: { readonly topic: string; readonly message: string; readonly options: StartOptions; readonly agentPick?: AgentPick };
  /** The session to close or open. */
  readonly target?: string;
  /** Of a question of before: it was written past, or settled elsewhere. */
  readonly past?: { readonly settledIn?: string };
};

/** What the person said to one of them: the word of its button; "" leaves it. `picked`: the session starts with these instead. */
export type NeedAnswer = { readonly need: string; readonly words: string; readonly picked?: Picked };

/** A piece of given work: the session that does it, and the message that gave it. */
export type WorkRef = { readonly session: string; readonly message: string };

/** Such a piece as a new session took it over; `report`: the one of its ends the session was started from, by its id. */
export type TakenWork = WorkRef & { readonly report?: string };

/** What a new session starts from, written with its row and never changed after that. */
export type StartedFrom = {
  /** The session whose words it goes on from: one the person had closed, or the one that wrote the report. */
  readonly continues?: string;
  /** The open child sessions of that one the person had it take over; there, if empty too, when it took its place. */
  readonly tookOver?: readonly string[];
  /** The unfinished given work it took over: its end is told here. */
  readonly tookWork?: readonly TakenWork[];
};

/** What the person has a new session go on from: a session they closed, a report that waits for one, or the place of a coordinator they closed. */
export type SourceRef =
  | { readonly kind: "session" | "coordinator"; readonly session: string }
  | { readonly kind: "report"; readonly report: string };

/**
 * Given work of a closed session that is owed to it. open: it is unfinished. waits: its report came, and nobody was told.
 * more: it was told while something still ran, and mag promised to tell what comes of that.
 */
export type OwedWork = WorkRef & {
  /** The session that does it, by its name, and the topic it is in. */
  readonly name: string;
  readonly topic: string;
  readonly asked: string;
  /** When it was given; when its report came, if its session was deleted since. */
  readonly at: string;
  readonly state: "open" | "waits" | "more";
};

/** A report a session was told: where it stands. `session` is "" for one that was deleted. */
export type ToldReport = {
  readonly id: string;
  readonly session: string;
  readonly item: string;
  readonly name: string;
  readonly asked: string;
  readonly said: string;
  readonly at: string;
};

/** What a new session would go on from, for the person to see before anything is sent. */
export type Source = {
  readonly kind: SourceRef["kind"];
  /** The session whose words it goes on from; the id of one that was deleted stays with its report. */
  readonly session: string;
  readonly name: string;
  /** What it said last, or the report; "" when it said nothing. With when that was, and the answer in its chat. */
  readonly said: string;
  readonly at: string;
  readonly item: string;
  /** Where the new session is started, and the folder it runs in when that is not the topic's. */
  readonly topic: string;
  readonly cwd: string;
  /** Of a coordinator: its open child sessions in this topic, what is owed to it, and the reports it already got, the newest first. */
  readonly children: readonly string[];
  readonly work: readonly OwedWork[];
  readonly reports: readonly ToldReport[];
};

/** What of a coordinator the person has the new session take over, as they saw it. */
export type Takes = { readonly children: readonly string[]; readonly work: readonly WorkRef[] };

/** The model (by its full name, where that is known) and effort an agent gave a session it started, and why, in its words. */
export type AgentPick = { readonly model: string; readonly effort: string; readonly why: string };

/** `tookOver` and `tookWork` are there once its first message was taken: they count from then on. */
export type Session = StartedFrom & {
  /** The harness's own session id: mag passes it with --session-id and resumes with --resume. */
  readonly id: string;
  readonly topic: string;
  readonly name: string;
  readonly createdAt: string;
  readonly lastActiveAt: string;
  readonly status: SessionStatus;
  /** When it began the turn it is on, or the last one. */
  readonly began?: string;
  /** The last thing the agent said, from its Stop hook, cut to a line. */
  readonly lastMessage: string;
  /** When it said that; a session that is closed or opened again was active since, and said nothing. */
  readonly saidAt?: string;
  /** When the person last wrote there, as the journal has it. */
  readonly wrote?: string;
  /** Not open: the person closed it, or it was imported and has not run here yet. Listed only under All; its conversation is kept. */
  readonly hidden?: boolean;
  /** The session this one was started from. */
  readonly parent?: string;
  /** It began with the parent's whole conversation, not clean. */
  readonly fork?: boolean;
  /** Its turn ended and the person has not looked since. */
  readonly unread?: boolean;
  /** When the person last went away from it: what came after is new to them. */
  readonly looked?: string;
  /** Its last turn broke off on an error. */
  readonly failed?: boolean;
  /** That error was the usage limit, and mag has it go on by itself once that is over, unless something else decides first. */
  readonly goesOn?: GoesOn;
  /** It was the usage limit, and it does not go on by itself: why. */
  readonly leftAtLimit?: LeftAtLimit;
  /** The limit still stands until then, whether it goes on by itself or not. Gone with the next turn. */
  readonly refusedUntil?: RefusedUntil;
  /** Its process ended by itself before it was done: why, until the session goes on. */
  readonly ended?: Ended;
  /** What was going when it was closed, or started again in another topic, until it begins a turn. One that was at work when it started again has stopped. */
  readonly stopped?: Stopped;
  /** Its process runs, but nothing of what it does reaches mag: its hooks are off, or do not get through. */
  readonly deaf?: true;
  /** Its process starts, and nothing was said to it: it is only opened, and has no turn. */
  readonly onlyOpens?: true;
  /** Its harness shows something of its own in the place of its prompt, which no hook says: what is sent waits until it is gone. */
  readonly dialog?: true;
  /** A message of the person or of another session was sent there, and Claude does not have it (lost), or may have begun on it before its process was gone (unclear): it stands there until the person sends or drops it. */
  readonly missed?: "lost" | "unclear";
  /** What it asks in its chat now. Only the window puts it here: main tells of asks apart from the sessions. */
  readonly asks?: readonly Ask[];
  /** It asked which of two statements holds, and the person has not picked. */
  readonly asksWhich?: true;
  /** The schedule it is a run of. */
  readonly schedule?: string;
  /** A run the person started, not the clock. */
  readonly hand?: true;
  /** A run that went on after its recipe was done: someone wrote to it, so mag does not put it away. */
  readonly talked?: boolean;
  /** The session whose agent started it, through mag's tools. */
  readonly by?: string;
  /** The proposal of that agent the person created it from. */
  readonly proposal?: string;
  readonly agentPick?: AgentPick;
  /** The message of the person whose words that agent quoted for it, in the session they wrote it in. */
  readonly asked?: AskedIn;
  readonly background?: readonly BackgroundTask[];
  /** What it waits for the person with. */
  readonly needs?: readonly Need[];
  /** The sessions it gave work to that are not done: the end of one brings it back by itself. */
  readonly waits?: readonly Awaited[];
  /** All the sessions it gave work to, by their ids, whatever came of it. */
  readonly gaveTo?: readonly string[];
  /** A run of a schedule: when its process ended in the middle of a turn. What that turn said last is no answer. */
  readonly turnsCutAt?: readonly string[];
  /** The topic it stands in was made of it, and it was not asked yet to write what that is. */
  readonly describes?: true;
  /** It was moved, and its process still goes by the topic it started in: null when that one is deleted. `isIdle`: the next message starts it again. */
  readonly goesBy?: { readonly topic: string | null; readonly isIdle: boolean };
  /** What the session runs with, as its hooks and its terminal last showed it. */
  readonly info?: SessionInfo;
  /** Since when it compacts its conversation because the person asked; it says nothing else for up to a minute then. */
  readonly compacting?: string;
};

/** A session that is at work for another one. `backTo`: it took that work over, and the reports go back to this one when it is deleted. */
export type Awaited = { readonly id: string; readonly name: string; readonly backTo?: string };

/** A message of the person; its id is one in its session only. */
export type AskedIn = { readonly session: string; readonly message: string };

/** What --effort takes, the least first. */
export const EFFORTS: readonly string[] = ["low", "medium", "high", "xhigh", "max"];

/** The harness's permission modes, as its hooks name them. */
/** Every permission mode of the harness that mag knows, in the order its own menu has them. */
export const PERMISSION_MODES = ["default", "acceptEdits", "plan", "auto", "bypassPermissions"] as const;

export type PermissionMode = (typeof PERMISSION_MODES)[number];

export type SessionInfo = {
  readonly model: string;
  readonly effort: string;
  readonly mode: PermissionMode | "";
  /** The model's context window, in tokens; 0 when not known yet. */
  readonly contextSize: number;
};

/** A model the account can pick, as the harness's /model lists it. */
export type ModelChoice = {
  /** What /model takes: an alias ("opus") or a full id. */
  readonly value: string;
  readonly label: string;
  readonly description: string;
  readonly model: string;
  readonly efforts: readonly string[];
};

/** A slash command, skill or custom command the session's harness knows. */
export type CommandChoice = {
  readonly name: string;
  readonly description: string;
  readonly hint: string;
};

export type Catalog = {
  readonly models: readonly ModelChoice[];
  readonly commands: readonly CommandChoice[];
  /** Why there is nothing to pick from: there is no claude, or it did not answer. */
  readonly problem?: "missing" | "silent";
};

/** A decision mag wrote into a topic's file, as the file has it now. */
export type Receipt = {
  readonly change: string;
  readonly topic: string;
  readonly title: string;
  readonly kind: "force" | "dropped" | "leaning";
  /** What was written then. */
  readonly text: string;
  readonly lead: string;
  /** The entry as it reads now, without its date and its bold: what the person changes. */
  readonly words: string;
  /** Its first words now, when they are others. */
  readonly now: string;
  /** Claude decided it itself. */
  readonly mine: boolean;
  readonly file: string;
  /** The leads of what it took the place of. */
  readonly replaced: readonly string[];
  /** Older entries it left standing in other words, with what each said before and says since. */
  readonly amended: readonly { readonly title: string; readonly topic: string; readonly lead: string; readonly before: string; readonly now: string }[];
  /** Rules above that it goes against, for its own topic only. */
  readonly against: readonly { readonly title: string; readonly lead: string }[];
  /** The person has not said yet whether it holds only there or takes the rule's place. */
  readonly choice: boolean;
  /** there: as mag wrote it. amended: a later decision changed a part of it. edited: a hand did. replaced: a later decision took its place. gone: a hand took it out. unreadable: its file cannot be read now. */
  readonly state: "there" | "amended" | "edited" | "replaced" | "gone" | "undone" | "unreadable";
};

/** A place in the workspace that has the words looked for; `text` is cut to them. */
export type Found =
  | { readonly kind: "decision"; readonly topic: string; readonly entry: string; readonly text: string; readonly at: string }
  /** The topic's state, tasks or description, or a file in its folder. */
  | { readonly kind: "note"; readonly topic: string; readonly name: string; readonly path: string; readonly text: string }
  | { readonly kind: "said"; readonly session: string; readonly item: string; readonly mine: boolean; readonly text: string; readonly at: string };

/** Two statements that do not agree, as the person is asked about them. */
export type Disagreement = {
  readonly id: string;
  readonly session: string;
  readonly at: string;
  readonly sides: readonly [DisagreementSide, DisagreementSide];
  readonly why: string;
  readonly proposal: string;
  /** "gone": one of the two is not in its file any more, so there is nothing left to ask. */
  readonly state: "open" | "gone" | Choice;
};
export type DisagreementSide = {
  readonly text: string;
  readonly date: string;
  readonly source: string;
  /** The file it stands in; "" for something that was only found to be so. */
  readonly file: string;
};

/** What became different in the topic's decisions without mag. */
export type Elsewhere = {
  readonly since: string;
  readonly added: readonly Entry[];
  readonly gone: readonly Entry[];
  readonly changed: readonly { readonly before: Entry; readonly after: Entry }[];
};

/** What became of a message of the chat. */
export type MessageNote = {
  readonly message: string;
  readonly by: Author;
  readonly receipts: readonly Receipt[];
  /** What the topic says of itself and of where its work stands, rewritten in the turn of this message. */
  readonly briefs: readonly BriefNote[];
  /** The sessions an agent started on the words of this message. It says nothing of whether all of the message was given out. */
  readonly started: readonly string[];
};

export type BriefNote = {
  readonly change: string;
  readonly what: "description" | "state";
  readonly topic: string;
  readonly title: string;
  readonly file: string;
  readonly came: readonly string[];
  readonly gone: readonly string[];
  /** there: as it was written. changed: something wrote to the file since. */
  readonly state: "there" | "changed" | "undone";
};

/** A message that was sent and is not in the conversation. */
export type Unsent = {
  readonly id: string;
  readonly text: string;
  readonly at: string;
  /** It was handed to Claude, whose process was gone before it said that it has it: it may have begun on it. */
  readonly unclear?: true;
};

/** The conversation as the chat shows it, and how full its context is. */
export type Chat = {
  /** Changes with the transcript: a reader that has this one needs nothing new. */
  readonly stamp: string;
  readonly items: readonly ChatItem[];
  /** Claude Code has deleted the transcript of the conversation the session is on. */
  readonly noTranscript?: true;
  /** Tokens the last request sent: the context in use. */
  readonly tokens: number;
  readonly model: string;
  readonly cached?: Cached;
  /** How many tokens the chat has when the harness sums it up by itself; 0 when it does not, or that is not known. */
  readonly compactsAt?: number;
  /** What there is to say of a message, by its item. */
  readonly notes?: Readonly<Record<string, MessageNote>>;
  /** Messages of the person, or of another session, that Claude does not have, or may not have. */
  readonly unsent?: readonly Unsent[];
  /** What the session asked about statements that do not agree, by id. */
  readonly questions?: Readonly<Record<string, Disagreement>>;
};

/**
 * Something the harness asks the person before it goes on (its PermissionRequest hook): a tool to allow, a question
 * (AskUserQuestion), a plan to approve (ExitPlanMode). The hook waits for the answer.
 */
export type Ask = {
  readonly id: string;
  readonly session: string;
  readonly tool: string;
  /** The agent of the session that asks; none when the session itself does. */
  readonly agent?: string;
  readonly input: Readonly<Record<string, unknown>>;
  /** The rules the harness offers for "don't ask again", as it gives them. */
  readonly suggestions: readonly unknown[];
  readonly at: string;
};

export type AskAnswer =
  | { readonly kind: "allow"; readonly always?: boolean }
  | { readonly kind: "deny"; readonly message?: string }
  /** AskUserQuestion: the label picked (labels joined by ", " for several) per question text. */
  | { readonly kind: "answers"; readonly answers: Readonly<Record<string, string>> }
  /** ExitPlanMode approved; the mode to go on in. */
  | { readonly kind: "plan"; readonly mode: PermissionMode }
  /** Leave it to the harness's own prompt, in the terminal. */
  | { readonly kind: "terminal" };

/** A session as mag keeps it in <workspace>/.mag/sessions.json. */
export type StoredSession = Session & {
  /** The harness's current id for this session; it changes with /clear. */
  readonly resumeId: string;
  /** The ids it had before, the oldest first: the chat still shows those conversations. */
  readonly earlier?: readonly string[];
  /** Where the session runs: set when it starts, so it resumes where the harness keeps its conversation. */
  readonly cwd?: string;
  /** Its name is only its first message's words so far: the harness's title for it takes their place. */
  readonly untitled?: boolean;
  /** What the person picked for it when it was started, for a start that has to be made again. */
  readonly picked?: Picked;
  /** The model it was switched to and has not answered with, as --model takes it: the harness resumes with that of the last answer. */
  readonly nextModel?: string;
  /** The permission mode picked for it while it had no process, for as long as it runs with it. */
  readonly nextMode?: PermissionMode;
  /** The conversation it had to begin anew with, because the harness no longer had the one before. */
  readonly lost?: string;
  /** When it was last had go on after it was cut off, by mag or by the person's button. */
  readonly magHadItGoOnAt?: string;
  /** What it was at before its process began to start with no message: until it runs, that is all there is to lose. */
  readonly startsFrom?: CutOff;
};

/** What can be picked for a session on its command line. */
export type Picked = Pick<StartOptions, "model" | "effort" | "mode">;

/** What is picked for a session that is there already. */
export type Repick = { readonly model?: Pick<ModelChoice, "value" | "model">; readonly effort?: string };

/** The hook events mag listens to, as the harness names them. */
export type HookEvent = {
  readonly hook_event_name: string;
  readonly session_id: string;
  readonly notification_type?: string;
  readonly last_assistant_message?: string;
  readonly source?: string;
  /** Who began a compaction: "manual" is /compact, "auto" the harness, mostly in the background of a turn. */
  readonly trigger?: string;
  /** The kind of error a turn broke off on. */
  readonly error?: string;
  /** Why a session ended: "clear" and "resume" go on in another conversation. */
  readonly reason?: string;
  /** The prompt that was sent. */
  readonly prompt?: string;
  /** The event is a subagent's, not the session's own. */
  readonly agent_id?: string;
  /** What kind of agent that is, as the harness names it; "" for one it runs for itself. */
  readonly agent_type?: string;
  readonly model?: string;
  /** Of a switch of the model: what it was, and what it is from the next request on. */
  readonly from_model?: string;
  readonly to_model?: string;
  readonly effort?: { readonly level?: string };
  readonly permission_mode?: string;
  readonly context_window?: { readonly context_window_size?: number };
  readonly tool_name?: string;
  /** The call's id, as the transcript has it. */
  readonly tool_use_id?: string;
  readonly tool_input?: Record<string, unknown>;
  readonly permission_suggestions?: readonly unknown[];
  /** The timers set in the session (its cron jobs), told at the end of a turn. */
  readonly session_crons?: readonly { readonly id?: string; readonly prompt?: string; readonly next_fire_at?: number; readonly recurring?: boolean }[];
  readonly background_tasks?: readonly {
    readonly id?: string;
    readonly type?: string;
    readonly description?: string;
    readonly command?: string;
    readonly name?: string;
  }[];
};

/**
 * What is picked for a new session. Anything left out is as the session it is started from has it (its parent, or the
 * one whose agent starts it), and the harness's own default when it is started from none.
 */
export type StartOptions = {
  readonly model?: string;
  readonly effort?: string;
  readonly mode?: PermissionMode;
  readonly parent?: string;
  readonly fork?: boolean;
  /** Another folder to run in than the topic's, or the parent's; a fork stays where its parent's conversation is. */
  readonly cwd?: string;
};

/** What a schedule's file says. */
export type ScheduleDraft = {
  readonly title: string;
  /** A cron line in local time, one moment ("2026-12-24 09:00"), or "" for a recipe run only by hand. */
  readonly when: string;
  /** The first message of every run. */
  readonly recipe: string;
  readonly model?: string;
  readonly effort?: string;
  readonly mode?: PermissionMode;
};

/** A recipe a topic runs by the clock: a file in the topic's "schedules" folder. Each run is a session of the topic. */
export type Schedule = ScheduleDraft & {
  /** The file's path from .mag/topics: "payments/schedules/digest.md". */
  readonly id: string;
  readonly topic: string;
  readonly file: string;
  /** Turned on, on this computer: the file alone runs nothing. */
  readonly on: boolean;
  /** It was turned on, and its file asks for other permissions since: it waits to be turned on again. */
  readonly held: boolean;
  /** Why it cannot run; "" when it can. */
  readonly problem: string;
  /** When it runs next; "" for never. */
  readonly next: string;
  /** Why its last time gave no run; "" when it did. */
  readonly note: string;
};

/** Who names a file by a path: a relative one is from that session's folder, or from that topic's. */
export type FileFrom = { readonly session?: string; readonly topic?: string };

/** A file or a folder as a path names it, and where opening it leads. */
export type FilePlace = {
  readonly path: string;
  readonly name: string;
  readonly kind: "file" | "folder" | "missing";
  /** The app that opens it, by its name; "" when opening it would run it or no app here takes it: Finder shows it then. */
  readonly opensIn: string;
};

/** A file as the viewer shows it. */
export type FileView = {
  readonly path: string;
  readonly name: string;
  /**
   * A folder has what stands in it as its text, a name a line. A picture has `picture`, and its text as well when it is
   * written as one (an SVG). Binary is all the viewer does not show: it only says what the file is.
   */
  readonly kind: "text" | "picture" | "binary" | "folder" | "missing";
  readonly text: string;
  /** The picture as an address the window shows. */
  readonly picture?: string;
  readonly size: number;
  /** When it was written last, in milliseconds: another number is another file to show. */
  readonly changed: number;
  /** Of an HTML file: the address the viewer shows it at as the page it is, and the key its words are signed with (shared/page.ts). */
  readonly page?: { readonly url: string; readonly key: string };
  /** As in `FilePlace`. */
  readonly opensIn: string;
};

/** The files of a folder for what is typed after "@" in a message. */
export type FilesFound = {
  /** From the folder, the best first. */
  readonly paths: readonly string[];
  /** How many more fit what was typed. */
  readonly more: number;
  /** How many files the folder has. */
  readonly all: number;
};

/** Whose folder: the one a session runs in, or the one a topic's sessions start in. */
export type FolderOf = { readonly session?: string; readonly topic?: string };

export type ThemeChoice = "system" | "light" | "dark";

/** How the app's own update stands. `off`: this build takes none. */
export type UpdateState =
  | { readonly kind: "off" | "latest" }
  | { readonly kind: "downloading" | "ready"; readonly version: string }
  | { readonly kind: "failed"; readonly reason: string };

/**
 * Where mag has its environment from. `terminal`: it was started from one. `interactive`: the person's shell said it, as
 * their terminal starts it. `login`: only a shell that is not interactive answered, and `system`: none did; with those
 * two another claude or node may be found than in their terminal.
 */
export type EnvironmentFrom = "terminal" | "interactive" | "login" | "system";

/** The claude that mag's sessions would run; no version: there is none. */
export type FoundClaude = { readonly version: string; readonly signedIn: boolean };

/** That claude and what it runs with, for the person to compare with their terminal. */
export type ClaudeHere = FoundClaude & {
  /** The file; "" when PATH has none and it is left to the login shell. */
  readonly path: string;
  /** Other installations further down the PATH. */
  readonly others: readonly string[];
  /** The node that a script started by claude gets, an apiKeyHelper among them; "" for none. */
  readonly node: string;
  readonly from: EnvironmentFrom;
  /** The path the person set in mag, or MAG_CLAUDE; "" when it is the first one PATH has. */
  readonly chosen: string;
  /** Set by MAG_CLAUDE: not to be changed in the window. */
  readonly fixed: boolean;
};

/**
 * The apiKeyHelper of the person's Claude Code settings, run once more as a session runs it. What it prints is a key
 * and stays in the main process; what it complains of comes without anything that looks like one.
 */
export type HelperCheck = {
  readonly command: string;
  /** null: it did not end in time. */
  readonly code: number | null;
  readonly stderr: string;
  /** It ended well but printed no key. */
  readonly empty: boolean;
  readonly node: string;
};

export type ApiChannels = {
  "workspace:get"(): Workspace | null;
  /**
   * Looks at a folder before it is opened: the one the person picks in the system's dialog, or one the look before
   * named (the folder above, the workspace around). Null when they picked none.
   */
  "workspace:look"(folder?: string): ChosenFolder | null;
  /**
   * Opens a folder that was looked at as the workspace, and makes a topic for each of these folders that has none: its
   * sessions run there. A folder that is a workspace of its own is joined: it comes with its topics and sessions, and
   * is no workspace afterwards. Null when the person stayed where they were.
   */
  "workspace:open"(root: string, folders: readonly string[]): OpenedWorkspace | null;
  /** The workspace that is open, looked at as a folder: whether it is one repository with others beside it. */
  "workspace:here"(): ChosenFolder | null;
  /** What the person has to know that is about no session, each once. */
  "notices:take"(): readonly string[];
  /** A new topic; with a folder its sessions run there, without one where those of the topic above do. */
  "topic:create"(parent: string, name: string, folder?: string): string;
  /** The folder the topic's sessions run in, and what it gives them. */
  "topic:folder"(topic: string): TopicFolder;
  /** Names the folder the topic's sessions run in, in its context.md; null takes the name away, and they run where those of the topic above do. */
  "topic:set-folder"(topic: string, folder: string | null): void;
  /** What a folder gives the sessions that run in it. */
  "folder:about"(path: string): Folder;
  /** Has the person choose a folder, in the system's own window; null when they chose none. */
  "folder:choose"(): string | null;
  /** Changes the title in the topic's context.md; its folder keeps its name. */
  "topic:rename"(topic: string, title: string): void;
  /**
   * Puts the topic, with the topics, sessions and schedules in it, in another topic, or before or after one; returns
   * the path it has then. Beside a neighbour it only gets another place in their order, and keeps its path. Not the
   * workspace's own topic, and not into itself or below.
   */
  "topic:move"(topic: string, to: Spot): string;
  /**
   * Makes a subtopic of a session, in the topic it stands in, and moves the session there with these others; returns its
   * path. The session is asked to write what the topic is once it starts there. With a folder new sessions run in that.
   */
  "topic:of-session"(session: string, name: string, along: readonly string[], folder?: string): string;
  /** Takes that back: the sessions return, and the topic goes to the Trash. False when it stays, for something is in it by now. */
  "topic:undo-of-session"(topic: string): boolean;
  /**
   * The topic's folder goes to the Trash, with the topics and schedules in it; every session in them is deleted. Not
   * the workspace's own topic.
   */
  "topic:delete"(topic: string): void;
  /** The topic's page; null when it is still the one with this stamp. */
  "topic:page"(topic: string, stamp?: string): TopicPage | null;
  /** Has the topic go on with a file its project keeps already. */
  "topic:use-file"(topic: string, key: FileKey, path: string): void;
  /** Takes a recorded decision back; what it replaced returns. */
  "decision:undo"(change: string): void;
  /** What the topic says of itself goes back to what it was before. */
  "brief:undo"(change: string): void;
  /** The person's own words for a recorded decision, in the topic they mean. */
  "decision:edit"(change: string, words: string, topic: string): void;
  /** A decision that goes against a rule above holds for everyone: it takes the rule's place. */
  "decision:everywhere"(change: string): void;
  /** It holds only for its topic. */
  "decision:only-here"(change: string): void;
  /** Which of two statements holds; the other goes to the history. */
  "question:answer"(id: string, pick: Choice): void;
  /** Puts an entry back that changed in the file without mag; without one: all of it was seen, and stands. */
  "elsewhere:put-back"(topic: string, entry: string): void;
  "elsewhere:seen"(topic: string): void;
  /** Sends a message again that Claude does not have, or may not have. */
  "message:resend"(session: string, id: string): void;
  "message:drop"(session: string, id: string): void;
  /** There is no decision in the message that is not recorded. */
  "message:settle"(session: string, id: string): void;
  /** The text a new session of the topic gets when it starts. */
  "topic:gets"(topic: string): string;
  "topic:catalog"(topic: string): Catalog;
  /** Opens it in its app. What would run when it is opened is shown in Finder instead. */
  "path:open"(path: string): void;
  /** Shows it in Finder; of what is not there, the nearest folder that is. */
  "path:reveal"(path: string): void;
  /** Puts the path on the clipboard. */
  "path:copy"(path: string): void;
  /** Where a path leads that a session or a topic's own file names. */
  "file:place"(path: string, from?: FileFrom): FilePlace;
  /** A file or a folder put to a message, as it is now; null when it is not there. */
  "file:about"(path: string): FileAbout | null;
  /** A file to look at, by a path as a session of this id or a topic's own file names it. */
  "file:read"(path: string, from?: FileFrom): FileView;
  /** What stands in the topics' folders beside the files mag keeps: reports, notes. */
  "file:list"(): readonly TopicFile[];
  /** The files of the folder a message goes to that fit what is typed after "@"; none in a folder git does not keep. */
  "file:find"(from: FolderOf, query: string): FilesFound;
  /** The decisions and notes of all topics that have these words. */
  "find:written"(query: string): readonly Found[];
  /** What was said with these words in any session; the first call after mag starts reads them all, and takes longer. */
  "find:said"(query: string): readonly Found[];
  "claude:find"(): FoundClaude;
  "claude:here"(): ClaudeHere;
  /** Another claude to run, by path; "" for the first one PATH has. Sessions that run keep theirs. */
  "claude:choose"(path: string): ClaudeHere;
  /** Null: the settings the session reads name no apiKeyHelper. */
  "claude:helper"(session: string): HelperCheck | null;
  "update:get"(): UpdateState;
  /** Asks whether to restart now, when something would stop with mag, and goes on with the new version. */
  "update:install"(): void;
  "theme:get"(): ThemeChoice;
  "theme:set"(choice: ThemeChoice): void;
  "session:list"(): readonly Session[];
  "session:start"(topic: string, prompt: string, options?: StartOptions): Session;
  /** What a new session would go on from; null when that is gone: deleted, open again, or told already. Changes nothing. */
  "source:read"(from: SourceRef): Source | null;
  /** What a session that goes on from it is told of it at its start, word for word; "" when it is gone. */
  "source:gets"(from: SourceRef, takes: Takes): string;
  /** Starts a session that goes on from it, by this first message; the same one when it was asked for twice. */
  "session:continue"(from: SourceRef, prompt: string, options?: StartOptions, takes?: Takes): Session;
  /** The person does not need this report: it counts as told. */
  "report:dismiss"(id: string): void;
  /** Where the session runs, and where one started in its topic now would. */
  "session:folder"(id: string): SessionFolder;
  "session:open"(id: string): Session;
  /** The person's answer to what a session waits for: one of its options, or "" to take it off the list. */
  "need:answer"(session: string, answers: readonly NeedAnswer[]): void;
  "session:put-away"(id: string): void;
  "session:bring-back"(id: string): void;
  /** Off the list for good; its conversation goes to the Trash. */
  "session:delete"(id: string): void;
  "session:rename"(id: string, name: string): void;
  "session:move"(id: string, topic: string): void;
  /** Ends its process, with what goes on in it, and has a new one go on with the conversation: it then goes by the topic it stands in. */
  "session:start-again"(id: string): void;
  /** The person is looking at the session: it is not unread any more. */
  "session:seen"(id: string): void;
  /** The person went away from it: to another session, or from the window. */
  "session:left"(id: string): void;
  /** Presses Esc. Returns the message when its answer had not begun: it is no longer in the conversation. */
  "session:interrupt"(id: string): string;
  /** Has a session that was cut off in the middle of its work go on with it. */
  "session:go-on"(id: string): void;
  /** Copies the harness's own id of the session, for claude --resume. */
  "session:copy-id"(id: string): void;
  /** Shows the session's transcript in Finder. */
  "session:reveal"(id: string): void;
  "pty:snapshot"(id: string): string;
  /** The session's chat; null when it is still the one with this stamp. */
  "session:chat"(id: string, stamp?: string): Chat | null;
  /** What the session's agents that have not ended do now; null when it is still as with this stamp. */
  "session:agents"(id: string, stamp?: string): AgentsNow | null;
  /** The conversation of an agent the session sent, or one of its agents did; null when it is still the one with this stamp. */
  "agent:read"(session: string, agent: string, stamp?: string): AgentChat | null;
  "session:send"(id: string, text: string): void;
  /**
   * Takes the conversation back to before this message, `files` as well when it changed some since, and sends the text
   * from there. Returns why it could not go back, and then nothing was sent; "" when it did.
   */
  "session:go-back"(id: string, message: string, text: string, files: boolean): string;
  /** Keeps a picture for a message; returns its path. */
  "picture:keep"(type: string, bytes: Uint8Array): string;
  /** A kept picture as a data: address; "" when it is gone. */
  "picture:read"(path: string): string;
  /** Asks where to save a drawing, and as what: a PNG, or the SVG or page it was drawn as. */
  "drawing:save"(title: string, code: string): void;
  /** The models and commands the session's harness offers. */
  "session:catalog"(id: string): Catalog;
  /** Another permission mode for the session: as Shift+Tab switches it, or for its next start. Returns the mode it got to. */
  "session:mode"(id: string, mode: PermissionMode): PermissionMode | "";
  /** Another model or effort for the session: shown at once, without starting it for that. */
  "session:pick"(id: string, pick: Repick): void;
  /** What a switch of its model has to read again. */
  "session:usage"(id: string): Pick<Chat, "tokens" | "cached">;
  "schedule:list"(): readonly Schedule[];
  /** Writes the schedule's file, a new one without an id; returns its id. `on` turns it on or off, as it was when left out. */
  "schedule:save"(topic: string, draft: ScheduleDraft, id?: string, on?: boolean): string;
  "schedule:turn"(id: string, on: boolean): void;
  /** Runs it now, whatever its times. */
  "schedule:run"(id: string): Session;
  /** Its file goes to the Trash; its runs stay. */
  "schedule:delete"(id: string): void;
  "ask:list"(): readonly Ask[];
  "ask:answer"(id: string, answer: AskAnswer): void;
  "connectors:get"(): Connectors;
  "connectors:refresh"(): void;
  "connectors:search"(query: CatalogQuery): CatalogFound;
  /** Installs a plugin; true when it wants something filled in before it works. */
  "connectors:add"(id: string): boolean;
  /** Adds a server of the person's own; true when it was added. */
  "connectors:add-own"(draft: ServerDraft): boolean;
  "connectors:remove"(key: string): void;
  "connectors:turn"(key: string, on: boolean): void;
  "connectors:options"(id: string): readonly PluginOption[];
  /** True when the values were saved. */
  "connectors:configure"(id: string, values: Readonly<Record<string, string>>): boolean;
  "connectors:sign-in"(server: string): void;
  "connectors:cancel-sign-in"(server: string): void;
  "connectors:sign-out"(server: string): void;
  /** Has the open sessions that do nothing now load what changed. */
  "connectors:catch-up"(): void;
};

/** What the main process tells the window by itself, and with what. */
export type PushChannels = {
  readonly "pty:data": readonly [id: string, data: string];
  readonly "sessions:changed": readonly [sessions: readonly Session[]];
  readonly "tree:changed": readonly [workspace: Workspace];
  readonly "asks:changed": readonly [asks: readonly Ask[]];
  readonly "schedules:changed": readonly [schedules: readonly Schedule[]];
  readonly "connectors:changed": readonly [connectors: Connectors];
  /** What a session's chat is read from was written to. */
  readonly "chat:changed": readonly [session: string];
  /** One of the session's agents wrote to its file. */
  readonly "agents:changed": readonly [session: string];
  /** There is a notice to take. */
  readonly notice: readonly [];
  readonly "update:changed": readonly [state: UpdateState];
};

type Listen<K extends keyof PushChannels> = (listener: (...args: PushChannels[K]) => void) => () => void;

/** What the window says of a file put to a message beside its name. */
export type FileAbout = { readonly size: number; readonly folder: boolean };

export type Api = {
  /** Where a file that was dropped or pasted into the window lies on the disk; "" for one that is no file there. */
  pathOf(file: File): string;
  invoke<K extends keyof ApiChannels>(
    channel: K,
    ...args: Parameters<ApiChannels[K]>): Promise<ReturnType<ApiChannels[K]>>;
  write(id: string, data: string): void;
  resize(id: string, cols: number, rows: number): void;
  readonly onData: Listen<"pty:data">;
  readonly onSessions: Listen<"sessions:changed">;
  readonly onTree: Listen<"tree:changed">;
  readonly onAsks: Listen<"asks:changed">;
  readonly onSchedules: Listen<"schedules:changed">;
  readonly onConnectors: Listen<"connectors:changed">;
  readonly onChat: Listen<"chat:changed">;
  readonly onAgents: Listen<"agents:changed">;
  readonly onNotice: Listen<"notice">;
  readonly onUpdate: Listen<"update:changed">;
};
