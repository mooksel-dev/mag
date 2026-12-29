import React from "react";
import { api } from "../../preload/api.ts";
import { findTopic, titlesTo } from "../../shared/tree.ts";
import type { Schedule, Session, StartOptions, Topic, Workspace } from "../../shared/types.ts";
import { Composer } from "./composer.tsx";
import { useCatalog } from "./conversation.tsx";
import { Crumbs } from "./crumbs.tsx";
import { focusComposer, setDraft } from "./drafts.ts";
import { DotsIcon, TopicIcon } from "./icons.tsx";
import { StartBar } from "./run-bar.tsx";
import { useStartPicks } from "./start-options.ts";
import { TopicSections, useTopicPage } from "./topic-page.tsx";
import type { Doc } from "./viewer.tsx";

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
  onNamed(title: string): void;
  onTopic(path: string): void;
  onSession(id: string, message?: string): void;
  onSchedule(id: string): void;
  onNewSchedule(): void;
  onMenu(x: number, y: number): void;
  onDoc(doc: Doc): void;
  /** The first message of a new session in the topic. */
  onStart(text: string, options: StartOptions): void;
};

export const TopicView: React.FC<TopicViewProps> = (props) => {
  const { topic, workspace } = props;
  const page = useTopicPage(topic.path, workspace);
  // Two workspaces may each have a topic at the same path.
  const draftKey = `topic:${workspace.root}\n${topic.path}`;
  return (
    <div className="chat on-topic">
      <header className="head">
        <Crumbs tree={workspace.tree} topic={topic.path} onTopic={props.onTopic} />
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
      <div className="scroll" key={topic.path}>
        <div className="tpage">
          <h1>
            <TopicIcon size={22} />
            {props.naming ? <TitleField name={topic.title} onDone={props.onNamed} /> : <span>{topic.title}</span>}
          </h1>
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
                  onDoc={props.onDoc}
                  onWrite={(text) => {
                    setDraft(draftKey, text);
                    focusComposer();
                  }}
                />
              )
            : null}
        </div>
      </div>
      <StartBox draftKey={draftKey} topic={topic} workspace={workspace} cwd={page?.cwd ?? ""} autoFocus={!props.naming} onStart={props.onStart} onDoc={props.onDoc} />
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
  onStart(text: string, options: StartOptions): void;
  onDoc(doc: Doc): void;
};

/** The box a session is started from, and what the session will know. */
const StartBox: React.FC<StartBoxProps> = (props) => {
  const { topic, workspace, cwd } = props;
  const catalog = useCatalog("topic", topic.path);
  const [picked, above, setPicked] = useStartPicks(workspace.root, topic.path);
  const titleOf = (path: string | undefined): string | undefined => (path === undefined ? undefined : `As in ${findTopic(workspace.tree, path)?.title ?? path}`);
  const base = { picks: above.picks, whose: { model: titleOf(above.from.model), effort: titleOf(above.from.effort), mode: titleOf(above.from.mode) } };
  const [size, setSize] = React.useState(0);
  React.useEffect(() => {
    let alive = true;
    void api().invoke("topic:gets", topic.path).then(text => alive && setSize(text.length));
    return () => void (alive = false);
  }, [topic.path, workspace]);
  const way = titlesTo(workspace.tree, topic.path).map(t => t.title);
  return (
    <Composer
      draftKey={props.draftKey}
      autoFocus={props.autoFocus}
      rows={2}
      placeholder={`Start a session in ${topic.title}…`}
      onSend={text => props.onStart(text, { ...above.picks, ...picked })}
      commands={catalog.commands}
      files={{ topic: topic.path }}
      foot={
        cwd
          ? (
              <div className="gline">
                <button title="Show the text it starts with" onClick={() => props.onDoc({ kind: "gets", topic: topic.path })}>
                  Gets
                  {" "}
                  {way.join(" + ") || topic.title}
                  , about
                  {" "}
                  {(size / CHARS_PER_TOKEN / 1000).toFixed(1)}
                  k tokens
                </button>
                <span title={cwd}>
                  Runs in
                  {" "}
                  {cwd.replace(/^\/(?:Users|home)\/[^/]+/, "~")}
                </span>
              </div>
            )
          : null
      }
    >
      <StartBar catalog={catalog} options={picked} base={base} onChange={setPicked} note="Kept for this topic's next sessions, and for the topics in it." />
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
  readonly tree: Topic;
  onTopic(path: string): void;
  /** The name, or "" when the person thought better of it. */
  onDone(name: string): void;
};

/** A topic that is not there yet: its folder is made, and named, when it gets its name. */
export const NewTopicPage: React.FC<NewTopicPageProps> = props => (
  <div className="chat on-topic">
    <header className="head">
      <Crumbs tree={props.tree} topic={props.parent.path} current="New topic" onTopic={props.onTopic} />
    </header>
    <div className="scroll">
      <div className="tpage">
        <h1>
          <TopicIcon size={22} />
          <TitleField name="" onDone={props.onDone} />
        </h1>
        <p className="brief">
          {props.parent.path === "" ? "A place for work with its own context." : `A place inside ${props.parent.title}: its sessions get what ${props.parent.title} knows, too.`}
          {" "}
          Press Enter to create it.
        </p>
      </div>
    </div>
  </div>
);
