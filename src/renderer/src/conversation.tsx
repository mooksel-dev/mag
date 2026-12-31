import React from "react";
import { api } from "../../preload/api.ts";
import { endsIn, type EndNote } from "../../shared/ends.ts";
import { putIn } from "../../shared/pictures.ts";
import { goOnLine, isGoOn } from "../../shared/process-end.ts";
import { atAbout, dayLabel, shortClock } from "../../shared/time.ts";
import type { ChatCommand, ChatItem } from "../../shared/transcript.ts";
import { hasNews, holds, rowAt, rowId, rowsOf, type Row } from "../../shared/turns.ts";
import type { Chat, Disagreement, MessageNote, Topic } from "../../shared/types.ts";
import { leftAtLimitWords } from "../../shared/usage-limit.ts";
import type { Away } from "./around.ts";
import { Acts, TalkContext, type Talk } from "./acts.tsx";
import { Clamp } from "./clamp.tsx";
import { Drawing } from "./drawing.tsx";
import { Dot } from "./icons.tsx";
import { Files, Pictures } from "./pictures.tsx";
import { Prose } from "./prose.tsx";
import { useReadAgain } from "./read-again.ts";
import { Receipts } from "./receipts.tsx";
import { HelperWhy, isHelperError } from "./helper-why.tsx";
import { StartedRow } from "./started-row.tsx";
import { Steps } from "./steps.tsx";
import { Trace } from "./trace.tsx";
import { WhichCard } from "./which-card.tsx";
import { Aside, Work } from "./work.tsx";
import type { FileHow } from "./file-acts.ts";

/** The main process says when a chat changed; this is for what it could not see. */
const LOOK_AGAIN_MS = 5000;
export const PAGE = 200;
/** So many steps of a finished turn are listed when it is opened; a longer one keeps its runs folded. */
const LISTED_INSIDE = 16;

const EMPTY_CHAT: Chat = { stamp: "", items: [], tokens: 0, model: "" };

type Kept = { readonly id: string; readonly chat: Chat };

/** The harness writes the end of a turn a moment after it says the turn ended. */
const SETTLE_MS = 250;

