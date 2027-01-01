import React from "react";
import { api } from "../../preload/api.ts";
import type { ChosenFolder, FoundClaude } from "../../shared/types.ts";
import { TopicIcon } from "./icons.tsx";
import { useLayer } from "./layers.ts";

// The first thing a person sees, before there is a workspace: that there is one workspace for all their work, what the
// folder they choose becomes, and whether mag has the Claude Code it works through. Then what they chose, before it is
// opened: whoever comes from an editor chooses one repository, as they would open a project there.

const SETUP = "https://code.claude.com/docs/en/setup";

const ClaudeLine: React.FC = () => {
  const [found, setFound] = React.useState<FoundClaude | null>(null);
  const look = () => {
    setFound(null);
    void api().invoke("claude:find").then(setFound);
  };
  React.useEffect(look, []);
  if (!found) return <p className="has">Looking for Claude Code…</p>;
  if (found.version && found.signedIn) return (
    <p className="has">
      Claude Code
      {" "}
      {found.version}
      {" "}
      is ready.
    </p>
  );
  return (
    <div className="lacks">
      {found.version
        ? (
            <p>
              <b>Claude Code is not signed in.</b>
              {" "}
              Run
              {" "}
              <code>claude</code>
              {" "}
              in a terminal once and sign in there. mag uses that
              sign-in and has none of its own.
            </p>
          )
        : (
            <p>
              <b>Claude Code was not found.</b>
              {" "}
              mag works through it:
              {" "}
              <a className="link" href={SETUP} target="_blank" rel="noreferrer">install it</a>
              , and run
              {" "}
              <code>claude</code>
              {" "}
              in a terminal once to sign in.
            </p>
          )}
      <button className="link" onClick={look}>
        Look again
      </button>
    </div>
  );
};

/** The folders of the picture: an invented shop, as in every example. */
const SHOWN = ["shop-web", "shop-api", "shop-app"] as const;

/** A folder with repositories on the left, the workspace it becomes on the right. */
const Picture: React.FC = () => (
  <div className="first-map" aria-hidden>
    <span className="h">Your folder</span>
    <span />
    <span className="h">In mag</span>
    <span>work</span>
    <span />
    <span>work</span>
    {SHOWN.map(name => (
      <React.Fragment key={name}>
        <span className="in">{name}</span>
        <span className="to">→</span>
        <span className="in">
          <TopicIcon />
          {name}
        </span>
      </React.Fragment>
    ))}
    <span className="in own">
      <code>.mag</code>
    </span>
    <span />
    <span className="own">topics and decisions, as plain files</span>
  </div>
);

export const FirstScreen: React.FC<{ onChoose(): void }> = props => (
  <div className="empty-app">
    <h1>mag</h1>
    <p>
      <b>One workspace for all your work.</b>
      {" "}
      Choose the folder that holds your repositories: each of them becomes a topic.
    </p>
    <Picture />
    <button className="btn primary" onClick={props.onChoose}>
      Choose the folder with your repositories
    </button>
    <p className="small">Repositories in different places? Choose any folder: a topic can run anywhere.</p>
    <ClaudeLine />
  </div>
);

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** A few names, and how many more there are. */
const namesOf = (names: readonly string[], most = 3): string =>
  names.length > most ? `${names.slice(0, most).join(", ")} and ${names.length - most} more` : names.join(", ");

type ChosenProps = {
  readonly chosen: ChosenFolder;
  /** Opens this folder as the workspace, with a topic for each of these folders. */
  onOpen(root: string, folders: readonly string[]): void;
  /** Looks at another folder: one this look named, or with nothing the one the person picks next. */
  onLook(folder?: string): void;
  /** The workspace that is open, when one is: there is something to go back to. */
  readonly open?: string;
  onCancel?(): void;
};

const Ways: React.FC<React.PropsWithChildren<Pick<ChosenProps, "onLook" | "onCancel">>> = props => (
  <div className="first-ways">
    {props.children}
    <button className="link" onClick={() => props.onLook()}>
      Choose another folder
    </button>
    {props.onCancel
      ? (
          <button className="link" onClick={props.onCancel}>
            Cancel
          </button>
        )
      : null}
  </div>
);

