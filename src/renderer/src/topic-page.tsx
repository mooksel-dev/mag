import React from "react";
import { api } from "../../preload/api.ts";
import { branchOf, resultsOf, saidAt, sessionsByPart, sessionsOf, standingLines, waitsIn, waitsWith, whyStopped, type Branch } from "../../shared/results.ts";
import { nextLabel, runsOf, runTitle } from "../../shared/schedule.ts";
import { briefWait, markOf, saidLine } from "../../shared/status.ts";
import { clock, shortClock, timeOf } from "../../shared/time.ts";
import { plainText } from "../../shared/topic-files.ts";
import { countMarks, isLive, isWithin } from "../../shared/tree.ts";
import type { Disagreement, OnlyYou, Report, Schedule, Session, Topic, TopicPage, Workspace } from "../../shared/types.ts";
import { whenLabel } from "../../shared/when.ts";
import { useLastVisit } from "./around.ts";
import { FileActsContext } from "./file-acts.ts";
import { ClockIcon, Dot, PersonIcon, SessionDot, TopicIcon } from "./icons.tsx";
import { Knowledge } from "./knowledge.tsx";
import { Folded, FoldedSection, Link, Rows, Section } from "./page-parts.tsx";
import { readAgain, useReadAgain } from "./read-again.ts";

// The topic's page, to come back to the work: what needs the person, what is new, what goes on, and where to begin the
// next thing. All of it is read as it is now, from the files and the sessions; an empty part is not shown. What the topic
// remembers for its sessions is one line at the end.

const POLL_MS = 2000;
/** How many rows a part shows before a line folds the rest: more of what the person has to see, less of what they know. */
const NEWS_SHOWN = 5;
const ROWS_SHOWN = 3;
const TOPICS_SHOWN = 7;
const RESULTS_SHOWN = 5;
const RESULTS_MORE = 20;
const CLOSED_SHOWN = 20;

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
  && page.decisions.length + page.questions.length + page.files.length + page.onlyYou.length + topic.children.length === 0
  && page.elsewhere === null
  && page.unreadable.length === 0
  && !schedules.some(s => s.topic === topic.path)
  && !sessions.some(s => s.topic === topic.path);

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
  /** Puts words into the box a session is started from. */
  onWrite(text: string): void;
  /** The next session written here goes on from a report. */
  onContinue(report: string): void;
};

