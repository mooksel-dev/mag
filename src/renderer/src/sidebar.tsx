import React from "react";
import { useHeld, useStored } from "./sidebar-state.ts";
import { runTitle } from "../../shared/schedule.ts";
import { standingLines } from "../../shared/results.ts";
import { markOf, type Mark } from "../../shared/status.ts";
import { ago, clock, shortClock } from "../../shared/time.ts";
import {
  buildTree,
  canDrop,
  countMarks,
  findTopic,
  flatten,
  foldTopic,
  isHeldStill,
  isOpen,
  movedKeys,
  olderRunWith,
  parentOf,
  pathsTo,
  signalOf,
  spotOn,
  tabRow,
  titlesTo,
  type Dragged,
  type Filter,
  type SessionRow,
  type Spot,
  type TopicNode,
} from "../../shared/tree.ts";
import type { Schedule, Session, Topic, Workspace } from "../../shared/types.ts";
import { ChevronIcon, ClockIcon, ConnectorsIcon, DotsIcon, Dot, FoldAllIcon, MARK_TITLES, OpenTopicIcon, PlusIcon, SearchIcon, SessionDot, TopicIcon, UnfoldAllIcon } from "./icons.tsx";
import { topicOf, type Place } from "./place.ts";
import { ClaudePick } from "./claude-pick.tsx";
import { ThemePick } from "./theme-pick.tsx";
import { UpdateLine } from "./update-line.tsx";

export type RowKind = "topic" | "session" | "schedule";

type SidebarProps = {
  readonly workspace: Workspace;
  readonly sessions: readonly Session[];
  readonly schedules: readonly Schedule[];
  readonly place: Place;
  /** The session the person is looking at right now: never unread. */
  readonly viewed: string | null;
  /** The session whose name is being edited in its row. */
  readonly naming: string | null;
  /** The row a menu is open for, as "session:<id>" or "topic:<path>". */
  readonly menuKey: string | null;
  /** The topic that was moved last, and the path it has since: what is folded goes with it. */
  readonly moved: { readonly from: string; readonly to: string } | null;
  onPlace(place: Place): void;
  /** To where a session of the topic is started. */
  onStartIn(topic: string): void;
  onNamed(id: string, name: string): void;
  onMenu(kind: RowKind, id: string, x: number, y: number): void;
  /** A row was dragged to where it can go: in a topic, or between two. */
  onDrop(dragged: Dragged, spot: Spot): void;
  onPalette(): void;
  onNextNeeds(): void;
};

const STICKY_DEPTH = 3;

const AND_MORE = "and every one that works, needs you, has stopped or was not read";

/**
 * Day and Last 15 are two tries at the same thing, to be compared: one of them goes, here, in `Filter` and in the guide.
 * With Last 15 goes a chain no compiler points at: `lastWritten` and `LAST_SHOWN` in tree.ts, `Session.wrote` in
 * types.ts, its line in `withMemory` in main/index.ts, and `lastWrote` in main/memory.ts with its test.
 */
const FILTERS: readonly { readonly filter: Filter; readonly label: string; readonly title: string }[] = [
  { filter: "day", label: "Day", title: `Sessions that were active in the last 24 hours, ${AND_MORE}` },
  { filter: "last", label: "Last 15", title: `The 15 sessions you wrote in last, ${AND_MORE}` },
  { filter: "all", label: "All", title: "Every session, also the closed ones" },
];

type Folded = Readonly<Record<string, boolean>>;

/** Which topics there are, in whatever order: another title moves no row, and another order is the person's own. */
const pathsIn = (tree: Topic): string =>
  flatten(tree)
    .map(t => t.path)
    .sort()
    .join("\n");

/** The place in the tree under the pointer for what is dragged; null where there is none. */
const spotUnder = (tree: HTMLElement, target: Element, y: number, dragged: Dragged): Spot | null => {
  const node = target.closest<HTMLElement>(".node");
  if (!node) {
    // Above the first topic, or in the empty space under the last.
    const nodes = [...tree.querySelectorAll<HTMLElement>(":scope > .tree-root > .node")];
    const [first, last] = [nodes[0], nodes.at(-1)];
    if (dragged.kind === "session" || !first || !last) return null;
    return y < first.getBoundingClientRect().top ? { at: "before", by: first.dataset.head ?? "" } : { at: "after", by: last.dataset.head ?? "" };
  }
  const row = node.querySelector<HTMLElement>(":scope > .row.topic");
  if (!row) return null;
  const box = row.getBoundingClientRect();
  const part = (y - box.top) / box.height;
  const at = dragged.kind === "topic" ? spotOn(part, node.dataset.open !== undefined) : part >= 0 && part <= 1 ? "in" : null;
  if (at === null) return null;
  if (at !== "in") return { at, by: node.dataset.head ?? "" };
  // A parent written on the row is a topic of its own.
  return { at, by: target.closest<HTMLElement>("[data-lead]")?.dataset.lead ?? row.dataset.topic ?? "" };
};

