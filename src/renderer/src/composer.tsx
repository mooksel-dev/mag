import React from "react";
import { atToken, cutMiddle, inFolder, withFile } from "../../shared/at-files.ts";
import type { CommandChoice, FolderOf } from "../../shared/types.ts";
import { withPut } from "../../shared/pictures.ts";
import { useFiles } from "./at-files.ts";
import { setFilesPut, setPictures, useDraft, useFilesPut, usePictures } from "./drafts.ts";
import { SendIcon, StopIcon } from "./icons.tsx";
import { Files, given, keep, Pictures } from "./pictures.tsx";

// Where a message is written: Enter sends, Shift+Enter makes a new line. A "/" at the start offers the session's slash
// commands, skills and custom commands, as the terminal's prompt does; an "@" anywhere offers the files of the folder
// the message goes to. Both menus are one list over the box. A picture, a file or a folder is pasted or dropped into
// it: it stands over the text until the message is sent, and goes with it.

const SHOWN_COMMANDS = 8;
/** The letters of a file's folder that a row has room for. */
const FOLDER_MAX = 64;

type ComposerProps = {
  /** Whose unsent text it holds. */
  readonly draftKey: string;
  readonly placeholder: string;
  onSend(text: string): void;
  /** Nothing is sent now: what the message would go on from is not known. What is written stays. */
  readonly isHeld?: boolean;
  /** Shown while the session works: presses Esc in it. */
  onInterrupt?(): void;
  readonly autoFocus?: boolean;
  readonly commands?: readonly CommandChoice[];
  /** Whose folder has the files that "@" offers; without it "@" offers none. */
  readonly files?: FolderOf;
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

/** A row of the menu over the box: a command or a file. */
type Choice = {
  readonly key: string;
  readonly name: string;
  /** Dimmer, after the name: what a command does, the folder a file is in. */
  readonly note: string;
  readonly hint?: string;
  readonly title?: string;
};

type ChoicesProps = {
  readonly kind: "command" | "file";
  readonly rows: readonly Choice[];
  readonly index: number;
  /** Under the rows: how many more there are, or what to type. */
  readonly words: string;
  onOver(index: number): void;
  onPick(index: number): void;
};

const Choices: React.FC<ChoicesProps> = props => (
  <div className="pop" role="listbox" style={{ left: 0, right: 0, bottom: "calc(100% + 6px)", maxWidth: "none" }}>
    {props.rows.map((row, i) => (
      <button
        key={row.key}
        role="option"
        aria-selected={i === props.index}
        className={`pi ${props.kind} ${i === props.index ? "on" : ""}`}
        title={row.title}
        onMouseEnter={() => props.onOver(i)}
        onMouseDown={e => e.preventDefault()}
        onClick={e => !e.ctrlKey && props.onPick(i)}
      >
        <code>{row.name}</code>
        <span style={{ color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {row.note}
        </span>
        {row.hint ? <span className="k">{row.hint}</span> : null}
      </button>
    ))}
    {props.words ? <p>{props.words}</p> : null}
  </div>
);

const more = (count: number): string => (count > 0 ? `${count} more: keep typing` : "");

/** Where the caret stands, and in which text: one put into the box from elsewhere has no caret of the person's yet. */
type Caret = { readonly text: string; readonly at: number };

export const Composer: React.FC<ComposerProps> = (props) => {
  const [text, setText] = useDraft(props.draftKey);
  const [picked, setPicked] = React.useState(0);
  const [closedFor, setClosedFor] = React.useState<string | null>(null);
  const [caret, setCaret] = React.useState<Caret>({ text: "", at: -1 });
  /** The "@" whose menu Esc closed: it stays closed while that name is typed on, so that Enter sends. */
  const [closedAt, setClosedAt] = React.useState<number | null>(null);
  /** Where the caret goes once a file stands in the text. */
  const caretTo = React.useRef<number | null>(null);
  const pictures = usePictures(props.draftKey);
  const files = useFilesPut(props.draftKey);
  const [keeping, setKeeping] = React.useState(0);
  const [refused, setRefused] = React.useState("");
  const field = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    if (props.autoFocus) field.current?.focus();
  }, [props.draftKey, props.autoFocus]);
  React.useEffect(() => setRefused(""), [props.draftKey]);

  const add = async (all: readonly File[]) => {
    const key = props.draftKey;
    const { pictures: seen, paths, refused: why } = given(all);
    setRefused(why);
    setFilesPut(key, now => [...now, ...paths]);
    if (seen.length === 0) return;
    setKeeping(n => n + 1);
    try {
      const kept = await keep(seen);
      setPictures(key, now => [...now, ...kept]);
    } catch (error) {
      setRefused(error instanceof Error ? error.message : String(error));
    } finally {
      setKeeping(n => n - 1);
    }
  };

  /** Takes the files out of what was pasted or dropped; text goes on as it would. */
  const take = (event: React.SyntheticEvent, data: DataTransfer) => {
    if (data.files.length === 0) return;
    // Left to itself the window would open a dropped file in mag's place.
    event.preventDefault();
    void add([...data.files]);
  };

  const all = closedFor === text ? [] : matchCommands(text, props.commands ?? []);
  const matches = all.slice(0, SHOWN_COMMANDS);
  const token = props.files && caret.text === text && caret.at >= 0 ? atToken(text, caret.at) : null;
  const start = token ? token.start : null;
  const naming = token && token.start !== closedAt ? token : null;
  const offered = useFiles(props.files, naming ? naming.query : null);
  const found = naming ? offered.paths : [];
  const count = matches.length || found.length;
  const index = Math.min(picked, Math.max(0, count - 1));
  /** Nothing typed after the "@" yet fits no file: the menu says that there is one. */
  const hint = naming !== null && naming.query.trim() === "" && offered.fresh && offered.all > 0 ? "Type a file's name" : "";

  React.useEffect(() => setClosedAt(now => (now === start ? now : null)), [start]);
  React.useLayoutEffect(() => {
    if (caretTo.current === null) return;
    field.current?.setSelectionRange(caretTo.current, caretTo.current);
    caretTo.current = null;
  });

  /** A file is named where the caret stands; in a stretch of marked text it stands nowhere. */
  const follow = (box: HTMLTextAreaElement) => {
    const at = box.selectionStart === box.selectionEnd ? box.selectionStart : -1;
    setCaret(now => (now.text === box.value && now.at === at ? now : { text: box.value, at }));
  };

  const send = (value = text) => {
    const message = withPut(value.trim(), pictures, files);
    // A picture still on its way would be left behind.
    if (!message || keeping > 0 || props.isHeld) return;
    setText("");
    setPictures(props.draftKey, () => []);
    setFilesPut(props.draftKey, () => []);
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

  /** Takes a row of the menu. A file goes into the text in place of what was typed of it, by Enter as by Tab. */
  const pick = (row: number, run: boolean) => {
    const command = matches[row];
    const path = found[row];
    if (command) choose(command, run);
    // Rows that still answer what was typed a key before are not the ones the person means.
    if (command || !naming || path === undefined || !offered.fresh) return;
    const put = withFile(text, naming, path);
    caretTo.current = put.caret;
    setText(put.text);
    setCaret({ text: put.text, at: put.caret });
    setPicked(0);
    field.current?.focus();
  };

  const commandRows = matches.map((c): Choice => ({ key: c.name, name: `/${c.name}`, note: c.description, hint: c.hint ? c.hint.slice(0, 40) : undefined }));
  const fileRows = found.map((path): Choice => {
    const { name, folder } = inFolder(path);
    return { key: path, name, note: cutMiddle(folder, FOLDER_MAX), title: path };
  });

  return (
    <div className="composer-wrap">
      {props.top}
      <div className="composer" onDragOver={e => e.dataTransfer.types.includes("Files") && e.preventDefault()} onDrop={e => take(e, e.dataTransfer)}>
        {count > 0 || hint
          ? (
              <Choices
                kind={matches.length > 0 ? "command" : "file"}
                rows={matches.length > 0 ? commandRows : fileRows}
                index={index}
                words={matches.length > 0 ? more(all.length - matches.length) : hint || more(offered.more)}
                onOver={setPicked}
                onPick={row => pick(row, true)}
              />
            )
          : null}
        {props.aim}
        <Pictures paths={pictures} onRemove={path => setPictures(props.draftKey, now => now.filter(p => p !== path))} />
        <Files paths={files} onRemove={path => setFilesPut(props.draftKey, now => now.filter(p => p !== path))} />
        {refused ? <p className="refused">{refused}</p> : null}
        <textarea
          ref={field}
          value={text}
          placeholder={props.placeholder}
          rows={props.rows ?? 1}
          onChange={(e) => {
            setText(e.target.value);
            setPicked(0);
            follow(e.target);
          }}
          onSelect={e => follow(e.currentTarget)}
          onPaste={e => take(e, e.clipboardData)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (count > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              setPicked((index + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
              return;
            }
            if (count > 0 && e.key === "Tab") {
              e.preventDefault();
              pick(index, false);
              return;
            }
            if ((count > 0 || hint) && e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              if (matches.length > 0) setClosedFor(text);
              else setClosedAt(start);
              return;
            }
            if (e.key === "Escape" && props.onEscape) {
              e.preventDefault();
              props.onEscape();
              return;
            }
            if (e.key === "Enter" && !e.shiftKey && !e.metaKey) {
              e.preventDefault();
              if (count > 0) pick(index, true);
              else send();
            }
          }}
        />
        <div className="cfoot">
          <div className="chips">{props.children}</div>
          {props.onInterrupt
            ? (
                <button className="send stop" title="Stop  esc" aria-label="Stop" onClick={props.onInterrupt}>
                  <StopIcon />
                </button>
              )
            : null}
          <button className="send" title="Send  ⏎" aria-label="Send" disabled={(!text.trim() && pictures.length + files.length === 0) || keeping > 0 || props.isHeld} onClick={() => send()}>
            <SendIcon />
          </button>
        </div>
      </div>
      {props.foot}
    </div>
  );
};
