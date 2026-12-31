import React from "react";
import { api } from "../../preload/api.ts";
import { folderKind, folderLabel, folderLines, fromHome } from "../../shared/folder.ts";
import { findTopic } from "../../shared/tree.ts";
import type { Folder, Session, SessionFolder, Topic } from "../../shared/types.ts";
import { Popover } from "./popover.tsx";

// Where sessions run, as one quiet line that opens: the folder decides which CLAUDE.md, skills and memory Claude Code
// gives a session, so the line names it and the panel says what it gives.

type FolderLineProps = {
  readonly root: string;
  readonly tree: Topic;
  readonly topic: Topic;
  /** Where the topic's sessions run, as its page has it. */
  readonly cwd: string;
  /** Another folder, picked for the one session that is about to start. */
  readonly picked: string | null;
  onPick(folder: string | null): void;
};

const titleOf = (tree: Topic, path: string): string => (path === "" ? tree.title : (findTopic(tree, path)?.title ?? path));

const parentOf = (path: string): string => path.split("/").slice(0, -1).join("/");

type CardProps = FolderLineProps & { onSet(folder: string): void };

const FolderCard: React.FC<CardProps> = (props) => {
  const { root, tree, topic, picked } = props;
  const [read, setRead] = React.useState<{ readonly folder: Folder; readonly namedBy: string | null } | null>(null);
  React.useEffect(() => {
    let alive = true;
    const asked = picked
      ? api().invoke("folder:about", picked).then(folder => ({ folder, namedBy: null }))
      : api().invoke("topic:folder", topic.path).then(folder => ({ folder, namedBy: folder.namedBy }));
    void asked.then(found => alive && setRead(found)).catch(() => undefined);
    return () => void (alive = false);
  }, [picked, topic.path]);
  if (!read) return <p>Looking at the folder…</p>;
  const { folder, namedBy } = read;
  const own = !picked && namedBy === topic.path;
  const who = picked ? "for this session only" : own ? "set in this topic" : namedBy === null ? "no folder is set for this topic" : `set in the topic ${titleOf(tree, namedBy)}`;
  const set = async (to: string | null) => {
    await api().invoke("topic:set-folder", topic.path, to);
    // Where its sessions run from now on: the folder that was named, or the one of a topic above.
    const now = await api().invoke("topic:folder", topic.path);
    setRead({ folder: now, namedBy: now.namedBy });
    props.onSet(now.path);
  };
  const choose = async (then: (folder: string) => void) => {
    const chosen = await api().invoke("folder:choose");
    if (chosen) then(chosen);
  };
  return (
    <div className="folder-here">
      <h6>{fromHome(folder.path)}</h6>
      <p>
        {folderKind(folder)}
        {" · "}
        {who}
      </p>
      {folder.exists
        ? (
            <dl>
              {folderLines(folder).map(line => (
                <React.Fragment key={line.name}>
                  <dt>{line.name}</dt>
                  <dd>{line.text}</dd>
                </React.Fragment>
              ))}
            </dl>
          )
        : null}
      <div className="acts">
        {picked
          ? (
              <button className="link" type="button" onClick={() => props.onPick(null)}>
                Back to
                {" "}
                {folderLabel(root, props.cwd)}
              </button>
            )
          : null}
        {!picked && topic.path !== ""
          ? (
              <button className="link" type="button" onClick={() => void choose(to => void set(to))}>
                {namedBy === null ? "Choose a folder…" : "Change folder…"}
              </button>
            )
          : null}
        {own && topic.path !== ""
          ? (
              <button className="link" type="button" onClick={() => void set(null)}>
                Same as
                {" "}
                {titleOf(tree, parentOf(topic.path))}
              </button>
            )
          : null}
        <button className="link" type="button" onClick={() => void choose(props.onPick)}>
          {picked ? "Another folder…" : "For this session only…"}
        </button>
      </div>
    </div>
  );
};

/** "Runs in shop" under the box a session is started from: it opens what that folder gives, and where to change it. */
export const FolderLine: React.FC<FolderLineProps> = (props) => {
  // What was just set here, until the page that is read again and again says the same.
  const [set, setSet] = React.useState<{ readonly topic: string; readonly was: string; readonly path: string } | null>(null);
  const fresh = set && set.topic === props.topic.path && set.was === props.cwd ? set.path : null;
  const runs = props.picked ?? fresh ?? props.cwd;
  return (
    <Popover
      className="runs"
      title="What this folder gives a session, and where to change it"
      align="right"
      wide
      rise={22}
      face={(
        <>
          Runs in
          {" "}
          <b>{folderLabel(props.root, runs)}</b>
          {props.picked ? ", this session only" : null}
        </>
      )}
    >
      {() => <FolderCard {...props} cwd={fresh ?? props.cwd} onSet={path => setSet({ topic: props.topic.path, was: props.cwd, path })} />}
    </Popover>
  );
};

/** Where the session runs, when that is not where a session started in its topic now would; null while it is, or is not known yet. */
export const useElsewhere = (session: string, topic: string): SessionFolder | null => {
  const [read, setRead] = React.useState<{ readonly session: string; readonly folder: SessionFolder } | null>(null);
  React.useEffect(() => {
    let alive = true;
    void api().invoke("session:folder", session).then(folder => alive && setRead({ session, folder })).catch(() => undefined);
    return () => void (alive = false);
  }, [session, topic]);
  return read && read.session === session && read.folder.path !== read.folder.topics ? read.folder : null;
};

/** The line under a chat whose session runs somewhere else than its topic's sessions do now. */
export const ElsewhereLine: React.FC<{ readonly folder: SessionFolder }> = ({ folder }) => (
  <div className="gline">
    <span />
    <span title={fromHome(folder.path)}>
      Runs in
      {" "}
      {folderLabel(folder.root, folder.path)}
      ; a new session of its topic runs in
      {" "}
      {folderLabel(folder.root, folder.topics)}
    </span>
  </div>
);

type GoesByLineProps = {
  readonly session: Session;
  readonly tree: Topic;
  /** Has it go by the topic it stands in now. */
  onStartAgain(): void;
};

/** The line under the chat of a session that was moved and still reads and records by the topic it started in; none once it started again. */
export const GoesByLine: React.FC<GoesByLineProps> = ({ session, tree, onStartAgain }) => {
  const { goesBy } = session;
  if (!goesBy) return null;
  return (
    <div className="gline">
      <span title="What it reads and what it records when it names no topic">
        Goes by
        {" "}
        {goesBy.topic === null ? "a topic that was deleted" : titleOf(tree, goesBy.topic)}
        {goesBy.isIdle ? " until the next message" : " until it starts again · "}
        {goesBy.isIdle
          ? null
          : (
              <button className="link" type="button" onClick={onStartAgain}>
                Go by
                {" "}
                {titleOf(tree, session.topic)}
                {" "}
                now
              </button>
            )}
      </span>
    </div>
  );
};
