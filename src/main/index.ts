import { appendFileSync, existsSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, join } from "node:path";
import { app, autoUpdater, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, powerMonitor, protocol } from "electron";
import electronUpdater from "electron-updater";
import { rankFiles } from "../shared/at-files.ts";
import { DRAWING_SCHEME, drawingFile, drawingFileName, isSvg } from "../shared/drawing.ts";
import { isPage, PAGE_SCHEME } from "../shared/page.ts";
import { needWords, startsWith } from "../shared/needs.ts";
import { badgeOf, cutOffByQuit, onlyWaitsForLimit } from "../shared/quit.ts";
import { isBeforeNext, isGoing, runName, runsOf, wasBrokenOff } from "../shared/schedule.ts";
import { isBetweenTurns, isSentAgents, markOf } from "../shared/status.ts";
import { isWithin, parentAt, type Spot } from "../shared/tree.ts";
import { compactionsIn } from "../shared/transcript.ts";
import type { ApiChannels, Chat, ClaudeHere, EnvironmentFrom, FileFrom, HookEvent, JoinedWorkspace, ModelChoice, NeedAnswer, PushChannels, Schedule, Session, Workspace } from "../shared/types.ts";
import { agentTools, FREE, standing } from "./agent-tools.ts";
import { filesIn } from "./at-files.ts";
import { createAsks } from "./asks.ts";
import { createCatalogs } from "./catalog.ts";
import { lookAt } from "./chosen.ts";
import { joinWorkspace } from "./join.ts";
import { createConnectors, type ConnectorsHub } from "./connectors.ts";
import { lastRunNote, lostNote, relationNote, runNote, startedByNote } from "./context.ts";
import { lookAtDrawing, pictureOf, serveDrawings } from "./drawings.ts";
import { aboutFile, filePlace, readFileView } from "./files.ts";
import { findClaude } from "./find-claude.ts";
import { copyPath, openInItsApp, openLink, opensIn, putAway, showInFinder, trash } from "./leaves.ts";
import { createGoOn, type GoOn } from "./go-on.ts";
import { createHeard } from "./heard.ts";
import { hookSettings, PERMISSION_WAIT_MS, startHookServer, toolsConfig, type HookServer } from "./hook-server.ts";
import { compactsAt } from "./compacts-at.ts";
import { checkHelper, helperOf } from "./key-helper.ts";
import { loginEnv } from "./login-env.ts";
import { othersOf, placeOf } from "./login-shell.ts";
import { answerMcp } from "./mcp.ts";
import { createFind, type Find } from "./find.ts";
import { cameTo } from "./last-run.ts";
import { createMemory, type MemoryHub } from "./memory.ts";
import { isOpenElsewhere, openedBy } from "./one-mag.ts";
import { createRemovals, type Removals } from "./removals.ts";
import { answerPage, PAGE_LIMIT, showPage } from "./pages.ts";
import { keepPicture, readPicture } from "./pictures.ts";
import { setMenu } from "./menu.ts";
import { createSchedules, type Schedules } from "./schedules.ts";
import { createSources, type Sources } from "./sources.ts";
import { chooseClaude, claudeBin, createSessions, fixSpawnHelper, sessionEnv, type Sessions } from "./sessions.ts";
import { readSettings, saveSettings, takeOver, type Settings } from "./settings.ts";
import { createAgents } from "./agents.ts";
import { folderFacts } from "./folder.ts";
import { createChatWatch } from "./chat-watch.ts";
import { agentsFolder, conversationAt, createTranscripts, findTranscript, harnessTitle } from "./transcript.ts";
import { createTopicOfSession, type TopicOfSession } from "./topic-of-session.ts";
import { createUpdates, updateWords } from "./updates.ts";
import {
  createTopic,
  cwdTopic,
  ensureWorkspace,
  filesOfTopics,
  isWorkspace,
  keepFileAt,
  magDir,
  moveTopic,
  readTopicFiles,
  renameTopic,
  resolveCwd,
  scanTopic,
  sessionsFile,
  setTopicFolder,
  topicDir,
  topicOfFolder,
  topicPaths,
  topicsDir,
} from "./workspace.ts";

// One window over one workspace folder. The workspace's topics are folders of context files in .mag/topics; a topic's
// sessions are the harness's own interactive sessions (claude) in a terminal, started with the topic's context by a
// SessionStart hook and followed by its other hooks. What the person can do in the window, a session's agent can do
// through mag's tools (agent-tools.ts). mag adds nothing else to the harness. Sessions and schedules live in this process,
// not in the window: closing the window only hides it, and they go on until mag is quit.

// Another data folder: for tests and a second instance, and for a build that is being worked on, which must not touch the
// workspace the person has open in the app they use.
if (process.env.MAG_USER_DATA) app.setPath("userData", process.env.MAG_USER_DATA);
else if (!app.isPackaged) app.setPath("userData", `${app.getPath("userData")}-dev`);
else takeOver(join(app.getPath("appData"), "mag v3"), app.getPath("userData"));

// Before the app is ready, and for all of them in one call: schemes that behave like the web's, so that a drawing and a
// page of the disk each have an origin that is not mag's.
protocol.registerSchemesAsPrivileged([DRAWING_SCHEME, PAGE_SCHEME].map(scheme => ({ scheme, privileges: { standard: true, secure: true } })));

/** What went wrong and was caught by nothing else: so that it can be looked at later. */
const errorsFile = (): string => join(app.getPath("userData"), "errors.log");
/** What the harness said of each session (heard.ts). */
const HEARD = createHeard(join(app.getPath("userData"), "heard.log"));
/** What is turned on on this computer (schedules.ts). */
const schedulesFile = (): string => join(app.getPath("userData"), "schedules.json");
const SCHEDULES_TICK_MS = 15_000;
/** The runs before it that a new run is told about. */
const RUNS_TOLD = 3;
const TREE_DEBOUNCE_MS = 250;
const LIST_DEBOUNCE_MS = 100;
/** Between two commands typed in a session: the first one works before the next is read. */
const CATCH_UP_GAP_MS = 4000;
const TRANSCRIPTS = createTranscripts();
const CHAT_WATCH = createChatWatch(id => send("chat:changed", id));
/** Agents at work write many times a second, each to its own file: the window is told of all of it together. */
const AGENTS_TOGETHER_MS = 400;
const AGENTS = createAgents({ readFile: TRANSCRIPTS.readFile });
const AGENT_WATCH = createChatWatch(id => send("agents:changed", id), Date.now, AGENTS_TOGETHER_MS);
const CATALOGS = createCatalogs(claudeBin, () => sessionEnv(process.env, {}));
const ASKS = createAsks({
  waitMs: PERMISSION_WAIT_MS,
  onChange(list) {
    return send("asks:changed", list);
  },
  onSession(id, waiting) {
    return current?.sessions.asks(id, waiting);
  },
});

