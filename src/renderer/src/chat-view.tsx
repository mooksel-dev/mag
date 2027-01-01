import React from "react";
import { api } from "../../preload/api.ts";
import { findTopic, titlesTo } from "../../shared/tree.ts";
import { runsWith, tokensLabel } from "../../shared/session-info.ts";
import { took } from "../../shared/time.ts";
import { waitsAtEnd } from "../../shared/results.ts";
import { waitPieces } from "../../shared/status.ts";
import { asksToCompact, isCompacted, type ChatItem } from "../../shared/transcript.ts";
import { endedWords, isGoOn, isToldByMessage, unsentWords } from "../../shared/process-end.ts";
import { sameWords } from "../../shared/journal.ts";
import { contextUsed } from "../../shared/context-used.ts";
import { openNeeds } from "../../shared/needs.ts";
import { changesFiles, placesIn } from "../../shared/go-back.ts";
import { quotedFrom, quoteOf, replyText } from "../../shared/reply.ts";
import { rowsOf, callThatAsked, stepsAtEnd } from "../../shared/turns.ts";
import type { Ask, AskAnswer, Chat, Session, StartOptions, Topic } from "../../shared/types.ts";
import { AimLine, TalkContext, type Talk } from "./acts.tsx";
import { AgentsContext, AgentsLine, type SessionAgents } from "./agents.tsx";
import { AskCard } from "./ask-card.tsx";
import { Composer } from "./composer.tsx";
import { Around, useAway } from "./around.ts";
import { useCatalog } from "./catalog.ts";
import { Conversation, PAGE, useChat, type Marks } from "./conversation.tsx";
import { ClosedCard, DeafNote, EndedCard, StoppedNote } from "./ended.tsx";
import { UnderChat, useElsewhere } from "./folder-line.tsx";
import { Dot } from "./icons.tsx";
import { WhichCard } from "./which-card.tsx";
import { AskedBefore, NeedsCard } from "./needs-card.tsx";
import { Sent } from "./pictures.tsx";
import { aimBack, aimEdit, aimReply, cancelAim, focusComposer, setAim, setSent, useAim, usePicked, useSent, type Aim, type Pending } from "./drafts.ts";
import { readAgain } from "./read-again.ts";
import { RunBar, StartBar } from "./run-bar.tsx";
import { ScreenCard, useScreenAsk } from "./screen-card.tsx";
import type { Terminals } from "./terminals.ts";
import type { FileHow } from "./file-acts.ts";

// The session as a chat, drawn from the transcript the harness writes. The session itself keeps running in its
// terminal: what is typed here goes into its prompt; what it asks (a permission, a question, a plan) comes as a card
// through its PermissionRequest hook; what it asks only in its terminal (whether to trust a folder) comes as a card read
// off its screen; what the chat cannot show (the harness's own menus) is answered in the terminal.

const NEAR_BOTTOM_PX = 120;

/** How long after a turn its last words may still come: the harness writes them a moment after it says it ended. */
const LAST_WORDS_MS = 1500;
/** What is left free above the place a chat opens at. */
const ABOVE_PX = 14;

/** Where the answer at the end of the chat begins; null while what stands last is a message it has not answered. */
const answerIn = (scroller: HTMLElement): Element | null => {
  let first = [...scroller.querySelectorAll(".col > :is(.msg-ai, .msg-user)")].at(-1) ?? null;
  if (!first?.classList.contains("msg-ai")) return null;
  while (first?.previousElementSibling?.classList.contains("msg-ai")) first = first.previousElementSibling;
  return first;
};

type Stick = {
  /** Another chat, or the same one after the person was away: it opens anew. */
  readonly opened: string;
  /** The session's turn is over. */
  readonly over: boolean;
  /** The last thing said. */
  readonly last: string;
};

/**
 * Keeps a scroller at its end while the person is there; lets go when they scroll up, and then says when something new
 * came below. What is longer than the window is shown from where it begins: what is new when the chat is opened, and
 * the answer when a turn ends.
 */