export const Sidebar: React.FC<SidebarProps> = (props) => {
  const [kept, setFilter] = useStored<string>("mag.filter", "day");
  // A mag of before kept "active".
  const filter = FILTERS.find(f => f.filter === kept)?.filter ?? "day";
  const [folded, setFolded] = useStored<Folded>(`mag.folded:${props.workspace.root}`, {});
  const [foldedSessions, setFoldedSessions] = useStored<Folded>(`mag.folded-sessions:${props.workspace.root}`, {});
  const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(new Set());
  const [over, setOver] = React.useState(false);
  const list = React.useRef<HTMLDivElement>(null);

  const here = topicOf(props.place, props.sessions);
  const selected = props.place.kind === "topic" ? props.place.path : null;
  const sessionId = props.place.kind === "session" ? props.place.id : null;
  const tree0 = props.workspace.tree;
  /** The sessions listed since the person came to the list: none of them goes while they are at it. */
  const held = React.useRef<readonly string[]>([]);
  const isAtIt = isHeldStill(held.current, { over, menuKey: props.menuKey, naming: props.naming });
  // A topic that is gone or moved leaves at once: the person did that, and its sessions are somewhere else already.
  const root = useHeld(tree0, isAtIt, held => findTopic(held, here) === null || pathsIn(held) === pathsIn(tree0) || flatten(held).some(t => findTopic(tree0, t.path) === null));
  /** The row that is being dragged, and where it goes when it is let go now. */
  const dragged = React.useRef<Dragged | null>(null);
  const [spot, setSpot] = React.useState<Spot | null>(null);

  const needs = props.sessions.filter(s => markOf(s) === "needs").length;
  const needsShown = useHeld(needs > 0, isAtIt, () => false);

  const tree = buildTree({
    root,
    sessions: props.sessions,
    schedules: props.schedules,
    filter,
    now: Date.now(),
    folded,
    foldedSessions,
    expanded,
    selectedTopic: selected,
    keep: props.place.kind === "child" ? props.place.parent : sessionId,
    held: isAtIt ? held.current : [],
  });
  held.current = tree.listed;

  const pickFilter = (next: Filter) => {
    // Another list, or the same one as it begins: what this one held, and what was opened in it, is not a part of it.
    held.current = [];
    setExpanded(new Set());
    setFilter(next);
  };

  const placeKey = JSON.stringify(props.place);
  // The topics down to where the person goes are always open, and it is in sight, also when the open session moves to
  // another topic. A folded session stays so: the row on screen is there all the same.
  React.useEffect(() => {
    const way = titlesTo(root, here).slice(0, props.place.kind === "topic" ? -1 : undefined);
    const closed = way.filter(t => !isOpen(t, { sessions: props.sessions, folded }));
    if (closed.length > 0) setFolded({ ...folded, ...Object.fromEntries(closed.map(t => [t.path, false])) });
    const frame = requestAnimationFrame(() => list.current?.querySelector(".row.sel")?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [placeKey, here, filter]);

  // A moved topic is folded or open as it was, and the topic it went to shows it.
  React.useEffect(() => {
    if (!props.moved) return;
    const { from, to } = props.moved;
    const kept = movedKeys(folded, from, to);
    setFolded(parentOf(to) === "" ? kept : { ...kept, [parentOf(to)]: false });
  }, [props.moved]);

  const fold = (node: TopicNode) => {
    const next = foldTopic(node, { folded, expanded, held: held.current });
    held.current = next.held;
    setExpanded(next.expanded);
    setFolded(next.folded);
  };

  const drag: DragProps = {
    spot,
    dragOf(what, name) {
      return {
        draggable: true,
        onDragStart(e) {
          e.stopPropagation();
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", name);
          dragged.current = what;
        },
        onDragEnd() {
          dragged.current = null;
          setSpot(null);
        },
      };
    },
  };
  /** What makes a part of the sidebar take rows, by the place that is under the pointer there. */
  const dropBy = (find: (e: React.DragEvent<HTMLElement>, what: Dragged) => Spot | null): DropHandlers => {
    const spotOf = (e: React.DragEvent<HTMLElement>): Spot | null => {
      const found = dragged.current && find(e, dragged.current);
      return found && dragged.current && canDrop(dragged.current, found) ? found : null;
    };
    return {
      onDragOver(e) {
        const found = spotOf(e);
        if (found?.at !== spot?.at || found?.by !== spot?.by) setSpot(found);
        if (!found) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
      },
      onDragLeave(e) {
        // Onto a part of the same element is no leaving.
        if (!e.currentTarget.contains(e.relatedTarget as HTMLElement | null)) setSpot(null);
      },
      onDrop(e) {
        const what = dragged.current;
        const found = spotOf(e);
        dragged.current = null;
        setSpot(null);
        if (!what || !found) return;
        e.preventDefault();
        props.onDrop(what, found);
      },
    };
  };
  const anyOpen = tree.nodes.some(n => n.open);
  const foldAll = () => {
    if (anyOpen) setExpanded(new Set());
    setFolded(anyOpen ? Object.fromEntries(flatten(root).slice(1).map(t => [t.path, true])) : {});
  };

  const row: RowProps = {
    ...props,
    root,
    selected,
    sessionId,
    tabRow: tabRow(tree, sessionId === null ? `topic:${selected ?? ""}` : `session:${sessionId}`),
    here,
    filter,
    ...drag,
    onFold: fold,
    onFoldSession(id, closed) {
      const { [id]: _was, ...others } = foldedSessions;
      setFoldedSessions(closed ? { ...others, [id]: true } : others);
    },
    onMore(key) {
      return setExpanded(new Set([...expanded, key]));
    },
  };

  return (
    <aside className="side">
      <div className="side-head">
        <button
          className={`ws ${selected === "" ? "on" : ""} ${takes(spot, "") ? "drop" : ""}`}
          title={props.workspace.root}
          {...dropBy(() => ({ at: "in", by: "" }))}
          onClick={() => props.onPlace({ kind: "topic", path: "" })}
          onContextMenu={(e) => {
            e.preventDefault();
            props.onMenu("topic", "", e.clientX, e.clientY);
          }}
        >
          {props.workspace.tree.title}
        </button>
      </div>
      <button className="search" onClick={props.onPalette}>
        <SearchIcon />
        <span>Find anything</span>
        <span className="kbd">⌘K</span>
      </button>
      {needsShown
        ? (
            <button className="needline" style={needs === 0 ? { visibility: "hidden" } : undefined} onClick={props.onNextNeeds}>
              <Dot mark="needs" />
              <span>
                {needs}
                {" "}
                need
                {needs === 1 ? "s" : ""}
                {" "}
                you
              </span>
              <span className="sp" />
              <span className="kbd">⌘J</span>
            </button>
          )
        : null}
      <div className="side-bar">
        <div className="seg">
          {FILTERS.map(f => (
            <button key={f.filter} className={filter === f.filter ? "on" : ""} aria-pressed={filter === f.filter} title={f.title} onClick={() => pickFilter(f.filter)}>
              {f.label}
            </button>
          ))}
        </div>
        <span className="sp" />
        <button className="iconbtn" title={anyOpen ? "Fold all" : "Unfold all"} aria-label={anyOpen ? "Fold all" : "Unfold all"} onClick={foldAll}>
          {anyOpen ? <FoldAllIcon /> : <UnfoldAllIcon />}
        </button>
        <button className="iconbtn" title="New topic" aria-label="New topic" onClick={() => props.onPlace({ kind: "new-topic", parent: "" })}>
          <PlusIcon />
        </button>
      </div>
      <div className="treewrap">
        <div
          className="tree"
          ref={list}
          role="tree"
          onPointerEnter={() => setOver(true)}
          onPointerLeave={() => setOver(false)}
          onKeyDown={moveFocus}
          {...dropBy((e, what) => spotUnder(e.currentTarget, e.target as Element, e.clientY, what))}
        >
          <SessionRows {...row} rows={tree.rows} rest={tree.rest} depth={-1} topic="" />
          <div className="tree-root">
            {tree.nodes.map(node => (
              <Node key={node.topic.path} {...row} node={node} />
            ))}
          </div>
        </div>
        <Edges list={list} />
      </div>
      <UpdateLine />
      <div className="side-foot">
        <button
          className={`chip ${props.place.kind === "connectors" ? "on" : ""}`}
          title="Services and plugins your sessions can use"
          onClick={() => props.onPlace({ kind: "connectors" })}
        >
          <ConnectorsIcon />
          Connectors
        </button>
        <ClaudePick />
        <span className="sp" />
        <ThemePick />
      </div>
    </aside>
  );
};

type DragHandlers = Pick<React.HTMLAttributes<HTMLElement>, "draggable" | "onDragStart" | "onDragEnd">;
type DropHandlers = Pick<React.HTMLAttributes<HTMLElement>, "onDragOver" | "onDragLeave" | "onDrop">;

/**
 * Dragging a row: a session goes in the topic it is let go on; a topic goes in it too, or between two topics, which is
 * how the person puts them in an order.
 */
type DragProps = {
  /** Where what is dragged goes when it is let go now. */
  readonly spot: Spot | null;
  /** What makes a row draggable; `name` is what another app gets when it is let go there. */
  dragOf(what: Dragged, name: string): DragHandlers;
};

/** Whether what is dragged would go in this topic. */
const takes = (spot: Spot | null, topic: string): boolean => spot?.at === "in" && spot.by === topic;

type RowProps = SidebarProps & DragProps & {
  readonly root: Topic;
  readonly selected: string | null;
  readonly sessionId: string | null;
  /** The one row that Tab goes to, as `menuKey` names it. */
  readonly tabRow: string | undefined;
  readonly here: string;
  readonly filter: Filter;
  onFold(node: TopicNode): void;
  onFoldSession(id: string, closed: boolean): void;
  /** Lists every session of a topic, until a filter is picked. */
  onMore(key: string): void;
};

const wayTo = (root: Topic, path: string): string =>
  titlesTo(root, path)
    .map(t => t.title)
    .join(" › ");

type ActionsProps = {
  readonly add: string;
  onAdd(): void;
  onMenu(x: number, y: number): void;
};

/** The buttons a row shows under the pointer. */
const RowActions: React.FC<ActionsProps> = props => (
  <>
    <button
      className="rowbtn"
      tabIndex={-1}
      title={props.add}
      aria-label={props.add}
      onClick={(e) => {
        e.stopPropagation();
        props.onAdd();
      }}
    >
      <PlusIcon size={14} />
    </button>
    <button
      className="rowbtn"
      tabIndex={-1}
      title="Actions"
      aria-label="Actions"
      onClick={(e) => {
        e.stopPropagation();
        const box = e.currentTarget.getBoundingClientRect();
        props.onMenu(box.left, box.bottom + 4);
      }}
    >
      <DotsIcon size={14} />
    </button>
  </>
);

type SessionRowsProps = RowProps & {
  readonly rows: readonly SessionRow[];
  readonly rest: number;
  readonly depth: number;
  readonly topic: string;
};

const SessionRows: React.FC<SessionRowsProps> = (props) => {
  const parent = props.place.kind === "child" ? props.place.parent : null;
  const at = props.rows.findIndex(r => r.session.id === parent);
  const depth = props.rows[at]?.depth ?? 0;
  // A child not started yet stands where it will be: after its parent's other children.
  const next = at < 0 ? -1 : props.rows.findIndex((r, i) => i > at && r.depth <= depth);
  const draftAfter = at < 0 ? -1 : next < 0 ? props.rows.length - 1 : next - 1;
  return (
    <>
      {props.rows.map((r, i) => (
        <React.Fragment key={r.session.id}>
          <SessionLine {...props} row={r} />
          {i === draftAfter
            ? (
                <div className="row session new sel" style={{ "--d": props.depth, "--c": depth + 1 } as React.CSSProperties}>
                  <Dot mark="quiet" />
                  <span className="name">New child session</span>
                </div>
              )
            : null}
        </React.Fragment>
      ))}
      {props.rest > 0
        ? (
            <button
              className="row more"
              style={{ "--d": props.depth } as React.CSSProperties}
              title={props.filter === "all" ? "Closed sessions" : "Open sessions this list leaves out"}
              onClick={() => props.onMore(props.topic)}
            >
              {props.rest}
              {" "}
              more…
            </button>
          )
        : null}
    </>
  );
};

type SessionLineProps = RowProps & {
  readonly row: SessionRow;
  readonly depth: number;
};

/** What a session's row says under the pointer: where it is, and how it stands. */
const aboutSession = (root: Topic, session: Session): string =>
  [wayTo(root, session.topic), session.name, ...standingLines(session, topic => findTopic(root, topic)?.title ?? topic)].filter(Boolean).join("\n");

/** What of the sessions a fold hides the person must not miss: the most important of it, with how many have it. It leads to the first. */
const SignalButton: React.FC<{ readonly hidden: readonly Session[]; onGo(session: string): void }> = (props) => {
  const signal = signalOf(props.hidden);
  if (!signal) return null;
  const title = `${MARK_TITLES[signal.mark]}: ${signal.count} folded here. Go to “${signal.session.name}”`;
  return (
    <button
      className={`signal ${signal.mark}`}
      title={title}
      aria-label={title}
      onClick={(e) => {
        e.stopPropagation();
        props.onGo(signal.session.id);
      }}
    >
      <Dot mark={signal.mark} title={title} />
      <b>{signal.count}</b>
    </button>
  );
};

const SessionLine: React.FC<SessionLineProps> = (props) => {
  const { session, run, group, isWay } = props.row;
  const mark = markOf(session, props.viewed === session.id);
  const selected = session.id === props.sessionId;
  const menu = (x: number, y: number) => props.onMenu("session", session.id, x, y);
  const classes = [
    "row session",
    mark,
    session.hidden ? "old" : "",
    isWay ? "way" : "",
    selected ? "sel" : "",
    props.menuKey === `session:${session.id}` ? "menu-on" : "",
  ];
  return (
    <div
      className={classes.filter(Boolean).join(" ")}
      style={{ "--d": props.depth, "--c": props.row.depth } as React.CSSProperties}
      role="treeitem"
      aria-selected={selected}
      aria-expanded={group?.open}
      tabIndex={props.tabRow === `session:${session.id}` ? 0 : -1}
      data-session={session.id}
      title={[aboutSession(props.root, session), isWay ? "Listed only for the sessions under it" : ""].filter(Boolean).join("\n")}
      {...(props.naming === session.id ? {} : props.dragOf({ kind: "session", id: session.id, topic: session.topic }, session.name))}
      onClick={() => props.onPlace({ kind: "session", id: session.id })}
      onContextMenu={(e) => {
        e.preventDefault();
        menu(e.clientX, e.clientY);
      }}
    >
      {group
        ? (
            <span
              className={`tw can ${group.open ? "open" : ""}`}
              title={`${group.open ? "Fold" : "Unfold"} the sessions under it`}
              onClick={(e) => {
                e.stopPropagation();
                props.onFoldSession(session.id, group.open);
              }}
            >
              <ChevronIcon />
            </span>
          )
        : null}
      {/* Most sessions are done: with a mark on each of them the others would not stand out. */}
      {mark === "done" ? <Dot mark="quiet" title={MARK_TITLES.done} /> : <SessionDot session={session} viewed={props.viewed === session.id} />}
      {props.naming === session.id
        ? (
            <NameField name={session.name} onDone={name => props.onNamed(session.id, name)} />
          )
        : (
            <>
              <span className="name">{run ? runTitle(run.schedule, session) : session.name}</span>
              {session.hidden
                ? (
                    <span className="closed">
                      closed
                      <span className="meta">{` · ${ago(session.lastActiveAt)}`}</span>
                    </span>
                  )
                : null}
              {run
                ? (
                    <button
                      className="of-schedule"
                      tabIndex={-1}
                      title={[`A run of the schedule, started ${clock(session.createdAt)}${session.hand ? " by hand" : ""}. Go to the schedule`, run.more > 0 ? `${run.more} older not read yet` : ""].filter(Boolean).join("\n")}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onPlace({ kind: "schedule", id: run.schedule.id });
                      }}
                    >
                      {run.more > 0
                        ? (
                            <b>
                              +
                              {run.more}
                            </b>
                          )
                        : null}
                      <ClockIcon size={12} />
                      {session.hidden ? null : <span className="meta">{shortClock(session.createdAt)}</span>}
                    </button>
                  )
                : null}
              {group && group.hidden.length > 0
                ? (
                    <>
                      <SignalButton hidden={group.hidden} onGo={id => props.onPlace({ kind: "session", id })} />
                      <span className="meta">{`+${group.hidden.length}`}</span>
                    </>
                  )
                : null}
              {!run && !session.hidden && props.filter === "all" ? <span className="meta">{ago(session.lastActiveAt)}</span> : null}
              <RowActions
                add="New child session"
                onAdd={() => props.onPlace({ kind: "child", parent: session.id, fork: false })}
                onMenu={menu}
              />
            </>
          )}
    </div>
  );
};

