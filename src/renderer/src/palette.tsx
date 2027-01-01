import React from "react";
import { createPortal } from "react-dom";
import { marked, stems } from "../../shared/find.ts";
import { findTargets, type Target } from "../../shared/search.ts";
import { dayLabel } from "../../shared/time.ts";
import { titlesTo } from "../../shared/tree.ts";
import { api } from "../../preload/api.ts";
import type { Found, Schedule, Session, Topic, TopicFile } from "../../shared/types.ts";
import { ClockIcon, ConnectorsIcon, FileIcon, TopicIcon, SessionDot } from "./icons.tsx";
import { useLayer } from "./layers.ts";

// Finds a thing by its name, and under the names what is written or was said with these words.

const SHOWN = 60;
/** Names, once something is typed: what the words are found in stands under them. */
const NAMES_SHOWN = 8;
const TYPING_MS = 120;
/** One letter is in everything. */
const QUERY_MIN = 2;

export type Picked = Target | Found;

type PaletteProps = {
  readonly tree: Topic;
  readonly sessions: readonly Session[];
  readonly schedules: readonly Schedule[];
  /** Only topics: where to move something. */
  readonly topicsOnly?: boolean;
  /** Of those, the ones it can go to; left out: all of them. */
  mayPick?(topic: string): boolean;
  readonly placeholder: string;
  onPick(target: Picked, query: string): void;
  onClose(): void;
};

const HEADS: Readonly<Record<Found["kind"], string>> = { decision: "Decisions", note: "Notes", said: "Said in sessions" };

const isFound = (target: Picked): target is Found => target.kind in HEADS;

const keyOf = (target: Picked): string => {
  if (target.kind === "decision") return `decision:${target.topic}:${target.entry}`;
  if (target.kind === "note") return `note:${target.path}`;
  if (target.kind === "said") return `said:${target.session}:${target.item}`;
  if (target.kind === "session") return target.session.id;
  if (target.kind === "topic") return `topic:${target.topic.path}`;
  if (target.kind === "file") return target.file.path;
  return target.kind === "schedule" ? `schedule:${target.schedule.id}` : target.kind;
};

/** What some words were found in: those typed now, or those that stood there a moment ago. */
type Looked = { readonly words: string; readonly found: readonly Found[] };

const NOTHING: Looked = { words: "", found: [] };

/** What the words are in, a moment after the typing stops; what was found before stands until then. */
const useFound = (query: string, off: boolean): readonly Looked[] => {
  const [written, setWritten] = React.useState(NOTHING);
  const [said, setSaid] = React.useState(NOTHING);
  React.useEffect(() => {
    // The talks are read while the person begins to type.
    if (!off) void api().invoke("find:said", "").catch(() => undefined);
  }, [off]);
  React.useEffect(() => {
    if (off || query.trim().length < QUERY_MIN) {
      setWritten(NOTHING);
      setSaid(NOTHING);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      void api().invoke("find:written", query).then(found => live && setWritten({ words: query, found }));
      void api().invoke("find:said", query).then(found => live && setSaid({ words: query, found }));
    }, TYPING_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, off]);
  return [written, said];
};

type FoundRowProps = { readonly found: Found; readonly query: string; readonly tree: Topic; readonly sessions: readonly Session[] };

const FoundRow: React.FC<FoundRowProps> = ({ found, query, tree, sessions }) => {
  const session = found.kind === "said" ? sessions.find(s => s.id === found.session) : undefined;
  const topic = found.kind === "said" ? session?.topic ?? "" : found.topic;
  const place = titlesTo(tree, topic).map(t => t.title).join(" › ") || tree.title;
  const more = found.kind === "said" ? session?.name : found.kind === "note" ? found.name : "";
  const day = found.kind !== "note" && found.at ? dayLabel(found.at) : "";
  return (
    <span className="x">
      <span>
        {found.kind === "said" && found.mine ? <i>You: </i> : null}
        {marked(found.text, stems(query)).map((piece, i) => (piece.hit ? <mark key={i}>{piece.text}</mark> : piece.text))}
      </span>
      <small>{[[place, more].filter(Boolean).join(" › "), day].filter(Boolean).join(" · ")}</small>
    </span>
  );
};

