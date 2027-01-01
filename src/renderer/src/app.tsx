import { PaneHandle, usePaneWidth } from "./ui/pane-handle.tsx";
import React from "react";
import { api } from "../../preload/api.ts";
import { withAsks } from "../../shared/asks.ts";
import { canDrop, findTopic, flatten, isWithin, mayMove, movedBy, openUnder, parentAt, parentOf, type Dragged, type Spot } from "../../shared/tree.ts";
import { closingWords, deletingWords, restartingWords } from "../../shared/closing.ts";
import { sourceDraft, topicDraft } from "../../shared/kept-drafts.ts";
import { markOf } from "../../shared/status.ts";
import type { Ask, ChosenFolder, FilePlace, JoinedWorkspace, Schedule, Session, SourceRef, Workspace } from "../../shared/types.ts";
import { Around } from "./around.ts";
import { ChildView, type Target as Message } from "./chat-view.tsx";
import { ConnectorsPage } from "./connectors-page.tsx";
import { ContextMenu, type MenuItem, type MenuState } from "./context-menu.tsx";
import { FileActsContext, fileItems, type FileActs } from "./file-acts.ts";
import { Crumbs } from "./crumbs.tsx";
import { dropPicked, dropSent, focusComposer, giveBack } from "./drafts.ts";
import { isCovered } from "./layers.ts";
import { carryOver } from "./moved.ts";
import { readAgain } from "./read-again.ts";
import { isKeptApart, keepApart } from "./apart.ts";
import { CopiesTold } from "./copies-told.tsx";
import { ChosenScreen, FirstScreen, OneOfMany } from "./first-screen.tsx";
import { Palette, type Picked } from "./palette.tsx";
import { reasonOf } from "./reason.ts";
import { usePanelShown } from "./panel-shown.ts";
import { keptPlace, movedPlace, topicOf, type Place } from "./place.ts";
import { SchedulePage } from "./schedule-page.tsx";
import { SessionView, type View } from "./session-view.tsx";
import { Sidebar, type RowKind } from "./sidebar.tsx";
import { canTakeOver } from "./sources.tsx";
import { createTerminals } from "./terminals.ts";
import { NewTopicPage, TopicView } from "./topic-view.tsx";
import { Viewer, type Doc } from "./viewer.tsx";
import { AgentPane } from "./agent-view.tsx";
import type { AgentRef } from "./agents.tsx";

const TERMINALS = createTerminals(api());
const VIEW_KEY = "mag.view";
const PLACE_KEY = "mag.place";
const TOAST_MS = 7000;
const MINUTE_MS = 60_000;
/** A second press this soon is a double click, not a second run. */
const DOUBLE_MS = 1000;
const ROOT_PLACE: Place = { kind: "topic", path: "" };

const countOf = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** What came into the workspace, for the person who brought it in. */
const joinedWords = (joined: readonly JoinedWorkspace[]): string => {
  const [topics, sessions] = [joined.reduce((sum, one) => sum + one.topics, 0), joined.reduce((sum, one) => sum + one.sessions, 0)];
  const what = joined.length === 1 ? `${joined[0]?.title ?? ""} came in` : `${joined.length} workspaces came in`;
  return `${what}: ${countOf(topics, "topic", "topics")}, ${countOf(sessions, "session", "sessions")}. ${joined.length === 1 ? "Its old .mag folder is" : "Their old .mag folders are"} in the Trash.`;
};

const savedView = (): View => (localStorage.getItem(VIEW_KEY) === "terminal" ? "terminal" : "chat");

const savedPlace = (): Place => {
  const raw = localStorage.getItem(PLACE_KEY);
  return raw ? (JSON.parse(raw) as Place) : ROOT_PLACE;
};

type Toast = {
  readonly text: string;
  readonly action?: { readonly label: string; run(): void };
};

/** What the palette is open for: to go somewhere, or to pick a topic for a session or for a topic to go to. */
type Jump = { readonly kind: "go" } | { readonly kind: "move"; readonly session: string } | { readonly kind: "move-topic"; readonly topic: string };

const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What is being renamed: a session in its row, a topic in its page's title. */
type Naming = { readonly kind: RowKind; readonly id: string };

const isLooking = (): boolean => document.hasFocus() && document.visibilityState === "visible";

