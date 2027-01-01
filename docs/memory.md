# How a topic remembers and coordinates

## The memory

The files are the memory: `context.md`, `decisions.md`, `state.md` and `backlog.md` of the topic. Any of its
sessions can end, be compacted or start over without anything being lost. The last line of the topic's page, "What
sessions here know", opens the decisions and the state.

- **Your words are kept.** Every message you send in a topic goes into a journal in `.mag/journal`, with the text it
  answered. It is only added to, stays on this computer (git ignores it), and outlives Claude Code's transcripts. At the
  start mag reads the transcripts again, so what you typed in the terminal or while mag was closed is there too. What
  mag, a schedule or another agent wrote is marked as such and never counts as yours. A long message of yours is typed
  into Claude Code key by key: a paste would be marked there as somebody else's text.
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
  mended at once. After a topic gets another name, mag tells the next of its sessions that does something where the old
  one still stands.
- **The state says how old it is.** Each session that starts is given `state.md` whole, up to about 18,600 characters,
  with when it was written, by which session while nobody wrote there past mag, and how many sessions of the topic
  ended a turn since. A session may make it as long as it wants, and hears once what that costs when it goes over 4,800
  characters, whether it wrote with `write_state`, Edit, Write or a command it ran meanwhile: every session reads all
  of it, so details and what is finished belong in a file of their own that the state names. When a session rewrote it
  with `write_state`, the chat shows which lines came and went, with Undo as long as nobody wrote there since.
