import React from "react";
import { api } from "../../preload/api.ts";
import { hasHandedOut, sourceWords, takesWords } from "../../shared/source.ts";
import { markOf, saidLine } from "../../shared/status.ts";
import { clock, dayOf, shortClock } from "../../shared/time.ts";
import type { OwedWork, Session, Source, SourceRef, Takes } from "../../shared/types.ts";
import { Clamp } from "./clamp.tsx";
import { usePicked } from "./drafts.ts";
import { FileActsContext } from "./file-acts.ts";
import { CloseIcon, Dot, SessionDot } from "./icons.tsx";
import { FoldedSection, Link, Rows, Section } from "./page-parts.tsx";
import { Prose } from "./prose.tsx";
import { useReadAgain } from "./read-again.ts";
import { SessionRow } from "./topic-page.tsx";

// What a new session goes on from, before it is one: the line above its box, and, when it is to take the place of a
// coordinator the person closed, what that one had out. Nothing here writes anything down: only the message starts it.

const POLL_MS = 2000;

const read = (from: SourceRef): Promise<Source | null> => api().invoke("source:read", from);

/** What it goes on from, as it is now; undefined until that is known, null when it is gone. */
export const useSource = (from: SourceRef | null): Source | null | undefined => {
  const key = JSON.stringify(from);
  const [found, setFound] = React.useState<{ readonly key: string; readonly source: Source | null } | null>(null);
  const reload = React.useRef<() => void>(() => undefined);
  useReadAgain(reload);
  React.useEffect(() => {
    if (!from) return;
    let alive = true;
    const load = async () => {
      const source = await read(from);
      if (alive) setFound(now => (now?.key === key && JSON.stringify(now.source) === JSON.stringify(source) ? now : { key, source }));
    };
    reload.current = () => void load().catch(() => undefined);
    reload.current();
    const timer = setInterval(() => reload.current(), POLL_MS);
    return () => {
      alive = false;
      reload.current = () => undefined;
      clearInterval(timer);
    };
  }, [key]);
  return found?.key === key ? found.source : undefined;
};

/** Whether a new session can take the place of this one: it is closed, and gave work or has open child sessions. */
export const canTakeOver = async (session: Session): Promise<boolean> => {
  const source = session.hidden ? await read({ kind: "coordinator", session: session.id }) : null;
  return source !== null && hasHandedOut(source);
};

type SourceLineProps = {
  /** Undefined until it is read. */
  readonly source: Source | null | undefined;
  readonly ticks: Ticks;
  onSession(id: string, item?: string): void;
  onDrop(): void;
};

/** Above the box: what the session that is written here goes on from, and what it takes over. × makes it a plain new one again. */
export const SourceLine: React.FC<SourceLineProps> = ({ source, ticks, onSession, onDrop }) => {
  const words = source ? sourceWords(source) : null;
  const takes = source ? takesWords(source, ticks.takes(source)) : "";
  return (
    <div className="kin source">
      {source && words
        ? (
            <span>
              {`${words.lead} `}
              <b>{source.name}</b>
              {words.said
                ? (
                    <>
                      {", "}
                      {source.item ? <Link title="Go to it" onClick={() => onSession(source.session, source.item)}>{words.said}</Link> : words.said}
                    </>
                  )
                : null}
              {takes ? ` · ${takes}` : null}
            </span>
          )
        : <span>{source === undefined ? "Reading what it goes on from…" : "What this was to go on from is not there any more: it was deleted, opened again, or told already"}</span>}
      <button className="iconbtn" title="Leave it out: a plain new session" aria-label="Leave it out" onClick={onDrop}>
        <CloseIcon size={14} />
      </button>
    </div>
  );
};

const keyOf = (work: Pick<OwedWork, "session" | "message">): string => `${work.session} ${work.message}`;

type Ticks = {
  isTicked(work: OwedWork): boolean;
  toggle(work: OwedWork): void;
  /** What would be taken over, of what is shown now. */
  takes(source: Source): Takes;
};

/** All of it is ticked, for the new session takes the place of the one before it, but for what the person unticks beside this draft. */
export const useTicks = (draftKey: string): Ticks => {
  const [{ unticked = [] }, pick] = usePicked(draftKey);
  const isTicked = (work: OwedWork): boolean => !unticked.includes(keyOf(work));
  return {
    isTicked,
    toggle(work) {
      const key = keyOf(work);
      pick({ unticked: isTicked(work) ? [...unticked, key] : unticked.filter(k => k !== key) });
    },
    takes(source) {
      return { children: source.children, work: source.work.filter(isTicked).map(({ session, message }) => ({ session, message })) };
    },
  };
};

