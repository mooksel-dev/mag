import React from "react";
import { api } from "../../preload/api.ts";
import { endingOf, nameOf, putIn, sizeOf } from "../../shared/pictures.ts";
import type { FileAbout } from "../../shared/types.ts";
import { Words } from "./clamp.tsx";
import { FileActsContext, howOf } from "./file-acts.ts";
import { CloseIcon, FileIcon, TopicIcon } from "./icons.tsx";

// Pictures and files in the chat: beside the message being written, and in the messages that were sent.

const READ = new Map<string, Promise<string>>();

const sourceOf = (path: string): Promise<string> => {
  const known = READ.get(path);
  if (known) return known;
  const asked = api().invoke("picture:read", path);
  READ.set(path, asked);
  asked.catch(() => READ.delete(path));
  return asked;
};

type PictureProps = { readonly path: string; onRemove?(): void };

const Picture: React.FC<PictureProps> = (props) => {
  const [source, setSource] = React.useState<string | null>(null);
  React.useEffect(() => {
    let alive = true;
    sourceOf(props.path).then(next => alive && setSource(next), () => alive && setSource(""));
    return () => void (alive = false);
  }, [props.path]);
  const acts = React.useContext(FileActsContext);
  const ask = (e: React.MouseEvent) => {
    e.preventDefault();
    acts.ask(props.path, undefined, howOf(e));
  };
  return (
    <span className="picture">
      <button title="Open the picture" onClick={ask} onContextMenu={ask}>
        {source ? <img src={source} alt="" /> : <i>{source === "" ? "The picture is gone" : ""}</i>}
      </button>
      {props.onRemove
        ? (
            <button className="off" title="Take the picture out" aria-label="Take the picture out" onClick={props.onRemove}>
              <CloseIcon size={12} />
            </button>
          )
        : null}
    </span>
  );
};

export const Pictures: React.FC<{ readonly paths: readonly string[]; onRemove?(path: string): void }> = props =>
  props.paths.length === 0
    ? null
    : (
        <div className="pictures">
          {props.paths.map(path => (
            <Picture key={path} path={path} onRemove={props.onRemove ? () => props.onRemove?.(path) : undefined} />
          ))}
        </div>
      );

/** Beside the name: the size, that it is a folder, or that it is not where it was. Nothing until that is known. */
const noteOf = (about: FileAbout | null | undefined): string =>
  about === undefined ? "" : about === null ? "not there any more" : about.folder ? "folder" : sizeOf(about.size);

/** A file or a folder put to a message: its name and its size on one line. It is asked after each time it is shown. */
const PutFile: React.FC<PictureProps> = (props) => {
  const [about, setAbout] = React.useState<FileAbout | null | undefined>(undefined);
  React.useEffect(() => {
    let alive = true;
    api().invoke("file:about", props.path).then(next => alive && setAbout(next), () => alive && setAbout(null));
    return () => void (alive = false);
  }, [props.path]);
  const name = nameOf(props.path);
  const acts = React.useContext(FileActsContext);
  const ask = (e: React.MouseEvent) => {
    e.preventDefault();
    acts.ask(props.path, undefined, howOf(e));
  };
  return (
    <span className={`put-file ${about === null ? "gone" : ""}`}>
      <button title={props.path} onClick={ask} onContextMenu={ask}>
        {about?.folder ? <TopicIcon /> : <FileIcon />}
        <b>{name}</b>
        <span>{noteOf(about)}</span>
      </button>
      {props.onRemove
        ? (
            <button className="off" title="Take it out of the message" aria-label={`Take ${name} out of the message`} onClick={props.onRemove}>
              <CloseIcon size={12} />
            </button>
          )
        : null}
    </span>
  );
};

export const Files: React.FC<{ readonly paths: readonly string[]; onRemove?(path: string): void }> = props =>
  props.paths.length === 0
    ? null
    : (
        <div className="put-files">
          {props.paths.map(path => (
            <PutFile key={path} path={path} onRemove={props.onRemove ? () => props.onRemove?.(path) : undefined} />
          ))}
        </div>
      );

/** A message of the person's that is not in the transcript yet. */
export const Sent: React.FC<{ readonly text: string }> = (props) => {
  const { text, pictures, files } = putIn(props.text);
  return (
    <>
      <Pictures paths={pictures} />
      <Files paths={files} />
      <Words text={text} />
    </>
  );
};

/** What was pasted or dropped, by how it goes to the message. */
type Given = {
  /** Pictures Claude sees: mag keeps each. */
  readonly pictures: readonly File[];
  /** Files and folders on the disk, by their paths: they stay where they are. */
  readonly paths: readonly string[];
  /** Why something of it does not go; "" when all of it does. */
  readonly refused: string;
};

/**
 * A picture of a kind Claude sees is kept, also one that is a file: the chat shows it. Anything else goes by its path.
 * What has no path (a picture copied out of a page, in another format) cannot be named to Claude.
 */
export const given = (files: readonly File[]): Given => {
  const pictures = files.filter(f => endingOf(f.type));
  const rest = files.filter(f => !endingOf(f.type)).map(file => ({ file, path: api().pathOf(file) }));
  const lost = rest.find(r => !r.path)?.file;
  const refused = !lost
    ? ""
    : lost.type.startsWith("image/")
      ? `Claude sees PNG, JPEG, GIF and WebP pictures, not ${lost.type.replace("image/", "").toUpperCase()}.`
      : `${lost.name || "This"} is no file on the disk: save it first, then drop the file here.`;
  return { pictures, paths: rest.flatMap(r => (r.path ? [r.path] : [])), refused };
};

/** Keeps the pictures, and returns where. */
export const keep = async (files: readonly File[]): Promise<readonly string[]> =>
  Promise.all(files.map(async f => api().invoke("picture:keep", f.type, new Uint8Array(await f.arrayBuffer()))));