/** Enter or a click elsewhere takes the name; Esc leaves the old one. */
const NameField: React.FC<{ readonly name: string; onDone(name: string): void }> = (props) => {
  const [name, setName] = React.useState(props.name);
  const cancelled = React.useRef(false);
  return (
    <input
      autoFocus
      value={name}
      aria-label="Session name"
      onFocus={e => e.currentTarget.select()}
      onClick={e => e.stopPropagation()}
      onChange={e => setName(e.target.value)}
      onBlur={() => props.onDone(cancelled.current ? props.name : name)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") cancelled.current = true;
        if (e.key !== "Enter" && e.key !== "Escape") return;
        // The key is spent here: what gets the focus next must not see it.
        e.preventDefault();
        e.currentTarget.blur();
      }}
    />
  );
};

/** A mark on a folded topic that leads to the session it is of. */
const LeadingDot: React.FC<{ readonly mark: Mark; readonly title: string; onGo(): void }> = props => (
  <button
    aria-label={props.title}
    onClick={(e) => {
      e.stopPropagation();
      props.onGo();
    }}
  >
    <Dot mark={props.mark} title={props.title} />
  </button>
);

const Node: React.FC<RowProps & { readonly node: TopicNode }> = (props) => {
  const node = props.node;
  const path = node.topic.path;
  const selected = props.selected === path;
  /** The first topic on the row: it is what stands among the neighbours. */
  const head = node.lead[0]?.path ?? path;
  const beside = props.spot?.by === head && props.spot.at !== "in" ? props.spot.at : "";
  // The way to where the person is, when no row under it can say so.
  const inside = !selected && ((!node.open && pathsTo(props.here).includes(path)) || (props.place.kind === "schedule" && props.here === path));
  const marks = countMarks(node.inside);
  const needing = node.inside.find(s => markOf(s) === "needs");
  const goTo = (session: Session) => props.onPlace({ kind: "session", id: session.id });
  const menu = (x: number, y: number) => props.onMenu("topic", path, x, y);
  const classes = [
    "row topic",
    node.depth < STICKY_DEPTH ? "stick" : "",
    selected ? "sel" : "",
    inside ? "has-sel" : "",
    node.live.length === 0 ? "empty" : "",
    props.menuKey === `topic:${path}` ? "menu-on" : "",
    takes(props.spot, path) ? "drop" : "",
    beside === "before" ? "before" : "",
  ];
  return (
    <div
      className={`node ${beside === "after" ? "after" : ""}`}
      style={{ "--d": node.depth } as React.CSSProperties}
      data-head={head}
      data-open={node.open ? "" : undefined}
    >
      <div
        className={classes.filter(Boolean).join(" ")}
        role="treeitem"
        aria-selected={selected}
        aria-expanded={node.foldable ? node.open : undefined}
        tabIndex={props.tabRow === `topic:${path}` ? 0 : -1}
        data-topic={path}
        title={[wayTo(props.root, path), node.topic.summary].filter(Boolean).join("\n")}
        {...props.dragOf({ kind: "topic", path, head }, node.topic.title)}
        onClick={() => props.onPlace({ kind: "topic", path })}
        onContextMenu={(e) => {
          e.preventDefault();
          menu(e.clientX, e.clientY);
        }}
      >
        <span
          className={`tw ${node.foldable ? "can" : ""} ${node.open ? "open" : ""}`}
          title={node.foldable ? (node.open ? "Fold" : "Unfold") : undefined}
          onClick={(e) => {
            if (!node.foldable) return;
            e.stopPropagation();
            props.onFold(node);
          }}
        >
          {node.open ? <OpenTopicIcon /> : <TopicIcon />}
          {node.foldable ? <ChevronIcon /> : null}
        </span>
        <span className="name">
          {node.lead.length > 0
            ? (
                <>
                  <span className="pre">
                    {node.lead.map((t, i) => (
                      <React.Fragment key={t.path}>
                        {i > 0 ? " › " : ""}
                        <span
                          className={takes(props.spot, t.path) ? "drop" : undefined}
                          data-lead={t.path}
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onPlace({ kind: "topic", path: t.path });
                          }}
                        >
                          {t.title}
                        </span>
                      </React.Fragment>
                    ))}
                  </span>
                  <span className="gt">›</span>
                </>
              )
            : null}
          <span className="leaf">{node.topic.title}</span>
        </span>
        {!node.open && node.live.length > 0
          ? (
              <>
                <span className="marks">
                  {needing ? <LeadingDot mark="needs" title="Go to the one that needs you" onGo={() => goTo(needing)} /> : null}
                  {marks.needs > 1 ? <b>{marks.needs}</b> : null}
                  {(["failed", "unread"] as const).map((mark) => {
                    const run = olderRunWith(mark, node);
                    if (run) return <LeadingDot key={mark} mark={mark} title={`${MARK_TITLES[mark]}: an older run of a schedule. Go to it`} onGo={() => goTo(run)} />;
                    return marks[mark] > 0 ? <Dot key={mark} mark={mark} /> : null;
                  })}
                  {marks.working > 0 ? <Dot mark="working" /> : null}
                </span>
                <span className="meta">{`+${node.live.length}`}</span>
              </>
            )
          : null}
        <RowActions add={`New session in ${node.topic.title}`} onAdd={() => props.onStartIn(path)} onMenu={menu} />
      </div>
      {node.open
        ? (
            <div className="kids">
              <SessionRows {...props} rows={node.rows} rest={node.rest} depth={node.depth} topic={path} />
              {node.kids.map(kid => (
                <Node key={kid.topic.path} {...props} node={kid} />
              ))}
            </div>
          )
        : null}
    </div>
  );
};