type State = {
  readonly root: string;
  readonly sessions: Sessions;
  readonly memory: MemoryHub;
  readonly sources: Sources;
  readonly find: Find;
  readonly removals: Removals;
  readonly topicOfSession: TopicOfSession;
  readonly connectors: ConnectorsHub;
  readonly schedules: Schedules;
  readonly clock: NodeJS.Timeout;
  readonly goOn: GoOn;
  readonly watchers: readonly FSWatcher[];
  /** Takes back the note that this mag has the workspace open. */
  left(): void;
};

let window: BrowserWindow | null = null;
/** mag is on its way out: the window closes for real. */
let quitting = false;
/** The open workspace is being closed: what its sessions come to by that is for the next one that opens it, not for the window. */
let isClosing = false;
let hooks: HookServer | null = null;
let current: State | null = null;

const send = <K extends keyof PushChannels>(channel: K, ...args: PushChannels[K]) => {
  if (window && !window.isDestroyed()) window.webContents.send(channel, ...args);
};

/** Things the person has to know, until a window takes them. */
let notices: readonly string[] = [];
const notice = (text: string) => {
  notices = [...notices, text];
  send("notice");
};

/** An error nobody was ready for. mag goes on: a session's work must not end because of a mistake beside it. */
const unexpected = (error: unknown) => {
  const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
  // eslint-disable-next-line no-console -- the errors file may be what failed
  console.error(text);
  try {
    appendFileSync(errorsFile(), `${new Date().toISOString()} ${text}\n`);
  } catch {
    // Nowhere to write it: it was said in the console.
  }
  notice(`Something went wrong in mag: ${error instanceof Error ? error.message : String(error)}`);
};

const workspaceOf = (root: string): Workspace => ({ root, tree: scanTopic(root) });

const readPrefs = (): Settings =>
  readSettings(app.getPath("userData"), () => notice("mag could not read its settings and begins with new ones. Choose your workspace folder again."));

const savePrefs = (patch: Settings) => saveSettings(app.getPath("userData"), { ...readPrefs(), ...patch });

const rememberedRoot = (): string | null => {
  if (process.env.MAG_WORKSPACE) return process.env.MAG_WORKSPACE;
  const root = readPrefs().root;
  return root && existsSync(root) ? root : null;
};

/** A schedule's earlier runs make room: one that is read is closed, one that is not stays without a process. */
const tidyRuns = (sessions: Sessions, schedule: Schedule) => {
  for (const run of runsOf(schedule, sessions.list())) {
    const mark = markOf(run);
    if (run.talked || run.hidden || isGoing(run) || mark === "waits") continue;
    if (mark === "done") sessions.putAway(run.id);
    else sessions.rest(run.id);
  }
};

const startRun = (sessions: Sessions, schedule: Schedule, hand = false): Session => {
  tidyRuns(sessions, schedule);
  const { model, effort, mode } = schedule;
  return sessions.start(
    schedule.topic,
    schedule.recipe,
    { ...(model && { model }), ...(effort && { effort }), ...(mode && { mode }) },
    { name: runName(schedule.title, new Date()), schedule: schedule.id, hand },
  );
};

const closeWorkspace = () => {
  isClosing = true;
  try {
    if (current) clearInterval(current.clock);
    current?.goOn.dispose();
    current?.memory.dispose();
    current?.left();
    current?.sessions.dispose();
    current?.connectors.dispose();
    for (const watcher of current?.watchers ?? []) watcher.close();
    CHAT_WATCH.close();
    AGENT_WATCH.close();
    current = null;
  } finally {
    isClosing = false;
  }
};

