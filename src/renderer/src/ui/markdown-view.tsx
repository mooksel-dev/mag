// Markdown an agent wrote, as React elements: no HTML from the text ever reaches the page.
import { Fragment, type ReactNode } from "react";
import { CodeFrame } from "./code-frame.ts";
import { Code } from "./highlight.ts";
import { parseMarkdown, refHref, safeHref, type Block, type Inline, type Ref } from "./markdown.ts";

/**
 * What the page draws itself, in place of the plain element. Each may return null (or be left out) for the plain one.
 */
export type MarkdownParts = {
  /**
   * A fenced code block, with the language its fence names ('' for none). Wrap its `<pre>` in CodeFrame for Copy. The
   * plain one is coloured by its language.
   */
  code?(lang: string, text: string): ReactNode;
  /** A link the page does not open as a web or mail one (`canvas:<id>`, `task:<id>`), inside text. */
  link?(href: string, children: ReactNode): ReactNode;
  /** Such a link alone in its paragraph: what stands in the paragraph's place (a canvas shown where it is linked). */
  card?(href: string, title: string): ReactNode;
  /**
   * Where an id the text names leads (`repo#12`, `KEY-12`), when the page knows; without it (or null), only
   * `owner/repo#12` is a link (to GitHub) and the others stay text.
   */
  ref?(r: Ref): string | null;
};

/** The words of inline marks, without the marks. */
const plain = (c: Inline[]): string => c.map(x => ("v" in x ? x.v : plain(x.c))).join("");

const inlines = (c: Inline[], parts?: MarkdownParts): ReactNode[] => {
  return c.map((x, i) => {
    switch (x.t) {
      case "text":
        return x.v;
      case "code":
        return <code key={i}>{x.v}</code>;
      case "strong":
        return <strong key={i}>{inlines(x.c, parts)}</strong>;
      case "em":
        return <em key={i}>{inlines(x.c, parts)}</em>;
      case "link": {
        const href = safeHref(x.href);
        if (href) {
          return (
            <a key={i} href={href} target="_blank" rel="noreferrer">
              {inlines(x.c, parts)}
            </a>
          );
        }
        const own = parts?.link?.(x.href, inlines(x.c, parts));
        return own ? <Fragment key={i}>{own}</Fragment> : <span key={i}>{inlines(x.c, parts)}</span>;
      }
      case "ref": {
        const href = safeHref(parts?.ref?.(x.ref) ?? refHref(x.ref) ?? "");
        return href
          ? (
              <a key={i} href={href} target="_blank" rel="noreferrer">
                {x.v}
              </a>
            )
          : (
              x.v
            );
      }
    }
  });
};

const blocks = (b: Block[], parts?: MarkdownParts): ReactNode[] => {
  return b.map((x, i) => {
    switch (x.t) {
      case "h": {
        const H = `h${Math.min(x.level + 2, 6)}` as "h3";
        return <H key={i}>{inlines(x.c, parts)}</H>;
      }
      case "p": {
        const only = x.c.length === 1 && x.c[0]!.t === "link" ? x.c[0]! : null;
        const card = only && !safeHref(only.href) ? parts?.card?.(only.href, plain(only.c)) : null;
        return card ? <Fragment key={i}>{card}</Fragment> : <p key={i}>{inlines(x.c, parts)}</p>;
      }
      case "list": {
        const L = x.ordered ? "ol" : "ul";
        return (
          <L key={i} className={x.ticks ? "ticks" : undefined}>
            {x.items.map((it, j) => {
              const tick = x.ticks?.[j];
              const sub = x.subs?.[j];
              const nested = sub ? blocks(sub, parts) : null;
              return tick
                ? (
                    <li key={j} className={tick.on ? "tick on" : "tick"}>
                      <label>
                        {/* Read-only: the box says how it stands, a click changes nothing. */}
                        <input type="checkbox" checked={tick.on} disabled readOnly />
                        <span>{inlines(it, parts)}</span>
                      </label>
                      {nested}
                    </li>
                  )
                : (
                    <li key={j}>
                      {inlines(it, parts)}
                      {nested}
                    </li>
                  );
            })}
          </L>
        );
      }
      case "quote":
        return <blockquote key={i}>{blocks(x.c, parts)}</blockquote>;
      case "code": {
        const own = parts?.code?.(x.lang, x.v);
        return own
          ? (
              <Fragment key={i}>{own}</Fragment>
            )
          : (
              <CodeFrame key={i} text={x.v}>
                <pre>
                  <Code lang={x.lang} text={x.v} />
                </pre>
              </CodeFrame>
            );
      }
      case "table": {
        const style = (n: number) => (x.align[n] ? { textAlign: x.align[n]! } : undefined);
        return (
          // Its own scroller: a wide table scrolls, the text around it does not.
          <div key={i} className="mag-table">
            <table>
              <thead>
                <tr>
                  {x.head.map((c, n) => (
                    <th key={n} style={style(n)}>
                      {inlines(c, parts)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {x.rows.map((r, j) => (
                  <tr key={j}>
                    {r.map((c, n) => (
                      <td key={n} style={style(n)}>
                        {inlines(c, parts)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case "hr":
        return <hr key={i} />;
    }
  });
};

/**
 * Task items (`- [ ] item`) show their boxes, read-only. `parts`: what the page draws itself (a diagram, a
 * canvas, a link to a task).
 */
export const Markdown = ({ text, className, parts }: { readonly text: string; readonly className?: string; readonly parts?: MarkdownParts }) => {
  return <div className={className ? `mag-md ${className}` : "mag-md"}>{blocks(parseMarkdown(text), parts)}</div>;
};
