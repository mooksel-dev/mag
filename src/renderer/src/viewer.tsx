import { Code, fileLanguage } from "./ui/highlight.ts";
import { Markdown } from "./ui/markdown-view.tsx";
import React from "react";
import { api } from "../../preload/api.ts";
import { hits, stems } from "../../shared/find.ts";
import { sizeOf } from "../../shared/pictures.ts";
import type { FileView, Workspace } from "../../shared/types.ts";
import { COPY_WORDS, FileActsContext, howOf, openWords, showWords } from "./file-acts.ts";
import { CloseIcon, DotsIcon, FileIcon, OutIcon, TopicIcon } from "./icons.tsx";
import { codePart } from "./mermaid.tsx";

/** What the viewer shows: a file, or the text a new session of a topic gets. */
export type Doc =
  /** `find`: the words it was found by, to bring their place into sight. */
  | { readonly kind: "file"; readonly path: string; readonly session?: string; readonly topic?: string; readonly find?: string }
  | { readonly kind: "gets"; readonly topic: string };

const PARTS = { code: codePart };

/** A file's front matter is for mag; its reader sees what comes after it. */
const body = (text: string): string => text.replace(/^---\n[\s\S]*?\n---\n?/, "");

const home = (path: string): string => path.replace(/^\/(?:Users|home)\/[^/]+/, "~");

/** "PDF · 1.2 MB": what a file is that is not shown here, as far as its name says. */
const about = (file: FileView): string => {
  const ending = /\.([A-Za-z0-9]{1,8})$/.exec(file.name)?.[1];
  return [...(ending ? [ending.toUpperCase()] : []), sizeOf(file.size)].join(" · ");
};

/** A file the viewer does not show itself: what it is, and where it opens. */
const FileCard: React.FC<{ readonly file: FileView }> = ({ file }) => {
  const acts = React.useContext(FileActsContext);
  const open = openWords(file);
  const show = showWords(file);
  return (
    <div className="doc about">
      <FileIcon size={22} />
      <b>{file.name}</b>
      <p>{file.kind === "missing" ? "There is no file here." : open ? about(file) : `${about(file)} · it would run, or no app here opens it`}</p>
      {open
        ? (
            <button className="btn primary" onClick={() => acts.open(file.path)}>
              {open}
            </button>
          )
        : (
            <button className={file.kind === "missing" ? "btn" : "btn primary"} onClick={() => acts.show(file.path)}>
              {show}
            </button>
          )}
      <div className="also">
        {open && show
          ? (
              <button className="link" onClick={() => acts.show(file.path)}>
                {show}
              </button>
            )
          : null}
        <button className="link" onClick={() => acts.copy(file.path)}>
          {COPY_WORDS}
        </button>
      </div>
    </div>
  );
};

/** What stands in a folder, each a way further. */
const Folder: React.FC<{ readonly file: FileView }> = ({ file }) => {
  const acts = React.useContext(FileActsContext);
  const entries = file.text ? file.text.split("\n") : [];
  return (
    <div className="doc">
      {entries.length === 0 ? <p className="dim">Nothing in it.</p> : null}
      {entries.map((entry) => {
        const name = entry.replace(/\/$/, "");
        const ask = (e: React.MouseEvent) => {
          e.preventDefault();
          acts.ask(`${file.path.replace(/\/+$/, "")}/${name}`, undefined, howOf(e));
        };
        return (
          <button key={entry} className="entry" onClick={ask} onContextMenu={ask}>
            {entry.endsWith("/") ? <TopicIcon /> : <FileIcon />}
            {name}
          </button>
        );
      })}
    </div>
  );
};

type ViewerProps = {
  readonly doc: Doc;
  /** Read again when the workspace's files change. */
  readonly workspace: Workspace;
  onClose(): void;
};

export const Viewer: React.FC<ViewerProps> = (props) => {
  const [file, setFile] = React.useState<FileView | null>(null);
  const doc = props.doc;

  React.useEffect(() => {
    let live = true;
    const load = async () => {
      const next: FileView
        = doc.kind === "gets"
          ? { path: "", name: "What a new session gets", kind: "text", text: await api().invoke("topic:gets", doc.topic), size: 0, opensIn: "" }
          : await api().invoke("file:read", doc.path, { session: doc.session, topic: doc.topic });
      if (live) setFile(next);
    };
    void load();
    // Back from the editor: the file may be another one now.
    window.addEventListener("focus", load);
    return () => {
      live = false;
      window.removeEventListener("focus", load);
    };
  }, [doc, props.workspace]);

  const shown = React.useRef<HTMLElement>(null);
  const query = doc.kind === "file" ? doc.find ?? "" : "";
  const isRead = file !== null;
  React.useEffect(() => {
    const words = stems(query);
    if (!isRead || words.length === 0) return;
    const blocks = [...(shown.current?.querySelectorAll(".doc :is(p, li, td, h1, h2, h3, h4, h5, h6)") ?? [])];
    const count = (el: Element): number => hits(el.textContent ?? "", words);
    // Of a list in a list the inner item: it comes later, and has the words too.
    const best = blocks.reduce<Element | null>((top, el) => (count(el) > 0 && (!top || count(el) > count(top) || (count(el) === count(top) && top.contains(el))) ? el : top), null);
    best?.scrollIntoView({ block: "center" });
    best?.classList.add("found");
  }, [doc, isRead, query]);

  const acts = React.useContext(FileActsContext);
  const named = file?.path ? file : null;
  const open = named ? openWords(named) : "";
  const markdown = doc.kind === "gets" || /\.(md|markdown)$/i.test(file?.name ?? "");
  return (
    <aside className="sheet viewer" ref={shown}>
      <div
        className="head"
        onContextMenu={(e) => {
          if (!named) return;
          e.preventDefault();
          acts.ask(named.path, undefined, { menu: { x: e.clientX, y: e.clientY }, here: true });
        }}
      >
        <b>{file?.name ?? ""}</b>
        <span title={file?.path}>{file?.path ? <bdi>{home(file.path)}</bdi> : null}</span>
        {named && open
          ? (
              <button className="btn" onClick={() => acts.open(named.path)}>
                {open}
                <OutIcon />
              </button>
            )
          : null}
        {named
          ? (
              <button
                className="iconbtn"
                title="Show in Finder, copy its path"
                aria-label="What can be done with the file"
                onClick={(e) => {
                  const box = e.currentTarget.getBoundingClientRect();
                  acts.ask(named.path, undefined, { menu: { x: box.left, y: box.bottom + 4 }, here: true });
                }}
              >
                <DotsIcon />
              </button>
            )
          : null}
        <button className="iconbtn" title="Close  esc" aria-label="Close" onClick={props.onClose}>
          <CloseIcon />
        </button>
      </div>
      {file === null
        ? null
        : file.kind === "folder"
          ? (
              <Folder file={file} />
            )
          : file.kind === "picture"
            ? (
                <div className="doc shown">
                  <img src={file.picture} alt={file.name} />
                </div>
              )
            : file.kind !== "text"
              ? (
                  <FileCard file={file} />
                )
              : markdown
                ? (
                    <div className="doc">
                      <Markdown text={body(file.text) || "*Empty.*"} parts={PARTS} />
                    </div>
                  )
                : (
                    <div className="doc code">
                      <pre className="plain">
                        <Code lang={fileLanguage(file.name)} text={file.text} />
                      </pre>
                    </div>
                  )}
    </aside>
  );
};