/** The person looks at the window: not at another app, and the window is not closed to the background. */
const useLooking = (): boolean => {
  const [looking, setLooking] = React.useState(isLooking);
  React.useEffect(() => {
    const look = () => setLooking(isLooking());
    window.addEventListener("focus", look);
    window.addEventListener("blur", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.removeEventListener("focus", look);
      window.removeEventListener("blur", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);
  return looking;
};

export const App: React.FC = () => {
  const [workspace, setWorkspace] = React.useState<Workspace | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  /** As main tells of them; `sessions` has what each asks too. */
  const [known, setSessions] = React.useState<readonly Session[]>([]);
  const [schedules, setSchedules] = React.useState<readonly Schedule[]>([]);
  /** The schedule run last from here, and when. */
  const pressed = React.useRef({ id: "", at: 0 });
  const [asks, setAsks] = React.useState<readonly Ask[]>([]);
  const sessions = React.useMemo(() => withAsks(known, asks), [known, asks]);
  const [place, setPlace] = React.useState<Place>(savedPlace);
  const [view, setView] = React.useState<View>(savedView);
  const [doc, setDoc] = React.useState<Doc | null>(null);
  /** The agent whose conversation stands beside the chat, after the agents that sent it down to it; none for no agent. */
  const [agents, setAgents] = React.useState<readonly AgentRef[]>([]);
  const [menu, setMenu] = React.useState<MenuState | null>(null);
  const [jump, setJump] = React.useState<Jump | null>(null);
  const [naming, setNaming] = React.useState<Naming | null>(null);
  const [toast, setToast] = React.useState<Toast | null>(null);
  /** A folder the person chose to be the workspace, while they are told what it would become. */
  const [chosen, setChosen] = React.useState<ChosenFolder | null>(null);
  /** The open workspace as a folder: whether it would be a topic of a larger one. */
  const [asFolder, setAsFolder] = React.useState<ChosenFolder | null>(null);
  const [apart, setApart] = React.useState(false);
  const root = workspace?.root;
  React.useEffect(() => {
    setAsFolder(null);
    if (root === undefined) return;
    setApart(isKeptApart(root));
    void api().invoke("workspace:here").then(found => setAsFolder(found?.root === root ? found : null));
  }, [root]);
  /** What a click on a file does, wherever the file stands in the window. */
  const fileActs = React.useMemo<FileActs>(() => {
    const acts = {
      open(path: string) {
        void api().invoke("path:open", path);
      },
      show(path: string) {
        void api().invoke("path:reveal", path);
      },
      copy(path: string) {
        void api()
          .invoke("path:copy", path)
          .then(() => setToast({ text: "The path is copied" }));
      },
    };
    return {
      ...acts,
      ask(path, from, how) {
        const beside = () => setDoc({ kind: "file", path, ...from });
        if (!how) return beside();
        void api()
          .invoke("file:place", path, from)
          .then((file) => {
            // What is not there has nothing to open: the viewer says so.
            if ("out" in how) return file.kind === "missing" ? beside() : acts.open(file.path);
            setMenu({ key: `file:${file.path}`, ...how.menu, items: fileItems(file, acts, how.here ? undefined : beside) });
          });
      },
    };
  }, []);
  /** The topic moved last, for the sidebar to carry over what it keeps of it. */
  const [moved, setMoved] = React.useState<{ readonly from: string; readonly to: string } | null>(null);
  const [started, setStarted] = React.useState<{ readonly id: string; readonly text: string } | null>(null);
  /** A message, or a decision of a topic, to bring into sight where the person goes next. */
  const [found, setFound] = React.useState<Message | null>(null);
  const looking = useLooking();
  const rail = usePaneWidth("rail");
  const panel = usePanelShown();

  React.useEffect(() => {
    void (async () => {
      const ws = await api().invoke("workspace:get");
      setWorkspace(ws);
      if (ws) {
        setSessions(await api().invoke("session:list"));
        setSchedules(await api().invoke("schedule:list"));
      }
      setAsks(await api().invoke("ask:list"));
    })().finally(() => setLoaded(true));
    const offs = [api().onSessions(setSessions), api().onTree(setWorkspace), api().onSchedules(setSchedules), api().onAsks(setAsks)];
    return () => offs.forEach(off => off());
  }, []);

  // A call nobody waited for that failed, and what mag has to say of itself: neither may pass in silence.
  React.useEffect(() => {
    const failed = (event: PromiseRejectionEvent) => {
      event.preventDefault();
      setToast({ text: reasonOf(event.reason) });
    };
    const take = async () => {
      const notices = await api().invoke("notices:take");
      if (notices.length > 0) setToast({ text: notices.join(" ") });
    };
    void take();
    window.addEventListener("unhandledrejection", failed);
    const off = api().onNotice(() => void take());
    return () => {
      window.removeEventListener("unhandledrejection", failed);
      off();
    };
  }, []);

  // "Tomorrow 09:00" is another day's word after midnight.
  const [, turnMinute] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    const timer = setInterval(turnMinute, MINUTE_MS);
    return () => clearInterval(timer);
  }, []);

  React.useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const keep = (to: Place) => {
    const kept = keptPlace(to);
    if (kept) localStorage.setItem(PLACE_KEY, JSON.stringify(kept));
  };

  const go = (to: Place, message?: string) => {
    setDoc(null);
    setAgents([]);
    setNaming(null);
    setFound(message ? { id: message } : null);
    // What is gone to is in the chat: the terminal would not show it.
    if (message && to.kind === "session") setView("chat");
    setPlace(to);
    keep(to);
  };

  const session = place.kind === "session" ? sessions.find(s => s.id === place.id) ?? null : null;
  /** The session whose agent is shown beside its chat. */
  const agentOf = agents[0] ? sessions.find(s => s.id === agents[0]?.session) ?? null : null;
  const showAgent = React.useCallback((agent: AgentRef) => {
    setDoc(null);
    setAgents([agent]);
  }, []);
  const viewed = looking && session ? session.id : null;

  // When they went away from it, for the line above what came since.
  React.useEffect(() => (viewed ? () => void api().invoke("session:left", viewed) : undefined), [viewed]);
  const around = React.useMemo(() => ({
    viewed,
    nameOf(id: string) {
      return sessions.find(s => s.id === id)?.name ?? "";
    },
    sessions,
  }), [viewed, sessions]);

  // What the person is looking at is read.
  React.useEffect(() => {
    if (viewed && session?.unread) void api().invoke("session:seen", viewed);
  }, [viewed, session?.unread]);

  const nextNeeds = () => {
    if (!workspace) return;
    const order = flatten(workspace.tree).map(t => t.path);
    const waiting = sessions
      .filter(s => markOf(s) === "needs")
      .sort((a, b) => order.indexOf(a.topic) - order.indexOf(b.topic));
    const at = waiting.findIndex(s => s.id === session?.id);
    const next = waiting[(at + 1) % Math.max(1, waiting.length)];
    if (next) go({ kind: "session", id: next.id });
  };

  /** Stops the turn. A message Claude had not begun to answer is no longer in the conversation: it is in the box again. */
  const stop = async (id: string) => {
    const message = await api().invoke("session:interrupt", id);
    if (!message) return;
    setStarted(now => (now?.id === id ? null : now));
    dropSent(id, message);
    giveBack(`session:${id}`, message);
    readAgain();
    focusComposer();
  };

  const keys = React.useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    const isJump = e.metaKey && !e.shiftKey && e.key.toLowerCase() === "k";
    // The window's keys wait while anything is open over it; ⌘K alone closes what it opened.
    if (isCovered() && !(isJump && jump)) return;
    if (isJump) {
      e.preventDefault();
      setJump(jump ? null : { kind: "go" });
      return;
    }
    if (e.metaKey && !e.shiftKey && e.key.toLowerCase() === "j") {
      e.preventDefault();
      nextNeeds();
      return;
    }
    // Held down, Esc repeats: the press that closed something is not to stop the turn under it too.
    if (e.key !== "Escape" || e.repeat || e.defaultPrevented || (e.target as HTMLElement).closest(".terminal-host")) return;
    if (doc) setDoc(null);
    else if (agents.length > 0) setAgents([]);
    else if (view === "chat" && session?.status === "working") void stop(session.id);
  };
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  /** Opens a folder that was looked at. */
  const open = async (root: string, folders: readonly string[]) => {
    // A workspace that is opened as it is although it would be a topic of another one: that is not said again.
    if (chosen?.isWorkspace && chosen.root === root) keepApart(root);
    const opened = await api().invoke("workspace:open", root, folders);
    if (!opened) return;
    setChosen(null);
    setWorkspace(opened.workspace);
    // A move in the workspace before is not one in this.
    setMoved(null);
    setSessions(await api().invoke("session:list"));
    setSchedules(await api().invoke("schedule:list"));
    if (opened.joined.length > 0) setToast({ text: joinedWords(opened.joined) });
    // One folder became a topic: that topic is what was asked for.
    const only = folders.length === 1 ? opened.made[0] : undefined;
    go(only === undefined ? ROOT_PLACE : { kind: "topic", path: only });
  };

  /**
   * A workspace that is there opens as it is; of any other folder the person is told first what it would become. So are
   * they of a workspace that would be a topic of another one, until they say once that it stays as it is.
   */
  const look = async (folder?: string) => {
    const found = await api().invoke("workspace:look", folder);
    if (!found) return;
    const apart = found.inside !== null || (found.isRepository && found.above !== null);
    if (found.isWorkspace && (!apart || isKeptApart(found.root))) return open(found.root, []);
    setChosen(found);
  };

  const toasted = toast
    ? (
        <div className="toast" role="status">
          {toast.text}
          {toast.action
            ? (
                <button
                  className="link"
                  onClick={() => {
                    toast.action?.run();
                    setToast(null);
                  }}
                >
                  {toast.action.label}
                </button>
              )
            : null}
        </div>
      )
    : null;

  if (!loaded) return null;
  if (!workspace) {
    return (
      <>
        {chosen ? <ChosenScreen key={chosen.root} chosen={chosen} onOpen={(root, folders) => void open(root, folders)} onLook={folder => void look(folder)} /> : <FirstScreen onChoose={() => void look()} />}
        {toasted}
      </>
    );
  }

  const here = findTopic(workspace.tree, topicOf(place, sessions)) ?? workspace.tree;

  const chooseView = (next: View) => {
    localStorage.setItem(VIEW_KEY, next);
    setView(next);
  };

  /** Goes to a session that is being started. One that is refused gives its first message back to the box it was written in. */
  const begin = async (draft: string, text: string, starting: Promise<Session>) => {
    try {
      const next = await starting;
      dropPicked(draft);
      setStarted({ id: next.id, text });
      chooseView("chat");
      go({ kind: "session", id: next.id });
    } catch (error) {
      giveBack(draft, text);
      setToast({ text: reasonOf(error) });
    }
  };

  /** Where a session of the topic is started: its page, ready to be written in; with what it goes on from, when that is another one. */
  const startIn = (topic: string, source?: SourceRef) => {
    go({ kind: "topic", path: topic, ...(source && { source }) });
    focusComposer();
  };

  const titleOf = (path: string): string => findTopic(workspace.tree, path)?.title ?? path;

  /** Whether ending the session would stop anything of its own. */
  const goesOn = (target: Session): boolean => target.status === "working" || target.status === "needs-you" || target.goesOn !== undefined || (target.background ?? []).length > 0;

  /** Gives a moved session the context of the topic it stands in at once, and not only from its next start on. The end of the usage limit it waits for has it go on all the same. */
  const startAgain = async (target: Session) => {
    const what = restartingWords(target);
    if (what.length > 0 && !window.confirm(`Switch to ${titleOf(target.topic)} now?\n\n${what.join("\n")}\n\nThe conversation is kept.`)) return;
    await api().invoke("session:start-again", target.id);
  };

  const putAway = async (target: Session) => {
    const what = closingWords(target, sessions, titleOf);
    if (what.length > 0 && !window.confirm(`Close “${target.name}”?\n\n${what.join("\n")}\n\nThe conversation is kept.`)) return;
    TERMINALS.dispose(target.id);
    await api().invoke("session:put-away", target.id);
    if (place.kind === "session" && place.id === target.id) go({ kind: "topic", path: target.topic });
    setToast({
      text: `“${target.name}” is closed`,
      action: {
        label: "Undo",
        run() {
          api().invoke("session:bring-back", target.id);
        },
      },
    });
  };

  const remove = async (target: Session) => {
    const what = deletingWords(target, sessions, titleOf);
    const stops = what.length > 0 ? `${what.join("\n")}\n\n` : "";
    const ok = window.confirm(`Delete “${target.name}”?\n\n${stops}Its conversation goes to the Trash, and Claude Code cannot resume it either.`);
    if (!ok) return;
    TERMINALS.dispose(target.id);
    const open = (place.kind === "session" && place.id === target.id) || (place.kind === "child" && place.parent === target.id);
    if (open) go({ kind: "topic", path: target.topic });
    try {
      await api().invoke("session:delete", target.id);
      setToast({ text: `“${target.name}” is deleted` });
    } catch {
      const isThere = (await api().invoke("session:list")).some(s => s.id === target.id);
      setToast({ text: isThere ? `“${target.name}” is not deleted: mag could not write that down` : `“${target.name}” is deleted, but not all of it could go to the Trash: mag tries again when it opens` });
    }
  };

  const sessionItems = (target: Session, coordinates: boolean): readonly MenuItem[] => [
    ...(target.schedule && schedules.some(s => s.id === target.schedule)
      ? ([{
          label: "Go to its schedule",
          onPick() {
            return go({ kind: "schedule", id: target.schedule ?? "" });
          },
        }, "line"] as const)
      : []),
    {
      label: "New child session",
      onPick() {
        return go({ kind: "child", parent: target.id, fork: false });
      },
    },
    {
      label: "Fork",
      onPick() {
        return go({ kind: "child", parent: target.id, fork: true });
      },
    },
    "line",
    {
      label: "Rename",
      onPick() {
        return setNaming({ kind: "session", id: target.id });
      },
    },
    {
      label: "Move to topic…",
      onPick() {
        return setJump({ kind: "move", session: target.id });
      },
    },
    {
      label: "Make a topic of this…",
      onPick() {
        return go({ kind: "new-topic", parent: target.topic, of: target.id });
      },
    },
    "line",
    {
      label: "Show transcript in Finder",
      onPick() {
        api().invoke("session:reveal", target.id);
      },
    },
    {
      label: "Copy session id",
      onPick() {
        void api().invoke("session:copy-id", target.id);
        setToast({ text: "Copied. claude --resume <id> opens it in any terminal." });
      },
    },
    "line",
    ...(target.hidden
      ? [
          {
            label: "Open again",
            onPick() {
              api().invoke("session:bring-back", target.id);
            },
          },
          {
            label: "Continue in a new session",
            onPick() {
              startIn(target.topic, { kind: "session", session: target.id });
            },
          },
          ...(coordinates
            ? [{
                label: "Take over coordination",
                onPick() {
                  startIn(target.topic, { kind: "coordinator", session: target.id });
                },
              }]
            : []),
        ]
      : [{
          label: "Close",
          onPick() {
            putAway(target);
          },
        }]),
    {
      label: "Delete…",
      danger: true,
      onPick() {
        remove(target);
      },
    },
  ];

  const runSchedule = async (id: string) => {
    const again = pressed.current.id === id && Date.now() - pressed.current.at < DOUBLE_MS;
    pressed.current = { id, at: Date.now() };
    if (again) return;
    try {
      const run = await api().invoke("schedule:run", id);
      chooseView("chat");
      go({ kind: "session", id: run.id });
    } catch {
      go({ kind: "schedule", id });
      setToast({ text: "It did not start: it has no recipe yet" });
    }
  };

  const removeSchedule = async (target: Schedule) => {
    if (!window.confirm(`Delete the schedule “${target.title}”?\n\nIts file goes to the Trash. The sessions it started stay.`)) return;
    if (place.kind === "schedule" && place.id === target.id) go({ kind: "topic", path: target.topic });
    try {
      await api().invoke("schedule:delete", target.id);
      setToast({ text: `“${target.title}” is deleted` });
    } catch {
      setToast({ text: `“${target.title}” is not deleted: its file could not go to the Trash` });
    }
  };

  const scheduleItems = (target: Schedule, file: FilePlace): readonly MenuItem[] => [
    {
      label: "Run now",
      onPick() {
        runSchedule(target.id);
      },
    },
    {
      label: target.on ? "Turn off" : "Turn on",
      onPick() {
        api()
          .invoke("schedule:turn", target.id, !target.on)
          .catch(() => go({ kind: "schedule", id: target.id }));
      },
    },
    "line",
    ...fileItems(file, fileActs),
    "line",
    {
      label: "Delete…",
      danger: true,
      onPick() {
        removeSchedule(target);
      },
    },
  ];

  /** Lists a session under another topic; it can go back. */
  const moveSession = async (target: Session, topic: string) => {
    if (!canDrop({ kind: "session", id: target.id, topic: target.topic }, { at: "in", by: topic })) return;
    await api().invoke("session:move", target.id, topic);
    setToast({
      text: `“${target.name}” is in ${titleOf(topic)} now`,
      action: {
        label: "Undo",
        run() {
          api().invoke("session:move", target.id, target.topic);
        },
      },
    });
  };

  /** The session goes on in a topic of its own, with those of the ones under it that go along; it can be taken back. */
  const makeTopicOf = async (target: Session, name: string, along: readonly string[], folder?: string) => {
    const made = await api().invoke("topic:of-session", target.id, name, along, folder);
    go({ kind: "session", id: target.id });
    const undo = async () => {
      const isGone = await api().invoke("topic:undo-of-session", made);
      if (!isGone) setToast({ text: `The sessions are back. The topic “${name}” stays: something is in it already` });
    };
    setToast({
      text: `“${name}” is a topic now, with ${many(along.length + 1, "session")} in it`,
      action: {
        label: "Undo",
        run() {
          void undo();
        },
      },
    });
  };

  /** Puts a topic in another one or beside one. The person stays where they are, under the path that place has now. */
  const moveTopic = async (path: string, spot: Spot) => {
    if (!canDrop({ kind: "topic", path, head: path }, spot)) return;
    const title = titleOf(path);
    try {
      const to = await api().invoke("topic:move", path, spot);
      // Another place among the same neighbours: the tree shows it, and nothing goes by another path.
      if (to === path) return;
      carryOver(workspace.root, path, to);
      setMoved({ from: path, to });
      const next = movedPlace(place, path, to);
      setPlace(next);
      keep(next);
      setToast({ text: `“${title}” is in ${titleOf(parentAt(spot))} now` });
    } catch (e) {
      setToast({ text: `“${title}” is not moved: ${reasonOf(e)}` });
    }
  };

  const dropped = (what: Dragged, spot: Spot) => {
    if (what.kind === "topic") return void moveTopic(movedBy(what, spot), spot);
    const target = sessions.find(s => s.id === what.id);
    if (target) void moveSession(target, spot.by);
  };

  const removeTopic = async (path: string) => {
    const topic = findTopic(workspace.tree, path);
    if (!topic || path === "") return;
    const inside = sessions.filter(s => isWithin(path, s.topic));
    const working = inside.filter(goesOn).length;
    const subtopics = flatten(topic).length - 1;
    const timed = schedules.filter(s => isWithin(path, s.topic)).length;
    const goes = [subtopics > 0 ? many(subtopics, "subtopic") : "", inside.length > 0 ? many(inside.length, "session") : "", timed > 0 ? many(timed, "schedule") : ""].filter(Boolean);
    const lines = [
      goes.length > 0 ? `With it ${goes.length === 1 && /^1 /.test(goes[0] ?? "") ? "goes" : "go"} ${goes.length > 1 ? `${goes.slice(0, -1).join(", ")} and ${goes.at(-1)}` : goes[0]}.` : "",
      working > 0 ? `${working === 1 ? "One session is" : `${working} sessions are`} at work: that stops.` : "",
      `Its folder goes to the Trash, with everything in it.${inside.length > 0 ? " The conversations go there too, and Claude Code cannot resume them either." : ""}`,
    ];
    if (!window.confirm(`Delete the topic “${topic.title}”?\n\n${lines.filter(Boolean).join("\n\n")}`)) return;
    for (const s of inside) TERMINALS.dispose(s.id);
    if (isWithin(path, topicOf(place, sessions))) go({ kind: "topic", path: parentOf(path) });
    try {
      await api().invoke("topic:delete", path);
      setToast({ text: `“${topic.title}” is deleted` });
    } catch {
      setToast({ text: `“${topic.title}” is not deleted: not all of it could go to the Trash` });
    }
  };

  const topicItems = (path: string): readonly MenuItem[] => [
    {
      label: "New session here",
      onPick() {
        return startIn(path);
      },
    },
    {
      label: "New schedule",
      onPick() {
        return go({ kind: "new-schedule", topic: path });
      },
    },
    {
      label: path === "" ? "New topic" : "New subtopic",
      onPick() {
        return go({ kind: "new-topic", parent: path });
      },
    },
    "line",
    {
      label: "Rename",
      onPick() {
        go({ kind: "topic", path });
        setNaming({ kind: "topic", id: path });
      },
    },
    ...(path === ""
      ? []
      : [{
          label: "Move to topic…",
          onPick() {
            return setJump({ kind: "move-topic", topic: path });
          },
        }]),
    {
      label: "Open in Finder",
      async onPick() {
        const page = await api().invoke("topic:page", path);
        if (page) void api().invoke("path:open", page.dir);
      },
    },
    "line",
    path === ""
      ? {
          label: "Open another workspace…",
          onPick() {
            void look();
          },
        }
      : {
          label: "Delete…",
          danger: true,
          onPick() {
            removeTopic(path);
          },
        },
  ];

  const openMenu = async (kind: RowKind, id: string, x: number, y: number) => {
    const itemsOf = async (): Promise<readonly MenuItem[] | null> => {
      if (kind === "topic") return topicItems(id);
      if (kind === "schedule") {
        const schedule = schedules.find(s => s.id === id);
        return schedule ? scheduleItems(schedule, await api().invoke("file:place", schedule.file)) : null;
      }
      const target = sessions.find(s => s.id === id);
      return target ? sessionItems(target, await canTakeOver(target)) : null;
    };
    const items = await itemsOf();
    if (items) setMenu({ key: `${kind}:${id}`, x, y, items });
  };

  const picked = (target: Picked, query: string) => {
    if (target.kind === "said") return go({ kind: "session", id: target.session }, target.item);
    if (target.kind === "decision") return go({ kind: "topic", path: target.topic }, target.entry);
    if (target.kind === "note") return setDoc({ kind: "file", path: target.path, find: query });
    if (target.kind === "connectors") return go({ kind: "connectors" });
    if (target.kind === "schedule") return go({ kind: "schedule", id: target.schedule.id });
    if (jump?.kind === "move") {
      const moving = sessions.find(s => s.id === jump.session);
      if (target.kind === "topic" && moving) void moveSession(moving, target.topic.path);
      return;
    }
    if (jump?.kind === "move-topic") {
      if (target.kind === "topic") void moveTopic(jump.topic, { at: "in", by: target.topic.path });
      return;
    }
    if (target.kind === "file") return setDoc({ kind: "file", path: target.file.path });
    go(target.kind === "session" ? { kind: "session", id: target.session.id } : { kind: "topic", path: target.topic.path });
  };

  const toTopic = (path: string) => go({ kind: "topic", path });
  const toSession = (id: string, message?: string) => go({ kind: "session", id }, message);
  const schedule = place.kind === "schedule" ? schedules.find(s => s.id === place.id) ?? null : null;
  const topicOfSession = place.kind === "new-topic" ? sessions.find(s => s.id === place.of) : undefined;
  const childOf = place.kind === "child" ? sessions.find(s => s.id === place.parent) ?? null : null;

  const all = (
    <Around.Provider value={around}>
      <div className={`app ${doc || agentOf ? "viewing" : ""}`} style={rail.style}>
        <Sidebar
          key={workspace.root}
          workspace={workspace}
          sessions={sessions}
          schedules={schedules}
          place={session === null && place.kind === "session" ? ROOT_PLACE : place}
          viewed={viewed}
          naming={naming?.kind === "session" ? naming.id : null}
          menuKey={menu?.key ?? null}
          moved={moved}
          onDrop={dropped}
          onPlace={go}
          onStartIn={startIn}
          onNamed={(id, name) => {
            setNaming(null);
            void api().invoke("session:rename", id, name);
          }}
          onMenu={openMenu}
          onPalette={() => setJump({ kind: "go" })}
          onNextNeeds={nextNeeds}
        />
        <PaneHandle pane="rail" label="Sidebar width" onResize={rail.set} />
        <main className="sheet">
          {session && place.kind === "session"
            ? (
                <SessionView
                  session={session}
                  parent={sessions.find(s => s.id === session.parent) ?? null}
                  by={sessions.find(s => s.id === session.by) ?? null}
                  schedule={schedules.find(s => s.id === session.schedule) ?? null}
                  tree={workspace.tree}
                  sessions={sessions}
                  schedules={schedules}
                  panel={panel}
                  isPlaceTaken={doc !== null || agentOf !== null}
                  onFreePlace={() => {
                    setDoc(null);
                    setAgents([]);
                  }}
                  onDoc={setDoc}
                  onNewSchedule={topic => go({ kind: "new-schedule", topic })}
                  asks={session.asks ?? []}
                  first={started?.id === session.id ? started.text : null}
                  onStop={() => void stop(session.id)}
                  onStartAgain={() => void startAgain(session)}
                  onOpenAgain={() => void api().invoke("session:bring-back", session.id)}
                  onContinue={kind => startIn(session.topic, { kind, session: session.id })}
                  goTo={found}
                  view={view}
                  terminals={TERMINALS}
                  onView={chooseView}
                  onTopic={toTopic}
                  onSession={toSession}
                  onSchedule={id => go({ kind: "schedule", id })}
                  onFile={(path, how) => fileActs.ask(path, { session: session.id }, how)}
                  onAgent={showAgent}
                />
              )
            : childOf && place.kind === "child"
              ? (
                  <>
                    <header className="head">
                      <Crumbs tree={workspace.tree} topic={childOf.topic} current="New child session" onTopic={toTopic} />
                    </header>
                    <ChildView
                      parent={childOf}
                      fork={place.fork}
                      tree={workspace.tree}
                      onFork={fork => setPlace({ ...place, fork })}
                      onStart={(text, options) => void begin(`child:${childOf.id}`, text, api().invoke("session:start", childOf.topic, text, { ...options, parent: childOf.id, fork: place.fork }))}
                      onFile={(path, how) => fileActs.ask(path, { session: childOf.id }, how)}
                    />
                  </>
                )
              : place.kind === "connectors"
                ? (
                    <ConnectorsPage sessions={sessions} menuKey={menu?.key ?? null} onMenu={setMenu} onToast={text => setToast({ text })} />
                  )
                : schedule || place.kind === "new-schedule"
                  ? (
                      <SchedulePage
                        key={schedule?.id ?? `new:${here.path}`}
                        schedule={schedule}
                        topic={here}
                        tree={workspace.tree}
                        sessions={sessions}
                        onTopic={toTopic}
                        onSession={toSession}
                        onSaved={id => go({ kind: "schedule", id })}
                        onRun={id => void runSchedule(id)}
                        onMenu={(x, y) => schedule && openMenu("schedule", schedule.id, x, y)}
                      />
                    )
                  : place.kind === "new-topic"
                    ? (
                        <NewTopicPage
                          key={`${place.parent}:${place.of ?? ""}`}
                          parent={here}
                          workspace={workspace}
                          of={topicOfSession && { session: topicOfSession, under: openUnder(topicOfSession, sessions) }}
                          onTopic={toTopic}
                          onDone={async (name, along, folder) => {
                            if (!name) return topicOfSession ? toSession(topicOfSession.id) : toTopic(here.path);
                            if (topicOfSession) return makeTopicOf(topicOfSession, name, along, folder);
                            const made = await api().invoke("topic:create", here.path, name, folder);
                            startIn(made);
                          }}
                        />
                      )
                    : (
                        <TopicView
                          topic={here}
                          goTo={found}
                          workspace={workspace}
                          sessions={sessions}
                          schedules={schedules}
                          naming={naming?.kind === "topic" && naming.id === here.path}
                          note={here.path === ""
                            ? (
                                <>
                                  <CopiesTold />
                                  {asFolder && !apart
                                    ? (
                                        <OneOfMany
                                          here={asFolder}
                                          onJoin={(root, folder) => void open(root, [folder])}
                                          onLook={folder => void look(folder)}
                                          onLeave={() => {
                                            keepApart(workspace.root);
                                            setApart(true);
                                          }}
                                        />
                                      )
                                    : null}
                                </>
                              )
                            : null}
                          onNamed={(title) => {
                            setNaming(null);
                            if (title && title !== here.title) void api().invoke("topic:rename", here.path, title);
                          }}
                          onTopic={toTopic}
                          onSession={toSession}
                          onSchedule={id => go({ kind: "schedule", id })}
                          onNewSchedule={() => go({ kind: "new-schedule", topic: here.path })}
                          onMenu={(x, y) => openMenu("topic", here.path, x, y)}
                          onDoc={setDoc}
                          onStart={(text, options) => void begin(topicDraft(workspace.root, here.path), text, api().invoke("session:start", here.path, text, options))}
                          source={place.kind === "topic" ? place.source ?? null : null}
                          onSource={(source) => {
                            setPlace({ kind: "topic", path: here.path, ...(source && { source }) });
                            focusComposer();
                          }}
                          onContinue={(from, text, options, takes) => void begin(sourceDraft(from), text, api().invoke("session:continue", from, text, options, takes))}
                        />
                      )}
        </main>
        {doc
          ? <Viewer doc={doc} workspace={workspace} onClose={() => setDoc(null)} />
          : agentOf
            ? <AgentPane session={agentOf} trail={agents} onTrail={setAgents} onFile={(path, how) => fileActs.ask(path, { session: agentOf.id }, how)} onClose={() => setAgents([])} />
            : null}
        {menu ? <ContextMenu menu={menu} onClose={() => setMenu(null)} /> : null}
        {jump
          ? (
              <Palette
                tree={workspace.tree}
                sessions={sessions}
                schedules={schedules}
                topicsOnly={jump.kind !== "go"}
                {...(jump.kind === "move-topic" && {
                  mayPick(topic: string) {
                    return mayMove(jump.topic, topic);
                  },
                })}
                placeholder={jump.kind === "go" ? "Find a topic, a session, or what was said or written" : "Move to which topic?"}
                onPick={picked}
                onClose={() => setJump(null)}
              />
            )
          : null}
        {chosen
          ? (
              <div className="chosen-over">
                <ChosenScreen
                  key={chosen.root}
                  chosen={chosen}
                  onOpen={(root, folders) => void open(root, folders)}
                  onLook={folder => void look(folder)}
                  open={workspace.root}
                  onCancel={() => setChosen(null)}
                />
              </div>
            )
          : null}
        {toasted}
      </div>
    </Around.Provider>
  );
  return <FileActsContext.Provider value={fileActs}>{all}</FileActsContext.Provider>;
};