const openWorkspace = (root: string): Workspace => {
  closeWorkspace();
  if (!hooks) throw new Error("The hook server is not up");
  ensureWorkspace(root);
  const opened = openedBy(root);
  const settings = hookSettings(hooks.port, FREE);
  const sessions = createSessions({
    root,
    settings,
    tools: toolsConfig(hooks.port),
    cwdOf(topic) {
      return readTopicFiles(root, topic).cwd;
    },
    harnessTitle,
    writtenAt: conversationAt,
    alone: opened.alone,
    lastOpenAtMs: opened.lastOpenAtMs,
    onNotice: notice,
    compactions(id) {
      const at = sessions.where(id);
      return compactionsIn(TRANSCRIPTS.read(at.resumeId, at.cwd).items);
    },
    onData(id, data) {
      return send("pty:data", id, data);
    },
    onChange(list) {
      showList(list);
    },
    onExit(id) {
      ASKS.drop(id);
      connectors.gone(id);
      memory.closed(id);
    },
    onDied(id, status, went) {
      return memory.died(id, status, went);
    },
    onPutAway(id, status, went) {
      return memory.stopped(id, "The person closed it before it was done.", status, went);
    },
    onStopped(id, status, went) {
      return memory.stopped(id, "It was interrupted.", status, went);
    },
    onGoesOnNoMore(id, { after }) {
      return memory.goesOnNoMore(id, after);
    },
    onRefusedNoMore(id) {
      return memory.ends.look(id);
    },
    onOpenAgain(id) {
      return memory.ends.look(id);
    },
    onRemove(id, status, went) {
      return memory.removed(id, status, went);
    },
    onDeleted(id) {
      memory.deleted(id);
      find.forget(id);
    },
    goesByAnother(id) {
      return memory.goesBy(id) !== sessions.list().find(s => s.id === id)?.topic;
    },
    tookFirst(id) {
      // The list is shown once before there is a memory.
      return current?.memory.tookFirst(id) ?? false;
    },
    takenBack(id, at) {
      return memory.takenBack(id, at);
    },
    promptsFrom(id, message) {
      return memory.promptsFrom(id, message);
    },
    onSay(session, text, by, from) {
      const heard = session.status === "starting" && !sessions.running(session.id) ? "" : memory.lastSaid(session.id);
      return memory.journal.said(session.id, { topic: session.topic, by, text, answers: heard, ...(from && { from }) });
    },
    onPut(id, message, k, after) {
      return memory.journal.put(id, message, k, after);
    },
  });
  const memory = createMemory({
    root,
    sessions,
    readChat: TRANSCRIPTS.read,
    compactsAt(id) {
      const info = sessions.list().find(s => s.id === id)?.info;
      return info ? compactsAt(info, sessions.where(id).cwd, sessionEnv(process.env, {})) : 0;
    },
    standing(session) {
      return standing({ ...session, missed: memory.missed(session.id) || undefined }, ASKS.list());
    },
    tell(id, text) {
      return sessions.send(id, text, "mag");
    },
    say(id, text) {
      return sessions.send(id, text, "owner");
    },
    onHandled(id) {
      return sessions.seen(id);
    },
    askedToDescribe: sessions.askedToDescribe,
    lastRun(id) {
      return current ? lastRunOf(current, id) : "";
    },
    onTookOver() {
      return showList(sessions.shown());
    },
    needs: sessions.setNeeds,
    failed: unexpected,
    atLimit: sessions.atLimit,
    ...(process.env.MAG_GATHER_MS && { gatherMs: Number(process.env.MAG_GATHER_MS) }),
  });
  const sources = createSources({
    sessions,
    memory,
    cwdOf(topic) {
      return resolveCwd(root, topic);
    },
  });
  const find = createFind({
    root,
    sessions: sessions.shown,
    conversations(id) {
      const { earlier, resumeId, cwd } = sessions.where(id);
      return { ids: [...earlier, resumeId], cwd };
    },
    copyOf: memory.copies.read,
    decisionsOf: memory.decisions.own,
  });
  const removals = createRemovals({
    root,
    sessions,
    memory,
    discard(path) {
      return trash(path);
    },
    failed: unexpected,
  });
  const topicOfSession = createTopicOfSession({
    root,
    sessions,
    onMade() {
      return send("tree:changed", workspaceOf(root));
    },
    deleteTopic,
  });
  const connectors = createConnectors({
    bin: claudeBin,
    root,
    env() {
      return sessionEnv(process.env, {});
    },
    onChange(state) {
      return send("connectors:changed", state);
    },
    running() {
      return sessions.list().filter(s => sessions.running(s.id)).map(s => s.id);
    },
  });
  const schedules = createSchedules({
    root,
    stateFile: schedulesFile(),
    now() {
      return new Date();
    },
    start(schedule) {
      startRun(sessions, schedule);
    },
    isGoing(id) {
      return sessions.list().some(s => s.schedule === id && isBeforeNext(s));
    },
    wasBrokenOff(id, at) {
      return sessions.list().some(s => s.schedule === id && isBeforeNext(s) && wasBrokenOff(s, at));
    },
    onChange(list) {
      return send("schedules:changed", list);
    },
  });
  let timer: NodeJS.Timeout | null = null;
  // Only the topics: the workspace folder holds whole repositories.
  const watcher = watch(topicsDir(root), { recursive: true }, () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      if (current?.root !== root) return;
      send("tree:changed", workspaceOf(root));
      schedules.publish();
    }, TREE_DEBOUNCE_MS);
  });
  // Another mag on this workspace writes the same list of sessions.
  let reread: NodeJS.Timeout | null = null;
  const list = watch(magDir(root), (_, name) => {
    if (name !== basename(sessionsFile(root))) return;
    if (reread) clearTimeout(reread);
    reread = setTimeout(() => current?.sessions === sessions && sessions.reread(), LIST_DEBOUNCE_MS);
  });
  const clock = setInterval(() => {
    opened.stillOpen();
    schedules.tick();
    goOn.tick();
  }, SCHEDULES_TICK_MS);
  const goOn = createGoOn({
    sessions,
    memory,
    failed: unexpected,
    isAlone() {
      return !isOpenElsewhere(root);
    },
  });
  current = { root, sessions, memory, sources, find, removals, topicOfSession, connectors, schedules, clock, goOn, watchers: [watcher, list], left: opened.gone };
  memory.catchUp(opened.alone);
  memory.copyAll().catch(unexpected);
  removals.finish().catch(unexpected);
  void environment.then(() => current?.goOn === goOn && goOn.start());
  savePrefs({ root });
  app.dock?.setBadge(badgeOf(withMemory(sessions.shown())));
  return workspaceOf(root);
};

const statusOf = (id: string): Session["status"] | undefined => current?.sessions.list().find(s => s.id === id)?.status;

/** With what only the memory knows: whom each gave work to and what of that it waits for, whether it missed a message, whether it asked which of two statements holds, when the person last wrote there, and which topic it goes by when that is another one. */
const withMemory = (list: readonly Session[]): readonly Session[] => {
  if (!current) return list;
  const { memory, sessions } = current;
  const waits = memory.waits();
  const gaveTo = memory.gaveTo();
  const asksWhich = memory.asksWhich();
  return list.map((s) => {
    const missed = memory.missed(s.id);
    const goesBy = memory.goesBy(s.id);
    return {
      ...s,
      ...(waits.has(s.id) && { waits: waits.get(s.id) }),
      ...(gaveTo.has(s.id) && { gaveTo: gaveTo.get(s.id) }),
      ...(missed && { missed }),
      ...(asksWhich.has(s.id) && { asksWhich: true as const }),
      wrote: memory.lastWrote(s.id),
      ...(goesBy !== s.topic && { goesBy: { topic: goesBy, isIdle: sessions.isIdle(s.id) } }),
    };
  });
};

const showList = (list: readonly Session[]) => {
  if (isClosing) return;
  const all = withMemory(list);
  send("sessions:changed", all);
  app.dock?.setBadge(badgeOf(all));
};

const need = (): State => {
  if (!current) throw new Error("No workspace is open");
  return current;
};

/** What a session is to the ones around it: the one it was started from, the schedule it is a run of. */
const relationOf = (state: State, id: string, event: HookEvent): string => {
  const session = state.sessions.list().find(s => s.id === id);
  if (!session) return "";
  // The chat goes on where another one was: it must not act as if it knew that one.
  const isLost = state.sessions.where(id).lost === event.session_id;
  return [isLost ? lostNote(id) : "", startOf(state, session, event, isLost)].filter(Boolean).join("\n");
};

