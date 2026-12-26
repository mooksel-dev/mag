# How a topic remembers and coordinates

## The memory

The files are the memory: `context.md`, `decisions.md`, `state.md` and `backlog.md` of the topic. The chat is only its
voice, and a session under it can end, be compacted or start over without anything being lost.

- **Your words are kept.** Every message you send in a topic goes into a journal in `.mag/journal`, with the text it
  answered. It is only added to, stays on this computer (git ignores it), and outlives Claude Code's transcripts, which
  go after 30 days. At the start mag reads the transcripts again, so what you typed in the terminal or while mag was
  closed is there too. What mag, a schedule or another agent wrote is marked as such and never counts as yours. A long
  message of yours is typed into Claude Code key by key: a paste would be marked there as somebody else's text.
- **A decision is recorded where you say it.** The session calls mag's `record_decision` with the decision, the reason,
  a quote of yours and the topic it binds. mag looks the quote up in the journal, writes the entry and gives it an id
  (`^k3v9`). A session's own advice is not your decision, until you say yes to it.
- **Where it is needed.** What somebody has to know who opens the repository without mag goes into the list the
  repository keeps, `docs/decisions.md` or the one it has already; the session commits it with its work, mag commits
  nothing. How you work here (when to ask you, what you do yourself) stays in the topic's own `decisions.md` in `.mag`.
  The page shows both as one list. Your words themselves never go into the repository.
- **Whose it is.** Your decisions carry no mark. An important choice Claude had to make itself may be recorded too, with
  a small "Claude" beside it; your word always goes before it. In a repository several people commit to, a decision has
  the name of the one who made it.
- **Your newest word wins.** What a decision takes the place of leaves the list and goes to `decisions-history.md`. An
  older entry that is untrue only in a part stays without that part, in any topic; the receipt says "also changed", and
  its old words are in the history. For this the session is shown the closest older entries, whole, with each decision
  it records. What you turned down stays as one line under "Dropped", so that nobody offers it again. Undo brings back
  what was there.
- **The description stays true.** `context.md` is what every new session reads first. When something in it is not so any
  more, the session rewrites it whole (`write_context`); the chat shows which lines came and went, with Undo. With each
  decision the session sees the lines of the description and of the state that are closest to it, so that an old one is
  mended at once. After a topic gets another name, mag says where the old one still stands.
- **One thing in an entry.** Several decisions in one are sent back to be told apart, so that one can change, or be
  undone, without the others.
- **Nothing is passed over in silence.** A message no session has sorted (a decision, or none in it) comes back to one
  with its next turns, three times at most, and stands on the topic's page until somebody sorts it. In plan mode Claude
  writes nothing: what you settle there comes back once the plan is accepted or the mode is over.
- **What mag does not judge:** whether a sentence is a decision, and which ones it makes untrue, is the model's call. It
  can miss one or word it wrongly; that is what Change, Undo and the file itself are for.
- **Your edits stand.** Write in the files whatever you like, in any shape: mag reads headings, lists and paragraphs as
  they are and changes only the entry it was asked to.
- **Files you keep already** can be the topic's: when its working folder has `docs/decisions.md` or `docs/state.md`, the
  page offers to go on with them, as they are.

## When a chat fills up

A topic has one chat for as long as it lives, and Claude Code's conversation under it fills up. Claude Code then
compacts it: it writes a summary, keeps the last messages, and goes on. mag adds two things. The topic's files go in
again, so what was decided does not depend on the summary. And the session is told that the whole talk can be searched
(`read_session` with `find`, also from before a compaction or a `/clear`), and to look there before it says that it does
not know or asks you again. By itself it does not think of that.

*You decide when.* Claude Code compacts in the middle of a message, which then waits about a minute. **Compact**, under
the context ring, does it when it suits you; the chat says that it is being compacted, Stop breaks it off, and what you
send meanwhile goes in after it. From 200k tokens on (120k with a 200k window), once the last turn is over and nothing
is asked or still to come back, a line over the composer offers it. "Later" puts it away until the chat has taken 100k
tokens more or was compacted. mag never compacts by itself.