export const Palette: React.FC<PaletteProps> = (props) => {
  const [query, setQuery] = React.useState("");
  const [at, setAt] = React.useState(0);
  /** Enter was pressed on these words: the first thing they are in is picked as soon as it is found. */
  const [isEntered, setEntered] = React.useState(false);
  const [files, setFiles] = React.useState<readonly TopicFile[]>([]);
  const list = React.useRef<HTMLDivElement>(null);
  const field = React.useRef<HTMLInputElement>(null);
  useLayer(true, props.onClose, true);
  // Not autoFocus: that is before the layer has seen where the focus was.
  React.useLayoutEffect(() => field.current?.focus(), []);
  const isWide = props.topicsOnly === true || query.trim().length < QUERY_MIN;
  const names = findTargets(props.tree, props.sessions, props.schedules, query, props.topicsOnly ? "topic" : undefined, files)
    .filter(t => t.kind !== "topic" || !props.topicsOnly || (props.mayPick?.(t.topic.path) ?? true))
    .slice(0, isWide ? SHOWN : NAMES_SHOWN);
  const looked = useFound(query, props.topicsOnly === true);
  const found: readonly Picked[] = [...names, ...looked.flatMap(l => l.found)];
  const wordsOf = (target: Picked): string => looked.find(l => isFound(target) && l.found.includes(target))?.words ?? query;

  React.useEffect(() => {
    if (!props.topicsOnly) void api().invoke("file:list").then(setFiles).catch(() => undefined);
  }, [props.topicsOnly]);

  React.useEffect(() => {
    list.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  }, [at, query]);

  const pick = (target: Picked | undefined) => {
    if (!target) return;
    props.onClose();
    props.onPick(target, wordsOf(target));
  };

  React.useEffect(() => {
    const first = found[at];
    if (isEntered && first && wordsOf(first) === query) pick(first);
  });

  return createPortal(
    <>
      <div className="veil" onPointerDown={props.onClose} />
      <div className="palette" role="dialog" aria-label={props.placeholder}>
        <input
          ref={field}
          value={query}
          placeholder={props.placeholder}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
            setEntered(false);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
            if (step !== 0) {
              e.preventDefault();
              setAt((at + step + found.length) % Math.max(1, found.length));
            }
            if (e.key === "Enter" && at > 0) pick(found[at]);
            else if (e.key === "Enter") setEntered(true);
          }}
        />
        {found.length === 0
          ? (
              <p>{props.topicsOnly ? "No topic is called that." : "Nothing has that."}</p>
            )
          : (
              <div className="list" ref={list}>
                {found.map((target, i) => isFound(target)
                  ? (
                      <React.Fragment key={keyOf(target)}>
                        {found[i - 1]?.kind === target.kind ? null : <h6>{HEADS[target.kind]}</h6>}
                        <button className={`mi hit ${i === at ? "on" : ""}`} onPointerMove={() => setAt(i)} onClick={() => pick(target)}>
                          <FoundRow found={target} query={query} tree={props.tree} sessions={props.sessions} />
                        </button>
                      </React.Fragment>
                    )
                  : (
                      <button
                        key={keyOf(target)}
                        className={`mi ${i === at ? "on" : ""}`}
                        onPointerMove={() => setAt(i)}
                        onClick={() => pick(target)}
                      >
                        {target.kind === "session"
                          ? (
                              <SessionDot session={target.session} />
                            )
                          : (
                              <span className="tw">{target.kind === "topic" ? <TopicIcon /> : target.kind === "schedule" ? <ClockIcon /> : target.kind === "file" ? <FileIcon /> : <ConnectorsIcon />}</span>
                            )}
                        <span className="n">{target.name}</span>
                        <span className="k">{target.place}</span>
                      </button>
                    ))}
              </div>
            )}
      </div>
    </>,
    document.body,
  );
};
