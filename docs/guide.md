# Guide

How mag looks and what each part does. The memory of a topic and how its sessions work together have
[a page of their own](memory.md).

## The idea

- **One workspace for all your work.** It is a folder you choose, usually the one that holds your repositories, and each
  repository is a topic in it. mag is not opened once for every repository, as an editor is: it has one workspace at a
  time, and going to another one stops the sessions in the one you leave.
- **Topics are folders.** Each topic is a folder under the workspace's `.mag/topics` with a
  `context.md`, nested as deep as you like. The tree in mag is that folder tree, read from disk and watched for
  changes.
- **A topic is a page, and the talk is in sessions.** A click on a topic opens its page: what needs you, what is
  new, what goes on. What you write in the box under it starts a session there, in the topic's working folder (its
  repository).
- **A session is a piece of work that lasts.** Only you open and close them: with a click, or by saying so in one. It
  does the work itself or gives parts of it to other sessions, and then what they come to goes back to it. One that
  thinks another is needed proposes it, with a button. Small errands go to agents inside the session. mag never stops a
  session by itself, with one exception: when a schedule starts a run, its earlier runs make room (see
  [Schedules](#schedules)). When you quit mag in the middle of work, that work goes on by itself once
  you open mag again; a session that was done goes on with your next message (`claude --resume`).
- **A session can have children.** `+` on a session starts one beside it: clean (it gets the topic's context and where
  to read its parent's conversation: the transcript while Claude Code has it, and `read_session` for what Claude Code has
  deleted) or a fork that begins with the parent's whole conversation (`--fork-session`). A
  fork is told where it begins: what stands above that point was said, done and asked by its parent, and the parent's
  open questions and unfinished work stay with the parent. A session whose transcript
  Claude Code has deleted cannot be forked.
- **The topic remembers.** What you decide in any of its sessions is written at once into the
  list of decisions it belongs to, resting on your own words. See [the memory](memory.md#the-memory).
- **It keeps its work together.** Open sessions are told when a decision they work by changes, and work that ends comes
  back to the session that gave it. See [how a topic coordinates](memory.md#how-a-topic-coordinates).
- **Context goes in through the harness's own hooks.** `SessionStart` hooks, one for each part, hand the session what
  holds for it: the topic, how work goes in mag, the rules and decisions of the topics above, the topic's own
  decisions, its state, and what else is open. They run on startup, resume, `/clear` and compaction. After a
  compaction they also say that the rest of the talk is not lost, and with which tool to look it up; before it, a
  `PreCompact` hook says what the summary has to keep, and after it the session is asked to put that away in files.
- **Status comes from hooks too.** `UserPromptSubmit`, `PostToolUse`, `PermissionRequest`, `Stop`, `StopFailure`,
  `Interrupt`, `Notification`, `PreCompact`, `PostCompact` and `SessionEnd` tell mag whether a session works, needs you
  (a permission, a question, a plan), ended its turn, broke off on an error or compacts its conversation.
- **Schedules start sessions by themselves.** A schedule is a file in its topic: when, and the first message of the
  session it starts then.
- **An agent can do in mag what you can:** list and start sessions, make topics and schedules, add connectors. Ask any
  session for it.

## The first start

- **The first screen** says that there is one workspace, shows what a folder with repositories becomes, and asks for
  that folder. Repositories that lie in different places need no common folder: choose any folder, and give each topic
  its own working folder.
- **mag looks at the folder you chose before it opens it,** and says what it becomes:
  - *A folder with repositories* becomes the workspace, and each repository right inside it that you leave ticked
    becomes a topic whose sessions run in that repository, with its rules, skills and files.
  - *One repository* is what an editor would open. mag says so, and when the folder above holds more repositories it
    offers that one instead. "Use it anyway" stays: when all your work is one repository, it is your workspace, and
    its topics are the parts of it.
  - *A folder inside a workspace* is offered as a topic of that workspace, not as a second one.
  - *A folder that is a workspace already* opens as it is.
- mag adds a `.mag` folder to the workspace and changes nothing else in it.
- **Another workspace** is opened from the menu of the workspace's name ("Open another workspace…"), the same way. mag
  remembers one workspace, the one it opened last.
- **Workspaces that were made one for each repository come together.** A repository that is a workspace of its own is
  marked so in the list, and comes in with all that is in it: its own topic becomes the topic, its topics stand under
  it, its sessions are listed there and go on in the folders they ran in, and what you decided stays decided. A
  workspace that lies inside another one is brought in the same way when you choose it. Its old `.mag` folder goes to
  the Trash once everything is carried over.
- **In a workspace that would be a topic of a larger one** (one repository with more beside it, or a workspace inside
  another), one line on the workspace's page says so and leads there. "Not now" takes the line away for good; so does
  "Open … as it is" when mag says the same as you choose it.

## The window

- **The tree** on the left holds topics (branches) and their sessions (leaves). A topic has a folder and a bold name;
  the folder is open or shut as the topic is, and under the pointer it turns into the arrow that folds it. A session has
  one of the marks below, or none. Every topic is always there, in your order; one with no open session in it or below
  is dimmer. A session stands under the one that started it, a run of a schedule under its topic with a clock. Rows stay
  where they are when a status changes. A folded topic shows the marks of what is inside it, also of an older run of a
  schedule that stopped or was not read, and how many open sessions it hides, as "+2".
  The tree is about a quarter of the window wide, from 264 to 344 points, until you drag its edge; a double-click on
  the edge goes back to that.
  Tab leads into the tree, to the row of what you have open or else to the first one; ↑ and ↓ walk the rows, and Enter
  opens one.
- **Which sessions are listed** is the switch above the tree; it hides no topic. Day lists those that were active in the
  last 24 hours. Last 15 lists the open sessions you wrote in last, fifteen at most, by your own last message and not by
  Claude's. (The two are there to be compared; one of them will go.) Both add every session that works, needs you, has
  stopped or has something you have not read, however old. Older runs of a schedule that stopped or were not read have
  no row of their own: the latest run is listed with their number, as "+2". An open session that is there only because a
  listed one stands under it is dimmer. How many more open sessions a topic has is a line under those that are listed,
  "7 more…": a click lists them too. A topic with none listed and no topics under it is shut, with their number on its
  row: its arrow lists them all. Either holds until you fold the topic or press the switch again. A session that would
  leave the list stays while you have it open, while the pointer is over the tree, and while its menu or the field for
  its name is open. All lists every session with the time since it was last used. A closed one is dimmer and says so in
  its row; Day and Last 15 list it only while you have it open. In all three a session whose parent was closed, deleted
  or moved to another topic stands by itself, until a new session takes it over.
- **Folding a session.** One with others under it has an arrow before its name (← and → do the same): it folds them into
  its row, and mag remembers that on this computer. Nothing else changes: they go on, and what you have not read stays
  unread. The row then says how many sessions it hides, as "+9". Beside that stands the most important of what they
  have, with how many have it: needs you, then stopped, then not read, then works. A click there, or Tab from the row
  and Enter, leads to the first of them. The session you have open stays in sight under a folded one, with those between
  them, until you go elsewhere. These rows have no arrow and no number of their own: all that is hidden is counted once,
  on the folded row above them.
- **Marks** say how an open session stands. A yellow dot needs you: the session stands still until you answer (a
  permission, a question in Claude Code's form, a plan, something it opened in its terminal, or a session it proposes to
  start or close, which of two decisions holds), or it did not get a message of yours, or may not have got it, and you
  send that one again or drop it. A green ring works: its own turn goes on, or an agent it sent is at it. A red `!`
  stopped: its last turn broke off on an error, its process ended while it worked, or you had it start again in another
  topic in the middle of its work. A blue dot has an answer you have not read, and stands inside the green ring while an
  agent the session sent is still at it. An hourglass waits, and not for you: its turn is over, and it goes on by itself
  when what it waits for is done. That is work it gave to another session, a command it left running, a timer it set, or
  the end of the usage limit that broke its turn off; the mark under the pointer and the end of its chat say which, in
  one sentence and in the same words, also once mag was closed and opened again, and its row on the topic's page in
  fewer. A clock is only for what goes by the clock: a schedule, its runs, and a timer in the list of what a chat has
  going. One that is done has no mark in the tree, since most are, and a check in the other lists. There one without a
  mark is closed, or has not run here yet. "N need you" and ⌘J go through the ones that need you.
- **What a session asks you** is answered in the session, where the talk that led to it is. A question Claude Code
  puts in its own form, or what it asks you to allow, comes as a card at the end of the chat, and the session waits for
  it with a yellow dot; among the steps it has a line once you have answered. One that waited when mag was closed, and
  that the session asks again, stands there once. A question at the end of an answer is a part of that answer: the
  session has a blue dot until you have read it, and you answer in the message box. mag keeps no list of questions of
  its own, and has no tool for a session to make one. What a mag of before 2026-12-28 kept as questions stands as plain
  text at the end of that chat, until you write there.
- **What a session proposes** (a session to start, to close or to open again) stands at the end of its chat with two
  buttons, since only your word does that. It marks the session yellow until you press one. When you write about
  something else instead, the proposal goes, and Claude is told.
- **⌘K** finds a topic, a session, a schedule or a file by its name, and under them what has the words you type:
  decisions, a topic's state, backlog and files, and what you or Claude said in any session. It leads to the very place.
  The one whose name is just what you typed comes first, and closed sessions come after open ones. Any form of a word
  will do; a version number (`1.2.3`, `v1.2.3`) finds that version and no other. `+` and `⋯` show on a row under the
  pointer; a right-click opens the same menu.
- **A new topic** is made with `+` at the top of the tree, or New subtopic in a topic's menu: a page with a name to
  type and two buttons. Create makes it as it is: its sessions run where those of the topic above do. Create in a
  folder… has you choose a folder, a repository say, and the topic's sessions run there; without a name the topic
  takes the folder's. The folder may be anywhere on the disk, not only in the workspace folder.
- **Close and Delete** are at the end of a session's menu. Close ends it and keeps everything: it is listed only under
  All. When something stops with it, or it gave work or has open child sessions, mag first says what: what stops by
  name, which sessions go on and on which page their reports will wait, how many stand by themselves from then on, and
  what there still waits for your answer. So it does under a session's proposal to close another one, and before Delete,
  where it also says what goes back to the session whose place this one took. What was still going, and when you closed
  it, stands at the end of its chat until its next turn. Open again brings it back, and so does a message you write
  there. A closed session has two more, also at the end of its chat: Continue in a new session, which starts from its
  last answer, and, when it gave work or has open child sessions, Take over coordination, which shows first what the new
  one takes over ([how a topic coordinates](memory.md#how-a-topic-coordinates)). Both open the topic's box with the
  closed session named above it; × there makes it a plain new session. What you write there, and what you pick or untick
  beside it, is for that one only: the topic's own box does not get it, and it is there again when you open the same one
  again. Delete takes it out of mag and moves its transcript and mag's copies of it to the Trash; its child sessions
  stay.
- **Moving.** Drag a session onto a topic and it is listed there; drag a topic onto another one, or onto the
  workspace's name at the top, and it goes under it with all that is in it: its subtopics, sessions and schedules. The
  row that would take it is outlined. Drag a topic between two others and it goes there: a line shows where. That is
  how topics get an order of your own; a topic with rows under it ends below the last of them. Move to topic… in the
  menu of a session or a topic does the same with a list to pick from. A session goes on in the folder it runs in. A
  moved topic keeps its folder's name, with a number when the name is taken there, and what the topics above it say
  now holds for it: its open sessions are told. Topics nobody put in an order stand by their folder's name, and a new
  one comes after those that have a place. Sessions are not put in an order by hand.
- **A session you move has to start again to get the context of its new topic.** What it reads and what it records
  change together, and until then both are those of the topic it started in. One that does nothing starts again with the
  next message, in the same conversation. One at work, or with something still running, goes on as it is: a move stops
  nothing. As long as the two topics differ, a line under its chat says so, "Still has the context of Refunds, until it
  starts again", and Switch to Returns now starts it again at once, after it has said what that stops. What was still
  going then stands at the end of its chat until its next turn, with Have it go on beside it. One this cut off in the
  middle of its work has the red `!` until then, and its row on a topic's page says that it was cut off when it started
  again, and in which topic; it does not go on by itself. A `/clear` or a compaction brings the new topic too.
- **Make a topic of this…** in a session's menu is for a talk that has grown into a direction of its own. The page has
  the session's name as the topic's, and lists the sessions that go along: this one, and the open ones under it, ticked.
  The topic is made in the one the session stands in, so all that holds there holds in it too; its other sessions,
  decisions, tasks and schedules stay. When the session starts there for the first time, it is asked to write the topic's
  description from your talk; you see that under your message, with Undo. Undo right after making the topic brings the
  sessions back and deletes the topic, unless something is in it by then: then it stays, and mag says so. You can also
  ask the session itself for it.
- **Deleting a topic** is at the end of its menu. mag says first what goes with it: its subtopics, its sessions (those
  at work stop) and its schedules. The folder goes to the Trash, from where you can put it back by hand; the sessions
  are deleted as with Delete on each, their conversations in the Trash. The workspace's own topic cannot be deleted.
- **A topic's page** is for coming back to the work: what needs you, what is new, what goes on. It is one column, and
  what stands in one part is not listed again in another. Needs you has each session that waits for you, with what it
  wants under the name: the question itself and how many more there are, what it asks you to allow, that it has a plan,
  or that only its terminal shows what it asks. So has each question about two decisions that cannot both hold. A click
  leads into the session, where you answer. Stopped has those with the red `!`, each with why: the error, in Claude
  Code's words when it gave any, how its process ended, or that it was cut off when it started again in another topic.
  Only you can do is what is to be done outside mag (sign a contract, ask a customer), as a session wrote it down for
  you: one thing as it is, more of them behind a line; a click on one puts it in the box, and on one of a topic under
  this one leads to that topic's page. Unread is what you have not read yet, with what came of it under the name, and
  each report for a session of the topic you closed: a click leads to where it was said, and that session is told with
  your next message there. Under it are Continue in a new session, which starts from the report, and Don't pass it on,
  for one you do not need: it leaves the page, and nobody is told. Going on is what works now, and after it the sessions
  that wait, and not for you, with what for. Needs you, Stopped, Only you can do, Unread and Going on are about the
  topics under this one too, with the topic's name in front. Each subtopic with any sessions that need you, stopped, are
  unread or work, or with reports that wait there, is a line that says how many; the others are one line of names,
  "Nothing unread in Refunds, Search". Then come the topic's other sessions, a line each with what the session said
  last, and those you closed behind a line. The workspace's page has instead what the work came to in all topics, by the
  day, and has it before the topics, which the tree beside it shows already.
  Schedules lists every schedule of the topic and of the topics under it, with where it is and when it runs; with none
  there is one line that makes one. A long part shows its first rows, and a line with an arrow under them, such as "6
  more", opens to the rest and folds it again.
- **What sessions here know** is the last line of the page: the decisions, the state, the files in the topic's folder
  and what holds from the topics above. The sessions read and keep all that; you need it only to look something up, so
  it is closed until you click it, or until a hit in Find anything or a receipt leads you to a decision. A decision
  opens to your words it rests on and the way to the message; one made since you last looked at the page says New. When a
  file the topic keeps them in cannot be read now, the line says so.
- **A new session** is started from the box under the page, or with `+` on the topic, which leads there. It starts with
  the model, effort and permission mode the box shows. Each topic keeps what you last picked in its box, until you pick
  Default there. What was never picked in a topic is as in the nearest topic above that has it, up to the workspace: a
  new subtopic starts its sessions as its parent does. Claude Code's own default is only what no topic above says. A
  line under the box says how much the session is told at its start, and a click shows that text.
- **The folder a session runs in** is its topic's working folder: the one the topic was made in or was given since,
  else the one of the nearest topic above that has one, else the workspace folder. It matters, because Claude Code
  takes from that folder what a session knows of the project: its `CLAUDE.md` and those of the folders above it, its
  skills, agents, commands, hooks and MCP servers, and its own memory, which every session of one repository shares.
  The line "Runs in …" under the box names the folder, and a click on it says what that folder gives: whether it is a
  repository, which files of rules it has, how many skills and notes. In the workspace folder itself, when that is a
  folder of projects and no repository, a session starts with the rules of none of them, and `@` offers no files.
  Change folder… there gives the topic another folder, for the sessions started from then on and for its subtopics
  that name none; Same as … takes the topic's own away again. For this session only… picks a folder for the one
  session you are about to start, for a topic that goes over more than one repository: Claude Code reads the rules of
  the folder a session runs in, never those of a folder beside it.
- **A session keeps its folder.** Claude Code keeps a conversation with the folder it began in, so a session goes on
  there also when its topic gets another folder or it is moved to another topic. Then a line under its chat says where
  it runs, and where a new session of its topic would.
- **A child you start, and a fork,** begin with the model, effort and permission mode the session they are started from
  has at that moment, not with Claude Code's default: the box of a child shows them, and a pick there is for that child
  only. "Never ask" is passed on only by a session that runs.
- **A session an agent starts** gets the model and the effort its work needs, picked by that agent, which says why in a
  few words; only the permission mode is its own. The session stands in the agent's chat as a line: its name, which
  opens it, the model and the effort, and under them the reason. Both are changed right there, and on the card when it
  is only proposed. Under the message in which you asked for it stands "Started from this:" with every session an agent
  started on your words there, each a way in; it does not say whether all of the message was given out. The reason goes
  once the session runs with something else. Fable is yours to give: an agent gets it for a session only when you named
  it in your message, or press Create on a proposal that has it. Which model you want for which work, you say in your
  `CLAUDE.md`: that goes before what mag tells the agent.
- **Under your message** stands what was recorded from it, in the words it was written with, and what became of it
  since, with Change and Undo. Nothing asks you to confirm. A message that is not sorted yet, also when only a part
  of it was recorded, stands on the topic's page too.
- **The chat reads like a talk.** A turn that is over is one line and the answer: how long it took, which sessions it
  wrote to, what it changed, how many steps; a click opens them. What it changed outside your computer (a push, a
  deploy, a record in a service) stands under that line in words, as far as the commands tell. Of the turns nobody asked
  for, only the last in a row stands whole, and "nothing needed" is not shown. What nobody said is one small line: a
  command with what it printed, which a click opens, a switch of the model or the effort, a task that ended. When Claude
  could not answer, the chat says why, and Try again asks it to, with a message of its own: what you are writing in the
  box stays there, also an Edit or a Reply. A message of yours takes six lines until you open it.
  When you come back, a line says what is new since you last looked, and the chat opens there: only when something was
  said or a question was asked since, not for steps alone. A long answer is shown from its beginning. A block of code is
  in the colours of the language it names, with Copy in its corner; one that names none stays plain.
- **An agent a session sent** has a row of its own among the steps, where the session sent it. The row says how the
  agent stands for as long as it lives: that it works and what it does at the moment, or how it ended (finished, failed
  and why, stopped, or did not finish because Claude Code's process ended first), with its steps and how long it
  worked. While agents work, one line at the end of the chat says how many, also after the session's own turn is over;
  a click lists them. As long as their rows are the last steps of the chat, those say it, and there is no line. A click
  on an agent opens its conversation beside the chat: what it was asked, what it did, what it handed back. The agents it
  sent itself stand in there as rows, and open the same way. It is to read only: writing to an agent and stopping it are
  the session's to do. Of an agent that wrote nothing for a while mag says since when, and never that it hangs: a
  command may run for an hour without a line. Claude Code keeps an agent's conversation for thirty days unless you set
  it otherwise; after that its row stays, and says that the conversation is gone.
- **A session** is shown as a chat, read from the transcript Claude Code writes, or as Claude Code's own terminal: the
  same process, switched at the top. Permissions, questions and plans are answered in the chat, or left to the terminal.
  So is what Claude Code asks only in its terminal, such as whether to trust a folder: the chat reads it off the
  terminal's screen. A message sent while the session works says that it is in the queue until Claude Code takes it; one
  sent while it asks something goes in once you have answered. Claude Code also puts things up in its terminal by itself
  when a turn is over, such as an offer to set something up. mag looks at the screen before it types: the chat then
  shows the question, or a button to the terminal, and your message waits. One that Claude Code never took, because the
  session quit first or because its terminal took the keys for something else, stays in the chat as "Did not reach
  Claude", with Send and Drop. "May not have reached Claude" is one that was on its way when mag or Claude Code ended,
  and it says which: Claude may have begun on it, so look at what is done before you press Send again. mag does not send
  it again by itself, nor what you sent after it. When it was mag that was closed, that is all the chat says of it;
  after Drop it says that the session was cut off, with Have it go on. One that still waited in mag when you quit goes
  in once the session goes on. Messages that Claude Code took together stand in the chat as the one message it made of
  them. Esc or the Stop button stops the session; the button stands beside Send for as long as the session works. A
  message Claude had not begun to answer is then back in the box, to change and send again: Claude Code takes it out of
  the conversation.
  While something is open over the window (⌘K, a menu, a list, a picture made large), Esc closes that and nothing else.
- **What you can do with a message** shows beside it under the pointer. Reply quotes it, or the words you marked in it,
  over your answer; a click on a quote leads to the message it is from. Edit takes a message of yours into the box to
  say it in other words, and Go back to here goes on from an earlier answer. With these two nothing changes before you
  send: what will leave the chat is dimmed, and Esc lets go of it. Retry, on your last message, sends it once more at
  once. Then Claude forgets what came after, and it stays in the chat as one line that opens, "You went back here".
  A dimmed message has no Retry: it leaves the chat for the one you are writing.
  Files stay as they are, unless you tick Put the files back too; that covers what Claude changed with its own tools,
  not what a command changed. mag does this through Claude Code's own `/rewind`, so what came before a compaction is
  out of its reach. When it does not work, your words are in the box again with the reason.
- **Another model, effort or permission mode** is picked under the box and holds at once, also in the middle of a turn.
  A session that does not run is not started for it: your next message goes in with it, also when mag was closed in
  between. Only the mode has to wait while Claude Code starts or asks you something. Another model reads the whole chat
  again, while the one that has it pays little for it: beside each model stands what that costs now, by Anthropic's API
  prices (on a subscription it counts towards your limits instead). After an hour without an answer (five minutes with
  some API keys) nobody has the chat any more: a switch is free, and beside each model stands what the next answer pays
  to read it. Another effort has nothing read again. The list also says whether new sessions get that model too. You can
  ask an agent for it as well: "put the checks on Sonnet".
- **The ring under the box** says how much of its room the chat has used. The room ends where Claude Code sums the chat
  up by itself, at about 367k tokens for the current models, unless you set another window there (`/autocompact`); when
  that is turned off, it ends where the model's window does. A click shows the numbers, what fills the chat, and Compact.
- **When something breaks** the chat says what, and what to do: `claude` was not found or did not start, the session was
  cut off in the middle of its work, its hooks do not reach mag.
- **When the usage limit breaks a turn off,** the chat says under Claude Code's words when the session goes on by itself,
  such as "Goes on by itself, once, at about 08:00", and every list shows it with an hourglass. At that time mag tells it
  to look at what is done and go on from there. It is Claude Code's estimate, so work may go on sooner: Try again
  asks at once, and whatever begins a turn before that time ends the wait. Don't, closing the session or a
  question it asks you ends it too, and so does another model or permission mode: the limit was that model's, and a
  session that may do more than before goes on only by your word. mag changes neither. When the session does not go on
  by itself the chat says about when the limit ends and why, with Try again, which goes on with the model and the mode it
  has then: Claude Code did not say until when, a step has no result and may have gone through, or the limit was there
  again after mag had it go on.
  mag has to be open at that time, or goes on with it once you open it again.
  After Don't, reports of work it gave out begin no turn there either: your next message brings them.
- **Pictures in the chat.** Ask for a diagram, a chart or a mockup, or something to try with sliders and buttons: the
  session draws it with mag's `draw` tool and it stands in the conversation, in the colours of your theme. In its
  corner: open it large, save it as a PNG, an SVG or a page. A ```` ```mermaid ```` block, in an answer or a file, is
  shown as its diagram. The terminal shows only the call.
- **Pictures in your message.** Paste or drop a PNG, JPEG, GIF or WebP into the message box. mag keeps it in
  `.mag/journal/pictures`, which git ignores, and names it at the end of the message as `@file`: Claude gets the picture
  itself, and the chat shows it.
- **Any file or folder in your message.** Drop it into the message box from Finder, or copy it there and paste. It
  stands over the text as its name and size until you send, and the cross takes it out again. mag does not copy it: it
  stays where it is and goes at the end of the message as `@` and its path, from anywhere on the disk. Claude Code puts
  a text file or the list of a folder to the message itself. Of what it cannot read that way, such as a zip,
  Claude has the path and opens it with a command, which Claude Code asks you about as the session's permission mode
  says. In the chat the file is its name again, and opens like any other file. A picture in another format than the four
  above goes as a file too. What is no file on the disk, such as a picture in another format copied out of a page, has
  no path to go by: the box says so, and you save it first.
- **A file of the session's folder, by its name.** Type `@` in the message box and a part of a file's name or path: a
  menu lists the files of the folder the session runs in that fit, the best first. Up and Down move in it, Enter or Tab
  puts the file into the text as `@path`, Esc closes it. Claude Code reads that file with your message. The files are
  those git knows of in the folder, without what it ignores; a folder that is no git checkout has none, and there you
  type the path.
- **The panel of a session** stands on the right of its chat and says what the session has. Where it comes from
  has one line for each session it has to do with there: the one it works for (that one waits for what comes of it), the
  one whose agent started it, the one it stands under, the one it took over from and the one it continues. A session that
  is several of these has the first of them in its line and the rest in the tooltip. Sessions from here are those started
  from it or taken over by it, and those it gave work to, in any topic: the ones that need you first, what is done and
  what you closed behind a line. Agents are those at work, and in a line how the others ended. Still running is what
  it left behind: a command, a timer with its next time. Then come the schedules of its topic, the files and pull
  requests that came out, the messages you wrote (not a schedule's recipe, nor what another session gave it), and what a
  session of the topic gets. What there is none of is not named; a topic without a schedule has New schedule at the end.
  A click leads to each of them; a file or an agent's conversation opens in the place of the panel, and closing it
  brings the panel back as you left it. The button at the top right hides it for all sessions, and then says how much is
  still going. In a window narrower than 1200 points the panel goes by itself, so that the chat has the room, and is
  back once the window is wider; its button shows it there too. ⌘F shows it with the cursor in its search, which looks
  through what you and Claude said here.
- **Files** open beside what you read, with a click: text to read, code in the colours of its language, a picture as
  the picture, a folder as its list, each name a way further. An HTML file is shown as the page it is, Markdown as it
  reads, and Preview and Source at the top switch between that and the text as it is written. A page gets what stands
  in its own folder (styles, scripts, pictures) and nothing from the network; a link in it opens the file it names
  beside, or the address in your browser. What mag does not show itself, such as a PDF, a video or
  an archive, stands there as what it is. The button at the top names the app the file opens in ("Open in Preview"),
  and the menu beside it shows the file in Finder or copies its path. ⌘ and a click open a file in its app at once; the
  other button of the mouse gives the same menu. It is the same wherever a file stands: a path in an answer, in a plan
  or on a topic's page, a file or a picture in a message, a schedule's file. What would run when it is opened (an app,
  a script, a disk image), and what no app on your Mac takes, is never opened from mag: Finder shows it.
- **Claude Code** (the terminal icon at the bottom of the sidebar) shows which `claude` your sessions run, with its
  path and version, and lets you set another by path. It speaks up by itself when mag could not get your terminal's
  environment or when your PATH has several `claude`s. When a session fails with "Your apiKeyHelper script is failing",
  the reason stands under the error: how the script ended, what it complained of and which `node` it ran on.
- **Connectors** (at the bottom of the sidebar, or ⌘K) shows what your Claude Code is connected to and adds more.

What mag adds to the harness in the sessions it starts: the topic's context, the hooks, and one MCP server with mag's
own actions. No permission layer and no other prompt. A `claude` you start yourself in a terminal gets none of it.

## In the background

Closing the window (⌘W) leaves mag running: sessions work on and schedules start their runs. Click mag in the Dock to
get the window back as it was. What you typed and did not send stays in its box, also after you quit mag. So does what
you picked for the one session it is to start (another folder or model, what you unticked), until it is sent, or you
leave the box with nothing in it. The number on the Dock icon is how many sessions wait for you.

⌘Q quits mag and ends its sessions. When something is still going, or a schedule is on, mag first says what would stop.
The sessions that were going go on by themselves when you open mag again, one after the other: each looks at what is
done already and goes on from there, and one that had asked you something asks again. A small line in the chat says so,
with the names of what it had running, as far as mag knows them. The same after mag crashed; only when it crashes again
within five minutes of that, the sessions wait for your word, so that one of them cannot bring mag down again and again.

## Schedules

A schedule starts a new session in its topic, at its times, with its recipe as the first message. The recipe is what
you would write yourself; `/name` at its start runs a skill, a command or a saved workflow.

- **Make one** from a topic's `⋯` menu (New schedule), or ask a session for it. Times are days of the week, hours, one
  moment, a cron line, or none: then it runs by hand. The model, the effort and the permission mode are the schedule's
  own. A new one offers Auto: in a mode that asks, a run stops at the first permission and waits for you.
- **It lives on the topic's page,** and on the pages of the topics above, with its times, its next run and what the
  last one said. Its own page lists the runs by day, also the old ones, each with what it said last or why it stopped,
  and any of them opens as it was. Settings is there too, with the next three times; while the schedule is off, they are
  those it has once it is turned on.
- **In the tree** a run stands among the topic's sessions, with a clock that leads to the schedule. All always has the
  latest open one; Day and Last 15 list it by the same rule as any session. Older ones that stopped or were not read
  are a number on the latest. The schedule's line on the topic's page says what the last run came to. A run is an
  ordinary session: open it, write to it, fork it.
- **Runs know the ones before them:** each is given the whole answer the last one ended its recipe with (up to 8,000
  characters, and where to read the rest), or that it broke off before one, and a line of each of the two before that.
  What you talked about with a run afterwards is not in it. mag marks nothing there as done: say in the recipe what a run
  does with what the last one left open ("check what is still open and tell me again").
- **Tidying up:** when a new run starts, the earlier ones that are done and read are closed. One you have not read, one
  that stopped and one that still asks you something stay in the tree, without a process. One you wrote to, one that
  still works or waits for a permission, and one that waits for a timer, for work it gave out or for the end of the usage
  limit stay as they are.
- **While mag runs,** with its window open or closed. A time missed while mag was quit or the computer slept is made up
  once, unless the next one is within the hour; when quitting or the usage limit broke a run off, that run goes on first
  and the times missed meanwhile are made up once after it. A time that comes while the last run still works, or waits
  for you, is skipped, and the page says so.
- **On or off is kept on this computer,** not in the file: a workspace shared by two computers does not run everything
  twice, and a file that came with a pull starts nothing. When the file's permission mode changes, the schedule stops
  until you turn it on again.

## What agents can do in mag

Each session gets mag's own MCP server (`mag`), so you can say "do this every morning" or "start a session for that in
Payments". It has your actions in this workspace:

- **topics:** list, read, create, rename;
- **sessions:** list, read, start (a child or a fork here, a new one in another topic), write to, interrupt, rename,
  move, switch the mode, the model or the effort, close, open again, delete;
- **schedules:** list, make, change, turn on and off, run now, delete;
- **connectors:** list, search, add, change, sign in, remove, reload;
- **the topic's memory:** record a decision, say that a message holds none or no more, rewrite the state and the
  description, ask you which of two statements holds;
- **the chat:** draw a picture in it.

Some of these tools run without asking, whatever the permission mode:

- what only looks: listing and reading topics, sessions, schedules and connectors, searching the catalog, and drawing;
- what keeps the memory, which you see under your message and can undo: `record_decision`, `no_decision`,
  `write_state`, `write_context`, `ask_which_holds`;
- `start_session` and `update_session`: mag itself looks for your words before a session is opened or closed, and no
  session gets a higher permission mode than the one that asks. One it asks you to open again keeps its own until you
  have opened it.

The rest goes through Claude Code's permissions, as any other tool: asked in "Ask first", decided by itself in Auto. So
do creating and renaming a topic, writing to a session, interrupting or deleting one, everything that changes a
schedule or a connector, and reloading connectors. A few things stay yours:

- opening and closing sessions: the agent quotes the words with which you asked for it, and mag looks them up; without
  them you get a proposal with a button, and nothing is deleted;
- answering what another session asks you;
- giving a session or a schedule Fable, the costliest model: mag looks for its name in your words;
- giving a session or a schedule more rights than the agent's own session has, or writing to one that asks nothing when
  its own does; what it starts without naming a mode gets its own mode;
- secrets, and plugins from the open directory: those go in on the Connectors page.

An agent that starts a session or writes to one is told when that one's turn ends, so it does not wait or ask. After
twenty-five such turns in a row without a word from you or an agent, mag stops waking a session.

An agent cannot delete its own session or one that works, and at most ten sessions started by agents work at a time. A
session shows which agent started it, and a message from an agent says so to the one that gets it.

## Connectors

A page over Claude Code's own `claude mcp` and `claude plugin` commands. mag keeps no list of its own: what you add here
works in any terminal, and what you added there shows up here. Everything is added for you (user scope), not for one
folder.

- **Connected** lists your servers, your plugins and the connectors that come from claude.ai, each with its state: it
  answers, needs your sign-in, or does not answer and why. Sign in opens your browser. Sign out, a plugin's options,
  Turn off and Remove are in the `⋯` menu. A connector from claude.ai is managed there.
- **Add** searches the plugins of every marketplace your Claude Code knows. Anthropic's own come first, the ones that
  connect a service before the rest. The open directory, where anyone can publish, shows only in a search, apart, and
  asks before it adds: a plugin can run commands on your computer. After an install mag goes on to the sign-in, or
  asks for the key the plugin wants.
- **Your own server:** paste its address, a `claude mcp add …` line, a command (`npx …`) or the JSON from its guide into
  the same field. mag shows what it read and asks for what the guide left open. A key goes to `claude` through its
  input, never on the command line.
- **Sessions:** a new session has every change. For the open ones the page offers Reload, which types
  `/reload-plugins --force` in those that do nothing now; each then reads its conversation once more in full. A server
  of your own reaches only sessions started after it.

The catalog is not the list of connectors in the Claude app: that one has no open interface. Gmail, Google Calendar and
Microsoft 365 connect only on claude.ai, and reach Claude Code when it is logged in with a claude.ai subscription. A
plugin that reads its key from an environment variable (GitHub's does) needs it in `~/.zprofile`; the page says which.
