import React from "react";
import { api } from "../../preload/api.ts";
import { endingOf, picturesIn } from "../../shared/pictures.ts";
import { Words } from "./clamp.tsx";
import { CloseIcon } from "./icons.tsx";

// Pictures in the chat: beside the message being written, and in the messages that were sent.

const read = new Map<string, Promise<string>>();

const sourceOf = (path: string): Promise<string> => {
  const known = read.get(path);
  if (known) return known;
  const asked = api().invoke("picture:read", path);
  read.set(path, asked);
  asked.catch(() => read.delete(path));
  return asked;
};

type PictureProps = { readonly path: string; readonly onRemove?: () => void };

const Picture: React.FC<PictureProps> = (props) => {
  const [source, setSource] = React.useState<string | null>(null);
  React.useEffect(() => {
    let alive = true;
    sourceOf(props.path).then(next => alive && setSource(next), () => alive && setSource(""));
    return () => void (alive = false);
  }, [props.path]);
  return (
    <span className="picture">
      <button title="Open the picture" onClick={() => void api().invoke("path:open", props.path)}>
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

export const Pictures: React.FC<{ readonly paths: readonly string[]; readonly onRemove?: (path: string) => void }> = props =>
  props.paths.length === 0
    ? null
    : (
        <div className="pictures">
          {props.paths.map(path => (
            <Picture key={path} path={path} onRemove={props.onRemove ? () => props.onRemove?.(path) : undefined} />
          ))}
        </div>
      );

/** A message of the person's that is not in the transcript yet. */
export const Sent: React.FC<{ readonly text: string }> = (props) => {
  const { text, pictures } = picturesIn(props.text);
  return (
    <>
      <Pictures paths={pictures} />
      <Words text={text} />
    </>
  );
};

/** The picture files in what was pasted or dropped. */
export const picturesOf = (data: DataTransfer): readonly File[] => [...data.files].filter(f => f.type.startsWith("image/"));

/** Keeps them, and returns where; says which kind Claude cannot see. */
export const keep = async (files: readonly File[]): Promise<readonly string[]> => {
  const other = files.find(f => !endingOf(f.type));
  if (other) throw new Error(`Claude sees PNG, JPEG, GIF and WebP pictures, not ${other.type.replace("image/", "").toUpperCase()}.`);
  return Promise.all(files.map(async f => api().invoke("picture:keep", f.type, new Uint8Array(await f.arrayBuffer()))));
};