export const TopicSections: React.FC<TopicSectionsProps> = (props) => {
  const { page, topic, sessions, schedules } = props;
  const newFrom = useLastVisit(props.workspace.root, topic.path);
  const acts = React.useContext(FileActsContext);
  const brief = briefLine(page.brief);
  const onlyYou = page.onlyYou.filter(item => item.topic === topic.path);
  const reports = page.reports.filter(r => r.topic === topic.path);
  const parts = sessionsByPart(topic.path, sessions, schedules);
  // One that asked which of two statements holds stands there with its question.
  const needYou = parts.needYou.filter(s => !page.questions.some(q => q.session === s.id));
  // One whose report waits for a session that is closed stands there with that.
  const unread = parts.unread.filter(s => !reports.some(r => r.session === s.id));
  const above = new Set([...parts.needYou, ...parts.stopped, ...parts.unread, ...parts.goingOn]);
  const bare = isBare(page, topic, sessions, schedules);
  const placeOf = (s: Session): string => (s.topic === topic.path ? "" : titleOf(props.workspace.tree, s.topic));
  const row = (s: Session, when = shortClock(saidAt(s)), isUnderItsMark = false) => (
    <SessionRow
      key={s.id}
      session={s}
      schedule={schedules.find(of => of.id === s.schedule)}
      place={placeOf(s)}
      when={when}
      isUnderItsMark={isUnderItsMark}
      titleOf={path => titleOf(props.workspace.tree, path)}
      onOpen={() => props.onSession(s.id)}
    />
  );
  /** Under "Needs you" and "Stopped": what it said last came before that, so its time is when it was active last. */
  const markedRow = (s: Session) => row(s, shortClock(s.lastActiveAt), true);
  const reportRow = (r: Report) => {
    const from = sessions.find(s => s.id === r.session);
    return <ReportRow key={r.id} report={r} place={from ? placeOf(from) : ""} onOpen={props.onSession} onContinue={() => props.onContinue(r.id)} />;
  };

  return (
    <>
      {brief
        ? (
            <button className="brief" title={brief} onClick={() => acts.ask(page.briefFile)}>
              {brief}
            </button>
          )
        : (
            <p className="brief">
              <Link title="What the topic is about: every session here and in its subtopics starts with it" onClick={() => void api().invoke("path:open", page.briefFile)}>
                Write a brief
              </Link>
            </p>
          )}
      {bare
        ? (
            <p className="none">
              Nothing here yet. What you write below starts a session, and what comes of it will stand here.
              {topic.path === "" ? " A project or a piece of work gets a topic of its own: make one with + on the left, or ask for it below." : ""}
            </p>
          )
        : null}
      <div className="parts">
        {needYou.length + page.questions.length > 0
          ? (
              <Section title="Needs you">
                <Rows shown={NEWS_SHOWN}>
                  {[
                    ...page.questions.map(q => <AskedRow key={q.id} question={q} sessions={sessions} placeOf={placeOf} onOpen={props.onSession} />),
                    ...needYou.map(markedRow),
                  ]}
                </Rows>
              </Section>
            )
          : null}
        {parts.stopped.length > 0
          ? (
              <Section title="Stopped">
                <Rows shown={NEWS_SHOWN}>{parts.stopped.map(markedRow)}</Rows>
              </Section>
            )
          : null}
        {onlyYou.length > 0 ? <OnlyYouCanDo items={onlyYou} onWrite={props.onWrite} /> : null}
        {unread.length + reports.length > 0
          ? (
              <Section title="Unread">
                <Rows shown={NEWS_SHOWN}>{[...reports.map(reportRow), ...unread.map(s => row(s))]}</Rows>
              </Section>
            )
          : null}
        {parts.goingOn.length > 0
          ? (
              <Section title="Going on">
                <Rows shown={ROWS_SHOWN}>{parts.goingOn.map(s => row(s))}</Rows>
              </Section>
            )
          : null}
        {/* The tree beside the first page has its topics already, so what the work came to goes before them there. */}
        {topic.path === "" ? <Latest sessions={parts.rest} row={row} /> : null}
        <Topics {...props} />
        {topic.path === "" ? null : <Sessions {...props} above={above} row={row} />}
        {bare ? null : <Schedules {...props} />}
        <Knowledge page={page} topic={topic} newFrom={newFrom} goTo={props.goTo} onTopic={props.onTopic} onSession={props.onSession} />
      </div>
    </>
  );
};

/** What is to be done outside mag. One thing takes no more room than the line that would fold it, so it is not folded. */
const OnlyYouCanDo: React.FC<{ readonly items: readonly OnlyYou[]; onWrite(text: string): void }> = ({ items, onWrite }) => {
  const title = "Only you can do";
  const rows = items.map(item => (
    <button
      key={item.text}
      className="prow only-you"
      title="Puts it in the message: say that it is done, or ask for help"
      onClick={() => onWrite(item.text)}
    >
      <PersonIcon />
      <span className="x">{item.text}</span>
    </button>
  ));
  return rows.length === 1 ? <Section title={title}>{rows}</Section> : <FoldedSection title={title} note={`${rows.length} things`}>{rows}</FoldedSection>;
};

/** Every schedule of the topic, its own first, then those of the topics under it; with none, the way to make one. */
const Schedules: React.FC<TopicSectionsProps> = (props) => {
  const { topic } = props;
  const all = props.schedules
    .filter(s => isWithin(topic.path, s.topic))
    .sort((a, b) => Number(a.topic !== topic.path) - Number(b.topic !== topic.path));
  if (all.length === 0) {
    return (
      <p className="none aside">
        No schedules here.
        {" "}
        <Link title="A session that starts here by the clock, with what you would write yourself" onClick={props.onNewSchedule}>New schedule</Link>
      </p>
    );
  }
  return (
    <Section title="Schedules" action={<Link title="A session that starts here by the clock" onClick={props.onNewSchedule}>New</Link>}>
      {all.map(s => (
        <ScheduleLine
          key={s.id}
          schedule={s}
          place={s.topic === topic.path ? "" : titleOf(props.workspace.tree, s.topic)}
          sessions={props.sessions}
          onOpen={() => props.onSchedule(s.id)}
        />
      ))}
    </Section>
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
        <span className="said">{[schedule.on ? whenLabel(schedule.when) : "", said].filter(Boolean).join(" · ")}</span>
      </span>
      <Marks sessions={runs.filter(isLive)} />
      <span className="m">{nextLabel(schedule)}</span>
    </button>
  );
};

