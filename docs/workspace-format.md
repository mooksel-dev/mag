# The workspace format

A workspace is the one folder all your work in mag is in, usually the one that holds your repositories. mag keeps
everything of its own in `<workspace>/.mag`:

```text
acme/                                 the workspace: your repositories, untouched
  shop/  api/  site/ ...
  .mag/
    topics/                           the tree of topics; this folder is the workspace's own topic
      context.md                      who you are, what is here, rules for everything below
      decisions.md
      shop/
        context.md                    a project: what it is, its repos, its people; "cwd: shop"
        state.md                      where the work stands (rewritten, not appended; best short)
        decisions.md                  how you work here (an entry each, with an id mag gives it); what the project
                                      itself decided is in its repository, docs/decisions.md
        decisions-history.md          what was replaced or taken back, and by what
        backlog.md                    open and done tasks, as a checklist
        schedules/
          weekly-digest.md            a schedule: when it runs, and what each run does
        checkout/                     a stream of work under it
          context.md
    journal/                          your messages and what was recorded from them; git ignores it
      <session>.jsonl                 one file per session, only added to (a moved topic is renamed in it)
      pictures/                       the pictures you put to your messages
      copies/                         mag's copies of conversations, for when Claude Code has deleted its transcripts
        <session>/<conversation>.json one file per conversation the session had; only your account can read it
      removing/                       for a session that is being deleted: which conversations go with it
      left/                           what a mag up to 0.4 kept of the runs of schedules; still read, not written any more
    sessions.json                     mag's list of sessions (ids, topics, folders, statuses); for this computer
```

A folder under `topics` is a topic when it has a `context.md`; a folder whose name begins with a dot never is. Topics
stand in the order the `context.md` of the topic above names in `order`, then by the folder's name, and one whose folder
is named `archive` last. mag writes that line when you drag a topic between two others.

A topic's path, from `topics`, is how everything else names it: `sessions.json`, the journal's lines, the id of a
schedule (`shop/schedules/weekly-digest.md`) and the app's note of which schedules are on. When you move a topic in
mag, it moves the folder and writes the new path in all of these, for the topic and those in it. This is the one time
the journal's lines are rewritten: where they name the topic and the files in its folder. What a `context.md` names
(`cwd`, `decisions`, `state`, `backlog`) is named from the workspace folder, not from the topic, and stays as it is. A
folder moved by hand is a new topic to mag: its files are all there, and its sessions stand under the workspace until
you move them.
Deleting a topic in mag moves its folder to the Trash and deletes the sessions in it.

Two mags can be open on one workspace: each writes to `sessions.json` only the sessions it changed, and shows what the
other one changed. A deleted session leaves its id there, marked, so that no older copy of the list brings it back.
Nothing of the session goes to the Trash before the file has the mark. The mark names none of its conversations, so they
stand in `journal/removing/<session>.json` until all of it is in the Trash. A deletion that was broken off is finished
when mag opens the workspace the next time; a list there that mag cannot read is left alone, and `errors.log` says so.
The list may come with a workspace somebody else made: a row whose `id` has anything but letters, digits, `_` and `-` in
it is no session, a topic that leads out of `.mag/topics` counts as the workspace itself, and a conversation is a UUID.
What a link in the journal leads to outside of it is never put in the Trash, and no copy is written there.

A session that goes on from another one says so in its own row, written with the row and never changed after that:
`continues`, the id of the session whose words it starts from; `tookOver`, the ids of that one's child sessions it took
over; and `tookWork`, the pieces of given work it took over, each `{"session":"…","message":"m1a2b3"}`, the session
that does the work and the message that gave it; one that goes on from a report has `"report":"e1a2b3"` there too, the
id of that `ended` line. They count only once the session's first message was taken by Claude
Code. Nothing else is rewritten for it: not `parent`, `by` or `fork` in any row, nor `from` and `to` in any journal. An id
of a session that was deleted is passed over. A mag up to 0.4 keeps these three as they are and does not follow them: it
shows the child sessions where they stood, and tells the session that gave the work.

A session that was going when it was closed, or when it started again in another topic, keeps what it did in its row until
it begins a turn: `stopped`, with the time (`at`), which of the two it was (`how`: `closed` or `started-again`), its
`status` and what it had running (`background`). A mag up to 0.4 passes over it, and leaves it there when it starts the
session: a row that says the session began a turn after that time (`began`) has nothing stopped.

A session an agent started on words of yours has `asked` in its row, `{"session":"…","message":"m1a2b3"}`: the message it
quoted, which is one only in the session it was written in. An older mag keeps the line and shows nothing of it.

