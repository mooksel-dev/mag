import React from 'react'

// What is typed and not sent yet, kept per place (a session, a topic, a new child) while the window lives, so looking
// at something else loses nothing. A page can put a message there for the person to send.

const texts = new Map<string, string>()
const listeners = new Set<() => void>()

export const setDraft = (key: string, text: string) => {
  texts.set(key, text)
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export const useDraft = (key: string): readonly [string, (text: string) => void] => {
  const text = React.useSyncExternalStore(subscribe, () => texts.get(key) ?? '')
  return [text, (next) => setDraft(key, next)]
}

/** The pictures put to a message not sent yet, by the same places. */
const pictures = new Map<string, readonly string[]>()
const NONE: readonly string[] = []

export const setPictures = (key: string, change: (paths: readonly string[]) => readonly string[]) => {
  pictures.set(key, change(pictures.get(key) ?? NONE))
  for (const listener of listeners) listener()
}

export const usePictures = (key: string): readonly string[] => React.useSyncExternalStore(subscribe, () => pictures.get(key) ?? NONE)

export const focusComposer = () =>
  requestAnimationFrame(() => {
    const field = document.querySelector<HTMLTextAreaElement>('.composer textarea')
    field?.focus()
    field?.setSelectionRange(field.value.length, field.value.length)
  })
