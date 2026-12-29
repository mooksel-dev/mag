import { Markdown } from "./ui/markdown-view.tsx";
import React from "react";
import { codePart } from "./mermaid.tsx";
import { howOf, type FileHow } from "./file-acts.ts";

// What an agent wrote, with the files it names as links: "`src/app.tsx:12`" and "[notes](docs/notes.md)" open in the
// viewer beside the conversation; ⌘ and a click, and the other button, do what file-acts.ts says.

const NAMED_FILE = /^[~\p{L}\p{M}\p{N}_./@+-]*[\p{L}\p{M}\p{N}_+-]\.([A-Za-z][A-Za-z0-9]{0,7})(?::\d+(?:[-:]\d+)?)?$/u;
/** From the top of the disk a path may have spaces: it is not taken for a command then. */
const FROM_THE_TOP = /^(?:~|\/(?:Users|home|private|tmp|Volumes|opt|etc|var))\/[^\n:*?"<>|`$;&]+$/u;
/** "docs/", "src/": a folder of the project. */
const FOLDER = /^(?:\.{0,2}\/)?(?:[\p{L}\p{N}_.@+-]+\/)+$/u;
/** Endings that name a file even without a folder before it. */
const FILE_ENDINGS: ReadonlySet<string> = new Set(
  "c cc cpp cs css csv dart env go h html java js json jsx kt lock log lua md mdx mjs mts php plist py rb rs scss sh sql svelte svg swift toml ts tsx txt vue xml yaml yml".split(" "),
);

const isFilePath = (text: string): boolean => {
  if (FROM_THE_TOP.test(text) || FOLDER.test(text)) return true;
  const match = NAMED_FILE.exec(text);
  if (!match) return false;
  return text.includes("/") || FILE_ENDINGS.has((match[1] ?? "").toLowerCase());
};

/** The file a link names; one that is not written as an address should be is taken as it stands. */
const pathIn = (href: string): string => {
  const path = href.replace(/^file:\/\//, "").split("#")[0] ?? "";
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/** "`` pnpm test ``" as "`pnpm test`": the marks doubled for nothing would stand in the text. */
const withPlainMarks = (text: string): string =>
  text
    .split(/(^```[\s\S]*?^```)/m)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/(?<!`)``(?!`) ?([^`\n]+?) ?``(?!`)/g, "`$1`")))
    .join("");

type ProseProps = {
  readonly text: string;
  onFile(path: string, how?: FileHow): void;
};

export const Prose: React.FC<ProseProps> = React.memo((props) => {
  const host = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    for (const code of host.current?.querySelectorAll<HTMLElement>("code") ?? []) {
      if (!code.closest("pre")) code.classList.toggle("path", isFilePath(code.textContent ?? ""));
    }
  }, [props.text]);

  /** The file the pointer is on: a path in the marks of code, or a link to a file. */
  const fileAt = (e: React.MouseEvent): string | null => {
    const named = (e.target as HTMLElement).closest<HTMLElement>("code.path, .own-link");
    return named ? named.dataset.path ?? named.textContent ?? "" : null;
  };

  return (
    <div
      ref={host}
      onClick={(e) => {
        const path = fileAt(e);
        if (path !== null && !window.getSelection()?.toString()) props.onFile(path, howOf(e));
      }}
      onContextMenu={(e) => {
        const path = fileAt(e);
        if (path === null) return;
        e.preventDefault();
        props.onFile(path, howOf(e));
      }}
    >
      <Markdown
        text={withPlainMarks(props.text)}
        parts={{
          code: codePart,
          link(href, children) {
            return /^[a-z][\w+.-]*:/i.test(href) && !href.startsWith("file:")
              ? null
              : (
                  <span className="own-link" data-path={pathIn(href)}>
                    {children}
                  </span>
                );
          },
        }}
      />
    </div>
  );
}, (a, b) => a.text === b.text);