/** What becomes of a workspace that is brought into another one. */
const Trashed: React.FC<{ readonly names: readonly string[] }> = props => (
  <p className="small">
    {props.names.length === 1 ? "Its" : "Their"}
    {" "}
    old
    {" "}
    <code>.mag</code>
    {" "}
    {props.names.length === 1 ? "folder goes" : "folders go"}
    {" "}
    to the Trash once everything is carried over.
  </p>
);

/** The folder lies in a workspace: there it is a topic. */
const Inside: React.FC<ChosenProps & { readonly inside: NonNullable<ChosenFolder["inside"]>; onAnyway(): void }> = ({ chosen, inside, ...props }) => {
  const here = inside.root === props.open;
  return (
    <div className="empty-app">
      <h1>
        {inside.name}
        {" "}
        is your workspace already
      </h1>
      <p>
        <b>{chosen.name}</b>
        {" "}
        {chosen.isWorkspace ? "lies in it and is a workspace of its own. One workspace holds all your work:" : "lies in it. One workspace holds all your work:"}
        {" "}
        {chosen.isWorkspace
          ? "bring it in, and it is a topic there, with its topics, decisions and sessions."
          : here ? "make it a topic here, and its sessions run in that folder." : `open it, and ${chosen.name} is a topic there, whose sessions run in that folder.`}
      </p>
      <Ways {...props}>
        <button className="btn primary" onClick={() => props.onOpen(inside.root, [chosen.root])}>
          {chosen.isWorkspace ? `Bring ${chosen.name} into ${inside.name}` : here ? `Make ${chosen.name} a topic` : `Open ${inside.name}`}
        </button>
        <button className="link" onClick={props.onAnyway}>
          {chosen.isWorkspace ? `Open ${chosen.name} as it is` : `Use ${chosen.name} anyway`}
        </button>
      </Ways>
      {chosen.isWorkspace
        ? <Trashed names={[chosen.name]} />
        : <p className="small">With a second workspace you would switch between the two, and the sessions in the other one stop.</p>}
    </div>
  );
};

/** One repository was chosen, as a project is opened in an editor. */
const OneRepository: React.FC<ChosenProps & { onAnyway(): void }> = ({ chosen, ...props }) => (
  <div className="empty-app">
    <h1>
      {chosen.name}
      {" "}
      is one repository
    </h1>
    <p>
      In mag one workspace holds all your repositories, each as a topic. With a workspace for each you would switch
      between them, and the sessions in the others stop.
    </p>
    {chosen.above
      ? (
          <p className="first-note">
            The folder above,
            {" "}
            <b>{chosen.above.name}</b>
            , has
            {" "}
            {count(chosen.above.repositories.length, "more repository", "more repositories")}
            :
            {" "}
            {namesOf(chosen.above.repositories)}
            .
          </p>
        )
      : null}
    <Ways {...props}>
      {chosen.above
        ? (
            <button className="btn primary" onClick={() => props.onLook(chosen.above?.root)}>
              Use
              {" "}
              {chosen.above.name}
              {" "}
              instead
            </button>
          )
        : null}
      <button className={chosen.above ? "link" : "btn primary"} onClick={props.onAnyway}>
        {chosen.isWorkspace ? `Open ${chosen.name} as it is` : `Use ${chosen.name}${chosen.above ? " anyway" : ""}`}
      </button>
    </Ways>
    <p className="small">If all your work is this one repository, use it: its topics are then the parts of it.</p>
  </div>
);

