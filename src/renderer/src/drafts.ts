import React from "react";
import { sameWords } from "../../shared/journal.ts";
import { keptText, readKept, type Written } from "../../shared/kept-drafts.ts";
import { picturesIn } from "../../shared/pictures.ts";

// What is typed and not sent yet, kept per place (a session, a topic, a new child), so looking at something else loses
// nothing, and neither does quitting the app. A page can put a message there for the person to send.

const KEPT_KEY = "mag.drafts";
/** Typing writes them down once it rests for this long. */
const KEEP_MS = 300;

/** By place, the one written last at the end. */
const DRAFTS = new Map(readKept(localStorage.getItem(KEPT_KEY)));
const NOTHING_WRITTEN: Written = { text: "", pictures: [] };
const LISTENERS = new Set<() => void>();

const subscribe = (listener: () => void) => {
  LISTENERS.add(listener);
  return () => void LISTENERS.delete(listener);
};

const writtenAt = (key: string): Written => DRAFTS.get(key) ?? NOTHING_WRITTEN;

/** A message taken into the box to say it in other words is not a draft: what stood there before is. */
const keep = () => localStorage.setItem(KEPT_KEY, keptText(new Map([...DRAFTS].map(([key, written]) => [key, asideAt(key) ?? written]))));
let keeping: ReturnType<typeof setTimeout> | undefined;
window.addEventListener("pagehide", keep);

const write = (key: string, written: Written) => {
  DRAFTS.delete(key);
  DRAFTS.set(key, written);
  clearTimeout(keeping);
  keeping = setTimeout(keep, KEEP_MS);
  for (const listener of LISTENERS) listener();
};

export const setDraft = (key: string, text: string) => write(key, { ...writtenAt(key), text });

export const useDraft = (key: string): readonly [string, (text: string) => void] => {
  const text = React.useSyncExternalStore(subscribe, () => writtenAt(key).text);
  return [text, next => setDraft(key, next)];
};

/** The pictures put to a message not sent yet, by the same places. */
export const setPictures = (key: string, change: (paths: readonly string[]) => readonly string[]) => write(key, { ...writtenAt(key), pictures: change(writtenAt(key).pictures) });

export const usePictures = (key: string): readonly string[] => React.useSyncExternalStore(subscribe, () => writtenAt(key).pictures);

/** What is written for a topic's next session and not sent goes with the topic, when that one is moved. */
export const moveDrafts = (keyNow: (key: string) => string) => {
  for (const [key, written] of [...DRAFTS]) {
    if (keyNow(key) === key) continue;
    DRAFTS.delete(key);
    write(keyNow(key), written);
  }
};

/** What the message being written is to an earlier one: an answer to it, or what is said in its place. */
export type Aim =
  | { readonly kind: "reply"; readonly quote: string }
  | {
    /** A message of the person's in other words, or another one after an answer. */
    readonly kind: "edit" | "back";
    /** The first message that leaves the conversation. */
    readonly message: string;
    /** The files as they were then too. */
    readonly files: boolean;
    /** What stood in the box before it was taken for this. */
    readonly aside?: Written;
    /** Why it did not work when it was sent. */
    readonly why?: string;
  };

const AIMS = new Map<string, Aim>();
const asideAt = (key: string): Written | undefined => {
  const aim = AIMS.get(key);
  return aim && aim.kind !== "reply" ? aim.aside : undefined;
};

export const setAim = (key: string, aim: Aim | null) => {
  if (aim) AIMS.set(key, aim);
  else AIMS.delete(key);
  for (const listener of LISTENERS) listener();
};

export const useAim = (key: string): Aim | null => React.useSyncExternalStore(subscribe, () => AIMS.get(key) ?? null);

/** Lets go of it: the box is as it was. */
export const cancelAim = (key: string) => {
  const aim = AIMS.get(key);
  if (aim && aim.kind !== "reply" && aim.aside) write(key, aim.aside);
  setAim(key, null);
};

export const aimReply = (key: string, quote: string) => {
  cancelAim(key);
  setAim(key, { kind: "reply", quote });
};

/** The next message goes behind an answer: what is written already may be it. */
export const aimBack = (key: string, message: string) => {
  cancelAim(key);
  setAim(key, { kind: "back", message, files: false });
};

/** Takes a message of the person's into the box; what stood there comes back once it is sent or let go of. */
export const aimEdit = (key: string, message: string, words: string, more: Partial<Pick<Extract<Aim, { readonly kind: "edit" | "back" }>, "kind" | "files" | "why">> = {}) => {
  cancelAim(key);
  const aside = writtenAt(key);
  write(key, picturesIn(words));
  setAim(key, { kind: "edit", message, files: false, aside, ...more });
};

/** What is marked for a question and not sent: the answer picked, and their own words; null while there is no field for those. */
export type Picked = { readonly option: string; readonly own: string | null };

const PICKS = new Map<string, Readonly<Record<string, Picked>>>();
const NO_PICKS: Readonly<Record<string, Picked>> = {};

export const setPick = (session: string, need: string, pick: Picked | null) => {
  const { [need]: _, ...others } = PICKS.get(session) ?? NO_PICKS;
  PICKS.set(session, pick && (pick.option || pick.own !== null) ? { ...others, [need]: pick } : others);
  for (const listener of LISTENERS) listener();
};

export const usePicks = (session: string): Readonly<Record<string, Picked>> => React.useSyncExternalStore(subscribe, () => PICKS.get(session) ?? NO_PICKS);

/**
 * A message sent from a chat that its transcript does not have yet; `known`: what the person had said there before;
 * `instead`: the first message that leaves the conversation for it.
 */
export type Pending = { readonly text: string; readonly known: ReadonlySet<string>; readonly instead?: string };

const SENT = new Map<string, readonly Pending[]>();
const NOTHING: readonly Pending[] = [];

export const setSent = (session: string, messages: readonly Pending[]) => {
  if (messages.length === 0 && !SENT.get(session)?.length) return;
  SENT.set(session, messages);
  for (const listener of LISTENERS) listener();
};

export const useSent = (session: string): readonly Pending[] => React.useSyncExternalStore(subscribe, () => SENT.get(session) ?? NOTHING);

/** Puts a message that was stopped before its answer began into the chat's box again, over what is written there. */
export const giveBack = (session: string, message: string) => {
  const key = `session:${session}`;
  const { text, pictures: paths } = picturesIn(message);
  setSent(session, (SENT.get(session) ?? NOTHING).filter(p => sameWords(p.text) !== sameWords(message)));
  setPictures(key, now => [...paths, ...now]);
  setDraft(key, [text, writtenAt(key).text].filter(part => part.trim()).join("\n"));
};

export const focusComposer = () =>
  requestAnimationFrame(() => {
    const field = document.querySelector<HTMLTextAreaElement>(".composer textarea");
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  });
