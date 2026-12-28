import React from "react";
import type { CommandChoice } from "../../shared/types.ts";
import { withPictures } from "../../shared/pictures.ts";
import { setPictures, useDraft, usePictures } from "./drafts.ts";
import { SendIcon, StopIcon } from "./icons.tsx";
import { keep, Pictures, picturesOf } from "./pictures.tsx";

// Where a message is written: Enter sends, Shift+Enter makes a new line. A "/" at the start offers the session's slash
// commands, skills and custom commands, as the terminal's prompt does. A picture is pasted or dropped into it.

const SHOWN_COMMANDS = 8;

type ComposerProps = {
  /** Whose unsent text it holds. */
  readonly draftKey: string;
  readonly placeholder: string;
  onSend(text: string): void;
  /** Shown while the session works: presses Esc in it. */
  onInterrupt?(): void;
  readonly autoFocus?: boolean;
  readonly commands?: readonly CommandChoice[];
  readonly rows?: number;
  /** Over the box: what a new child starts from. */
  readonly top?: React.ReactNode;
  /** In the box, over the text: what the message is to an earlier one, and Esc there. */
  readonly aim?: React.ReactNode;
  onEscape?(): void;
  /** Under the text: model, effort, mode and context. */
  readonly children?: React.ReactNode;
  /** Under the box: what a new session gets. */
  readonly foot?: React.ReactNode;
};

/** The commands for what is typed: "/" and a word, before any space. */
const matchCommands = (text: string, commands: readonly CommandChoice[]): readonly CommandChoice[] => {
  const typed = /^\/(\S*)$/.exec(text);
  if (!typed) return [];
  const word = (typed[1] ?? "").toLowerCase();
  const starts = commands.filter(c => c.name.toLowerCase().startsWith(word));
  const contains = commands.filter(c => !c.name.toLowerCase().startsWith(word) && c.name.toLowerCase().includes(word));
  return [...starts, ...contains];
};

export const Composer: React.FC<ComposerProps> = (props) => {
  const [text, setText] = useDraft(props.draftKey);
  const [picked, setPicked] = React.useState(0);
  const [closedFor, setClosedFor] = React.useState<string | null>(null);
  const pictures = usePictures(props.draftKey);
  const [keeping, setKeeping] = React.useState(0);
  const [refused, setRefused] = React.useState("");
  const field = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    if (props.autoFocus) field.current?.focus();
  }, [props.draftKey, props.autoFocus]);
  React.useEffect(() => setRefused(""), [props.draftKey]);

  const add = async (files: readonly File[]) => {
    const key = props.draftKey;
    setRefused("");
    setKeeping(n => n + 1);
    try {
      const paths = await keep(files);
      setPictures(key, now => [...now, ...paths]);
    } catch (error) {
      setRefused(error instanceof Error ? error.message : String(error));
    } finally {
      setKeeping(n => n - 1);
    }
  };

  /** Any other file is turned down too: left to itself the window would open it in mag's place. */
  const drop = (event: React.DragEvent) => {
    if (event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    if (picturesOf(event.dataTransfer).length === 0) setRefused("Only pictures can be put to a message.");
    take(event, event.dataTransfer);
  };

  /** Takes the pictures out of what was pasted or dropped; anything else goes on as it would. */
  const take = (event: React.SyntheticEvent, data: DataTransfer) => {
    const files = picturesOf(data);
    if (files.length === 0) return;
    event.preventDefault();
    void add(files);
  };

  const all = closedFor === text ? [] : matchCommands(text, props.commands ?? []);
  const matches = all.slice(0, SHOWN_COMMANDS);
  const index = Math.min(picked, Math.max(0, matches.length - 1));

  const send = (value = text) => {
    const message = withPictures(value.trim(), pictures);
    // A picture still on its way would be left behind.
    if (!message || keeping > 0) return;
    setText("");
    setPictures(props.draftKey, () => []);
    props.onSend(message);
  };

  /** Takes the command: one that takes no arguments runs at once; else it waits for them. */
  const choose = (command: CommandChoice, run: boolean) => {
    if (run && !command.hint) {
      send(`/${command.name}`);
      return;
    }
    setText(`/${command.name} `);
    field.current?.focus();
  };

  return (
    <div className="composer-wrap">
      {props.top}
      <div className="composer" onDragOver={e => e.dataTransfer.types.includes("Files") && e.preventDefault()} onDrop={drop}>
        {matches.length > 0
          ? (
              <div className="pop" role="listbox" style={{ left: 0, right: 0, bottom: "calc(100% + 6px)", maxWidth: "none" }}>
                {matches.map((c, i) => (
                  <button
                    key={c.name}
                    role="option"
                    aria-selected={i === index}
                    className={`pi command ${i === index ? "on" : ""}`}
                    onMouseEnter={() => setPicked(i)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(c, true);
                    }}
                  >
                    <code>
                      /
                      {c.name}
                    </code>
                    <span style={{ color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {c.description}
                    </span>
                    {c.hint ? <span className="k">{c.hint.slice(0, 40)}</span> : null}
                  </button>
                ))}
                {all.length > matches.length
                  ? (
                      <p>
                        {all.length - matches.length}
                        {" "}
                        more: keep typing
                      </p>
                    )
                  : null}
              </div>
            )
          : null}
        {props.aim}
        <Pictures paths={pictures} onRemove={path => setPictures(props.draftKey, now => now.filter(p => p !== path))} />
        {refused ? <p className="refused">{refused}</p> : null}
        <textarea
          ref={field}
          value={text}
          placeholder={props.placeholder}
          rows={props.rows ?? 1}
          onChange={(e) => {
            setText(e.target.value);
            setPicked(0);
          }}
          onPaste={e => take(e, e.clipboardData)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            const command = matches[index];
            if (command && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              setPicked((index + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
              return;
            }
            if (command && e.key === "Tab") {
              e.preventDefault();
              choose(command, false);
              return;
            }
            if (command && e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setClosedFor(text);
              return;
            }
            if (e.key === "Escape" && props.onEscape) {
              e.preventDefault();
              props.onEscape();
              return;
            }
            if (e.key === "Enter" && !e.shiftKey && !e.metaKey) {
              e.preventDefault();
              if (command) choose(command, true);
              else send();
            }
          }}
        />
        <div className="cfoot">
          {props.children}
          {props.onInterrupt && !text.trim() && pictures.length === 0
            ? (
                <button className="send" title="Stop  esc" aria-label="Stop" onClick={props.onInterrupt}>
                  <StopIcon />
                </button>
              )
            : (
                <button className="send" title="Send  ⏎" aria-label="Send" disabled={(!text.trim() && pictures.length === 0) || keeping > 0} onClick={() => send()}>
                  <SendIcon />
                </button>
              )}
        </div>
      </div>
      {props.foot}
    </div>
  );
};