/** What it was started from: a schedule, another session, or neither. */
const startOf = (state: State, session: Session, event: HookEvent, isLost: boolean): string => {
  const parent = state.sessions.parentOf(session.id);
  const schedule = session.schedule ? state.schedules.list().find(s => s.id === session.schedule) : undefined;
  if (schedule) return runNote(schedule, runsBefore(state, schedule, session));
  const by = session.by ? state.sessions.list().find(s => s.id === session.by) : undefined;
  const started = session.by ? startedByNote(by?.name ?? "another session") : "";
  // A fork that lost its conversation has nothing of the original's any more.
  if (!parent || (isLost && session.fork)) return started;
  const at = state.sessions.where(parent.id);
  const conversations = [...at.earlier, at.resumeId];
  const transcripts = conversations.flatMap(own => findTranscript(own, at.cwd) ?? []);
  const busy = event.source === "fork" && (parent.status === "working" || parent.status === "needs-you");
  const relation = relationNote({
    parent: parent.name,
    fork: session.fork === true,
    here: event.source === "fork",
    since: `${session.createdAt.slice(0, 16).replace("T", " ")} UTC`,
    busy,
    session: parent.id,
    transcripts,
    hasLost: transcripts.length < conversations.length,
  });
  return [relation, started].filter(Boolean).join(" ");
};

/** What the runs before this one came to, for it to go on from there. */
const runsBefore = (state: State, schedule: Schedule, run: Session) =>
  runsOf(schedule, state.sessions.list())
    .filter(s => s.createdAt < run.createdAt)
    .slice(0, RUNS_TOLD)
    .map((s) => {
      const at = state.sessions.where(s.id);
      return { at: s.createdAt, said: s.lastMessage, session: s.id, transcript: findTranscript(at.resumeId, at.cwd) };
    });

const lastRunOf = (state: State, id: string): string => {
  const run = state.sessions.list().find(s => s.id === id);
  const schedule = run?.schedule ? state.schedules.list().find(s => s.id === run.schedule) : undefined;
  const last = run && schedule ? runsBefore(state, schedule, run)[0] : undefined;
  const session = state.sessions.list().find(s => s.id === last?.session);
  return last && session ? lastRunNote(last, cameTo(session, chatOf(session.id).items)) : "";
};

const deleteSession = (id: string): Promise<void> => need().removals.remove(id);

const runSchedule = (id: string): Session => {
  const { sessions, schedules } = need();
  const schedule = schedules.find(id);
  if (!schedule.recipe.trim()) throw new Error(schedule.problem);
  return startRun(sessions, schedule, true);
};

const deleteSchedule = async (id: string) => {
  const { schedules } = need();
  await trash(schedules.find(id).file);
  schedules.forget(id);
};

/**
 * Puts a topic in another one or beside one, with all that is in it. Its sessions go on where they run; those with a
 * process that go by it hear where its files are now, for the context they started with names the old folder. Another place
 * among the same neighbours changes no path, and is nothing to tell.
 */
const moveTopicTo = (topic: string, spot: Spot): string => {
  const { root, sessions, memory, schedules } = need();
  const to = moveTopic(root, topic, spot);
  // The tree first: sessions of a topic the window does not know yet would stand under the workspace for a moment.
  send("tree:changed", workspaceOf(root));
  if (to === topic) return to;
  sessions.moveTopic(topic, to);
  schedules.moved(topic, to);
  memory.moved(topic, to);
  const moved = `The person moved the topic "${memory.decisions.titleOf(to)}" under "${memory.decisions.titleOf(parentAt(spot))}".`;
  for (const s of sessions.list()) {
    const goesBy = memory.goesBy(s.id);
    if (goesBy !== null && isWithin(to, goesBy) && sessions.running(s.id)) memory.tellAlong(s.id, `${moved} The folder of your topic is ${topicDir(root, goesBy)} now: its files are there, not where you were told at the start.`);
  }
  showList(sessions.shown());
  return to;
};

/**
 * Deletes a topic with all that is in it. Its sessions first, so that nothing writes to the folder any more; then the
 * folder goes to the Trash, from where it can be put back by hand.
 */
const deleteTopic = async (topic: string) => {
  const { root, sessions, memory, schedules } = need();
  if (topic === "") throw new Error("The workspace's own topic cannot be deleted");
  // All at once: each is marked as deleted before the first file goes, so that a break in the middle leaves none behind.
  await Promise.all(sessions.list().filter(s => isWithin(topic, s.topic)).map(s => deleteSession(s.id)));
  const dir = topicDir(root, topic);
  if (existsSync(dir)) await trash(dir);
  schedules.forgetIn(topic);
  memory.gone(topic);
  // A session somebody proposed to start there has nowhere to start.
  for (const s of sessions.list()) sessions.setNeeds(s.id, needs => needs.filter(n => !n.start || !isWithin(topic, n.start.topic)));
  send("tree:changed", workspaceOf(root));
  showList(sessions.shown());
};

/** Has the open sessions that do nothing now load what changed in the connectors; returns how many. */
const reloadConnectors = (): number => {
  const { connectors, sessions } = need();
  const idle = (id: string) => sessions.running(id) && sessions.list().some(s => s.id === id && s.status === "your-turn");
  const behind = connectors.state().stale.filter(idle);
  for (const id of behind) {
    connectors.catchUp(id).forEach((command, i) => setTimeout(() => idle(id) && sessions.send(id, command, "mag"), i * CATCH_UP_GAP_MS));
  }
  return behind.length;
};

const chatOf = (id: string): Chat => {
  const chat = need().memory.chat(id);
  if (!chat) throw new Error(`No session ${id}`);
  return chat;
};

/**
 * The person's answer to what a session proposed: a session to start, close or open is mag's to do, and the agent is
 * told of it with its next step.
 */
const answerNeeds = async (session: string, answers: readonly NeedAnswer[]) => {
  await environment;
  const { sessions, memory } = need();
  const needs = sessions.list().find(s => s.id === session)?.needs ?? [];
  for (const asked of needs) {
    const answer = answers.find(a => a.need === asked.id);
    if (!answer) continue;
    const { words, picked } = answer;
    if (words === "") {
      memory.tellAlong(session, `The person took this off what you wait for: "${needWords(asked)}". Do not bring it up again by yourself.`);
      continue;
    }
    if (asked.kind === "start" && asked.start) {
      const { topic, message } = asked.start;
      const { options, agentPick } = startsWith(asked.start, picked);
      const started = sessions.start(topic, message, options, { name: asked.text, by: session, proposal: asked.id, ...(agentPick && { agentPick }) });
      memory.tellAlong(session, `The person had the session "${asked.text}" started: it is ${started.id}. mag tells you here when its turn ends.`);
    }
    if (asked.kind === "close" && asked.target) sessions.putAway(asked.target);
    if (asked.kind === "open" && asked.target) sessions.bringBack(asked.target);
    if (asked.kind === "close" || asked.kind === "open") memory.tellAlong(session, `The person ${asked.kind === "close" ? "closed" : "opened"} the session "${asked.text}", as you proposed.`);
  }
  // After it is done: what could not be done is still asked.
  sessions.setNeeds(session, now => now.filter(n => !answers.some(a => a.need === n.id)));
};