A session a topic was made of has `"describes":true` in its row until it starts there and is asked to write what the topic
is. An older mag keeps the line and asks nothing.

A run of a schedule has `turnsCutAt` in its row: the times its process ended in the middle of a turn. What such a turn
said last is no answer for the next run. An older mag keeps the line and takes no notice of it.

A session whose process starts with no message has `startsFrom` in its row until it runs,
`{"status":"your-turn","background":[]}`: what it was at before. When mag is closed or crashes meanwhile, that says
whether anything was cut off. An older mag keeps the line and takes the session for one that was at work.

A copy of a conversation is a JSON list of the chat's items in their order, each with its `kind` and `id`: `user`,
`assistant`, `command`, `tool`, `note`, and `left` with the `items` the conversation went back from. Of a `tool` the
`input` and `result` are empty, but for a question or a plan you answered: empty means not kept. Of a step that made
pull requests the `result` is their addresses, a line each, and the `input` only `gh pr create`. mag changes a copy only
to what the transcript shows now, together with what the transcript has lost since. A file with anything in it that mag
does not know as such an item is never written over. A mag up to 0.4 does not look into `copies`: it opens the workspace
as before, shows no copies but those in `left`, and does not look into `removing` either. When it deletes a session,
that session's folder in `copies` stays until a newer mag opens the workspace.

After version 0.4.0 the journal also says where mag has a message that Claude has not confirmed, a line each time:
`{"k":"held","id":"m1a2b3","at":"…","n":1,"mag":"…"}`, written with the message, while it waits in mag, and
`{"k":"handed",…}` right before it goes to Claude Code. `n` is that of the message's last counted line plus 1, and a line
with any other `n` is not counted: when two mags are about to send a message at once, `n` and `mag` (the running mag that
wrote the line) say which was first, and the other leaves it alone. The id names a message only within its session. A
message without such a line is from an older mag: when Claude did not confirm it, mag asks you and does not send it.

An older mag reads past these lines. Version 0.4.0 and those before it say "Did not reach Claude" of a message that
Claude may have begun on. Builds made after 0.4.0 and before these lines send it again by themselves when they open the
workspace after a session was cut off. So before you go back to any of them, open the workspace once more in the newer
mag, also after a crash, settle every "May not have reached Claude" with Send again or Drop, and quit it while no session
works, none has anything running behind it and no report waits to be told: of several from one session an older mag
tells only the last and counts the others as told. A report for a session you closed waits until you write there.

When a turn of a session comes to its end and another session has to know, the journal of the session that did the work
gets a line: `{"k":"ended","id":"e1a2b3","at":"…","to":"…","wake":true,"failed":false,"text":"…","message":"m1a2b3",…}`.
`to` is the session that is told, `message` the given work the turn was for, a line for each when it answered several;
`still` names what was left running: when that ends, the work gets one more such line. A turn of your own has no
`message` and `"wake":false`. `{"k":"given","ids":["e1a2b3"],"at":"…","to":"…","with":"…"}` says which of the ends in
this journal were told: an id names an end only within its journal. `to` is the session that was told, which may have
taken the work over from the one the end names; it is empty when you needed no word of the report. `with` is what it was
told that beside, by its id: a message in the journal of that session, or a call in its transcript. So a later look at
that turn finds which work it was for. When a session is deleted, its lines nobody was told go to the journal of the
session they are for, with `of`, the deleted one, and `asked`, the first words of the work. mag 0.4.0 and older knows no
`message`: it reads each line with `wake` as the end of all the work that session had.

When a session rewrites a state, its journal gets
`{"k":"state","at":"…","topic":"…","file":"…","before":"…","wrote":"…"}`, with what the file said before and the
fingerprint (SHA-1) of what the session wrote; `at` is the time the file has since. An Undo is offered only while the
file says the very text with that fingerprint. The lines that came and went are shown as long as that text is still
found, in the file or as the `before` of another such line. The Undo is
`{"k":"undone","change":"state:<session>:<at>","at":"…"}`. An older mag reads past `wrote` and past such an Undo. Its
own lines have no `wrote`, so a state it wrote cannot be undone, and it wrote `at` a moment after the file.

`context.md` may open with front matter:

```markdown
---
title: Refunds
# One line, shown in the tree and to neighbouring topics.
summary: Refund flow rework
# Where this topic's sessions run: from the workspace folder, or absolute. Inherited by subtopics; without one, the
# workspace folder.
cwd: payments
# A file the project keeps already, from the workspace folder. "state:" and "backlog:" too.
decisions: payments/docs/decisions.md
# The topics in this one, by their folders, in your order. Those not named come after, by name.
order: retries / ledger
---
Free text: what this topic is, what it is for, for whom, and what it must not be or look like.
```