type TakeOverProps = {
  readonly source: Source;
  readonly ticks: Ticks;
  readonly sessions: readonly Session[];
  titleOf(topic: string): string;
  onSession(id: string, item?: string): void;
};

const REPORTS_SHOWN = 20;

/** In the place of the topic's page: the coordinator that was closed, and what of it the new session takes over. */
export const TakeOver: React.FC<TakeOverProps> = (props) => {
  const { source, ticks } = props;
  const acts = React.useContext(FileActsContext);
  const children = source.children.flatMap(id => props.sessions.find(s => s.id === id) ?? []);
  const placeOf = (topic: string): string => (topic === source.topic ? "" : props.titleOf(topic));
  const hasTwin = (work: OwedWork): boolean => source.work.some(w => w.message !== work.message && w.session === work.session && w.asked === work.asked);
  return (
    <div className="tpage take-over">
      <h1><span>Take over coordination</span></h1>
      <p className="brief">
        {`You closed “${source.name}”. The session you start below takes its place${children.length > 0 ? ": its child sessions stand under the new one" : ""}. Nothing changes until you send.`}
      </p>
      <div className="parts">
        <Section title="What it said last" note={source.said ? dayOf(source.at) : undefined} action={source.item ? <Link onClick={() => props.onSession(source.session, source.item)}>Go to it</Link> : null}>
          {source.said ? <div className="said-last"><Clamp text={source.said} keeps="end"><Prose text={source.said} onFile={(path, how) => acts.ask(path, { session: source.session }, how)} /></Clamp></div> : <p className="none">It said nothing.</p>}
        </Section>
        {children.length > 0
          ? (
              <Section title="Child sessions" note="all of them go under the new one">
                {children.map(s => <SessionRow key={s.id} session={s} place="" when={shortClock(s.lastActiveAt)} titleOf={props.titleOf} onOpen={() => props.onSession(s.id)} />)}
              </Section>
            )
          : null}
        {source.work.length > 0
          ? (
              <Section title="Work it still waits for" note={`it reports to the new one; what you untick still reports to “${source.name}”`}>
                {source.work.map(work => (
                  <WorkRow key={keyOf(work)} work={work} session={props.sessions.find(s => s.id === work.session)} place={placeOf(work.topic)} hasTwin={hasTwin(work)} on={ticks.isTicked(work)} onToggle={() => ticks.toggle(work)} />
                ))}
              </Section>
            )
          : null}
        {source.reports.length > 0
          ? (
              <FoldedSection title="Reports it already got" note={source.reports.length === 1 ? "1, it stays where it is" : `${source.reports.length}, they stay where they are`}>
                <Rows shown={REPORTS_SHOWN}>
                  {source.reports.map(report => (
                    // Without a mark: how its session stands now is another thing, and may be said among those above.
                    <button key={report.id} className="prow" disabled={!report.session} title={[report.asked, report.said].filter(Boolean).join("\n\n")} onClick={() => props.onSession(report.session, report.item || undefined)}>
                      <span className="x">
                        {report.name}
                        <span className="said">{saidLine(report.said, 200)}</span>
                      </span>
                      <span className="m">{shortClock(report.at)}</span>
                    </button>
                  ))}
                </Rows>
              </FoldedSection>
            )
          : null}
      </div>
    </div>
  );
};

type WorkRowProps = {
  readonly work: OwedWork;
  readonly session: Session | undefined;
  /** The topic it is in, when it is another one. */
  readonly place: string;
  /** Another piece of it begins with the same words: when each was given tells them apart. */
  readonly hasTwin: boolean;
  readonly on: boolean;
  onToggle(): void;
};

const HOW: Readonly<Partial<Record<ReturnType<typeof markOf>, string>>> = { working: "working", needs: "waits for you", failed: "stopped", quiet: "closed" };

const WorkRow: React.FC<WorkRowProps> = ({ work, session, place, hasTwin, on, onToggle }) => {
  const mark = session && markOf(session);
  // The check of a session that ended its turn would say here that this work is done.
  const isUnfinished = work.state === "open" && mark === "done";
  return (
    <label className="prow work" title={work.asked}>
      <input type="checkbox" checked={on} onChange={onToggle} />
      {session && !isUnfinished ? <SessionDot session={session} /> : <Dot mark="quiet" />}
      <span className="x">
        {[place, work.name].filter(Boolean).join(" › ")}
        <span className="came">{[work.asked, session && hasTwin ? `given ${clock(work.at)}` : ""].filter(Boolean).join(" · ")}</span>
      </span>
      <span className="m">{work.state === "waits" ? "its report waits" : work.state === "more" ? "told once, more to come" : mark ? HOW[mark] ?? "" : ""}</span>
    </label>
  );
};