/** What a call of the draw tool drew; null when the session has no such call. */
const drawingOf = (id: string, call: string): string | null => {
  if (!current?.sessions.list().some(s => s.id === id)) return null;
  const item = chatOf(id).items.find(i => i.kind === "tool" && i.id === call);
  return item?.kind === "tool" ? item.drawing ?? null : null;
};

/** Asks where to, and writes the drawing there: as a picture, or as what it was drawn with. */
const saveDrawing = async (title: string, code: string) => {
  const source = isSvg(code) ? { name: "SVG", extensions: ["svg"] } : { name: "Web page", extensions: ["html"] };
  const options = { defaultPath: `${drawingFileName(title)}.png`, filters: [{ name: "PNG", extensions: ["png"] }, source] };
  const { filePath } = await (window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options));
  if (!filePath) return;
  const theme = nativeTheme.shouldUseDarkColors ? "dark" : "light";
  writeFileSync(filePath, filePath.toLowerCase().endsWith(".png") ? await pictureOf(code, theme) : drawingFile(title, code, theme));
};

/** The models Claude Code has where the session runs; none when it does not say. */
const modelsOf = async (id: string): Promise<readonly ModelChoice[]> => (await CATALOGS.of(need().sessions.where(id).cwd)).models;

/** A message to mag's tools from the agent whose process has the key. */
const answerAgent = (key: string, message: unknown): Promise<unknown> => {
  const me = current?.sessions.ofKey(key);
  if (!current || !me) return Promise.resolve(undefined);
  const { root, sessions, memory, schedules, connectors } = current;
  const deps = { root, sessions, memory, schedules, connectors, asks: ASKS.list, chatOf, deleteSession, runSchedule, deleteSchedule, reloadConnectors, lookAtDrawing, modelsOf };
  return answerMcp(agentTools(deps, me), message);
};

/**
 * What the agents of a session are read from: its conversations, the folders beside them where the harness keeps the
 * agents', and how its process stands. The window asks as long as it shows them, and from then on is told when an
 * agent writes.
 */
const agentsOf = (id: string) => {
  const { sessions } = need();
  const where = sessions.where(id);
  const conversations = [...where.earlier, where.resumeId];
  const folders = conversations.flatMap(own => [findTranscript(own, where.cwd) ?? []].flat().map(agentsFolder));
  AGENT_WATCH.read(id, folders.filter(folder => existsSync(folder)));
  const status = sessions.list().find(s => s.id === id)?.status;
  return {
    folders,
    items: conversations.flatMap(own => TRANSCRIPTS.read(own, where.cwd).items),
    since: sessions.runningSince(id),
    at: { runs: sessions.running(id), working: status === "working" || status === "needs-you" || status === "starting" },
  };
};

const handle = <K extends keyof ApiChannels>(
  channel: K,
  fn: (...args: Parameters<ApiChannels[K]>) => ReturnType<ApiChannels[K]> | Promise<ReturnType<ApiChannels[K]>>,
) =>
  ipcMain.handle(channel, (_event, ...args) => fn(...(args as Parameters<ApiChannels[K]>)));

