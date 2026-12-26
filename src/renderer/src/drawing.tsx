import React from "react";
import { api } from "../../preload/api.ts";
import { drawingUrl } from "../../shared/drawing.ts";
import type { ChatTool } from "../../shared/transcript.ts";
import { ExpandIcon, SaveIcon } from "./icons.tsx";
import { Overlay } from "./overlay.tsx";

// What a session's agent drew with mag's draw tool, in place of the call. It runs in a sandboxed frame of another
// origin (main/drawings.ts): the frame only says how tall it is.

/** Until it says so itself. */
const FIRST_HEIGHT = 220;
/** Taller than this it scrolls in itself; a page that grows with its frame has no end. */
const TALLEST = 2400;

/** How tall each was: shown again, the conversation does not jump. */
const heights = new Map<string, number>();

type FrameProps = {
  readonly url: string;
  readonly title: string;
  /** As large as its place, not as tall as it is. */
  readonly full?: boolean;
  readonly onClose?: () => void;
};

const Frame: React.FC<FrameProps> = (props) => {
  const { url, onClose } = props;
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = React.useState(heights.get(url) ?? FIRST_HEIGHT);
  React.useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const said = (e.data as { readonly magDrawing?: unknown } | null)?.magDrawing;
      if (said === "close") onClose?.();
      if (typeof said !== "number" || !Number.isFinite(said) || said < 1) return;
      const next = Math.min(TALLEST, Math.ceil(said));
      heights.set(url, next);
      setHeight(next);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [url, onClose]);
  return (
    <iframe
      ref={frame}
      title={props.title}
      src={props.full ? `${url}?full` : url}
      sandbox="allow-scripts"
      style={props.full ? undefined : { height }}
    />
  );
};

type PictureProps = {
  readonly title: string;
  /** What is saved: the <svg> or the HTML. */
  readonly code: string;
  readonly large: (close: () => void) => React.ReactNode;
  readonly children: React.ReactNode;
};

/** A picture in the conversation, with what can be done with it in its corner. */
export const Picture: React.FC<PictureProps> = (props) => {
  const [open, setOpen] = React.useState(false);
  const [failure, setFailure] = React.useState("");
  const close = React.useCallback(() => setOpen(false), []);
  const save = (
    <button
      className="iconbtn"
      title="Save as a file…"
      aria-label="Save as a file"
      onClick={() => {
        setFailure("");
        api()
          .invoke("drawing:save", props.title, props.code)
          .catch((e: Error) => setFailure(e.message));
      }}
    >
      <SaveIcon />
    </button>
  );
  return (
    <figure className="drawing" aria-label={props.title}>
      {props.children}
      <div className="drawing-do">
        {save}
        <button className="iconbtn" title="Open large" aria-label="Open large" onClick={() => setOpen(true)}>
          <ExpandIcon />
        </button>
      </div>
      {failure
        ? (
            <figcaption>
              It was not saved:
              {" "}
              {failure}
            </figcaption>
          )
        : null}
      {open
        ? (
            <Overlay title={props.title} actions={save} onClose={close}>
              {props.large(close)}
            </Overlay>
          )
        : null}
    </figure>
  );
};

export const Drawing: React.FC<{ readonly session: string; readonly tool: ChatTool }> = (props) => {
  const url = drawingUrl(props.session, props.tool.id);
  const title = props.tool.summary || "Drawing";
  return (
    <Picture title={title} code={props.tool.drawing ?? ""} large={close => <Frame url={url} title={title} full onClose={close} />}>
      <Frame url={url} title={title} />
    </Picture>
  );
};