- **A session reads and records by one topic.** It is the one the session last started in. When you move it, both change
  together, once it starts again ([moving](guide.md#the-window)): until then it hears what changes in the topic it started
  in, and a decision it records without naming a topic goes there. The description or the state, which it writes whole, it
  has to name the topic for until then, or nothing is written. When the topic it started in is deleted meanwhile, it
  records nothing without naming one. What it starts, a session or a schedule, goes where it stands.
- **What a session does not have is named.** mag counts as known to a session only what stood in the parts it was given,
  what it was told since and what it wrote itself. A long list of decisions ends with how many are there by their first
  words and how many not at all. One that was left out is told whole when it changes, and so are those closest to what a
  session is asked: with your message, or with work another session gives, come up to 1,500 characters of the decisions
  most like it that the session has not whole, each once. mag goes by the words they share, so it can miss one: the
  whole list is a file away. A decision always comes with the headings it stands under and with its kind. When either
  changes in the file, an open session is told what became of it: "turned down now", "only leaned to now", "holds
  again", or "now under" another heading. What a heading means for it mag does not guess. A session cannot write over a
  state or a description it has not got whole: it is shown what the file says first.
- **A file that cannot be read is not an empty one.** When a `context.md` names a file for the decisions, the state or
  the backlog and it is not there now, as on another branch, or a file does not open, the topic's page and the
  sessions that start say "Cannot be read now" with its path. An open session is told once. Nothing in it counts as
  gone, and once it is back, the sessions hear what changed in it. While its folder is not there, no session writes the
  state or a decision there: mag refuses with the path, instead of making a new folder in the place of one that is away.
- **A complaint is no decision.** When you say what is wrong or missing, the session is told to record what you want
  to be so in the end, and a way to it only when you named that way yourself. A way it worked out from your complaint is
  its proposal until you take it up.
- **One thing in an entry.** Several decisions in one are sent back to be told apart, so that one can change, or be
  undone, without the others.
- **Nothing is passed over in silence.** A message no session has sorted (a decision, or none in it) comes back to its
  session with the next turns, or to another one that starts in the topic, three times at most, and stands
  under the topic's decisions until somebody sorts it. One that settles several things is sorted once the
  session says that nothing more is in it: until then it comes back with what is recorded already, and the session adds
  the rest, also when it was cut off in between. Only a time it was really put before a session counts; when more wait
  than there is room for, those that came up least go first. In plan mode Claude writes nothing, and mag's own tools for
  the memory refuse: what you settle there comes back once the plan is accepted or the mode is over.
- **What mag does not judge:** whether a sentence is a decision, and which ones it makes untrue, is the model's call. It
  can miss one or word it wrongly; that is what Change, Undo and the file itself are for.
- **Your edits stand.** Write in the files whatever you like, in any shape: mag reads headings, lists and paragraphs as
  they are and changes only the entry it was asked to.
- **Files you keep already** can be the topic's: when its working folder has `docs/decisions.md` or `docs/state.md`, the
  page offers to go on with them, as they are.

## When Claude Code deletes a transcript

Claude Code deletes a conversation's transcript 30 days after its last change (`cleanupPeriodDays` in its settings). mag
keeps a copy of its own, so the conversation still reads in its chat and through `read_session`, and ⌘K finds what was
said in it. You do nothing for it. mag copies every session's conversations from the first time it opens the workspace,
in the background, the one silent longest first, and says so once, on the workspace's page.

- **What is kept:** your messages, the answers, the commands you ran yourself, what you answered to a question or a
  plan, also when two decisions exclude each other, the notes on the way (a compaction with Claude Code's summary, a
  stop, a failure, a task that ended), and one line for each step: which tool, on which file, what for, and whether it
  worked. Of a step that made a pull request its address is kept too, so that it still stands under "Came out". **Not
  kept:** what else a step was given and what came back from it, edits, drawings, pictures pasted in the terminal, and
  the conversations of agents a session sent. Such a copy is small: the talk of a transcript of 20 MB takes about 100
  KB.
- **Where:** in `.mag/journal/copies`, on this computer only. git ignores it, and only your account can read it; mag sees
  to that again each time it opens, for copies that came here with a workspace. What was said can hold secrets, as the
  transcripts can.
- **When:** as a turn ends, when a session begins to wait for you, as you close the session, every ten minutes at most in
  a long turn, and when mag opens. What you went back from does not come back with the copy.
- **How it is removed:** delete the session, or its topic: its copies go to the Trash with the rest of it. Closing a
  session keeps them, and so does time.
- **What the chat says:** a part of which Claude Code has nothing any more stands under "From mag's copy: steps without
  what they did, no drawings". Where neither is left it says "Nothing is left of what was said here". When mag cannot
  read or write a copy, a line says so and why; one it cannot read it leaves as it is.
- **It is to read, not to go on from.** A session whose transcript is gone begins a new conversation with your next
  message, and is told where to look up the old one. The end of its chat says so before you write.

## When a session fills up

A long session fills Claude Code's context. Claude Code then compacts it: a summary takes the place of what was said,
the last messages stay word for word, and the work goes on. On a Claude subscription it writes the summary in the
background while there is still room, so nothing waits for it. mag never compacts by itself and changes no setting of
it. It adds five things:

- **What to keep.** As the summary is begun, mag asks for what stands in no file, under one heading, "In no file": why
  something was chosen, what was tried and dropped, what was promised and not done yet, and what you said in passing
  about how you want things done.
- **What to put away.** Right after it the session is asked, once, to write these down where they last: as decisions, in
  the state, in a file the state names; when it plans, as soon as the mode is over. mag does not check that it was done.
- **The topic's files go in again,** so what was decided does not depend on the summary.
- **All your messages that were not sorted yet come back,** whole as long as they fit, else as much of each as there is
  room for, so a decision in one of them can still be recorded.
- **The whole talk can be searched** (`read_session` with `find`, also from before a compaction or a `/clear`). The
  session is told to look there before it says that it does not know or asks you again: by itself it does not think of
  that.

**Compact**, under the context ring, does it when you say so. It can take a minute or more and leaves less of the talk
than Claude Code's own, so there is seldom a reason to. The chat says that it is being compacted, Stop breaks it off,
and what you send meanwhile goes in after it.

## How a topic coordinates

- **Open sessions hear what changed.** When a decision or a rule changes in the topic or above it, each session that
  works by it gets the difference with its next tool result, or with your next message when it is idle: the lines that
  changed, not the whole file, and never what it changed itself. Nobody is woken for that.
- **Work comes back by itself.** When a session is done with work another one gave it, mag tells the one that gave it,
  with its last words and the first words of what it was asked, whatever you wrote there meanwhile. Every piece of work
  has a report of its own: two given to one session come back as two, also when one turn answered both. A turn belongs
  to what began it or was taken in its middle: given work, something that work had left running, or a session below it
  that is done, which is for the work that part was given for. A turn you began is yours. A session is done with its
  work once nothing is left that brings it back by itself: an agent it sent, or a session it gave a part to. A command,
  a monitor or a timer may run for good, so it holds no report back; the report names it, and when it ends after all,
  its turn is reported too. When the process of a session goes (you close or delete it, it starts again to go by another
  topic, or it ends by itself), the work that goes with it is reported as stopped, also when only an agent of the
  session was still at it. What goes on is not: a message that waited there goes to the next process, and work that
  waits for a session below comes back when that one is done, unless the session is deleted. A session the usage limit
  broke off is still at its work as long as it is to go on by itself; that it stopped is reported only when it does not.
  One the limit stopped is not woken by work it gave out while the limit stands for its model, for Claude Code would
  only refuse that turn: what ended comes along when it goes on, or with your next message there, and else wakes it when
  the limit is over or it has another model. After Don't it waits for your message, or for work that ends after the
  limit. A report waits while you write in that session, and not while it is at other given work. Ends within twenty
  seconds go together, in one turn. That session writes to you when what you asked for is ready, when you have to
  decide, or when something does not agree; otherwise it says nothing, and only a line names the work that finished.
  What you ask for in a session it started wakes nobody, also when you answer a question its work ended with, nor does
  work you stopped: it learns of both with its next step, in a short line beside the reports. In a session it did not
  start, what you ask for reaches nobody. A session you closed is not woken: the report stands on its topic's page,
  under Unread, leads to where it was said, and is told once you write to that session or open it again, or once you
  continue from it in a new one; Don't pass it on takes it off the page untold. One you deleted is told nothing, and
  what a deleted session had not told goes to the one that gave it the work. A session you began yourself has only you
  to tell, with its mark. What you have typed in a terminal and not sent is put aside for that moment and comes back.
  Ends that came while mag was closed are found when it opens.
- **Whoever gives work out coordinates it.** A topic has no chat above its sessions: the session you asked for the whole
  thing gives parts to others, looks at what comes back, and keeps the topic's files true.
- **You can go on from closed work without carrying it over.** Continue in a new session, on a closed session or on a
  waiting report, starts one in the same topic whose first message is only what you typed. Beside that it is given the
  last answer of the closed session, or the report, word for word up to 8,000 characters, with who said it and when; the
  rest it can look up. When something was going as that one was closed (a turn, agents, a server), it is told what was
  going and when that was, and that nobody knows how far it had got. Its box starts with that one's model, effort and
  permission mode, but never with Bypass, which is yours to pick. From a report it takes that one piece of work over. It
  starts from the report you picked, also when a later one of the same work comes meanwhile; that one, and what comes
  after it, is told to the new session, and not to the closed one when you open it again.
- **A new session can take over coordination.** For a closed session that gave work or has open child sessions, mag
  first shows what it said last, its open child sessions, the work it still waits for, and behind a line what the
  reports said that it already got. All its unfinished work is to report to the new one; you untick what is not, and the
  line above the box says how much goes over, as "3 child sessions, 1 of 2 pieces of work". Its child sessions stand
  under the new session, and your words in that one count for them too. Work you unticked reports to the closed session
  as before, and work another session gave is not touched. All of it counts once Claude has the first message: a draft
  you leave, or a start that fails, changes nothing. Opening the closed one again takes nothing back. Its agents and
  commands are not started again. If you delete the new session, what it took over goes back.
- **Sessions know of each other.** Each starts with a list of the others that are open in its topic and below it, with
  how they stand, and not with what they said last or proposed: that is settled in the session itself.
- **How the work stands is never written down.** The page and the context a session gets read it off the sessions as
  they are, so `state.md` holds only what the topic itself knows.
- **An exception.** A decision in a topic against a rule from above holds only there. Under your message you can leave
  it so (Only here) or have it take the rule's place for every topic (Everywhere). Until you pick it is an exception,
  and nothing waits.
- **Two that do not agree.** When two topics' decisions exclude each other, or a yes of yours rested on something
  untrue, the session puts both before you with their dates and says which it would keep. You pick one, or both; the
  other goes to the history. The question stands in the chat of the session that asked; the pages of both topics have a
  line that leads to it. The work goes on meanwhile. mag does not look for such pairs by itself: a session finds them as
  it works.
- **Changed without mag.** When `decisions.md` was edited in another program, or by a session past mag's tool, a line on
  the page says what was added, reworded or gone since you last looked, and puts any of it back. What the file says
  holds either way.
