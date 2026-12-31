import React from "react";
import { api } from "../../preload/api.ts";
import { folderLabel, lastOf } from "../../shared/folder.ts";
import { givesBesides } from "../../shared/source.ts";
import { picksFrom } from "../../shared/start-picks.ts";
import { findTopic, titlesTo } from "../../shared/tree.ts";
import type { Picked, Schedule, Session, Source, SourceRef, StartOptions, Takes, Topic, Workspace } from "../../shared/types.ts";
import { Composer } from "./composer.tsx";
import { useCatalog } from "./catalog.ts";
import { Crumbs } from "./crumbs.tsx";
import { addToDraft, focusComposer, setDraft } from "./drafts.ts";
import { FolderLine } from "./folder-line.tsx";
import { DotsIcon, TopicIcon } from "./icons.tsx";
import { StartBar } from "./run-bar.tsx";
import { useStartPicks } from "./start-options.ts";
import { SourceLine, TakeOver, useSource, useTicks } from "./sources.tsx";
import { TopicSections, useTopicPage } from "./topic-page.tsx";
import { readGets, type Doc, type GetsOf } from "./viewer.tsx";

// A topic is its page, with a box under it: what is written there starts a session in the topic.

const CHARS_PER_TOKEN = 4;

type TopicViewProps = {
  readonly topic: Topic;
  readonly workspace: Workspace;
  readonly sessions: readonly Session[];
  readonly schedules: readonly Schedule[];
  /** A decision to open and bring into sight. */
  readonly goTo: { readonly id: string } | null;
  /** The topic's name is being edited. */
  readonly naming: boolean;
  /** Something about the topic as a whole that stands under its name. */
  readonly note?: React.ReactNode;
  onNamed(title: string): void;
  onTopic(path: string): void;
  onSession(id: string, message?: string): void;
  onSchedule(id: string): void;
  onNewSchedule(): void;
  onMenu(x: number, y: number): void;
  onDoc(doc: Doc): void;
  /** The first message of a new session in the topic. */
  onStart(text: string, options: StartOptions): void;
  /** What the session that is written here goes on from; null for a plain new one. */
  readonly source: SourceRef | null;
  /** The next session goes on from this; null for nothing. */
  onSource(source: SourceRef | null): void;
  /** The first message of a session that goes on from it. Says whether it started. */
  onContinue(from: SourceRef, text: string, options: StartOptions, takes: Takes): Promise<boolean>;
};

export const TopicView: React.FC<TopicViewProps> = (props) => {
  const { topic, workspace } = props;
  const page = useTopicPage(topic.path, workspace);
  // Two workspaces may each have a topic at the same path.
  const draftKey = `topic:${workspace.root}\n${topic.path}`;
  const from = props.source;
  const source = useSource(from);
  const ticks = useTicks(from);
  const isTakeOver = from?.kind === "coordinator";
  return (
    <div className="chat on-topic">
      <header className="head">
        <Crumbs tree={workspace.tree} topic={topic.path} current={isTakeOver ? "Take over coordination" : undefined} onTopic={props.onTopic} />
        <button
          className="iconbtn"
          title="Actions"
          aria-label="Actions"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            props.onMenu(box.right, box.bottom + 4);
          }}
        >
          <DotsIcon />
        </button>
      </header>
      {isTakeOver
        ? (
            <div className="scroll" key="take-over">
              {source ? <TakeOver source={source} ticks={ticks} sessions={props.sessions} titleOf={path => findTopic(workspace.tree, path)?.title ?? path} onSession={props.onSession} /> : null}
            </div>
          )
        : (
            <div className="scroll" key={topic.path}>
              <div className="tpage">
                <h1>
                  <TopicIcon size={22} />
                  {props.naming ? <TitleField name={topic.title} onDone={props.onNamed} /> : <span>{topic.title}</span>}
                </h1>
                {props.note}
                {page
                  ? (
                      <TopicSections
                        page={page}
                        topic={topic}
                        workspace={workspace}
                        sessions={props.sessions}
                        schedules={props.schedules}
                        goTo={props.goTo}
                        onTopic={props.onTopic}
                        onSession={props.onSession}
                        onSchedule={props.onSchedule}
                        onNewSchedule={props.onNewSchedule}
                        onContinue={report => props.onSource({ kind: "report", report })}
                        onWrite={(text) => {
                          addToDraft(draftKey, text);
                          focusComposer();
                        }}
                      />
                    )
                  : null}
              </div>
            </div>
          )}
      <StartBox
        draftKey={draftKey}
        topic={topic}
        workspace={workspace}
        cwd={page?.cwd ?? ""}
        autoFocus={!props.naming}
        source={source}
        gets={from && source ? { from, takes: ticks.takes(source) } : undefined}
        sourceSession={props.sessions.find(s => s.id === source?.session) ?? null}
        isHeld={from !== null && !source}
        top={from ? <SourceLine source={source} onSession={props.onSession} onDrop={() => props.onSource(null)} /> : undefined}
        onStart={(text, options) => {
          if (!from) return props.onStart(text, options);
          if (!source) return;
          void props.onContinue(from, text, options, ticks.takes(source)).then((isStarted) => {
            // It is refused: what was written is not lost.
            if (!isStarted) setDraft(draftKey, text);
          });
        }}
        onDoc={props.onDoc}
      />
    </div>
  );
};

