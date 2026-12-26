import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatItem } from '../shared/transcript.ts'
import { journalDir } from './workspace.ts'

// Copies of conversations the harness would delete some weeks after their last line: those mag left because they were
// full, for the chat of a topic goes on for longer than that, and what the runs of schedules said, for their history.
// They stand beside the journal, which git ignores: these are the person's own words, for this computer.

const DIR = 'left'

export const createLeft = (root: string) => {
  const dir = join(journalDir(root), DIR)
  const pathOf = (conversation: string): string => join(dir, `${conversation}.json`)
  /** A conversation that was left does not change any more. */
  const known = new Map<string, readonly ChatItem[]>()

  return {
    keep: (conversation: string, items: readonly ChatItem[]) => {
      mkdirSync(dir, { recursive: true })
      writeFileSync(pathOf(conversation), JSON.stringify(items))
      known.set(conversation, items)
    },
    read: (conversation: string): readonly ChatItem[] => {
      const before = known.get(conversation)
      if (before) return before
      const file = pathOf(conversation)
      const items = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as readonly ChatItem[]) : []
      known.set(conversation, items)
      return items
    },
    fileOf: (conversation: string): string | null => (existsSync(pathOf(conversation)) ? pathOf(conversation) : null),
  }
}
