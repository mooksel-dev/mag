import type { ChatItem } from './transcript.ts'

// The chat of a topic goes on for as long as the topic does; the harness's session under it does not. When one is nearly
// full, mag has it write down what only it knows, and the chat goes on in a fresh one (main/renewal.ts). The person sees
// neither: here is the message that asks for it, and what takes that turn out of the chat again.

export const HANDOVER_MARK = 'mag: this session is nearly full. Nobody typed this message.'

/** The message with which mag has a session write down what it knows. */
export const isHandover = (text: string): boolean => text.includes(HANDOVER_MARK)

/** `unsorted`: the lines of the messages nobody has looked at for a decision. `stateMax`: how long the state may be. */
export const handoverText = (unsorted: readonly string[], stateMax?: number): string =>
  [
    HANDOVER_MARK,
    '',
    'The next message of the person goes to a fresh session that takes this chat over. It gets the topic\'s files, the lists of decisions, the work under the topic, and the last messages word for word. Of everything before those it knows only what the files say. So write down now what it will need, for someone who was not here:',
    '- record_decision for each thing the person settled, turned down or leaned to that is in no list yet.',
    ...(unsorted.length > 0
      ? ['- These messages of theirs were not sorted yet. What one settles goes into record_decision, with its id as `message`; the ids of all the others go to no_decision:', ...unsorted.map((l) => `  ${l}`)]
      : []),
    `- write_state, the whole text anew${stateMax ? `, ${stateMax} characters at most` : ''}. Besides what is done, open and next: what the person asked for and did not get yet; what you proposed or promised and they did not answer; what is half thought through, and which way it leaned; what was found out and stands in no file (numbers with what they measure, causes, names, paths, what was tried and did not work). Whole facts, not "as discussed". What stands in the decisions needs no second place there, and what is over and settled can go.`,
    'Use only these tools of mag, and start nothing new. The person does not see this turn: the whole answer is: Nothing needed.',
  ].join('\n')

/** Puts two statements before the person: that stays theirs to see, whatever turn it was asked in. */
const ASKS_PERSON = 'mcp__mag__ask_which_holds'

/** The conversation without the turns in which a session wrote down what it knew. `asked`: with the messages that began them. */
export const withoutHandovers = (items: readonly ChatItem[], asked = false): readonly ChatItem[] => {
  if (!items.some((i) => i.kind === 'user' && isHandover(i.text))) return items
  let inside = false
  return items.filter((item) => {
    if (item.kind === 'user' && isHandover(item.text)) {
      inside = true
      return asked
    }
    // The person wrote in the middle of it: from there on it is their turn.
    if (item.kind === 'user' || item.kind === 'command') inside = false
    return !inside || (item.kind === 'tool' && item.name === ASKS_PERSON)
  })
}
