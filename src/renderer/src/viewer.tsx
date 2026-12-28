import { Code, fileLanguage } from "./ui/highlight.ts";
import { Markdown } from "./ui/markdown-view.tsx";
import React from "react";
import { api } from "../../preload/api.ts";
import { hits, stems } from "../../shared/find.ts";
import type { FileView, Workspace } from "../../shared/types.ts";
import { CloseIcon, EditIcon } from "./icons.tsx";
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
          ? { path: "", name: "What a new session gets", kind: "text", text: await api().invoke("topic:gets", doc.topic) }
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

  const markdown = doc.kind === "gets" || /\.(md|markdown)$/i.test(file?.name ?? "");
  return (
    <aside className="sheet viewer" ref={shown}>
      <div className="head">
        <b>{file?.name ?? ""}</b>
        <span title={file?.path}>{file?.path ? <bdi>{home(file.path)}</bdi> : null}</span>
        {file?.path && file.kind !== "missing"
          ? (
              <button className="iconbtn" title="Open in your editor" aria-label="Open in your editor" onClick={() => api().invoke("path:open", file.path)}>
                <EditIcon />
              </button>
            )
          : null}
        <button className="iconbtn" title="Close  esc" aria-label="Close" onClick={props.onClose}>
          <CloseIcon />
        </button>
      </div>
      {file === null
        ? null
        : file.kind !== "text"
          ? (
              <div className="doc">
                <p className="dim">
                  {file.kind === "missing" ? "There is no file here." : file.kind === "folder" ? "A folder." : "This file is not text, or is too big to show here."}
                </p>
                {file.kind === "folder" ? <pre className="plain">{file.text || "Nothing in it."}</pre> : null}
                <button className="btn" onClick={() => api().invoke(file.kind === "missing" ? "path:reveal" : "path:open", file.path)}>
                  {file.kind === "missing" ? "Show the folder" : file.kind === "folder" ? "Open it in Finder" : "Open it in its app"}
                </button>
              </div>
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
