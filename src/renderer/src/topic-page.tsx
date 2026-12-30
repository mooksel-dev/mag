import React from "react";
import { api } from "../../preload/api.ts";
import { inWords } from "../../shared/pictures.ts";
import { pastLead, type Entry } from "../../shared/decisions.ts";
import { nextLabel, runsOf, runTitle } from "../../shared/schedule.ts";
import { branchOf, isStuck, waitsIn, waitsWith, resultsOf, saidAt, sessionsOf } from "../../shared/results.ts";
import { firstLine, isWorking, markOf, saidLine, waitWords } from "../../shared/status.ts";
import { clock, dayLabel, since, timeOf } from "../../shared/time.ts";
import { parseBacklog, plainText, type BacklogItem } from "../../shared/topic-files.ts";
import { countMarks, isLive, isWithin } from "../../shared/tree.ts";
import type { Above, Disagreement, Elsewhere, Origin, Schedule, Session, Topic, TopicFile, TopicPage, Workspace } from "../../shared/types.ts";
import { whenLabel } from "../../shared/when.ts";
import { useLastVisit } from "./around.ts";
import { ChevronIcon, ClockIcon, Dot, TopicIcon, SessionDot } from "./icons.tsx";
import { Prose } from "./prose.tsx";
import { readAgain, useReadAgain } from "./read-again.ts";
import type { Doc } from "./viewer.tsx";
import { FileActsContext, howOf, type FileHow } from "./file-acts.ts";

// The topic's page: what the topic knows and what goes on in it. All of it is read as it is now, from the files and the
// sessions; an empty part is not shown. Nothing here changes a file by itself.

const POLL_MS = 2000;
const DECISIONS_SHOWN = 5;
const TASKS_SHOWN = 5;
const RULES_SHOWN = 4;
const FILES_SHOWN = 4;
const RESULTS_SHOWN = 5;
/** How many of a topic's own sessions stand there before a line folds the rest. */
const SESSIONS_SHOWN = 7;
const RESULTS_MORE = 20;
const CLOSED_SHOWN = 20;
/** How many sessions that wait in a topic under this one stand with it. */
const WAITING_SHOWN = 3;