**The swap, built and switched off.** mag can also get ahead of the compaction: when the chat holds over 200k tokens and
nothing was said for a minute, it goes on in a fresh conversation in the same process, and you see one chat all along.

- *Only at a clean moment:* the last message has its answer, nothing runs in the background, nothing is asked, nothing
  lies unsent in the terminal, the session is not in plan mode. Otherwise nothing happens and Claude Code compacts as
  ever.
- *First the old session writes down what only it knows* with mag's own tools, in a turn the chat does not show: the
  messages nobody sorted, decisions, the state with what is open, promised and half thought through. If a message stays
  unsorted, or you write meanwhile, it stays where it is.
- *The new one starts* with the topic's files, the work the chat gave to others, and the last messages word for word
  (about 27,000 characters), with the same model, effort and permission mode. What you send during the change waits for
  it.
- *The chat is one:* its text, pictures, receipts with Undo, files and search go over the seam. A conversation mag
  leaves is copied to `.mag/journal/left`, since Claude Code deletes its transcripts after 30 days; Delete moves the
  copy to the Trash with the rest. A `/clear` of yours still begins anew and leaves its line in the chat.

*Why it is off.* On 76 real messages of one long chat, replayed with Opus, three runs each, six moments right after a
seam or eight messages later, judged blind (2026-12-24):

| | knows what was said and decided, of 100 | answer to the real next message, of 3 | wait for the first answer after the seam |
|---|---|---|---|
| the swap | 96 | 2.7 | 8 s |
| compaction, as it was | 88 | 3.0 | 57 s |
| compaction twice as often | 90 | 2.8 | 70 s |
| compaction and the line about looking it up, as it is now | 92 | 2.8 | 63 s |

The rule was set before the runs: at least 5 points ahead of every other way, and not behind on the next message. The
swap knows more, also where an entry in the topic's files had gone untrue, because it looks things up. But it forgets
how the work was done (that the session itself had created a key in the browser the last time), which a summary keeps,
and one line gives compaction part of its lead for nothing.

`MAG_RENEW=1` switches the swap on for one run of mag, `MAG_RENEW_AT` (tokens) and `MAG_RENEW_QUIET_MS` set
when; `RENEWS` in `src/main/renewal.ts` is the switch itself.

## How a topic coordinates

- **Open sessions hear what changed.** When a decision or a rule changes in the topic or above it, each session that
  works by it gets the difference with its next tool result, or with your next message when it is idle: the lines that
  changed, not the whole file, and never what it changed itself. Nobody is woken for that.
- **Work comes back by itself.** When a session that another one started ends its turn, mag tells the one that gave the
  work, with its last words, also when you answered or wrote something there meanwhile. Ends within twenty seconds go
  together, in one turn. That session writes to you when what you asked for is ready, when you have to decide, or when
  something does not agree; otherwise it says nothing, and only a line names the work that finished. What you ask for
  in a session it started wakes nobody, nor does work you stopped: it learns of both with your next message there. A
  session you began yourself has only you to tell, with its mark. What you have typed in a terminal and not sent is put
  aside for that moment and comes back. Ends that came while mag was closed are found when it opens.
- **Sessions know of each other.** Each starts with a list of the others that are open in its topic and below it, with
  how they stand and what they said last.
- **How the work stands is never written down.** The page and the context a session gets read it off the sessions as
  they are, so `state.md` holds only what the topic itself knows.
- **An exception.** A decision in a topic against a rule from above holds only there. Under your message you can leave
  it so (Only here) or have it take the rule's place for every topic (Everywhere). Until you pick it is an exception,
  and nothing waits.
- **Two that do not agree.** When two topics' decisions exclude each other, or a yes of yours rested on something
  untrue, the session puts both before you with their dates and says which it would keep. You pick one, or both; the
  other goes to the history. The question stands in the chat and on the pages of both topics, and the work goes on
  meanwhile. mag does not look for such pairs by itself: a session finds them as it works.
- **Changed without mag.** When `decisions.md` was edited in another program, or by a session past mag's tool, a line on
  the page says what was added, reworded or gone since you last looked, and puts any of it back. What the file says
  holds either way.