/** What the folder becomes: the workspace, with a topic for each repository in it the person leaves ticked. */
const Becomes: React.FC<ChosenProps> = ({ chosen, ...props }) => {
  const [left, setLeft] = React.useState<ReadonlySet<string>>(new Set());
  const taken = chosen.repositories.filter(found => !left.has(found.path));
  const own = taken.filter(found => found.workspace);
  const toggle = (path: string) => setLeft(new Set(left.has(path) ? [...left].filter(p => p !== path) : [...left, path]));
  return (
    <div className="empty-app">
      <h1>
        {chosen.name}
        {" "}
        will be your workspace
      </h1>
      {chosen.repositories.length > 0
        ? (
            <>
              <p>
                It has
                {" "}
                <b>{count(chosen.repositories.length, "repository", "repositories")}</b>
                . Make a topic for each: its sessions run in that repository, with its rules, skills and files.
              </p>
              <div className="first-pick">
                {chosen.repositories.map(found => (
                  <label key={found.path}>
                    <input type="checkbox" checked={!left.has(found.path)} onChange={() => toggle(found.path)} />
                    <span>{found.name}</span>
                    {found.workspace ? <small className="words">a workspace of its own</small> : <small>{found.rules}</small>}
                  </label>
                ))}
              </div>
              {own.length > 0
                ? (
                    <p className="first-note">
                      <b>{namesOf(own.map(found => found.name))}</b>
                      {" "}
                      {own.length === 1 ? "is a workspace of its own. It comes" : "are workspaces of their own. They come"}
                      {" "}
                      with
                      {" "}
                      {own.length === 1 ? "its" : "their"}
                      {" "}
                      topics, decisions and sessions.
                    </p>
                  )
                : null}
            </>
          )
        : <p>No repositories right inside it. You make the topics yourself, and each can run in a folder of its own.</p>}
      <Ways {...props}>
        <button className="btn primary" onClick={() => props.onOpen(chosen.root, taken.map(found => found.path))}>
          {chosen.repositories.length === 0 ? `Open ${chosen.name}` : taken.length === 0 ? "Open without topics" : `Open with ${count(taken.length, "topic", "topics")}`}
        </button>
      </Ways>
      {own.length > 0
        ? <Trashed names={own.map(found => found.name)} />
        : (
            <p className="small">
              mag adds a
              {" "}
              <code>.mag</code>
              {" "}
              folder to
              {" "}
              {chosen.name}
              {" "}
              and changes nothing else in it.
            </p>
          )}
    </div>
  );
};

type OneOfManyProps = {
  /** The workspace that is open, as a folder. */
  readonly here: ChosenFolder;
  /** Brings it into the workspace it lies in. */
  onJoin(root: string, folder: string): void;
  /** Looks at the folder above, to make one workspace of all it holds. */
  onLook(folder: string): void;
  /** It stays as it is, and the line is not shown again. */
  onLeave(): void;
};

/**
 * In a workspace that would be a topic of a larger one: it lies in another workspace, or it is one repository with more
 * beside it. One line on its own page says so and leads there; nothing is asked of whoever wants it as it is.
 */
export const OneOfMany: React.FC<OneOfManyProps> = ({ here, ...props }) => {
  const { inside, above } = here;
  if (!inside && !(here.isRepository && above)) return null;
  return (
    <div className="one-of">
      <p>
        {inside
          ? (
              <>
                <b>{inside.name}</b>
                , the folder above, is a workspace too. One workspace holds all your work:
              </>
            )
          : (
              <>
                <b>{here.name}</b>
                {" "}
                is one repository, and
                {" "}
                {above?.name}
                {" "}
                holds
                {" "}
                {count(above?.repositories.length ?? 0, "more", "more")}
                . One workspace holds all your work:
              </>
            )}
        {" "}
        <button className="link" onClick={() => (inside ? props.onJoin(inside.root, here.root) : above ? props.onLook(above.root) : undefined)}>
          {inside ? `Bring ${here.name} into ${inside.name}` : `Bring them together in ${above?.name ?? ""}…`}
        </button>
      </p>
      <button className="link quiet" title="Keep this workspace as it is" onClick={props.onLeave}>
        Not now
      </button>
    </div>
  );
};

/** The folder that was chosen, before it is opened: what it becomes, or why another one may be the better choice. */
export const ChosenScreen: React.FC<ChosenProps> = (props) => {
  const { chosen } = props;
  const [anyway, setAnyway] = React.useState(false);
  useLayer(props.onCancel !== undefined, () => props.onCancel?.());
  // Whoever takes the folder all the same is asked about its repositories next, when it has any that are no part of it.
  const onAnyway = () => (chosen.isRepository || chosen.repositories.length === 0 ? props.onOpen(chosen.root, []) : setAnyway(true));
  if (!anyway && chosen.inside) return <Inside {...props} inside={chosen.inside} onAnyway={onAnyway} />;
  if (!anyway && chosen.isRepository) return <OneRepository {...props} onAnyway={onAnyway} />;
  return <Becomes {...props} />;
};
