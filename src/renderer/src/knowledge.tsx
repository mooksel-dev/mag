import React from "react";
import { api } from "../../preload/api.ts";
import { pastLead, type Entry } from "../../shared/decisions.ts";
import { inWords } from "../../shared/pictures.ts";
import { firstLine } from "../../shared/status.ts";
import { dayLabel, since } from "../../shared/time.ts";
import { plainText } from "../../shared/topic-files.ts";
import type { Above, Elsewhere, Origin, Topic, TopicFile, TopicPage, Waiting } from "../../shared/types.ts";
import { FileActsContext, howOf, type FileHow } from "./file-acts.ts";
import { TopicIcon } from "./icons.tsx";
import { Folded, FoldedSection, Link, Rows, Section } from "./page-parts.tsx";
import { Prose } from "./prose.tsx";
import { readAgain } from "./read-again.ts";

// What a topic remembers for its sessions: decisions, the state, files, what holds from the topics above.

const DECISIONS_SHOWN = 5;
const RULES_SHOWN = 4;
const FILES_SHOWN = 4;

type KnowledgeProps = {
  readonly page: TopicPage;
  readonly topic: Topic;
  /** From when a decision is new to the person; "" for none. */
  readonly newFrom: string;
  /** A decision to open and bring into sight. */
  readonly goTo: { readonly id: string } | null;
  onTopic(path: string): void;
  onSession(id: string, message?: string): void;
};

const isInForce = (entry: Entry): boolean => entry.kind === "force" || entry.kind === "leaning";

/** What there is to know, in the few words of a closed line. */
const inShort = (page: TopicPage): string => {
  const force = page.decisions.filter(isInForce).length;
  const { added = [], gone = [], changed = [] } = page.elsewhere ?? {};
  const elsewhere = added.length + gone.length + changed.length;
  return [
    page.unreadable.length > 0 ? `cannot be read now: ${page.unreadable.map(file => file.split("/").at(-1)).join(", ")}` : "",
    force > 0 ? `${force} decision${force === 1 ? "" : "s"}` : "",
    elsewhere > 0 ? `${elsewhere} changed in the file` : "",
    page.state ? `state written ${since(page.stateAt)}` : "",
    page.files.length > 0 ? `${page.files.length} file${page.files.length === 1 ? "" : "s"}` : "",
    page.above.length > 0 ? `what holds from ${page.above.map(a => a.title).join(" and ")}` : "",
  ].filter(Boolean).join(" · ");
};

/**
 * What the topic remembers for its sessions: they read it at their start and keep it. The person needs none of it to go
 * on with the work, so it is one line, until they want to look something up or are led to a decision.
 */
export const Knowledge: React.FC<KnowledgeProps> = (props) => {
  const { page, topic, goTo } = props;
  const acts = React.useContext(FileActsContext);
  const open = (path: string, how?: FileHow) => acts.ask(path, undefined, how);
  const onFile = (path: string, how?: FileHow) => acts.ask(path, { topic: topic.path }, how);
  const force = page.decisions.filter(isInForce);
  const dropped = page.decisions.filter(e => e.kind === "dropped");
  const other = page.decisions.filter(e => e.kind === "other");
  const hasDecisions = page.decisions.length + page.waiting.length > 0 || page.elsewhere !== null;
  if (!hasDecisions && !page.state && page.files.length + page.offers.length + page.above.length + page.unreadable.length === 0) return null;
  return (
    <FoldedSection title="What sessions here know" note={inShort(page)} openFor={page.decisions.some(e => e.id === goTo?.id) ? goTo : null}>
      <div className="known">
        {page.unreadable.map(file => (
          <p key={file} className="offer">
            Cannot be read now:
            {" "}
            <code>{file}</code>
          </p>
        ))}
        {hasDecisions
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
                <Entries entries={force} shown={DECISIONS_SHOWN} goTo={goTo} origins={page.origins} newFrom={props.newFrom} onSession={props.onSession} onFile={onFile} />
                {dropped.length > 0
                  ? (
                      <Folded title={`${dropped.length} turned down`} openFor={dropped.some(e => e.id === goTo?.id) ? goTo : null}>
                        <Entries entries={dropped} shown={dropped.length} goTo={goTo} origins={page.origins} onSession={props.onSession} onFile={onFile} />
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
                {page.waiting.length > 0 ? <Unsorted waiting={page.waiting} onSession={props.onSession} /> : null}
              </Section>
            )
          : null}
        {page.state
          ? (
              <FoldedSection title="State" note={`written ${since(page.stateAt)}`} action={<Link onClick={() => open(page.stateFile)}>Open</Link>}>
                <div className="state">
                  <Prose text={page.state.replace(/^# .*\n+/, "")} onFile={onFile} />
                </div>
              </FoldedSection>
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
    </FoldedSection>
  );
};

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
  // Before it is drawn: the frame that scrolls has to find the whole list there.
  React.useLayoutEffect(() => {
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

/** Reports and notes that stand in the topic's folder. */
const Files: React.FC<{ readonly files: readonly TopicFile[]; onOpen(path: string, how?: FileHow): void }> = props => (
  <Section title="Files">
    <Rows shown={FILES_SHOWN}>
      {props.files.map(f => (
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
    </Rows>
  </Section>
);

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

/** Messages no session has looked through for decisions: they come back to one with its next message. */
const Unsorted: React.FC<{ readonly waiting: readonly Waiting[]; onSession(id: string, message?: string): void }> = (props) => {
  const { waiting } = props;
  return (
    <Folded
      title={`mag has yet to look for decisions in ${waiting.length} message${waiting.length === 1 ? "" : "s"}`}
      hint="You need not do anything: the next session that starts here goes through them"
    >
      {waiting.map(m => (
        <div key={`${m.session}|${m.id}`} className="todo">
          <button className="x" title={inWords(m.text)} onClick={() => props.onSession(m.session, m.item)}>
            {firstLine(inWords(m.text), 120)}
          </button>
          <Link title="There is nothing more to record from it" onClick={() => void api().invoke("message:settle", m.session, m.id).then(readAgain)}>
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
  const force = above.decisions.filter(isInForce);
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