const titleOf = (tree: Topic, path: string): string => {
  const find = (t: Topic): string | undefined => (t.path === path ? t.title : t.children.map(find).find(x => x !== undefined));
  return find(tree) ?? path;
};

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
        <span className="came">{`Which holds? ${question.why}`}</span>
      </span>
      <span className="m when">{shortClock(question.at)}</span>
    </button>
  );
};

type ReportRowProps = {
  readonly report: Report;
  /** The topic its session is in, when it is not this one. */
  readonly place: string;
  onOpen(session: string, item?: string): void;
  onContinue(): void;
};

/** A report nobody was told, since the person closed the session it is for: it leads to where it was said, and a new session can go on from it. */
const ReportRow: React.FC<ReportRowProps> = ({ report, place, onOpen, onContinue }) => (
  <div className="report">
    <button
      className="prow unread"
      title={[report.asked, report.said, `“${report.toName}” is told of it with your next message there.`].filter(Boolean).join("\n\n")}
      onClick={() => (report.session ? onOpen(report.session, report.item || undefined) : onOpen(report.to))}
    >
      <Dot mark="unread" />
      <span className="x">
        {[place, report.name].filter(Boolean).join(" › ")}
        <span className="came">{`For “${report.toName}”, which you closed: ${saidLine(report.said, 200)}`}</span>
      </span>
      <span className="m">{shortClock(report.at)}</span>
    </button>
    <div className="acts">
      <Link title="A new session that starts from this report" onClick={onContinue}>Continue in a new session</Link>
      <Link title={`You do not need it: it leaves this page, and “${report.toName}” is not told of it. It stays where it was said`} onClick={() => void api().invoke("report:dismiss", report.id).then(readAgain)}>Don't pass it on</Link>
    </div>
  </div>
);

type SessionRowProps = {
  readonly session: Session;
  /** The schedule it is a run of: its day and time stand beside it already. */
  readonly schedule?: Schedule;
  /** The topic it is in, when it is not this one. */
  readonly place: string;
  /** When it said what it said last, or came to how it stands. */
  readonly when: string;
  /** The heading above it says that it waits for the person, or stopped: the row need not. */
  readonly isUnderItsMark?: boolean;
  titleOf(topic: string): string;
  onOpen(): void;
};

/**
 * A session: its name, and what it said last, what it wants of the person, or why it stopped; they answer in its chat.
 * That stands beside the name, and under it where it is news to them: there it has the room to be read.
 */
export const SessionRow: React.FC<SessionRowProps> = (props) => {
  const { session } = props;
  const mark = markOf(session);
  const name = [props.place, props.schedule ? runTitle(props.schedule, session) : session.name].filter(Boolean).join(" › ");
  const why = mark === "needs" ? waitsWith(session) : whyStopped(session, props.titleOf);
  // What it said before the turn it is in is no news of that turn; with its own turn over it has answered, also while an agent of it works.
  const isInTurn = session.status === "working" || session.status === "starting";
  const answer = isInTurn ? "" : saidLine(session.lastMessage, 200);
  const waitsFor = waitsIn(session).map(briefWait).join(" · ");
  const isNews = why !== "" || mark === "unread";
  const said = isNews ? "" : [waitsFor, answer].filter(Boolean).join(" · ");
  const word = props.isUnderItsMark ? "" : mark === "needs" ? "waits for you" : mark === "failed" ? "stopped" : isInTurn ? "working" : "";
  return (
    <button
      className={`prow ${mark} ${session.hidden ? "old" : ""}`}
      title={[name, ...standingLines(session, props.titleOf)].join("\n\n")}
      onClick={props.onOpen}
    >
      <SessionDot session={session} />
      <span className="x">
        {name}
        {said ? <span className="said">{said}</span> : null}
        {isNews ? [why || answer, waitsFor].filter(Boolean).map(line => <span key={line} className="came">{line}</span>) : null}
      </span>
      {word ? <span className="m">{word}</span> : <span className="m when">{props.when}</span>}
    </button>
  );
};

type OwnProps = TopicSectionsProps & {
  /** Those that stand higher on the page already. */
  readonly above: ReadonlySet<Session>;
  row(session: Session): React.ReactNode;
};

/** The rest of the topic's own sessions, the one active last first, and a line for those the person closed. */
const Sessions: React.FC<OwnProps> = (props) => {
  const own = sessionsOf(props.topic.path, props.sessions, props.schedules);
  const open = own.open.filter(s => !props.above.has(s));
  const { closed } = own;
  if (open.length + closed.length === 0) return null;
  return (
    <Section title={own.open.length > open.length ? "Other sessions" : "Sessions"}>
      <Rows shown={ROWS_SHOWN}>{open.map(s => props.row(s))}</Rows>
      {closed.length > 0
        ? (
            <Folded title={`${closed.length} closed`} hint="Their conversations are kept: any of them opens again">
              <Rows shown={CLOSED_SHOWN}>{closed.map(s => props.row(s))}</Rows>
            </Folded>
          )
        : null}
    </Section>
  );
};