/** A session's chat, read from its transcript whenever that is written to, and at once when the session's status changes. */
export const useChat = (id: string, live: boolean, status: string): Chat => {
  const [kept, setKept] = React.useState<Kept>({ id, chat: EMPTY_CHAT });
  const reload = React.useRef<() => void>(() => undefined);
  useReadAgain(reload);
  React.useEffect(() => {
    let alive = true;
    let stamp: string | undefined;
    const load = async () => {
      const next = await api().invoke("session:chat", id, stamp);
      if (!alive || !next) return;
      stamp = next.stamp;
      setKept({ id, chat: next });
    };
    void load();
    reload.current = () => void load();
    const off = api().onChat(changed => changed === id && void load());
    const timer = live ? setInterval(() => void load(), LOOK_AGAIN_MS) : undefined;
    return () => {
      alive = false;
      off();
      clearInterval(timer);
    };
  }, [id, live]);
  React.useEffect(() => {
    reload.current();
    const timer = setTimeout(() => reload.current(), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [status]);
  return kept.id === id ? kept.chat : EMPTY_CHAT;
};

/** What there is to say of the messages beyond their text. */
export type Marks = {
  readonly notes: Readonly<Record<string, MessageNote>>;
  readonly questions: Readonly<Record<string, Disagreement>>;
  /** The topic of the session, and the workspace's tree to pick another from. */
  readonly topic: string;
  readonly tree: Topic;
};

type RowViewProps = {
  readonly row: Row;
  readonly session: string;
  readonly marks?: Marks;
  /** The message the person goes to: what holds it is open. */
  readonly found?: string;
  /** Nothing came after it yet but another model or effort. */
  readonly last?: boolean;
  onFile(path: string, how?: FileHow): void;
  onSession?(id: string): void;
};

/** A line of so many characters has room in the chat. */
const LINE_FITS = 80;

/** A command the person ran and what it printed: in the line when that is short, folded under it when it is not. */
const Command: React.FC<{ readonly command: ChatCommand; readonly open: boolean; onFile(path: string, how?: FileHow): void }> = (props) => {
  const { id, text, output } = props.command;
  const lines = output && !output.markdown ? output.text.split("\n").length : 0;
  const beside = lines === 1 ? output?.text : lines > 1 ? `${lines} lines` : "";
  const isLong = text.includes("\n") || text.length + (beside?.length ?? 0) > LINE_FITS;
  return (
    <Trace
      id={id}
      long={isLong}
      open={props.open && lines !== 1}
      line={(
        <>
          <code>{text}</code>
          {" "}
          {beside}
        </>
      )}
    >
      {output && lines !== 1
        ? (
            <div className="output">{output.markdown ? <Prose text={output.text} onFile={props.onFile} /> : <pre>{output.text}</pre>}</div>
          )
        : null}
    </Trace>
  );
};

/** The message mag wakes a session with, as the person needs it: which work ended. */
const Ends: React.FC<{ readonly ends: readonly EndNote[]; onSession?(id: string): void }> = props => (
  <div className="note ends">
    {props.ends.map((e, i) => (
      <span key={`${e.session}:${i}`} className={e.failed ? "bad" : ""}>
        <button className="link" disabled={!props.onSession} onClick={() => props.onSession?.(e.session)}>
          {e.name}
        </button>
        {" "}
        {e.failed ? "stopped before it was done" : e.still ? `answered, and still has “${e.still}” going` : "finished"}
      </span>
    ))}
  </div>
);

const AGENT_WROTE = /^\[Written by the agent of the session "(.*?)", not by the person\]\s*/;

/** Whose words these are, when they are not the person's; and the words without the line that says so. */
const authorOf = (text: string, note: MessageNote | undefined): { readonly from: string; readonly text: string } => {
  const agent = AGENT_WROTE.exec(text);
  if (agent) return { from: `From the agent of “${agent[1]}”`, text: text.slice(agent[0].length) };
  if (note?.by === "agent") return { from: "From another session", text };
  if (note?.by === "schedule") return { from: "From the schedule", text };
  return { from: note?.by === "mag" ? "From mag" : "", text };
};

const RowView: React.FC<RowViewProps> = (props) => {
  const notes = props.marks?.notes ?? {};
  const receipts = (id: string) =>
    props.marks && notes[id]
      ? <Receipts receipts={notes[id].receipts} briefs={notes[id].briefs} started={notes[id].started} topic={props.marks.topic} tree={props.marks.tree} onFile={props.onFile} onSession={props.onSession} />
      : null;
  const { row } = props;
  if (row.kind === "work" || row.kind === "aside") {
    const found = props.found !== undefined && holds(row, props.found);
    // The line above folds them already: what is not long is listed at once.
    const listed = row.kind === "work" && (row.rows.length === 1 || row.tools.length <= LISTED_INSIDE);
    const inside = row.rows.map(r => (r.kind === "tools" && listed ? <Steps key={rowId(r)} tools={r.tools} all /> : <RowView key={rowId(r)} {...props} row={r} />));
    return row.kind === "work"
      ? (
          <>
            <Work row={row} found={found} onSession={props.onSession}>
              {inside}
            </Work>
            {row.tools.map(t => (
              <React.Fragment key={t.id}>{receipts(t.id)}</React.Fragment>
            ))}
          </>
        )
      : (
          <Aside row={row} found={found}>
            {inside}
          </Aside>
        );
  }
  if (row.kind === "tools") {
    return (
      <>
        <Steps tools={row.tools} />
        {row.tools.map(t => (
          <React.Fragment key={t.id}>{receipts(t.id)}</React.Fragment>
        ))}
      </>
    );
  }
  if (row.kind === "drawing") return <Drawing session={props.session} tool={row.tool} />;
  if (row.kind === "started") return <StartedRow row={row} by={props.session} onSession={props.onSession} />;
  if (row.kind === "which") {
    const question = props.marks?.questions[row.question];
    return question
      ? (
          <div data-item={row.id}>
            <WhichCard question={question} />
          </div>
        )
      : null;
  }
  if (row.kind === "settings") {
    const set = [row.model && `Model ${row.model}`, row.effort && `Effort ${row.effort}`].filter(Boolean).join(" · ");
    return <Trace id={row.id} title={shortClock(row.at)} line={set} />;
  }
  const item = row.item;
  if (item.kind === "user") {
    const ends = endsIn(item.text);
    if (ends) return <Ends ends={ends} onSession={props.onSession} />;
    if (isGoOn(item.text)) return (
      <Trace id={item.id} title={shortClock(item.at)} line={goOnLine(item.text)}>
        <Prose text={item.text} onFile={props.onFile} />
      </Trace>
    );
    const note = notes[item.id];
    const { text, pictures, files } = putIn(item.text);
    const said = authorOf(text, note);
    return (
      <>
        <div className={`msg-user ${said.from ? "other" : ""}`} data-item={item.id}>
          {said.from ? <small>{said.from}</small> : null}
          <Pictures paths={pictures} />
          <Files paths={files} />
          {said.text ? <Clamp text={said.text} item={item.id} /> : null}
          {item.images > 0
            ? (
                <small>
                  {item.images}
                  {" "}
                  image
                  {item.images === 1 ? "" : "s"}
                </small>
              )
            : null}
          <Acts item={item} text={said.text} mine={!said.from} />
        </div>
        {receipts(item.id)}
      </>
    );
  }
  if (item.kind === "assistant") {
    return (
      <div className="msg-ai" data-item={item.id}>
        <Prose text={item.text} onFile={props.onFile} />
        <Acts item={item} text={item.text} />
      </div>
    );
  }
  if (item.kind === "left") return <Left {...props} item={item} />;
  if (item.kind === "command") {
    // A skill, or a prompt of the person's own: they said it, in fewer words.
    if (item.prompt) {
      return (
        <div className="msg-user" data-item={item.id}>
          <Clamp text={item.text} />
        </div>
      );
    }
    return <Command command={item} open={props.last === true || props.found === item.id} onFile={props.onFile} />;
  }
  if (item.cut) {
    return (
      <>
        <div className="fromline">{item.text}</div>
        {item.compactionSummary
          ? (
              <Trace id={item.id} title="Claude goes on from this. Nobody said it" line="Claude Code’s summary of what was said before">
                <Prose text={item.compactionSummary} onFile={props.onFile} />
              </Trace>
            )
          : null}
      </>
    );
  }
  if (item.failed) return <Failed id={item.id} text={item.text} last={props.last === true} isLimit={item.limit !== undefined} />;
  return <Trace id={item.id} long={item.text.length > LINE_FITS} line={item.text} />;
};

/** Why Claude could not answer; as the last thing in the chat, with a way to have it try again. */
const Failed: React.FC<{ readonly id: string; readonly text: string; readonly last: boolean; readonly isLimit: boolean }> = ({ id, text, last, isLimit }) => {
  const talk = React.useContext(TalkContext);
  const waitsHere = talk?.limit.goesOn !== undefined && id.startsWith(`${talk.limit.goesOn.after}:`);
  const again = (last || waitsHere) && talk?.onAgain
    ? (
        <button className="link" onClick={talk.onAgain}>
          Try again
        </button>
      )
    : null;
  return (
    <>
      <div className="note failed" data-item={id}>
        <Dot mark="failed" />
        <span>
          {text}
          {isLimit && talk && (last || waitsHere) ? <AfterLimit talk={talk} again={again} /> : again}
        </span>
      </div>
      {last && talk && isHelperError(text) ? <HelperWhy session={talk.session} /> : null}
    </>
  );
};

/** What becomes of a turn the usage limit broke off: when it goes on by itself, or why it does not and what can be done. */
const AfterLimit: React.FC<{ readonly talk: Talk; readonly again: React.ReactNode }> = ({ talk, again }) => {
  const { goesOn, leftAtLimit } = talk.limit;
  if (goesOn) {
    return (
      <span className="after-limit">
        {`Goes on by itself, once, ${atAbout(goesOn.at)}. `}
        <button className="link" onClick={talk.onDont}>
          Don&apos;t
        </button>
        {again ? " · " : null}
        {again}
      </span>
    );
  }
  // Its next turn is on the way.
  if (!again) return null;
  const why = leftAtLimitWords(leftAtLimit);
  return (
    <span className="after-limit">
      {why ? `${why} ` : ""}
      {again}
      , pick another model, or
      {" "}
      <button className="link" onClick={talk.onTerminal}>
        look in the terminal
      </button>
      .
    </span>
  );
};

type LeftProps = Omit<RowViewProps, "row"> & { readonly item: Extract<ChatItem, { readonly kind: "left" }> };

/** What was said until the conversation went back to here: to read, and nothing more can be done with it. */
const Left: React.FC<LeftProps> = ({ item, ...props }) => {
  const count = item.items.filter(i => i.kind === "user" || i.kind === "command").length;
  return (
    <Trace id={item.id} title="Claude does not see this any more" line={`You went back here · ${count === 1 ? "1 message" : `${count} messages`} left the chat`}>
      <TalkContext.Provider value={null}>
        {rowsOf(item.items).map(row => <RowView key={rowId(row)} {...props} last={false} row={row} />)}
      </TalkContext.Provider>
    </Trace>
  );
};

/** What the person wrote or set themself is not new to them. */
const isOwn = (row: Row): boolean =>
  row.kind === "settings" || (row.kind === "item" && (row.item.kind === "command" || (row.item.kind === "user" && !endsIn(row.item.text))));

type ConversationProps = {
  /** The session whose conversation it is. */
  readonly session: string;
  readonly items: readonly ChatItem[];
  /** How many rows from the end are drawn. */
  readonly limit: number;
  /** Its last turn still goes on: that one is shown as it comes. */
  readonly live?: boolean;
  /** What came while the person was away stands under a line. */
  readonly away?: Away;
  readonly found?: string;
  readonly marks?: Marks;
  onEarlier(): void;
  onFile(path: string, how?: FileHow): void;
  onSession?(id: string): void;
  /** From this message on it leaves the conversation when what is being written is sent. */
  readonly leaving?: string;
  /** Where a fork begins: what was said before this moment is its parent's. */
  readonly from?: string;
  /** The line drawn at that place, or at the top when nothing is before it. */
  readonly origin?: React.ReactNode;
};

export const Conversation: React.FC<ConversationProps> = (props) => {
  const rows = React.useMemo(() => rowsOf(props.items, props.live), [props.items, props.live]);
  const shown = rows.slice(-props.limit);
  const from = props.from;
  // A row without a time of its own stands with the one before it.
  let last = "";
  const dated = shown.map((row) => {
    const at = rowAt(row);
    const newDay = at !== "" && (last === "" || dayLabel(at) !== dayLabel(last));
    last = at || last;
    return { day: newDay ? dayLabel(at) : "", past: from !== undefined && last !== "" && last < from };
  });
  const { from: left, until } = props.away ?? { from: "", until: "" };
  const hasNew = React.useMemo(() => hasNews(props.items, left, until), [props.items, left, until]);
  const isNew = (row: Row): boolean => left !== "" && rowAt(row) > left && rowAt(row) <= until && !isOwn(row);
  const leaving = props.leaving;
  const leaves = leaving === undefined ? -1 : shown.findIndex(row => holds(row, leaving));
  const firstNew = hasNew ? shown.findIndex(isNew) : -1;
  const end = shown.map(row => row.kind !== "settings").lastIndexOf(true);
  const begins = dated.map(d => d.past).lastIndexOf(true) + 1;
  const origin = props.origin ? <div className="fromline">{props.origin}</div> : null;
  return (
    <>
      {rows.length > shown.length
        ? (
            <button className="earlier" onClick={props.onEarlier}>
              Show earlier
            </button>
          )
        : null}
      {shown.map((row, i) => {
        const view = (
          <RowView
            row={row}
            last={i >= end}
            session={props.session}
            marks={props.marks}
            found={props.found}
            onFile={props.onFile}
            onSession={props.onSession}
          />
        );
        return (
          <React.Fragment key={rowId(row)}>
            {i === begins ? origin : null}
            {dated[i]?.day ? <div className="day">{dated[i].day}</div> : null}
            {i === firstNew && i > 0
              ? (
                  <div className="since">
                    New since you last looked ·
                    {" "}
                    {shortClock(left)}
                  </div>
                )
              : null}
            {dated[i]?.past || (leaves >= 0 && i >= leaves) ? <div className="past">{view}</div> : view}
          </React.Fragment>
        );
      })}
      {begins >= shown.length ? origin : null}
    </>
  );
};