const useStick = ({ opened, over, last }: Stick, ...changes: readonly unknown[]) => {
  const scroller = React.useRef<HTMLDivElement>(null);
  const stick = React.useRef(true);
  const opening = React.useRef(true);
  const overAt = React.useRef(0);
  const [below, setBelow] = React.useState(false);
  const known = React.useRef(last);

  React.useLayoutEffect(() => {
    stick.current = true;
    opening.current = true;
    overAt.current = 0;
    setBelow(false);
  }, [opened]);
  // A turn that ended in sight, not a chat opened after its end: that one may have been read.
  const before = React.useRef({ opened, over });
  React.useLayoutEffect(() => {
    if (over && !before.current.over && before.current.opened === opened) overAt.current = Date.now();
    before.current = { opened, over };
  }, [opened, over]);
  React.useLayoutEffect(() => {
    const element = scroller.current;
    const isNew = known.current !== last;
    known.current = last;
    if (!element) return;
    if (!stick.current) {
      if (isNew && !opening.current) setBelow(true);
      return;
    }
    const hasText = element.querySelector(".col > *") !== null;
    const from = opening.current ? element.querySelector(".since") : Date.now() - overAt.current < LAST_WORDS_MS ? answerIn(element) : null;
    if (last !== "" && hasText) opening.current = false;
    const top = from ? from.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop - ABOVE_PX : 0;
    if (from && element.scrollHeight - top > element.clientHeight) {
      element.scrollTop = top;
      stick.current = false;
    } else element.scrollTop = element.scrollHeight;
  }, [opened, over, last, ...changes]);
  // A drawing says how tall it is only once it has loaded.
  React.useEffect(() => {
    const element = scroller.current;
    const content = element?.firstElementChild;
    if (!element || !content) return;
    const observer = new ResizeObserver(() => {
      if (stick.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    if (stick.current) setBelow(false);
  };
  /** The person said something: from here on it goes with the end. */
  const follow = () => {
    stick.current = true;
    overAt.current = 0;
  };
  const toEnd = () => {
    follow();
    setBelow(false);
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  };
  return { scroller, stick, onScroll, below, toEnd, follow };
};

const SessionLink: React.FC<{ readonly session: Session; onSession(id: string): void }> = props => (
  <span className="link" onClick={() => props.onSession(props.session.id)}>
    {props.session.name}
  </span>
);

/** A message to bring into sight; a new object asks again for the same one. */
export type Target = { readonly id: string };

type ChatViewProps = {
  readonly session: Session;
  readonly parent: Session | null;
  /** The session whose agent started it. */
  readonly by: Session | null;
  readonly chat: Chat;
  readonly tree: Topic;
  readonly agents: SessionAgents;
  readonly asks: readonly Ask[];
  /** The message the session was started with, until the transcript has it. */
  readonly first: string | null;
  readonly target: Target | null;
  readonly terminals: Terminals;
  onTerminal(): void;
  onFile(path: string, how?: FileHow): void;
  onSession(id: string): void;
  onStop(): void;
  onStartAgain(): void;
  /** What can be done with a closed session. */
  onOpenAgain(): void;
  onContinue(kind: "session" | "coordinator"): void;
};

/** Before the message that begins it: what the chat then says above that message (LOST in memory.ts). */
const BEGINS_AGAIN = "Claude Code no longer has this conversation. Your next message begins the chat again from the files of the topic, and Claude can look up what stands above.";
/** What "Try again" says after an error: the conversation is whole, so Claude goes on from where it broke off. */
const TRY_AGAIN = "Try again.";
/** The same after its process was ended in the middle of something. */
const GO_ON = "Go on from where you were stopped.";
/** A turn shorter than this needs no clock. */
const WORTH_SAYING_MS = 10_000;

/** How long a compaction may take to begin after its button was pressed. */
const BEGINS_MS = 5000;

/** Since when the session works on what it was last told: the last message it took, also one from the middle of a turn. */
const turnStart = (items: readonly ChatItem[]): string =>
  items.reduce((at, item) => (item.kind === "user" || item.kind === "command" || (item.kind === "note" && item.task) ? item.at || at : at), "");

/** The last thing the agent said, or why it could not. */
const lastSaid = (items: readonly ChatItem[]): string => items.reduce((id, item) => (item.kind === "assistant" || (item.kind === "note" && item.failed) ? item.id : id), "");

/** "Working… 3m 12s": a long answer writes nothing to the transcript until it is whole, and time says it isn't stuck. */
const WorkingFor: React.FC<{ readonly since: string; readonly compacting?: boolean }> = (props) => {
  const [now, setNow] = React.useState(Date.now());
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const ms = now - Date.parse(props.since);
  return (
    <span>
      {props.compacting ? "Compacting the chat…" : "Working…"}
      {" "}
      {ms >= WORTH_SAYING_MS ? <span className="num">{took(ms)}</span> : null}
    </span>
  );
};

/**
 * What the session waits for, and that it goes on by itself after it: its turn is over, but it is not all done.
 * `agents`: the agents the chat has rows of, which say how they stand now and not as at the end of the turn. `atWork`:
 * some of them work, and the line of those says so, also for the agents they sent themselves.
 */
const GoesOn: React.FC<{ readonly session: Session; readonly agents: ReadonlySet<string>; readonly atWork: boolean; onSession(id: string): void }> = (props) => {
  const background = (props.session.background ?? []).filter(t => !props.agents.has(t.id) && !(props.atWork && t.type === "subagent"));
  const waits = waitsAtEnd({ ...props.session, background });
  if (waits.length === 0) return null;
  return (
    <div className="note goes-on">
      <Dot mark={waits.some(wait => wait.kind === "work") ? "working" : "waits"} />
      <span>
        {waitPieces(waits).map(({ text, session }, at) =>
          session ? <button key={at} className="link" onClick={() => props.onSession(session)}>{text}</button> : text)}
      </span>
    </div>
  );
};

/**
 * Whether the transcript has the message; once the turn is over, any later word of the person's stands for it. Of a
 * /compact that worked the chat has only the line across.
 */
const hasArrived = (sent: Pending, items: readonly ChatItem[], turnOver: boolean): boolean => {
  const later = items.filter(i => !sent.known.has(i.id));
  const words = later.flatMap(i => (i.kind === "user" || i.kind === "command" ? [sameWords(i.text)] : []));
  return words.includes(sameWords(sent.text)) || (turnOver && words.length > 0) || (asksToCompact(sent.text) && later.some(isCompacted));
};

export const ChatView: React.FC<ChatViewProps> = (props) => {
  const { session, chat, asks } = props;
  const { sessions } = React.useContext(Around);
  const id = session.id;
  const key = `session:${id}`;
  const catalog = useCatalog("session", id);
  const elsewhere = useElsewhere(id, session.topic);
  const [limit, setLimit] = React.useState(PAGE);
  /** What was sent and is not in the transcript yet: shown at once, as the harness writes it only when it takes it. */
  const sent = useSent(id);
  const aim = useAim(key);
  // What leaves for a message that is on its way is gone at once.
  const instead = sent.find(p => p.instead)?.instead;
  const items = React.useMemo(() => {
    const from = instead ? chat.items.findIndex(i => i.id === instead) : -1;
    return from < 0 ? chat.items : chat.items.slice(0, from);
  }, [chat.items, instead]);
  const closed = session.status === "closed";
  // What the harness never took is in the journal: `chat.unsent` has it.
  const unsent = chat.unsent ?? [];
  const pending = closed ? [] : sent.filter(p => !hasArrived(p, items, session.status === "your-turn") && !unsent.some(m => sameWords(m.text) === sameWords(p.text)));
  /** Not the /compact that is being done. */
  const isInQueue = (p: Pending): boolean => session.status === "working" && !(session.compacting && asksToCompact(p.text));
  /** The harness asks something, and what is sent waits for that. */
  const isAsked = session.status === "needs-you" || session.dialog === true;
  const unsaid = props.first !== null && !items.some(i => i.kind === "user" && i.at >= session.createdAt) ? props.first : null;
  const first = closed ? null : unsaid;
  const screen = useScreenAsk(session, asks.length === 0, props.terminals);
  const working = (session.status === "working" || session.status === "starting" || screen.goesOn) && !screen.ask;

  // Pressed, and the harness has not said yet that it began: a second press would ask for another one.
  const [compacted, setCompacted] = React.useState(false);
  React.useEffect(() => {
    if (!compacted) return;
    const timer = setTimeout(() => setCompacted(false), BEGINS_MS);
    return () => clearTimeout(timer);
  }, [compacted]);
  React.useEffect(() => setCompacted(false), [id, session.status]);
  // A closed one is opened for it, as for a message.
  const isFree = ((session.status === "your-turn" && !session.dialog) || closed) && !compacted;
  const away = useAway(session);
  const live = session.status === "working" || session.status === "needs-you";
  const { agents } = props;
  const atEnd = React.useMemo(() => (agents.atWork.length > 0 ? stepsAtEnd(items, live).map(step => step.id) : []), [agents.atWork, items, live]);
  // Those that all stand at the end of the chat, as its last steps, are not told of again under them.
  const agentsLine = agents.atWork.every(call => atEnd.includes(call.id)) ? [] : agents.atWork;
  const at = { opened: `${id}|${away.until}`, over: session.status === "your-turn", last: lastSaid(items) };
  const { scroller, stick, onScroll, below, toEnd, follow } = useStick(at, items, chat.notes, unsent.length, pending.length, first, asks.length, session.status, session.ended?.why, screen.ask?.title, openNeeds(session).map(n => n.id).join());

  React.useEffect(() => setLimit(PAGE), [id]);

  // The harness quit before it took them: they stand at the end, to be sent again or dropped.
  React.useEffect(() => {
    if (closed) setSent(id, []);
  }, [id, closed]);

  const marks = React.useMemo(
    (): Marks | undefined => (chat.notes ? { notes: chat.notes, questions: chat.questions ?? {}, topic: session.topic, tree: props.tree } : undefined),
    [chat.notes, chat.questions, session.topic, props.tree],
  );

  /** To a message: all rows up to it are drawn first. */
  const goTo = (to: string): number => {
    stick.current = false;
    setLimit(now => Math.max(now, rowsOf(items).length));
    return requestAnimationFrame(() => {
      const message = scroller.current?.querySelector(`[data-item="${CSS.escape(to)}"]`);
      if (!message) return;
      // Again: in a chat opened just now, its own scroll to the end is heard only here and reads as "stay at the end".
      stick.current = false;
      const tall = message.clientHeight > (scroller.current?.clientHeight ?? 0) * 0.8;
      message.scrollIntoView({ block: tall ? "start" : "center" });
      message.classList.remove("found");
      requestAnimationFrame(() => message.classList.add("found"));
    });
  };
  // From the session's index.
  React.useEffect(() => {
    if (!props.target) return;
    const frame = goTo(props.target.id);
    return () => cancelAnimationFrame(frame);
  }, [props.target]);

  const known = (): ReadonlySet<string> => new Set(items.map(i => i.id));
  /** Shows a message before the transcript has it; what comes back takes it away. */
  const said = (text: string) => {
    follow();
    setSent(id, [...pending, { text, known: known() }]);
    return () => setSent(id, pending);
  };
  /** Says it in the place of an earlier message; when that did not work, it is in the box again and says why. */
  const sendInstead = async (text: string, to: Exclude<Aim, { readonly kind: "reply" }>) => {
    follow();
    setSent(id, [{ text, known: known(), instead: to.message }]);
    const why = await api().invoke("session:go-back", id, to.message, text, to.files).catch(() => "mag could not go back to that message.");
    readAgain();
    if (!why) return;
    setSent(id, []);
    aimEdit(key, to.message, text, { kind: to.kind, files: to.files, why });
  };
  const sendNow = (words: string) => {
    said(words);
    void api().invoke("session:send", id, words);
  };
  /** Sends what is written in the box, and it alone goes where the box is aimed: a button that says something leaves both as they are. */
  const send = (text: string) => {
    if (aim && aim.kind !== "reply") {
      cancelAim(key);
      return void sendInstead(text, aim);
    }
    const words = aim ? replyText(aim.quote, text) : text;
    setAim(key, null);
    sendNow(words);
  };
  // While the session asks something, its terminal takes keys for the answer.
  const canGoBack = asks.length === 0 && !screen.ask && !isAsked && session.status !== "starting" && pending.length === 0;
  const places = React.useMemo(() => (canGoBack ? placesIn(items) : new Map<string, string>()), [items, canGoBack]);
  const act = (aimAt: () => void) => {
    aimAt();
    focusComposer();
  };
  // Not where something else has it go on (the message that waits, the end of the usage limit, the card of its end), nor
  // where it waits for an answer.
  const canGoOn = (session.status === "your-turn" || closed) && !session.hidden && !isAsked && !session.goesOn && !session.ended
    && pending.length + unsent.length + openNeeds(session).length === 0;
  // When mag had the session go on, what the person said before that is still their last message.
  const lastOwn = items.filter(i => (i.kind === "user" && !isGoOn(i.text)) || i.kind === "command").at(-1);
  const leaving = aim && aim.kind !== "reply" ? aim.message : undefined;
  const talk: Talk = {
    session: session.id,
    places,
    onReply(text) {
      act(() => aimReply(key, quoteOf(text)));
    },
    onEdit(text, message) {
      act(() => aimEdit(key, message, text));
    },
    onBack(message) {
      act(() => aimBack(key, message));
    },
    // Not one that leaves the chat once the box is sent.
    last: lastOwn && !leaving && places.get(lastOwn.id) === lastOwn.id ? lastOwn.id : "",
    onRetry(text, message) {
      void sendInstead(text, { kind: "edit", message, files: false });
    },
    limit: session,
    onDont: props.onStop,
    onTerminal: props.onTerminal,
    onAgain: canGoBack && session.status !== "working" ? () => sendNow(TRY_AGAIN) : undefined,
    quoted(quote, item) {
      return quotedFrom(items, quote, item);
    },
    onGo: goTo,
  };
  const resend = (message: { readonly id: string; readonly text: string }) => {
    follow();
    setSent(id, [...pending, { text: message.text, known: known() }]);
    void api().invoke("message:resend", id, message.id);
  };
  const command = (text: string) => {
    follow();
    void api().invoke("session:send", id, text);
  };
  const compact = () => {
    setCompacted(true);
    command("/compact");
  };
  const answer = (ask: Ask, value: AskAnswer) => {
    follow();
    void api().invoke("ask:answer", ask.id, value);
    if (value.kind === "terminal") props.onTerminal();
  };

  const titleOf = (topic: string): string => findTopic(props.tree, topic)?.title ?? topic;
  // Whose agent started it, which is not always the one it stands under; one the person started has only that.
  const from = props.by ?? props.parent ?? sessions.find(s => s.id === session.continues);
  const lead = props.by
    ? session.fork ? "Forked by the agent of " : "Started by the agent of "
    : props.parent ? (session.fork ? "Forked from " : "Child of ") : session.tookOver ? "Took over coordination from " : "Continued from ";
  const origin = from
    ? (
        <span>
          {lead}
          <SessionLink session={from} onSession={props.onSession} />
        </span>
      )
    : session.continues ? <span>{`${lead}a session that was deleted`}</span> : null;

  return (
    <div className="chat">
      <div className="scroll" ref={scroller} onScroll={onScroll}>
        <div className="col">
          <AgentsContext.Provider value={agents.around}>
            <TalkContext.Provider value={talk}>
              <Conversation
                session={id}
                items={items}
                limit={limit}
                live={live}
                away={away}
                leaving={leaving}
                found={props.target?.id}
                marks={marks}
                onEarlier={() => {
                  stick.current = false;
                  setLimit(limit + PAGE);
                }}
                onFile={props.onFile}
                onSession={props.onSession}
                from={session.fork ? session.createdAt : undefined}
                origin={origin}
              />
            </TalkContext.Provider>
          </AgentsContext.Provider>
          {items.length === 0 && pending.length + unsent.length === 0 && !first && !working && !screen.ask ? <p className="blank">Nothing was said in this session yet.</p> : null}
          {first ? <div className="msg-user pending"><Sent text={first} /></div> : null}
          {session.deaf ? <DeafNote /> : null}
          {unsent.map(m => (
            <div key={m.id} className="msg-user unsent">
              <Sent text={m.text} />
              <small>
                {unsentWords(m, session.ended)}
                {closed
                  ? null
                  : (
                      <button className="link" onClick={props.onTerminal}>
                        Look in the terminal
                      </button>
                    )}
                <button className="link" onClick={() => resend(m)}>
                  {m.unclear ? "Send again" : "Send"}
                </button>
                <button className="link" onClick={() => void api().invoke("message:drop", id, m.id).then(readAgain)}>
                  Drop
                </button>
              </small>
            </div>
          ))}
          {session.ended && !session.goesOn && closed && !isToldByMessage(session.ended, unsent)
            ? (
                <EndedCard
                  ended={session.ended}
                  action={endedWords(session.ended).goesOn && unsent.length === 0
                    ? {
                        label: "Have it go on",
                        run() {
                          api().invoke("session:go-on", id);
                        },
                      }
                    : undefined}
                />
              )
            : null}
          {pending.map((p, i) => (
            <div key={i} className="msg-user pending">
              <Sent text={p.text} />
              {isAsked ? <small>Goes in once you answer</small> : isInQueue(p) ? <small>In the queue: Claude takes it after the step it is on</small> : null}
            </div>
          ))}
          {working
            ? (
                <div className="note">
                  <Dot mark="working" />
                  {session.status !== "working" ? "Starting Claude Code…" : <WorkingFor since={session.compacting ?? turnStart(items)} compacting={session.compacting !== undefined} />}
                </div>
              )
            : null}
          <AgentsContext.Provider value={agents.around}>
            <AgentsLine session={id} calls={agentsLine} />
          </AgentsContext.Provider>
          {!working && pending.length === 0 ? <GoesOn session={session} agents={agents.known} atWork={agents.atWork.length > 0} onSession={props.onSession} /> : null}
          {Object.values(chat.questions ?? {})
            .filter(q => q.state === "open" && !callThatAsked(items, q.id))
            .map(q => (
              <div key={q.id} data-item={q.id}>
                <WhichCard question={q} />
              </div>
            ))}
          <AskedBefore session={session} />
          <NeedsCard session={session} titleOf={titleOf} />
          {asks.map(a => (
            <AskCard key={a.id} ask={a} onAnswer={value => answer(a, value)} onTerminal={() => answer(a, { kind: "terminal" })} />
          ))}
          {chat.noTranscript && !working && pending.length === 0 ? <div className="note">{BEGINS_AGAIN}</div> : null}
          <StoppedNote session={session} titleOf={titleOf} onGoOn={canGoOn ? () => sendNow(GO_ON) : undefined} />
          {session.hidden ? <ClosedCard session={session} onOpenAgain={props.onOpenAgain} onContinue={props.onContinue} /> : null}
          {screen.ask ? <ScreenCard ask={screen.ask} busy={screen.busy} onPick={screen.pick} onTerminal={props.onTerminal} /> : null}
        </div>
      </div>
      {below
        ? (
            <div className="below">
              <button onClick={toEnd}>New answer below</button>
            </div>
          )
        : null}
      {isAsked && asks.length === 0 && screen.read && !screen.ask && !screen.goesOn
        ? (
            <div className="waiting">
              <Dot mark="needs" />
              <span>
                {session.dialog
                  ? "Claude Code has something open in its terminal. What you send waits until you close it there."
                  : items.length === 0 || first
                    ? "Claude Code has not started yet. It may ask something in its terminal, such as whether to trust this folder."
                    : "Claude Code asks something only its terminal can show."}
              </span>
              <button className="btn primary" onClick={props.onTerminal}>
                Look in the terminal
              </button>
            </div>
          )
        : null}
      <Composer
        draftKey={key}
        autoFocus
        aim={<AimLine draftKey={key} hasFiles={leaving !== undefined && changesFiles(items, leaving)} />}
        onEscape={aim ? () => cancelAim(key) : undefined}
        placeholder={session.hidden ? "Message Claude and open the session again…" : session.status === "working" ? "Queue a follow-up…" : "Message Claude…"}
        onSend={send}
        commands={catalog.commands}
        files={{ session: id }}
        onInterrupt={session.status === "working" ? props.onStop : undefined}
        foot={<UnderChat session={session} tree={props.tree} elsewhere={elsewhere} onStartAgain={props.onStartAgain} />}
      >
        <RunBar
          session={session}
          catalog={catalog}
          chat={chat}
          onCommand={command}
          onPick={pick => void api().invoke("session:pick", id, pick)}
          onMode={mode => void api().invoke("session:mode", id, mode)}
          onCompact={isFree ? compact : null}
        />
      </Composer>
    </div>
  );
};

type ChildViewProps = {
  readonly parent: Session;
  readonly fork: boolean;
  readonly tree: Topic;
  onFork(fork: boolean): void;
  onStart(text: string, options: StartOptions): void;
  onFile(path: string, how?: FileHow): void;
};

const AS_PARENT = "As its parent runs";

/** A child session not started yet: clean, or a fork of its parent's conversation. It starts as its parent runs. */
export const ChildView: React.FC<ChildViewProps> = (props) => {
  const { parent } = props;
  const chat = useChat(parent.id, parent.status !== "closed", parent.status);
  const fork = props.fork && !chat.noTranscript;
  const catalog = useCatalog("session", parent.id);
  const [limit, setLimit] = React.useState(PAGE);
  const draftKey = `child:${parent.id}`;
  const [{ options = {} }, pick] = usePicked(draftKey);
  // What is not picked for it, it takes from its parent as it starts (sessions.start). "Never ask" it takes only from
  // one that runs, whose hooks say so: not of one that only starts.
  const { mode, ...runs } = runsWith(parent.info);
  const passed = mode === "bypassPermissions" && (parent.status === "closed" || parent.status === "starting") ? undefined : mode;
  const base = { picks: { ...runs, ...(passed && { mode: passed }) }, whose: { model: AS_PARENT, effort: AS_PARENT, mode: AS_PARENT } };
  const { scroller, onScroll } = useStick({ opened: `${parent.id}:${fork}`, over: false, last: "" }, chat.items);
  const used = chat.tokens > 0 ? contextUsed({ tokens: chat.tokens, compactsAt: chat.compactsAt, contextSize: parent.info?.contextSize ?? 0 }) : null;
  const topics = titlesTo(props.tree, parent.topic).map(t => t.title);
  return (
    <div className="chat">
      <div className="scroll" ref={scroller} onScroll={onScroll}>
        <div className="col">
          {fork
            ? (
                <>
                  <div className="past">
                    <Conversation session={parent.id} items={chat.items} limit={limit} onEarlier={() => setLimit(limit + PAGE)} onFile={props.onFile} />
                  </div>
                  <div className="fromline">The fork goes on from here</div>
                </>
              )
            : (
                <div className="blank">
                  <b>Starts clean</b>
                  It gets the topic&apos;s context and knows where to find the conversation of “
                  {parent.name}
                  ”, but doesn&apos;t
                  load it.
                </div>
              )}
        </div>
      </div>
      <Composer
        draftKey={draftKey}
        autoFocus
        rows={2}
        placeholder={fork ? "Try something else from here…" : "What should the child session do?"}
        onSend={text => props.onStart(text, options)}
        commands={catalog.commands}
        files={{ session: parent.id }}
        top={(
          <div className="kin">
            <span>
              Child of
              {" "}
              <b>{parent.name}</b>
            </span>
            <div className="seg big">
              <button className={fork ? "" : "on"} onClick={() => props.onFork(false)}>
                Clean
              </button>
              <button
                className={fork ? "on" : ""}
                title={chat.noTranscript ? "Claude Code has deleted this session's transcript, so there is no conversation to copy" : "Starts with a copy of the whole conversation"}
                disabled={chat.noTranscript}
                onClick={() => props.onFork(true)}
              >
                Fork
                <span>{used ? ` · ${used.share}%` : ""}</span>
              </button>
            </div>
          </div>
        )}
        foot={(
          <div className="gline">
            <span>
              {fork
                ? `Gets the whole conversation${chat.tokens > 0 ? `, ${tokensLabel(chat.tokens)} tokens` : ""}`
                : `Gets ${topics.join(" + ") || props.tree.title}, and where to find the parent`}
            </span>
            <span>Runs in the parent&apos;s folder</span>
          </div>
        )}
      >
        <StartBar catalog={catalog} options={options} base={base} onChange={options => pick({ options })} note="For this session only." />
      </Composer>
    </div>
  );
};