const STAND_WORDS: Readonly<Record<Branch["marks"][number]["mark"], string>> = { needs: "need you", failed: "stopped", unread: "unread", working: "working" };

const standWords = ({ mark, count }: Branch["marks"][number]): string => (mark === "needs" && count === 1 ? "1 needs you" : `${count} ${STAND_WORDS[mark]}`);

const countWords = ({ length }: readonly Session[]): string => (length === 0 ? "" : length === 1 ? "1 session" : `${length} sessions`);

/**
 * The topics right under this one: a line for each that has something to say (how the sessions in it stand, what only the
 * person can do there, how many sessions there are), and one line with the names of the others.
 */
const Topics: React.FC<TopicSectionsProps> = (props) => {
  const { topic } = props;
  if (topic.children.length === 0) return null;
  const kids = topic.children.map((kid) => {
    return { kid, ...branchOf(kid, props.sessions, props.schedules, props.page.reports), onlyYou: props.page.onlyYou.filter(item => isWithin(kid.path, item.topic)).length };
  });
  const isQuiet = ({ marks, reports, onlyYou }: (typeof kids)[number]): boolean => marks.length + reports + onlyYou === 0;
  const [quiet, news] = [kids.filter(isQuiet), kids.filter(k => !isQuiet(k))];
  return (
    <Section title={topic.path === "" ? "Topics" : "Subtopics"}>
      <Rows shown={TOPICS_SHOWN}>
        {news.map(({ kid, live, marks, reports, onlyYou }) => (
          <button key={kid.path} className={`prow ${live.length + reports > 0 ? "" : "dim"}`} title={kid.summary} onClick={() => props.onTopic(kid.path)}>
            <TopicIcon />
            <span className="x">
              {kid.title}
              {marks.map(m => (
                <span key={m.mark} className="stand">
                  <Dot mark={m.mark} />
                  {standWords(m)}
                </span>
              ))}
              {reports > 0
                ? (
                    <span className="stand">
                      <Dot mark="unread" />
                      {reports === 1 ? "1 report waits" : `${reports} reports wait`}
                    </span>
                  )
                : null}
              {onlyYou > 0
                ? (
                    <span className="stand">
                      <PersonIcon />
                      {`${onlyYou} only you can do`}
                    </span>
                  )
                : null}
            </span>
            <span className="m">{countWords(live)}</span>
          </button>
        ))}
      </Rows>
      {quiet.length > 0
        ? (
            <p className="names">
              {news.length > 0 ? "Nothing unread in " : null}
              {quiet.map(({ kid, live }, i) => (
                <React.Fragment key={kid.path}>
                  {i > 0 ? ", " : null}
                  <button title={[kid.summary, countWords(live)].filter(Boolean).join("\n")} onClick={() => props.onTopic(kid.path)}>{kid.title}</button>
                </React.Fragment>
              ))}
            </p>
          )
        : null}
    </Section>
  );
};

type LatestProps = {
  readonly sessions: readonly Session[];
  row(session: Session, when: string): React.ReactNode;
};

/** What the work in the whole workspace came to lately, by the day; read off the sessions, never written down. */
const Latest: React.FC<LatestProps> = props =>
  props.sessions.length === 0
    ? null
    : (
        <Section title="Latest">
          <ResultsByDay {...props} shown={RESULTS_SHOWN} />
        </Section>
      );

/** The first of them, and the others folded under them: a workspace has very many, so that fold too begins with its first ones. */
const ResultsByDay: React.FC<LatestProps & { readonly shown: number }> = ({ sessions, shown, row }) => {
  const { days, earlier } = resultsOf(sessions, shown);
  return (
    <>
      {days.map(({ day, rows }) => (
        <React.Fragment key={day}>
          <div className="grp">{day}</div>
          {rows.map(s => row(s, timeOf(saidAt(s))))}
        </React.Fragment>
      ))}
      {earlier.length > 0
        ? (
            <Folded title={`${earlier.length} earlier`}>
              <ResultsByDay sessions={earlier} shown={RESULTS_MORE} row={row} />
            </Folded>
          )
        : null}
    </>
  );
};