type StartBoxProps = {
  readonly draftKey: string;
  readonly topic: Topic;
  readonly workspace: Workspace;
  /** Where the session will run. */
  readonly cwd: string;
  readonly autoFocus: boolean;
  /** What it goes on from, as far as it is known, and the session that is: it starts as that one ran. */
  readonly source?: Source | null;
  readonly gets?: GetsOf;
  readonly sourceSession: Session | null;
  readonly top?: React.ReactNode;
  /** It is to go on from something that is not read, or gone: nothing is sent then. */
  readonly isHeld: boolean;
  onStart(text: string, options: StartOptions): void;
  onDoc(doc: Doc): void;
};

/** The box a session is started from, and what the session will know. */
const StartBox: React.FC<StartBoxProps> = (props) => {
  const { topic, workspace, cwd } = props;
  const [picked, above, setPicked] = useStartPicks(workspace.root, topic.path);
  const titleOf = (path: string | undefined): string | undefined => (path === undefined ? undefined : `As in ${findTopic(workspace.tree, path)?.title ?? path}`);
  const { source, sourceSession, gets } = props;
  // Picked for one that goes on from another, it is for that one only: the topic's next sessions start as before.
  const [pickedFor, setPickedFor] = React.useState<{ readonly session: string; readonly own: Picked }>({ session: "", own: {} });
  const as = sourceSession ? `As ${sourceSession.name} ran` : "";
  const own = pickedFor.session === sourceSession?.id ? pickedFor.own : {};
  const topics = { ...above.picks, ...picked };
  const from = sourceSession && picksFrom(sourceSession, topics);
  const modeIsTopics = sourceSession?.info?.mode === "bypassPermissions";
  const base = from ? { picks: from, whose: { model: as, effort: as, mode: modeIsTopics ? `As the next session in ${topic.title}` : as } } : { picks: above.picks, whose: { model: titleOf(above.from.model), effort: titleOf(above.from.effort), mode: titleOf(above.from.mode) } };
  const [size, setSize] = React.useState(0);
  React.useEffect(() => {
    let alive = true;
    void readGets(topic.path, gets).then(text => alive && setSize(text.length));
    return () => void (alive = false);
  }, [topic.path, workspace, JSON.stringify(gets), source?.said]);
  const way = titlesTo(workspace.tree, topic.path).map(t => t.title);
  // Another folder for the one session to start: not kept, the next one runs where the topic's do.
  const [elsewhere, setElsewhere] = React.useState<{ readonly topic: string; readonly path: string | null } | null>(null);
  const folder = elsewhere?.topic === topic.path ? elsewhere.path : (source?.cwd || null);
  // Where the one it goes on from runs: what "@" and "/" offer is of that folder.
  const where = source?.cwd && folder === source.cwd ? ({ of: "session", id: source.session } as const) : ({ of: "topic", id: topic.path } as const);
  const catalog = useCatalog(where.of, where.id);
  return (
    <Composer
      draftKey={props.draftKey}
      autoFocus={props.autoFocus}
      rows={2}
      placeholder={source ? "What should it go on with?" : `Start a session in ${topic.title}…`}
      top={props.top}
      onSend={(text) => {
        // All that the box shows: nothing is filled in behind it.
        const picks = from ? { ...from, ...own } : topics;
        // Not in the folder of the one it goes on from: the person said so.
        const runsIn = folder ?? (source?.cwd ? cwd : "");
        props.onStart(text, { ...picks, ...(runsIn && { cwd: runsIn }) });
        setElsewhere(null);
      }}
      commands={catalog.commands}
      files={where.of === "session" ? { session: where.id } : { topic: where.id }}
      isHeld={props.isHeld}
      foot={
        cwd
          ? (
              <div className="gline">
                <button title="Show the text it starts with" onClick={() => props.onDoc({ kind: "gets", topic: topic.path, source: gets })}>
                  Gets
                  {" "}
                  {[way.join(" + ") || topic.title, ...(source ? [givesBesides(source)] : [])].join(", ")}
                  , about
                  {" "}
                  {(size / CHARS_PER_TOKEN / 1000).toFixed(1)}
                  k tokens
                </button>
                <FolderLine
                  root={workspace.root}
                  tree={workspace.tree}
                  topic={topic}
                  cwd={cwd}
                  picked={folder}
                  onPick={path => setElsewhere({ topic: topic.path, path })}
                />
              </div>
            )
          : null
      }
    >
      {sourceSession
        ? <StartBar catalog={catalog} options={own} base={base} onChange={next => setPickedFor({ session: sourceSession.id, own: next })} note="For this session only." />
        : <StartBar catalog={catalog} options={picked} base={base} onChange={setPicked} note="Kept for this topic's next sessions, and for the topics in it." />}
    </Composer>
  );
};