const registerIpc = () => {
  handle("workspace:get", () => (current ? workspaceOf(current.root) : null));
  handle("workspace:look", async (folder) => {
    if (folder !== undefined && !looked.includes(folder)) return null;
    const root = folder ?? (await pickFolder());
    if (!root) return null;
    const chosen = lookAt(root);
    looked = [chosen.root, chosen.inside?.root, chosen.above?.root].filter((dir): dir is string => dir !== undefined);
    return chosen;
  });
  handle("workspace:open", async (root, folders) => {
    if (!looked.includes(root)) return null;
    const leaves = root !== current?.root;
    if (leaves && !(await mayLeave())) return null;
    const dirs = folders.filter(folder => folder !== root && statSync(folder, { throwIfNoEntry: false })?.isDirectory());
    const own = dirs.filter(isWorkspace);
    const joined: JoinedWorkspace[] = [];
    // A workspace that comes in is closed first: nothing of it runs while its files are carried over.
    if (leaves) closeWorkspace();
    try {
      for (const from of own) {
        try {
          joined.push(await joinWorkspace(root, from, { stateFile: schedulesFile(), discard: putAway }));
        } catch (error) {
          notice(`${basename(from)} did not come into ${basename(root)}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } finally {
      if (leaves) openWorkspace(root);
    }
    if (!leaves && joined.length > 0) {
      current?.sessions.reread();
      current?.schedules.publish();
    }
    const made = dirs
      .filter(folder => !own.includes(folder) && topicOfFolder(root, folder) === null)
      .map(folder => createTopic(root, "", basename(folder), folder));
    return { workspace: workspaceOf(root), made: [...joined.map(one => one.topic), ...made], joined };
  });
  handle("workspace:here", () => {
    if (!current) return null;
    const here = lookAt(current.root);
    looked = [here.root, here.inside?.root, here.above?.root].filter((dir): dir is string => dir !== undefined);
    return here;
  });
  handle("notices:take", () => {
    const taken = notices;
    notices = [];
    return taken;
  });
  handle("topic:create", (parent, name, folder) => createTopic(need().root, parent, name, folder));
  handle("topic:folder", (topic) => {
    const { root } = need();
    return { ...folderFacts(root, resolveCwd(root, topic)), namedBy: cwdTopic(root, topic) };
  });
  handle("topic:set-folder", (topic, folder) => setTopicFolder(need().root, topic, folder));
  handle("folder:about", path => folderFacts(need().root, path));
  handle("folder:choose", () =>
    pickFolder({ title: "Choose a folder for sessions to run in", message: "Choose the folder the sessions run in: a repository, say.", defaultPath: need().root }));
  handle("topic:rename", (topic, title) => {
    const { root, memory } = need();
    const before = memory.decisions.titleOf(topic);
    renameTopic(root, topic, title);
    const after = memory.decisions.titleOf(topic);
    if (before !== after) memory.tellTopic(topic, [`The person renamed this topic: "${before}" is "${after}" now.`, memory.renamed(topic, before)].filter(Boolean).join(" "));
  });
  handle("topic:move", moveTopicTo);
  handle("topic:of-session", (session, name, along, folder) => need().topicOfSession.make(session, name, along, folder));
  handle("topic:undo-of-session", topic => need().topicOfSession.undo(topic));
  handle("topic:delete", deleteTopic);
  handle("topic:page", (topic, stamp) => current?.memory.page(topic, stamp) ?? null);
  handle("topic:use-file", (topic, key, path) => keepFileAt(need().root, topic, key, path));
  handle("topic:gets", topic => need().memory.startsWith(topic));
  handle("decision:undo", change => need().memory.decisions.undo(change));
  handle("brief:undo", change => need().memory.undoContext(change));
  handle("decision:everywhere", change => need().memory.everywhere(change));
  handle("decision:only-here", change => need().memory.decisions.keep(change));
  handle("question:answer", (id, pick) => need().memory.answer(id, pick));
  handle("elsewhere:put-back", (topic, entry) => need().memory.putBack(topic, entry));
  handle("elsewhere:seen", topic => need().memory.accept(topic));
  handle("decision:edit", (change, words, topic) => need().memory.decisions.edit(change, words, topic));
  handle("message:resend", async (session, id) => {
    await environment;
    need().goOn.sendAgain(session, id);
  });
  handle("message:drop", (session, id) => {
    const { memory, sessions } = need();
    memory.journal.drop(session, id);
    // Nothing is missed there any more.
    showList(sessions.shown());
  });
  handle("message:settle", (session, id) => need().memory.journal.sort([{ session, id }]));
  handle("topic:catalog", async (topic) => {
    await environment;
    return CATALOGS.of(resolveCwd(need().root, topic));
  });
  /** The folders a path may be named from: a session names files from its own, a topic's file from the topic's or the project's. */
  const basesOf = (from?: FileFrom): readonly string[] => {
    const { root, sessions } = need();
    const session = from?.session ? sessions.list().find(s => s.id === from.session) : undefined;
    const topic = from?.topic ?? session?.topic;
    return [
      ...(session ? [sessions.where(session.id).cwd] : []),
      ...(topic === undefined ? [] : session ? [resolveCwd(root, topic), topicPaths(root, topic).dir] : [topicPaths(root, topic).dir, resolveCwd(root, topic)]),
      root,
    ];
  };
  handle("file:read", async (path, from) => {
    const view = readFileView(path, basesOf(from));
    // Also a page too long to read here as text: it is shown, without its source.
    const page = (view.kind === "text" || view.kind === "binary") && isPage(view.name) && view.size <= PAGE_LIMIT ? showPage(view.path) : null;
    return { ...view, ...(page && { page }), opensIn: view.kind === "missing" ? "" : await opensIn(view.path) };
  });
  handle("file:place", async (path, from) => {
    const place = filePlace(path, basesOf(from));
    return { ...place, opensIn: place.kind === "missing" ? "" : await opensIn(place.path) };
  });
  handle("file:list", () => filesOfTopics(need().root));
  handle("file:find", async (from, query) => {
    await environment;
    const { root, sessions } = need();
    // A child that is not started yet asks with its parent, and runs where that one does.
    return rankFiles(await filesIn(from.session ? sessions.where(from.session).cwd : resolveCwd(root, from.topic ?? "")), query);
  });
  handle("find:written", query => need().find.written(query));
  handle("find:said", query => need().find.said(query));
  handle("path:reveal", showInFinder);
  handle("path:copy", copyPath);
  handle("file:about", aboutFile);
  handle("claude:find", async () => {
    await environment;
    return findClaude(claudeBin(), sessionEnv(process.env, {}));
  });
  handle("claude:here", claudeHere);
  handle("claude:choose", (path) => {
    savePrefs({ claude: path.trim() || undefined });
    chooseClaude(path.trim());
    return claudeHere();
  });
  handle("claude:helper", async (session) => {
    await environment;
    const { cwd } = need().sessions.where(session);
    const env = sessionEnv(process.env, {});
    const command = helperOf(cwd, env);
    return command ? checkHelper(command, cwd, env) : null;
  });
  handle("update:get", () => UPDATES.state());
  handle("update:install", askToRestart);
  handle("theme:get", () => readPrefs().theme ?? "system");
  handle("theme:set", (choice) => {
    nativeTheme.themeSource = choice;
    savePrefs({ theme: choice });
  });
  handle("path:open", openInItsApp);
  handle("session:list", () => withMemory(need().sessions.shown()));
  handle("need:answer", answerNeeds);
  handle("session:start", async (topic, prompt, options) => {
    await environment;
    return need().sessions.start(topic, prompt, options);
  });
  handle("source:read", from => need().sources.read(from));
  handle("source:gets", (from, takes) => need().sources.gets(from, takes));
  handle("session:continue", async (from, prompt, options, takes) => {
    await environment;
    return need().sources.start(from, prompt, options, takes);
  });
  handle("report:dismiss", id => need().sources.dismiss(id));
  handle("session:folder", (id) => {
    const { root, sessions } = need();
    const topic = sessions.list().find(s => s.id === id)?.topic ?? "";
    return { path: sessions.where(id).cwd, topics: resolveCwd(root, topic), root };
  });
  handle("session:open", async (id) => {
    await environment;
    return need().sessions.open(id);
  });
  handle("session:put-away", id => need().sessions.putAway(id));
  handle("session:delete", deleteSession);
  handle("session:bring-back", id => need().sessions.bringBack(id));
  handle("session:rename", (id, name) => need().sessions.rename(id, name));
  handle("session:move", (id, topic) => need().sessions.move(id, topic));
  handle("session:start-again", async (id) => {
    await environment;
    await need().sessions.startAgain(id);
  });
  handle("session:seen", id => need().sessions.seen(id));
  // Also as the window lets go of a workspace that is closed already.
  handle("session:left", id => current?.sessions.left(id));
  handle("session:go-on", async (id) => {
    await environment;
    need().goOn.haveItGoOn(id);
  });
  handle("session:interrupt", async (id) => {
    const { sessions, memory } = need();
    return (await sessions.interrupt(id)) ? memory.giveBack(id) : "";
  });
  handle("session:copy-id", id => clipboard.writeText(need().sessions.where(id).resumeId));
  handle("session:reveal", (id) => {
    const at = need().sessions.where(id);
    const file = findTranscript(at.resumeId, at.cwd);
    if (file) showInFinder(file);
  });
  handle("pty:snapshot", id => need().sessions.snapshot(id));
  // The window asks again and again, also while mag quits.
  handle("session:chat", (id, stamp) => {
    if (!current) return null;
    CHAT_WATCH.read(id, current.memory.chatFiles(id));
    return current.memory.chat(id, stamp);
  });
  handle("session:agents", (id, stamp) => {
    if (!current) return null;
    const of = agentsOf(id);
    const next = AGENTS.now(of.items, of.folders, of.since);
    return next.stamp === stamp ? null : next;
  });
  handle("agent:read", (session, agent, stamp) => {
    if (!current) return null;
    const of = agentsOf(session);
    const next = AGENTS.read(agent, of.folders, of.items, of.since, of.at);
    return next.stamp === stamp ? null : next;
  });
  handle("drawing:save", saveDrawing);
  handle("picture:keep", (type, bytes) => keepPicture(need().root, type, bytes));
  handle("picture:read", path => readPicture(need().root, path));
  handle("session:send", async (id, text) => {
    await environment;
    const { memory, sessions } = need();
    memory.wroteOn(id, text);
    sessions.send(id, text, "owner");
  });
  handle("session:go-back", async (id, message, text, files) => {
    await environment;
    const { memory, sessions } = need();
    const why = await sessions.goBack(id, message, files);
    if (why) return why;
    memory.wentBack(id, message);
    memory.wroteOn(id, text);
    sessions.send(id, text, "owner");
    return "";
  });
  handle("session:catalog", async (id) => {
    await environment;
    return CATALOGS.of(need().sessions.where(id).cwd);
  });
  handle("session:mode", (id, mode) => need().sessions.mode(id, mode));
  handle("session:pick", (id, pick) => need().sessions.pick(id, pick));
  handle("session:usage", (id) => {
    const { tokens, cached } = chatOf(id);
    return { tokens, ...(cached && { cached }) };
  });
  handle("schedule:list", () => need().schedules.list());
  handle("schedule:save", (topic, draft, id, on) => {
    const { schedules } = need();
    const saved = schedules.save(topic, draft, id, true);
    if (on !== undefined) schedules.turn(saved, on);
    return saved;
  });
  handle("schedule:turn", (id, on) => need().schedules.turn(id, on));
  handle("schedule:run", runSchedule);
  handle("schedule:delete", deleteSchedule);
  handle("ask:list", () => ASKS.list());
  handle("ask:answer", (id, answer) => ASKS.answer(id, answer));
  handle("connectors:get", () => need().connectors.state());
  handle("connectors:refresh", () => need().connectors.refresh());
  handle("connectors:search", query => need().connectors.search(query));
  handle("connectors:add", id => need().connectors.add(id));
  handle("connectors:add-own", draft => need().connectors.addOwn(draft));
  handle("connectors:remove", key => need().connectors.remove(key));
  handle("connectors:turn", (key, on) => need().connectors.turn(key, on));
  handle("connectors:options", id => need().connectors.options(id));
  handle("connectors:configure", (id, values) => need().connectors.configure(id, values));
  handle("connectors:sign-in", server => need().connectors.signIn(server));
  handle("connectors:cancel-sign-in", server => need().connectors.cancelSignIn(server));
  handle("connectors:sign-out", server => need().connectors.signOut(server));
  handle("connectors:catch-up", () => void reloadConnectors());
  ipcMain.on("pty:input", (_event, id: string, data: string) => current?.sessions.write(id, data));
  ipcMain.on("pty:resize", (_event, id: string, cols: number, rows: number) => current?.sessions.resize(id, cols, rows));
};

const createWindow = () => {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: "mag",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#131315" : "#f4f4f5",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 20 },
    show: process.env.MAG_BACKGROUND !== "1",
    webPreferences: { preload: join(__dirname, "../preload/index.js"), sandbox: false },
  });
  // The dev server's address counts only in dev: an app as it is packed shows nothing but its own page.
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void window.loadFile(join(__dirname, "../renderer/index.html"));
  // A link in a message opens in the person's browser; the window itself never leaves mag.
  window.webContents.setWindowOpenHandler(({ url }) => {
    openLink(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (url !== window?.webContents.getURL()) event.preventDefault();
  });
  const own = window;
  own.on("close", (event) => {
    if (quitting) return;
    // Hidden, not closed: it comes back as it was, with what was typed and not sent.
    event.preventDefault();
    if (!own.isFullScreen()) return own.hide();
    // A full-screen window that hides leaves its empty black space behind.
    own.once("leave-full-screen", () => own.hide());
    own.setFullScreen(false);
  });
  own.on("closed", () => {
    window = null;
  });
};

const showWindow = () => {
  if (!window) return createWindow();
  if (window.isMinimized()) window.restore();
  window.show();
};

/** The folders the last look named: the window opens one of these and no other. */
let looked: readonly string[] = [];

/** What the system's window says when the person picks the folder that becomes their workspace. */
const FOR_WORKSPACE = {
  title: "Choose the folder with your repositories",
  message: "Choose the folder that holds your repositories: it becomes your workspace.",
};

/**
 * A folder the person picks: to be their workspace, or for a topic's sessions to run in. A check names a file in
 * MAG_CHOOSES instead: what that file says is the answer, and no window of the system is shown.
 */
const pickFolder = async (words: { readonly title: string; readonly message: string; readonly defaultPath?: string } = FOR_WORKSPACE): Promise<string | null> => {
  const told = process.env.MAG_CHOOSES;
  if (told) return (existsSync(told) && readFileSync(told, "utf8").trim()) || null;
  const options = { ...words, buttonLabel: "Choose", properties: ["openDirectory" as const, "createDirectory" as const] };
  const { filePaths } = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
  return filePaths[0] ?? null;
};

/** Going to another workspace ends what goes on in this one: asked first, as before quitting. */
const mayLeave = async (): Promise<boolean> => {
  const cutOff = current ? cutOffByQuit(current.sessions.shown(), current.schedules.list(), "you open this workspace again") : "";
  if (!cutOff) return true;
  const question = { type: "question" as const, message: "Open another workspace?", detail: cutOff, buttons: ["Stay Here", "Open It"], defaultId: 0, cancelId: 0 };
  const { response } = await (window ? dialog.showMessageBox(window, question) : dialog.showMessageBox(question));
  return response === 1;
};

/** Quit from the menu or ⌘Q. Quitting from the Dock or with the computer asks nothing: it must not hold up a shutdown. */
const askToQuit = async () => {
  const cutOff = current ? cutOffByQuit(current.sessions.shown(), current.schedules.list()) : "";
  if (!cutOff) return app.quit();
  const open = window?.isVisible() ? window : null;
  const question = {
    type: "question" as const,
    message: "Quit mag?",
    detail: open ? `${cutOff} With only the window closed, mag goes on in the background.` : cutOff,
    buttons: open ? ["Close the Window", "Quit", "Cancel"] : ["Keep Running", "Quit"],
    defaultId: 0,
    cancelId: open ? 2 : 0,
  };
  const { response } = await (open ? dialog.showMessageBox(open, question) : dialog.showMessageBox(question));
  if (response === 1) app.quit();
  else if (response === 0) open?.close();
};

/** Only a released app has the address of its updates in it; one built from the sources takes none. */
const UPDATES = createUpdates(
  existsSync(join(process.resourcesPath, "app-update.yml")) ? { feed: electronUpdater.autoUpdater, mac: autoUpdater } : null,
  state => send("update:changed", state),
);

/** Goes on with the version that was downloaded; what would stop with mag is asked first, as before quitting. */
const askToRestart = async () => {
  if (UPDATES.state().kind !== "ready") return;
  // mag is back in a moment: the end of the usage limit is not missed by that.
  const cutOff = current ? cutOffByQuit(current.sessions.shown().filter(s => !onlyWaitsForLimit(s)), [], "mag is back") : "";
  if (cutOff) {
    const question = { type: "question" as const, message: "Restart mag to update it?", detail: `${cutOff} The update also goes in by itself when you quit mag.`, buttons: ["Later", "Restart"], defaultId: 0, cancelId: 0 };
    const { response } = await (window ? dialog.showMessageBox(window, question) : dialog.showMessageBox(question));
    if (response !== 1) return;
  }
  // The updater closes the window before it quits: for real this time.
  quitting = true;
  UPDATES.install();
};

/** From the menu: whatever comes of it is said. */
const lookForUpdates = async () => {
  const state = await UPDATES.look();
  const words = updateWords(state, app.getVersion());
  const { response } = await dialog.showMessageBox({ type: state.kind === "failed" ? "warning" : "info", ...words, buttons: state.kind === "ready" ? ["Restart", "Later"] : ["OK"] });
  if (state.kind === "ready" && response === 0) await askToRestart();
};

/**
 * What the person's own terminal has in its environment. Until that is known a session would not find claude when mag
 * was opened from Finder, so whatever starts one waits for it. One started from a terminal (SHLVL) has it already.
 */
let environment: Promise<void> = Promise.resolve();
let environmentFrom: EnvironmentFrom = "terminal";
const readEnvironment = async () => {
  const theirs = await loginEnv(process.env);
  environmentFrom = theirs?.way ?? "system";
  if (theirs) Object.assign(process.env, theirs.env);
};

const claudeHere = async (): Promise<ClaudeHere> => {
  await environment;
  const env = sessionEnv(process.env, {});
  const bin = claudeBin();
  return {
    ...(await findClaude(bin, env)),
    path: placeOf(bin, env.PATH),
    others: othersOf(bin, env.PATH),
    node: placeOf("node", env.PATH),
    from: environmentFrom,
    chosen: bin === "claude" ? "" : bin,
    fixed: Boolean(process.env.MAG_CLAUDE),
  };
};

const start = async () => {
  // A packaged app has its icon from the bundle; in dev the dock would show Electron's.
  if (!app.isPackaged) app.dock?.setIcon(join(__dirname, "../../resources/icon.png"));
  fixSpawnHelper();
  if (!process.env.SHLVL || process.env.MAG_LOGIN_ENV === "1") environment = readEnvironment().catch(unexpected);
  nativeTheme.themeSource = readPrefs().theme ?? "system";
  chooseClaude(readPrefs().claude ?? "");
  hooks = await startHookServer({
    context(magId, event, part) {
      const state = need();
      if (!state.sessions.list().some(s => s.id === magId)) return "";
      // The parts come side by side, and each is about the conversation that starts with them.
      state.sessions.follow(magId, event);
      if (part === "source" || part === "took-over") return state.sources.part(magId, part, event);
      const before = state.memory.goesBy(magId);
      const text = state.memory.context(magId, part, () => relationOf(state, magId, event), event.session_id, event.source === "compact");
      if (state.memory.goesBy(magId) !== before) showList(state.sessions.shown());
      return text;
    },
    event(magId, event) {
      const state = current;
      const was = statusOf(magId);
      if (!state || !was) {
        HEARD.note(magId, event, { left: "no such session here" });
        return "";
      }
      if (!isSentAgents(event) && isBetweenTurns(was, event)) {
        HEARD.note(magId, event, { was, left: "an error of the harness's own, between two turns" });
        return "";
      }
      ASKS.passed(magId, event);
      state.sessions.hook(magId, event, ASKS.pending(magId));
      HEARD.note(magId, event, { was, now: statusOf(magId) });
      return state.memory.told(magId, event);
    },
    permission(magId, event, gone) {
      const was = statusOf(magId);
      if (!current || !was) {
        HEARD.note(magId, event, { left: "no such session here" });
        return Promise.resolve(null);
      }
      current.sessions.hook(magId, event, true);
      HEARD.note(magId, event, { was, now: statusOf(magId) });
      return ASKS.ask(magId, event, gone);
    },
    switching(magId, event) {
      const was = statusOf(magId);
      HEARD.note(magId, event, { was, now: was });
      return event.source === "command" && current?.sessions.isSwitching(magId) === true;
    },
    tools: answerAgent,
    failed: unexpected,
  });
  // Awake again: what was missed is due now, not at the next tick.
  powerMonitor.on("resume", () => {
    current?.schedules.tick();
    current?.goOn.tick();
  });
  registerIpc();
  serveDrawings(drawingOf);
  protocol.handle(PAGE_SCHEME, request => answerPage(request.url));
  setMenu({
    open: showWindow,
    quit() {
      askToQuit();
    },
    lookForUpdates() {
      lookForUpdates();
    },
  });
  // The window first: whatever is wrong with the workspace is said in it.
  createWindow();
  app.on("activate", showWindow);
  const root = rememberedRoot();
  if (!root) return;
  try {
    openWorkspace(root);
  } catch (error) {
    closeWorkspace();
    unexpected(error);
  }
};

process.on("uncaughtException", unexpected);
process.on("unhandledRejection", unexpected);

app.on("before-quit", () => {
  quitting = true;
  UPDATES.dispose();
  closeWorkspace();
  hooks?.close();
});

// One mag for its data folder: with the window closed it is easy to start another, and both would run the schedules.
if (app.requestSingleInstanceLock()) {
  app.on("second-instance", showWindow);
  void app.whenReady().then(start);
} else {
  // eslint-disable-next-line no-console -- said to whoever started a second mag from a terminal
  console.log("mag is already running: its window is open now");
  app.quit();
}
