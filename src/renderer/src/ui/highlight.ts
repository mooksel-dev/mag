// Code coloured by its language: highlight.js, loaded with the first block that names one. A block is coloured once the
// page has shown, in idle time, so a long chat opens without waiting for its colours. The markup is highlight.js's own,
// which escapes the text; nothing else of a block reaches innerHTML. Plain createElement, no JSX: node's tests load it
// as it is.
import type { HLJSApi } from "highlight.js";
import { createElement as h, useEffect, useState } from "react";

/** A block larger than this stays plain: colouring it would stall the page. */
export const HIGHLIGHT_MAX = 50_000;

/** A word this long is no code (a key, a hash, packed data), and highlight.js takes seconds over one. */
const LONG_WORD = /[\p{L}\p{N}_$.-]{500}/u;

let loading: Promise<HLJSApi> | null = null;
/** The common languages only: the whole set is several times the size. */
const loadHljs = (): Promise<HLJSApi> => (loading ??= import("highlight.js/lib/common").then(m => m.default));

/**
 * The code as highlight.js colours it (its own escaped markup). null for what stays plain: no language named, one it
 * does not know (it is not guessed: that is slow, and often wrong), a block too large or with a word too long.
 */
export const highlighted = (hljs: HLJSApi, lang: string, text: string): string | null => {
  if (!lang || text.length > HIGHLIGHT_MAX || !hljs.getLanguage(lang) || LONG_WORD.test(text)) return null;
  try {
    return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
};

/** The language a file's name tells: its ending, or the whole name where there is none (`Makefile`). */
export const fileLanguage = (name: string): string => name.slice(name.lastIndexOf(".") + 1).toLowerCase();

/** Blocks coloured already, by language and text: one drawn again (a chat opened again) is not coloured again. */
const COLOURED = new Map<string, string | null>();
/** How much of them is kept, in characters; the oldest go first. */
const COLOURED_MAX = 4_000_000;
let kept = 0;

const sizeOf = (key: string, html: string | null): number => key.length + (html?.length ?? 0);

/** Colours `text` unless it was coloured before, and keeps the result. */
const colour = (hljs: HLJSApi, lang: string, text: string, key: string): string | null => {
  const known = COLOURED.get(key);
  if (known !== undefined) return known;
  const html = highlighted(hljs, lang, text);
  COLOURED.set(key, html);
  kept += sizeOf(key, html);
  for (const [oldest, was] of COLOURED) {
    if (kept <= COLOURED_MAX || oldest === key) break;
    COLOURED.delete(oldest);
    kept -= sizeOf(oldest, was);
  }
  return html;
};

type Coloured = {
  /** highlight.js's markup of the block, or of its beginning while it is being written. */
  readonly html: string;
  /** What was written since: plain until its turn comes. */
  readonly rest: string;
};

type Done = { readonly lang: string; readonly text: string; readonly html: string | null };

/** A block's colours, once there are any; null while it is plain, and for one that stays plain. */
const useColoured = (lang: string, text: string): Coloured | null => {
  const key = `${lang}\n${text}`;
  const isPlain = !lang || text.length > HIGHLIGHT_MAX;
  const [done, setDone] = useState<Done | null>(null);
  useEffect(() => {
    if (isPlain || COLOURED.has(key)) return;
    let gone = false;
    let idle = 0;
    void loadHljs().then(
      (hljs) => {
        if (gone) return;
        idle = requestIdleCallback(
          () => {
            const html = colour(hljs, lang, text, key);
            if (!gone) setDone({ lang, text, html });
          },
          { timeout: 1000 },
        );
      },
      () => {},
    );
    return () => {
      gone = true;
      cancelIdleCallback(idle);
    };
  }, [key, isPlain, lang, text]);
  if (isPlain) return null;
  const html = COLOURED.get(key) ?? (done?.lang === lang && done.text === text ? done.html : null);
  if (html !== null) return { html, rest: "" };
  // A block that is being written grows: what is coloured stays so, and does not blink plain with every new line.
  return done?.html != null && done.lang === lang && text.startsWith(done.text) ? { html: done.html, rest: text.slice(done.text.length) } : null;
};

/** A block's `<code>`: plain at first, then coloured by `lang` (the fence's, or a file's ending; '' for none). */
export const Code = ({ lang, text }: { readonly lang: string; readonly text: string }) => {
  const coloured = useColoured(lang, text);
  return coloured === null
    ? h("code", { className: lang ? `language-${lang}` : undefined }, text)
    : h("code", { className: `hljs language-${lang}` }, h("span", { dangerouslySetInnerHTML: { __html: coloured.html } }), coloured.rest);
};