const TitleField: React.FC<{ readonly name: string; onDone(name: string): void }> = (props) => {
  const [name, setName] = React.useState(props.name);
  const cancelled = React.useRef(false);
  return (
    <input
      autoFocus
      value={name}
      placeholder="Name the topic"
      aria-label="Topic name"
      onFocus={e => e.currentTarget.select()}
      onChange={e => setName(e.target.value)}
      onBlur={() => props.onDone(cancelled.current ? "" : name.trim())}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key !== "Enter" && e.key !== "Escape") return;
        // The key is spent here: the composer, which gets the focus next, must not see it.
        e.preventDefault();
        e.stopPropagation();
        cancelled.current = e.key === "Escape";
        e.currentTarget.blur();
      }}
    />
  );
};

type NewTopicPageProps = {
  readonly parent: Topic;
  readonly workspace: Workspace;
  /** The session the topic is made of, and the open ones that stand under it. */
  readonly of?: { readonly session: Session; readonly under: readonly Session[] };
  onTopic(path: string): void;
  /**
   * The name, or "" when the person thought better of it; the sessions under the one it is made of that go along; with a
   * folder, the one its sessions are to run in.
   */
  onDone(name: string, along: readonly string[], folder?: string): void;
};

/**
 * A topic that is not there yet: its folder is made, and named, when it gets its name. It is made in one of two ways:
 * as it is, and its sessions run where those of the topic above do, or in a folder the person chooses, and they run
 * there. Made of a session, it has that one in it from the start, with those under it that are ticked.
 */
export const NewTopicPage: React.FC<NewTopicPageProps> = (props) => {
  const { parent, workspace, of } = props;
  const [name, setName] = React.useState(of?.session.name ?? "");
  const [left, setLeft] = React.useState<ReadonlySet<string>>(new Set());
  const along = (of?.under ?? []).map(s => s.id).filter(id => !left.has(id));
  const toggle = (id: string) => setLeft(now => (now.has(id) ? new Set([...now].filter(other => other !== id)) : new Set([...now, id])));
  const [runs, setRuns] = React.useState("");
  React.useEffect(() => {
    let alive = true;
    void api().invoke("topic:folder", parent.path).then(folder => alive && setRuns(folderLabel(workspace.root, folder.path))).catch(() => undefined);
    return () => void (alive = false);
  }, [parent.path, workspace.root]);
  const inFolder = async () => {
    const folder = await api().invoke("folder:choose");
    if (folder) props.onDone(name.trim() || lastOf(folder), along, folder);
  };
  return (
    <div className="chat on-topic">
      <header className="head">
        <Crumbs tree={workspace.tree} topic={parent.path} current={of ? "New topic of a session" : "New topic"} onTopic={props.onTopic} />
      </header>
      <div className="scroll">
        <div className="tpage">
          <h1>
            <TopicIcon size={22} />
            <input
              autoFocus
              value={name}
              placeholder="Name the topic"
              aria-label="Topic name"
              onFocus={e => e.currentTarget.select()}
              onChange={e => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key !== "Enter" && e.key !== "Escape") return;
                e.preventDefault();
                e.stopPropagation();
                if (e.key === "Escape") props.onDone("", []);
                else if (name.trim()) props.onDone(name.trim(), along);
              }}
            />
          </h1>
          <p className="brief">
            {of
              ? `New decisions of the sessions that go along are kept in the new topic. All that holds in ${parent.title} holds there too.`
              : parent.path === "" ? "A place for work with its own context." : `A place inside ${parent.title}: its sessions get what ${parent.title} knows, too.`}
          </p>
          {of
            ? (
                <div className="first-pick go-along">
                  <label>
                    <input type="checkbox" checked disabled readOnly />
                    <span>{of.session.name}</span>
                    <small className="words">this session</small>
                  </label>
                  {of.under.map(s => (
                    <label key={s.id}>
                      <input type="checkbox" checked={!left.has(s.id)} onChange={() => toggle(s.id)} />
                      <span>{s.name}</span>
                    </label>
                  ))}
                </div>
              )
            : null}
          <div className="btns new-topic">
            <button className="btn primary" disabled={!name.trim()} onClick={() => props.onDone(name.trim(), along)}>
              Create
            </button>
            <button className="btn" onClick={() => void inFolder()}>
              Create in a folder…
            </button>
          </div>
          <p className="brief">
            {runs ? `Create: ${of ? "new sessions" : "its sessions"} run in ${runs}${parent.path === "" ? "" : `, as those of ${parent.title} do`}.` : null}
            <br />
            Create in a folder: they run in a folder you choose, such as a repository, with its CLAUDE.md, skills and memory.
            {of
              ? (
                  <>
                    <br />
                    A session that goes along stays in the folder it runs in.
                  </>
                )
              : null}
          </p>
        </div>
      </div>
    </div>
  );
};