/** Up and down walk the rows, left and right fold and open a topic or a session, Enter goes to the row; Tab goes on to the signal of a folded one. */
const moveFocus = (e: React.KeyboardEvent<HTMLDivElement>) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>("[role=\"treeitem\"]");
  if (!row || e.target !== row) return;
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    row.click();
    return;
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=\"treeitem\"]")];
    rows[rows.indexOf(row) + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
    return;
  }
  const open = row.getAttribute("aria-expanded");
  if ((e.key === "ArrowLeft" && open === "true") || (e.key === "ArrowRight" && open === "false")) {
    e.preventDefault();
    row.querySelector<HTMLElement>(".tw")?.click();
  }
};

type Beyond = { readonly up: number; readonly down: number };

/** What needs the person and is scrolled out of sight is named in a line under the tree, with the way it went. */
const Edges: React.FC<{ readonly list: React.RefObject<HTMLDivElement | null> }> = (props) => {
  const [beyond, setBeyond] = React.useState<Beyond>({ up: 0, down: 0 });

  const find = (): { readonly up: readonly Element[]; readonly down: readonly Element[] } => {
    const list = props.list.current;
    if (!list) return { up: [], down: [] };
    const box = list.getBoundingClientRect();
    // A folded session can need the person itself and hide one that does: that is one row.
    const rows = [...new Set([...list.querySelectorAll(".dot.needs")].map(d => d.closest(".row")))].filter((r): r is Element => r !== null);
    return {
      up: rows.filter(r => r.getBoundingClientRect().bottom < box.top + 20),
      down: rows.filter(r => r.getBoundingClientRect().top > box.bottom - 14),
    };
  };

  const measure = () => {
    const found = find();
    setBeyond(was =>
      was.up === found.up.length && was.down === found.down.length ? was : { up: found.up.length, down: found.down.length });
  };

  // After every render of the tree, on its scroll and on a resize.
  React.useLayoutEffect(measure);
  React.useEffect(() => {
    const list = props.list.current;
    if (!list) return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    list.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", measure);
    };
  }, []);

  const go = (row: Element | undefined) => row?.scrollIntoView({ block: "center", behavior: "smooth" });
  if (beyond.up + beyond.down === 0) return null;
  return (
    <div className="edges">
      {beyond.up > 0
        ? (
            <button onClick={() => go(find().up.at(-1))}>
              <Dot mark="needs" />
              {`${beyond.up} above ↑`}
            </button>
          )
        : null}
      {beyond.down > 0
        ? (
            <button onClick={() => go(find().down[0])}>
              <Dot mark="needs" />
              {`${beyond.down} below ↓`}
            </button>
          )
        : null}
    </div>
  );
};
