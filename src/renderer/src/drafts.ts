import React from "react";
import { sameWords } from "../../shared/journal.ts";
import { picturesIn } from "../../shared/pictures.ts";

// What is typed and not sent yet, kept per place (a session, a topic, a new child) while the window lives, so looking
// at something else loses nothing. A page can put a message there for the person to send.

const texts = new Map<string, string>();
const listeners = new Set<() => void>();

export const setDraft = (key: string, text: string) => {
  texts.set(key, text);
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useDraft = (key: string): readonly [string, (text: string) => void] => {
  const text = React.useSyncExternalStore(subscribe, () => texts.get(key) ?? "");
  return [text, next => setDraft(key, next)];
};

/** The pictures put to a message not sent yet, by the same places. */
const pictures = new Map<string, readonly string[]>();
const NONE: readonly string[] = [];

export const setPictures = (key: string, change: (paths: readonly string[]) => readonly string[]) => {
  pictures.set(key, change(pictures.get(key) ?? NONE));
  for (const listener of listeners) listener();
};

export const usePictures = (key: string): readonly string[] => React.useSyncExternalStore(subscribe, () => pictures.get(key) ?? NONE);

/** What is marked for a question and not sent: the answer picked, and their own words; null while there is no field for those. */
export type Picked = { readonly option: string; readonly own: string | null };

const picks = new Map<string, Readonly<Record<string, Picked>>>();
const NO_PICKS: Readonly<Record<string, Picked>> = {};

export const setPick = (session: string, need: string, pick: Picked | null) => {
  const { [need]: _, ...others } = picks.get(session) ?? NO_PICKS;
  picks.set(session, pick && (pick.option || pick.own !== null) ? { ...others, [need]: pick } : others);
  for (const listener of listeners) listener();
};

export const usePicks = (session: string): Readonly<Record<string, Picked>> => React.useSyncExternalStore(subscribe, () => picks.get(session) ?? NO_PICKS);

/** A message sent from a chat that its transcript does not have yet; `known`: what the person had said there before. */
export type Pending = { readonly text: string; readonly known: ReadonlySet<string> };

const sent = new Map<string, readonly Pending[]>();
const NOTHING: readonly Pending[] = [];

export const setSent = (session: string, messages: readonly Pending[]) => {
  if (messages.length === 0 && !sent.get(session)?.length) return;
  sent.set(session, messages);
  for (const listener of listeners) listener();
};

export const useSent = (session: string): readonly Pending[] => React.useSyncExternalStore(subscribe, () => sent.get(session) ?? NOTHING);

/** Puts a message that was stopped before its answer began into the chat's box again, over what is written there. */
export const giveBack = (session: string, message: string) => {
  const key = `session:${session}`;
  const { text, pictures: paths } = picturesIn(message);
  setSent(session, (sent.get(session) ?? NOTHING).filter(p => sameWords(p.text) !== sameWords(message)));
  setPictures(key, now => [...paths, ...now]);
  setDraft(key, [text, texts.get(key) ?? ""].filter(part => part.trim()).join("\n"));
};

export const focusComposer = () =>
  requestAnimationFrame(() => {
    const field = document.querySelector<HTMLTextAreaElement>(".composer textarea");
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  });