/** The topic's page, read again and again: a session or an editor changes the files at any time. */
export const useTopicPage = (topic: string, workspace: Workspace): TopicPage | null => {
  const [read, setRead] = React.useState<{ readonly topic: string; readonly page: TopicPage } | null>(null);
  const reload = React.useRef<() => void>(() => undefined);
  useReadAgain(reload);
  React.useEffect(() => {
    let alive = true;
    let stamp: string | undefined;
    const load = async () => {
      const page = await api().invoke("topic:page", topic, stamp);
      if (!alive || !page) return;
      stamp = page.stamp;
      setRead({ topic, page });
    };
    reload.current = () => void load().catch(() => undefined);
    reload.current();
    const timer = setInterval(() => reload.current(), POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [topic, workspace]);
  return read?.topic === topic ? read.page : null;
};

const WAITS_ON_YOU = /waiting on (you|me)|needs you|чекає на (вас|тебе|мене)/i;

/** The brief's first words: its first paragraph that is no heading and no list. The rest is for the file. */
const briefLine = (brief: string): string => {
  const words = (paragraph: string): string => {
    const lines = paragraph.split("\n").filter(line => !/^\s*#{1,6}\s/.test(line));
    const list = lines.findIndex(line => /^\s*([-*+]|\d+\.)\s/.test(line));
    return (list === -1 ? lines : lines.slice(0, list)).join(" ").replace(/\s+/g, " ").trim();
  };
  return plainText(brief.split(/\n\s*\n/).map(words).find(text => text !== "") ?? "");
};

/** Nothing was said, written or begun in the topic yet. */
const isBare = (page: TopicPage, topic: Topic, sessions: readonly Session[], schedules: readonly Schedule[]): boolean =>
  page.state === ""
  && page.decisions.length + page.questions.length + page.files.length + topic.children.length === 0
  && page.elsewhere === null
  && page.backlog.trim() === ""
  && !schedules.some(s => s.topic === topic.path)
  && !sessions.some(s => s.topic === topic.path);

type SectionProps = {
  readonly title: string;
  readonly note?: string;
  readonly children: React.ReactNode;
  readonly action?: React.ReactNode;
};

const Section: React.FC<SectionProps> = props => (
  <section>
    <h3>
      {props.title}
      {props.note ? <small>{props.note}</small> : null}
      <span className="sp" />
      {props.action}
    </h3>
    {props.children}
  </section>
);

/** A part that is there for the sessions more than for the person: a line, until it is asked for. */
const FoldedSection: React.FC<SectionProps> = (props) => {
  const [open, setOpen] = React.useState(false);
  return (
    <section className="folded">
      <h3>
        <button className={open ? "open" : ""} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="chev">
            <ChevronIcon />
          </span>
          {props.title}
          {props.note ? <small>{props.note}</small> : null}
        </button>
        <span className="sp" />
        {props.action}
      </h3>
      {open ? props.children : null}
    </section>
  );
};

const Link: React.FC<{ onClick(): void; readonly title?: string; readonly children: React.ReactNode }> = props => (
  <button className="link" title={props.title} onClick={props.onClick}>
    {props.children}
  </button>
);

type EntriesProps = {
  readonly entries: readonly Entry[];
  readonly shown: number;
  readonly origins?: Readonly<Record<string, Origin>>;
  /** From when a decision is new to the person; "" for none. */
  readonly newFrom?: string;
  /** The one to open and bring into sight. */
  readonly goTo?: { readonly id: string } | null;
  onSession?(id: string, message?: string): void;
  onFile(path: string, how?: FileHow): void;
};

/** The latest first; without a date, the order of the file stands. */
const newestFirst = (entries: readonly Entry[]): readonly Entry[] =>
  entries
    .map((entry, i) => ({ entry, i }))
    .sort((a, b) => b.entry.date.localeCompare(a.entry.date) || b.i - a.i)
    .map(({ entry }) => entry);

/** When it was decided, on which words of the person, and the way to them. */
const From: React.FC<{ readonly entry: Entry; readonly origin?: Origin; readonly onSession?: EntriesProps["onSession"] }> = (props) => {
  const { origin } = props;
  const day = props.entry.date ? dayLabel(`${props.entry.date}T12:00:00`) : "";
  if (!origin) return day ? <small>{day}</small> : null;
  return (
    <small>
      {origin.quote ? `“${origin.quote}” · ` : ""}
      {origin.session && origin.item && props.onSession
        ? (
            <button className="link" title="Go to the message" onClick={() => props.onSession?.(origin.session, origin.item)}>
              {day || dayLabel(origin.at)}
            </button>
          )
        : (
            day
          )}
    </small>
  );
};

/** Decisions, a line each; one opens to all its words. */
const Entries: React.FC<EntriesProps> = (props) => {
  const [open, setOpen] = React.useState("");
  const [all, setAll] = React.useState(false);
  const box = React.useRef<HTMLDivElement>(null);
  const list = newestFirst(props.entries);
  const { goTo } = props;
  React.useEffect(() => {
    if (!goTo || !list.some(e => e.id === goTo.id)) return;
    setAll(true);
    setOpen(goTo.id);
    const frame = requestAnimationFrame(() => {
      const entry = box.current?.querySelector(`[data-entry="${CSS.escape(goTo.id)}"]`);
      entry?.scrollIntoView({ block: "center" });
      entry?.classList.add("found");
    });
    return () => cancelAnimationFrame(frame);
  }, [goTo]);
  const rest = all ? 0 : list.length - props.shown;
  return (
    <div ref={box}>
      {(rest > 0 ? list.slice(0, props.shown) : list).map(e => (
        <div key={e.id} data-entry={e.id} className={`dec ${open === e.id ? "open" : ""}`}>
          <button onClick={() => setOpen(open === e.id ? "" : e.id)} aria-expanded={open === e.id}>
            {props.newFrom && (props.origins?.[e.id]?.at ?? "") > props.newFrom ? <em>New</em> : null}
            {e.lead}
            {e.kind === "leaning" ? <i> leaning</i> : null}
            {e.by
              ? (
                  <i title={e.by === "Claude" ? "Claude decided this itself; your word goes before it" : `${e.by} decided this`}>
                    {" "}
                    {e.by}
                  </i>
                )
              : null}
          </button>
          {open === e.id
            ? (
                <div className="whole">
                  {pastLead(e) ? <Prose text={pastLead(e)} onFile={props.onFile} /> : null}
                  <From entry={e} origin={props.origins?.[e.id]} onSession={props.onSession} />
                </div>
              )
            : null}
        </div>
      ))}
      {rest > 0
        ? (
            <button className="fold" onClick={() => setAll(true)}>
              {rest}
              {" "}
              more
            </button>
          )
        : null}
    </div>
  );
};

/** A list folded to one line until it is asked for. */
const Folded: React.FC<{ readonly title: string; readonly hint?: string; readonly isOpen?: boolean; readonly children: React.ReactNode }> = (props) => {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    if (props.isOpen) setOpen(true);
  }, [props.isOpen]);
  return (
    <>
      <button className={`fold ${open ? "open" : ""}`} title={props.hint} aria-expanded={open} onClick={() => setOpen(!open)}>
        {props.title}
      </button>
      {open ? <div className="inside">{props.children}</div> : null}
    </>
  );
};

type TopicSectionsProps = {
  readonly page: TopicPage;
  readonly topic: Topic;
  readonly workspace: Workspace;
  readonly sessions: readonly Session[];
  readonly schedules: readonly Schedule[];
  /** A decision to open and bring into sight. */
  readonly goTo: { readonly id: string } | null;
  onTopic(path: string): void;
  onSession(id: string, message?: string): void;
  onSchedule(id: string): void;
  onNewSchedule(): void;
  onDoc(doc: Doc): void;
  /** Puts words into the box a session is started from. */
  onWrite(text: string): void;
};

export const TopicSections: React.FC<TopicSectionsProps> = (props) => {
  const { page, topic, sessions } = props;
  const newFrom = useLastVisit(props.workspace.root, topic.path);
  const acts = React.useContext(FileActsContext);
  const open = (path: string, how?: FileHow) => acts.ask(path, undefined, how);
  const onFile = (path: string, how?: FileHow) => acts.ask(path, { topic: topic.path }, how);
  const brief = briefLine(page.brief);
  const tasks = parseBacklog(page.backlog);
  const mine = tasks.filter(t => WAITS_ON_YOU.test(t.group));
  const next = tasks.filter(t => !WAITS_ON_YOU.test(t.group));
  // The topic's own sessions that wait, a line each: what they wait with is answered in the session. Those of the
  // topics under it stand with each of them.
  // One that asked which of two statements holds stands there with its question.
  const stuck = sessions.filter(s => s.topic === topic.path && isLive(s) && isStuck(s) && !page.questions.some(q => q.session === s.id));
  // What stands under Needs you is not listed a second time below.
  const listedAbove = new Set([...stuck.map(s => s.id), ...page.questions.map(q => q.session)]);
  const placeOf = (s: Session): string => (s.topic === topic.path ? "" : titleOf(props.workspace.tree, s.topic));
  const force = page.decisions.filter(e => e.kind === "force" || e.kind === "leaning");
  const dropped = page.decisions.filter(e => e.kind === "dropped");
  const other = page.decisions.filter(e => e.kind === "other");
  // Its own first, then those of the topics under it.
  const schedules = props.schedules
    .filter(s => isWithin(topic.path, s.topic))
    .sort((a, b) => Number(a.topic !== topic.path) - Number(b.topic !== topic.path));

  return (
    <>
      {brief
        ? (
            <button className="brief" title="Open context.md" onClick={() => open(page.briefFile)}>
              <span className="clamp">{brief}</span>
            </button>
          )
        : (
            <p className="brief">
              <Link title="What the topic is about: every session here and in its subtopics starts with it" onClick={() => void api().invoke("path:open", page.briefFile)}>
                Write a brief
              </Link>
            </p>
          )}
      {isBare(page, topic, sessions, props.schedules)
        ? (
            <p className="none">
              Nothing here yet. What you write below starts a session; what you decide in it, where the work stands and the files it makes will be here.
              {topic.path === "" ? " A project or a piece of work gets a topic of its own: make one with + on the left, or ask for it below." : ""}
            </p>
          )
        : null}
      <div className="cols">
        <div>
          {stuck.length + mine.length + page.questions.length > 0
            ? (
                <Section title="Needs you">
                  {page.questions.map(q => (
                    <AskedRow key={q.id} question={q} sessions={sessions} placeOf={placeOf} onOpen={props.onSession} />
                  ))}
                  {stuck.map(s => (
                    <SessionRow key={s.id} session={s} place={placeOf(s)} onOpen={() => props.onSession(s.id)} />
                  ))}
                  {mine.map(item => (
                    <Task key={item.text} item={item} onFile={onFile} onWrite={props.onWrite} />
                  ))}
                </Section>
              )
            : null}
          <Sessions {...props} listedAbove={listedAbove} />
          <Topics {...props} />
          <Latest {...props} placeOf={placeOf} />
          {schedules.length > 0
            ? (
                <Section title="Schedules" note={String(schedules.length)} action={<Link title="A session that starts here by the clock" onClick={props.onNewSchedule}>New</Link>}>
                  {schedules.map(s => (
                    <ScheduleLine
                      key={s.id}
                      schedule={s}
                      place={s.topic === topic.path ? "" : titleOf(props.workspace.tree, s.topic)}
                      sessions={sessions}
                      onOpen={() => props.onSchedule(s.id)}
                    />
                  ))}
                </Section>
              )
            : isBare(page, topic, sessions, props.schedules)
              ? null
              : (
                  <p className="none aside">
                    No schedules here.
                    {" "}
                    <Link title="A session that starts here by the clock, with what you would write yourself" onClick={props.onNewSchedule}>New schedule</Link>
                  </p>
                )}
          {page.state
            ? (
                <FoldedSection title="State" note={`written ${since(page.stateAt)}`} action={<Link onClick={() => open(page.stateFile)}>Open</Link>}>
                  <div className="state">
                    <Prose text={page.state.replace(/^# .*\n+/, "")} onFile={onFile} />
                  </div>
                </FoldedSection>
              )
            : null}
        </div>
        <div>
          {page.decisions.length + page.waiting.length > 0 || page.elsewhere
            ? (
                <Section
                  title="Decisions"
                  note={force.length > 0 ? String(force.length) : ""}
                  action={page.decisionsFiles.map((file, i, all) => (
                    <Link key={file} title={file} onClick={() => open(file)}>
                      {all.length === 1 ? "Open" : i === 0 ? "In the project" : "In mag"}
                    </Link>
                  ))}
                >
                  {page.elsewhere ? <ChangedElsewhere topic={topic.path} change={page.elsewhere} /> : null}
                  <Entries entries={force} shown={DECISIONS_SHOWN} goTo={props.goTo} origins={page.origins} newFrom={newFrom} onSession={props.onSession} onFile={onFile} />
                  {dropped.length > 0
                    ? (
                        <Folded title={`${dropped.length} turned down`} isOpen={dropped.some(e => e.id === props.goTo?.id)}>
                          <Entries entries={dropped} shown={dropped.length} goTo={props.goTo} origins={page.origins} onSession={props.onSession} onFile={onFile} />
                        </Folded>
                      )
                    : null}
                  {other.length > 0
                    ? (
                        <Folded title={`${other.length} more in the file`} hint="Advice, numbers and open questions the file keeps beside the decisions">
                          <Entries entries={other} shown={other.length} onFile={onFile} />
                        </Folded>
                      )
                    : null}
                  {page.historyFiles.map(file => (
                    <button key={file} className="fold" title={file} onClick={() => open(file)}>
                      What was replaced
                    </button>
                  ))}
                  {page.waiting.length > 0 ? <Unsorted {...props} /> : null}
                </Section>
              )
            : null}
          {next.length > 0
            ? (
                <Section title="Open tasks" action={<Link onClick={() => open(page.backlogFile)}>{next.length > TASKS_SHOWN ? `All ${next.length}` : "Open"}</Link>}>
                  {next.slice(0, TASKS_SHOWN).map((item, i, shown) => (
                    <React.Fragment key={i}>
                      {item.group && shown[i - 1]?.group !== item.group ? <div className="grp">{item.group}</div> : null}
                      <Task item={item} onFile={onFile} onWrite={props.onWrite} />
                    </React.Fragment>
                  ))}
                </Section>
              )
            : null}
          {page.files.length > 0 ? <Files files={page.files} onOpen={open} /> : null}
          {page.offers.map(offer => (
            <p key={offer.key} className="offer">
              This project keeps
              {" "}
              <code title={offer.path}>{offer.path.split("/").slice(-2).join("/")}</code>
              .
              {" "}
              <Link
                title="The topic goes on with that file as it is, instead of one of its own"
                onClick={() => void api().invoke("topic:use-file", topic.path, offer.key, offer.path).then(readAgain)}
              >
                Use it as the topic&apos;s
                {" "}
                {offer.key}
              </Link>
            </p>
          ))}
          {page.above.length > 0
            ? (
                <FoldedSection title="Holds from above" note={[...page.above].reverse().map(a => a.title).join(", ")}>
                  {[...page.above].reverse().map(a => (
                    <FromAbove key={a.topic} above={a} onTopic={props.onTopic} onOpen={open} onFile={onFile} />
                  ))}
                </FoldedSection>
              )
            : null}
        </div>
      </div>
    </>
  );
};

type ScheduleLineProps = {
  readonly schedule: Schedule;
  /** The topic it is in, when it is not this one. */
  readonly place: string;
  readonly sessions: readonly Session[];
  onOpen(): void;
};

/** A schedule: where it is, when it runs, and what its last run came to. */
const ScheduleLine: React.FC<ScheduleLineProps> = (props) => {
  const { schedule } = props;
  const runs = runsOf(schedule, props.sessions);
  const last = runs[0];
  const said = last ? saidLine(last.lastMessage, 160) : "";
  return (
    <button
      className={`prow ${schedule.on ? "" : "dim"} ${schedule.held || schedule.problem ? "odd" : ""}`}
      title={[schedule.problem || whenLabel(schedule.when), last ? `Last run ${clock(last.createdAt)}` : "No run yet", last?.lastMessage].filter(Boolean).join("\n")}
      onClick={props.onOpen}
    >
      <ClockIcon />
      <span className="x">
        {[props.place, schedule.title].filter(Boolean).join(" › ")}
        <span className="said">{[schedule.on ? whenLabel(schedule.when) : "Off", said].filter(Boolean).join(" · ")}</span>
      </span>
      <Marks sessions={runs.filter(isLive)} />
      <span className="m">{nextLabel(schedule)}</span>
    </button>
  );
};

/** Reports and notes that stand in the topic's folder. */
const Files: React.FC<{ readonly files: readonly TopicFile[]; onOpen(path: string, how?: FileHow): void }> = (props) => {
  const [all, setAll] = React.useState(false);
  const rest = all ? 0 : props.files.length - FILES_SHOWN;
  return (
    <Section title="Files">
      {(rest > 0 ? props.files.slice(0, FILES_SHOWN) : props.files).map(f => (
        <button
          key={f.path}
          className="prow dim"
          title={f.path}
          onClick={e => props.onOpen(f.path, howOf(e))}
          onContextMenu={(e) => {
            e.preventDefault();
            props.onOpen(f.path, howOf(e));
          }}
        >
          <span className="x">{f.name}</span>
          <span className="m">{since(f.at)}</span>
        </button>
      ))}
      {rest > 0
        ? (
            <button className="fold" onClick={() => setAll(true)}>
              {rest}
              {" "}
              more
            </button>
          )
        : null}
    </Section>
  );
};

const titleOf = (tree: Topic, path: string): string => {
  const find = (t: Topic): string | undefined => (t.path === path ? t.title : t.children.map(find).find(x => x !== undefined));
  return find(tree) ?? path;
};

const Task: React.FC<{ readonly item: BacklogItem; onFile(path: string, how?: FileHow): void; onWrite(text: string): void }> = props => (
  <div className="todo">
    <span className="x">
      <Prose text={props.item.text} onFile={props.onFile} />
    </span>
    <Link title="Puts it in the message" onClick={() => props.onWrite(plainText(props.item.text))}>
      Start
    </Link>
  </div>
);

const Marks: React.FC<{ readonly sessions: readonly Session[] }> = (props) => {
  const marks = countMarks(props.sessions);
  return (
    <span className="marks">
      {marks.needs > 0 ? <Dot mark="needs" /> : null}
      {marks.failed > 0 ? <Dot mark="failed" /> : null}
      {marks.unread > 0 ? <Dot mark="unread" /> : null}
      {marks.working > 0 ? <Dot mark="working" /> : null}
    </span>
  );
};

type AskedRowProps = {
  readonly question: Disagreement;
  readonly sessions: readonly Session[];
  placeOf(session: Session): string;
  onOpen(session: string, question: string): void;
};

/** A question of two that do not agree, in one line: it is answered in the chat of the session that asked, where its context is. */
const AskedRow: React.FC<AskedRowProps> = (props) => {
  const { question } = props;
  const session = props.sessions.find(s => s.id === question.session);
  if (!session) return null;
  const name = [props.placeOf(session), session.name].filter(Boolean).join(" › ");
  return (
    <button className="prow needs" title={[name, question.why].join("\n\n")} onClick={() => props.onOpen(session.id, question.id)}>
      <Dot mark="needs" />
      <span className="x">
        {name}
        <span className="said">{`Which holds? ${question.why}`}</span>
      </span>
      <span className="m">waits for you</span>
    </button>
  );
};

type SessionRowProps = {
  readonly session: Session;
  /** The schedule it is a run of: its day and time stand beside it already. */
  readonly schedule?: Schedule;
  /** The topic it is in, when it is not this one. */
  readonly place: string;
  onOpen(): void;
};

/** A session in one line: its name, and beside it what it said last, or why it waits for the person. What it asks is in its chat. */
const SessionRow: React.FC<SessionRowProps> = (props) => {
  const { session } = props;
  const mark = markOf(session);
  const name = [props.place, props.schedule ? runTitle(props.schedule, session) : session.name].filter(Boolean).join(" › ");
  const waits = waitsWith(session);
  const going = waitsIn(session);
  const answer = saidLine(session.lastMessage, 200);
  const goesOn = going.map(wait => waitWords(wait, false));
  // Of an answer that was not read the ring says already that an agent is still at work.
  const isAnswerFirst = mark === "unread" && isWorking(session);
  const said = mark === "needs" ? waits : (isAnswerFirst ? [answer, ...goesOn] : [...goesOn, answer]).filter(Boolean).join(" · ");
  // Its own turn: with that over the row says what it waits for, and when it answered.
  const isAtTurn = mark === "working" && session.status !== "your-turn";
  return (
    <button
      className={`prow ${mark} ${session.hidden ? "old" : ""}`}
      title={[name, waits && `Waits for you: ${waits}`, ...going.map(wait => waitWords(wait)), session.lastMessage].filter(Boolean).join("\n\n")}
      onClick={props.onOpen}
    >
      <SessionDot session={session} />
      <span className="x">
        {name}
        {said ? <span className="said">{said}</span> : null}
      </span>
      <span className="m">{mark === "needs" ? "waits for you" : mark === "failed" ? "stopped" : isAtTurn ? "working" : timeOf(saidAt(session))}</span>
    </button>
  );
};

/** The sessions of the topic itself: the latest of those the person works with, then a line for the rest and one for those they closed. */
const Sessions: React.FC<TopicSectionsProps & { readonly listedAbove: ReadonlySet<string> }> = (props) => {
  const own = sessionsOf(props.topic.path, props.sessions, props.schedules);
  const open = own.open.filter(s => !props.listedAbove.has(s.id));
  const { closed } = own;
  const [all, setAll] = React.useState(false);
  const [shown, setShown] = React.useState(CLOSED_SHOWN);
  if (open.length + closed.length === 0) return null;
  const row = (s: Session) => <SessionRow key={s.id} session={s} place="" onOpen={() => props.onSession(s.id)} />;
  const rest = all ? 0 : open.length - SESSIONS_SHOWN;
  return (
    <Section title="Sessions" note={open.length > 0 ? String(open.length) : ""}>
      {(rest > 0 ? open.slice(0, SESSIONS_SHOWN) : open).map(row)}
      {rest > 0
        ? (
            <button className="fold" onClick={() => setAll(true)}>
              {rest}
              {" "}
              earlier
            </button>
          )
        : null}
      {closed.length > 0
        ? (
            <Folded title={`${closed.length} closed`} hint="Their conversations are kept: any of them opens again">
              {closed.slice(0, shown).map(row)}
              {closed.length > shown
                ? (
                    <button className="fold" onClick={() => setShown(shown + CLOSED_SHOWN)}>
                      {closed.length - shown}
                      {" "}
                      earlier
                    </button>
                  )
                : null}
            </Folded>
          )
        : null}
    </Section>
  );
};

type WaitingProps = {
  readonly waiting: readonly Session[];
  onSession(id: string): void;
  /** To where the rest of them are. */
  onMore(): void;
};

/** The sessions of a topic under this one that wait for the person: a line each, which leads into the session. */
const Waiting: React.FC<WaitingProps> = (props) => {
  const rest = props.waiting.length - WAITING_SHOWN;
  if (props.waiting.length === 0) return null;
  return (
    <div className="asks-of">
      {props.waiting.slice(0, WAITING_SHOWN).map((session) => {
        const waits = waitsWith(session);
        return (
          <button key={session.id} title={[session.name, waits, session.lastMessage].filter(Boolean).join("\n\n")} onClick={() => props.onSession(session.id)}>
            <Dot mark="needs" />
            <span>
              {session.name}
              {waits ? <i>{` · ${waits}`}</i> : null}
            </span>
          </button>
        );
      })}
      {rest > 0
        ? (
            <button className="fold" onClick={props.onMore}>
              {rest}
              {" "}
              more
            </button>
          )
        : null}
    </div>
  );
};

/** The topics right under this one, a line each: what it holds, how its sessions stand, and under it those that wait for the person. */
const Topics: React.FC<TopicSectionsProps> = (props) => {
  const { topic, sessions } = props;
  if (topic.children.length === 0) return null;
  return (
    <Section title={topic.path === "" ? "Topics" : "Subtopics"} note={String(topic.children.length)}>
      {topic.children.map((kid) => {
        const branch = branchOf(kid, sessions, props.schedules, props.page.tasksBelow[kid.path] ?? 0);
        return (
          <React.Fragment key={kid.path}>
            <button className={`prow topic ${branch.live.length > 0 ? "" : "dim"}`} title={[kid.summary, branch.holds.join(" · ")].filter(Boolean).join("\n")} onClick={() => props.onTopic(kid.path)}>
              <TopicIcon />
              <span className="x">
                {kid.title}
                <span className="said">{branch.live.length > 0 ? branch.holds.join(" · ") : kid.summary || branch.holds.join(" · ")}</span>
              </span>
              <span className="marks counted">
                {branch.marks.map(m => (
                  <React.Fragment key={m.mark}>
                    <Dot mark={m.mark} />
                    {m.count > 1 ? <b>{m.count}</b> : null}
                  </React.Fragment>
                ))}
              </span>
            </button>
            <Waiting waiting={branch.waiting} onSession={props.onSession} onMore={() => props.onTopic(kid.path)} />
          </React.Fragment>
        );
      })}
    </Section>
  );
};

/** What the work in the topics under this one came to lately, by the day; read off the sessions, never written down. */
const Latest: React.FC<TopicSectionsProps & { placeOf(session: Session): string }> = (props) => {
  const { topic } = props;
  const [shown, setShown] = React.useState(RESULTS_SHOWN);
  const below = props.sessions.filter(s => s.topic !== topic.path);
  const { now, days, rest } = resultsOf(topic.path, below, props.schedules, shown);
  if (now.length + days.length === 0) return null;
  return (
    <Section title={topic.path === "" ? "Latest in the topics" : "Latest in the subtopics"}>
      {[...(now.length > 0 ? [{ day: "Now", rows: now }] : []), ...days].map(({ day, rows }) => (
        <React.Fragment key={day}>
          <div className="grp">{day}</div>
          {rows.map(s => (
            <SessionRow key={s.id} session={s} schedule={props.schedules.find(of => of.id === s.schedule)} place={props.placeOf(s)} onOpen={() => props.onSession(s.id)} />
          ))}
        </React.Fragment>
      ))}
      {rest > 0
        ? (
            <button className="fold" onClick={() => setShown(shown + RESULTS_MORE)}>
              {rest}
              {" "}
              earlier
            </button>
          )
        : null}
    </Section>
  );
};

const elsewhereTitle = (change: Elsewhere): string => {
  const parts = [
    change.added.length > 0 ? `${change.added.length} added` : "",
    change.gone.length > 0 ? `${change.gone.length} gone` : "",
    change.changed.length > 0 ? `${change.changed.length} reworded` : "",
  ].filter(Boolean);
  return `Changed in the file, not through mag: ${parts.join(", ")}`;
};

/** What became different in the file without mag. It holds as it is; the person can put any of it back. */
const ChangedElsewhere: React.FC<{ readonly topic: string; readonly change: Elsewhere }> = (props) => {
  const { change } = props;
  const back = (entry: string) => void api().invoke("elsewhere:put-back", props.topic, entry).then(readAgain);
  const row = (sign: string, entry: Entry, word: string, hint: string, text = entry.lead) => (
    <div key={entry.id} className="todo">
      <span className="x" title={plainText(entry.text)}>
        <i>{sign}</i>
        {" "}
        {text}
      </span>
      <Link title={hint} onClick={() => back(entry.id)}>
        {word}
      </Link>
    </div>
  );
  return (
    <div className="elsewhere">
      <Folded title={elsewhereTitle(change)} hint={`Since ${dayLabel(change.since)}: in an editor, by another app or by a session itself`}>
        {change.added.map(e => row("+", e, "Take out", "Takes it out of the file"))}
        {change.gone.map(e => row("−", e, "Put back", "Puts it back into the file"))}
        {change.changed.map(c => row("~", c.after, "Put back", `It read: ${plainText(c.before.text)}`))}
        <Link title="It stays as it is, and this line goes" onClick={() => void api().invoke("elsewhere:seen", props.topic).then(readAgain)}>
          Keep all of it
        </Link>
      </Folded>
    </div>
  );
};

/** Messages no session has looked at for a decision: they come back to one with its next message. */
const Unsorted: React.FC<TopicSectionsProps> = (props) => {
  const { waiting } = props.page;
  return (
    <Folded
      title={`mag has yet to look for decisions in ${waiting.length} message${waiting.length === 1 ? "" : "s"}`}
      hint="You need not do anything: the next session that starts here goes through them"
    >
      {waiting.map(m => (
        <div key={m.id} className="todo">
          <button className="x" title={inWords(m.text)} onClick={() => props.onSession(m.session, m.item)}>
            {firstLine(inWords(m.text), 120)}
          </button>
          <Link title="There is no decision in it" onClick={() => void api().invoke("message:settle", m.id).then(readAgain)}>
            Nothing here
          </Link>
        </div>
      ))}
    </Folded>
  );
};

type FromAboveProps = {
  readonly above: Above;
  onTopic(path: string): void;
  onOpen(path: string): void;
  onFile(path: string, how?: FileHow): void;
};

/** What a topic above says that holds here too: its rules as they are, its decisions by their leads. */
const FromAbove: React.FC<FromAboveProps> = (props) => {
  const { above } = props;
  const force = above.decisions.filter(e => e.kind === "force" || e.kind === "leaning");
  const rules = plainText(above.rules.replace(/^#{1,6}\s+.*$/gm, "").trim().replace(/\s*\n\s*(?:[-*+]|\d+\.)\s+/g, " · ").replace(/\s+/g, " ")).replace(/^[-*+·]\s+/, "");
  return (
    <div className="above">
      <button className="t" title="Go to the topic" onClick={() => props.onTopic(above.topic)}>
        <TopicIcon />
        {above.title}
      </button>
      {rules
        ? (
            <button className="rules" title="Open its context.md" onClick={() => props.onOpen(above.rulesFile)}>
              {rules}
            </button>
          )
        : null}
      <Entries entries={force} shown={RULES_SHOWN} onFile={props.onFile} />
    </div>
  );
};