`cwd` is the topic's working folder. A topic made in mag with Create in a folder… has the line from the start, and
Change folder… under the box on its page writes it: a folder in the workspace is named from the workspace folder, one
in your home folder with `~`, any other in full. A folder that is not there counts as none while it is not: sessions
then start in the workspace folder.

A comment is a line of its own that begins with `#`: after a value it would be a part of the value. A file named by
`decisions`, `state` or `backlog` is a markdown file in the workspace folder or in the topic's `cwd`; any other name
counts as none, and the topic keeps the file in its own folder. mag's tools read and write these files without asking.

A schedule is a markdown file in its topic's `schedules` folder. `when` is a cron line in local time, one moment
(`2026-12-24 09:00`), or empty (by hand); a file without a `when` line there is not a schedule. `mode`, `model` and
`effort` may be left out: a run then gets what Claude Code's settings say.

```markdown
---
title: Weekly digest
when: 0 9 * * 1
mode: auto
---
Look at what was merged last week and tell me what I should know, in five lines.
```

## What a session is given

Claude Code takes at most 10,000 characters from a hook, so the context goes in through several `SessionStart` hooks, a
part from each (`CONTEXT_PARTS` in `src/main/context.ts`): what the topic is, how work goes in mag, what the topics
above say, the topic's own decisions, its state, and what is open there: the tasks, the other sessions, the messages to
sort. What is above, the topic's decisions and its state may take two hooks each. A run of a schedule gets the answer of
the last run in a part of its own (`last-run`), up to 8,000 characters. The words of another session stand between
`<said>` and `</said>` there, and such a mark inside them is written `&lt;said>`: they may repeat what a stranger wrote.
After a compaction one more part says where the rest of the talk can be looked up. A session that goes on from another
one gets two more (`SOURCE_PARTS`): the last answer of that one, or the report, word for word up to 8,000 characters,
and, when it took its place, the child sessions, the given work and the reports. No entry is cut in the middle: when the
decisions are too many, the newest go in whole and the others by their first words, and under the list stands how many
are there only so, how many not at all, and in which file all of them are. The decisions closest to a message, which the
session has not whole, come with that message (`UserPromptSubmit`). A state goes in whole as far as two hooks hold it,
about 18,600 characters; of a longer one the beginning, with the file that has the rest. A file that a `context.md`
names and that cannot be read now is named as such.

## Joining workspaces

There is one workspace for all your work. Whoever made one for every repository can bring them into one: each becomes
a topic of the workspace that takes it (see [the first start](guide.md#the-first-start)). mag carries over, in this
order:

- **`.mag/topics`** becomes the topic's folder, under the name of the folder the workspace was in (`shop-web`, or
  `shop-web-2` beside a topic of that name that was worked in). The workspace's own `context.md` is the topic's, and
  gets `cwd:` with the folder the workspace was in, so its sessions run where they ran. What a `context.md` named from
  the old workspace folder (`cwd`, `decisions`, `state`, `backlog`) names the same folder and file from the new one.
- **`.mag/journal`**: each session's file, with every topic and file in it called as it is now; the pictures, the
  copies of conversations, and what you last knew of each list of decisions.
- **`.mag/sessions.json`**: its rows are added to the list, each under the topic it has now. A session keeps the folder
  it ran in, which is where Claude Code keeps its conversation, so it goes on with your next message, or by itself when
  it was cut off.
- **Which schedules were on** on this computer.

Then the old `.mag` goes to the Trash (where there is none, it stays beside as `.mag.joined`): the folder is no
workspace any more. If its repository kept `.mag/topics` in git, git shows them as deleted there; they are in the
workspace that took them. A workspace that another mag has open is not joined.

## What to keep in git

The workspace folder holds your repositories and is usually no repository itself, so `.mag` can be one of its own.

- **Keep `.mag/topics`.** It is the memory: `context.md`, `state.md`, `decisions.md`, `decisions-history.md`,
  `backlog.md` and the schedules. Whether a schedule is on is not in its file, so a pull starts nothing.
- **Ignore `.mag/sessions.json`.** mag rewrites it whenever a session's status changes, and each row holds the absolute
  path of the folder the session runs in. Beside it there can be `sessions.json.<pid>.tmp` for a moment, and
  `sessions.json.broken` when mag could not read the list and began a new one.
- **`.mag/journal` ignores itself:** mag puts a `.gitignore` into it. These are your own words and pictures.

For a repository in `.mag`, its `.gitignore` is one line:

```text
sessions.json*
```
