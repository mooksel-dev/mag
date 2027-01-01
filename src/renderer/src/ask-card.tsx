import React from "react";
import { alwaysOf } from "../../shared/ask-always.ts";
import { toolSummary, toolTitle } from "../../shared/transcript.ts";
import type { Ask, AskAnswer } from "../../shared/types.ts";
import { FileActsContext } from "./file-acts.ts";
import { Dot } from "./icons.tsx";
import { isCovered } from "./layers.ts";
import { Prose } from "./prose.tsx";

// What the session asks before it goes on, answered in the chat: a tool to allow, a question with options, a plan to
// approve. The harness waits on its hook meanwhile; "Answer in the terminal" hands it back to the harness's own prompt.

const DETAIL_LIMIT = 4000;
/** A card that has just come takes no key yet: an Enter meant for something else must not allow a command. */
const KEY_GUARD_MS = 1000;

type AskCardProps = {
  readonly ask: Ask;
  onAnswer(answer: AskAnswer): void;
  onTerminal(): void;
};

type Question = {
  readonly question: string;
  readonly header?: string;
  readonly multiSelect?: boolean;
  readonly options?: readonly { readonly label: string; readonly description?: string }[];
};

const string = (value: unknown): string => (typeof value === "string" ? value : "");

const questionsOf = (input: Readonly<Record<string, unknown>>): readonly Question[] =>
  Array.isArray(input.questions)
    ? (input.questions as readonly Question[]).filter(q => typeof q?.question === "string")
    : [];

const TerminalButton: React.FC<{ onClick(): void }> = props => (
  <button className="btn quiet" title="Answer in Claude Code's own prompt" onClick={props.onClick}>
    In the terminal
  </button>
);

const QuestionsCard: React.FC<AskCardProps> = (props) => {
  const questions = questionsOf(props.ask.input);
  const [picked, setPicked] = React.useState<Readonly<Record<string, readonly string[]>>>({});
  const [other, setOther] = React.useState<Readonly<Record<string, string>>>({});
  const answerOf = (q: Question): string =>
    [...(picked[q.question] ?? []), ...(other[q.question]?.trim() ? [other[q.question]?.trim() ?? ""] : [])].join(", ");
  const ready = questions.every(q => answerOf(q).length > 0);
  const toggle = (q: Question, label: string) => {
    const now = picked[q.question] ?? [];
    const next = q.multiSelect ? (now.includes(label) ? now.filter(l => l !== label) : [...now, label]) : [label];
    setPicked({ ...picked, [q.question]: next });
    if (!q.multiSelect) setOther({ ...other, [q.question]: "" });
  };
  const answer = () =>
    props.onAnswer({ kind: "answers", answers: Object.fromEntries(questions.map(q => [q.question, answerOf(q)])) });
  return (
    <div className="ask-card">
      {questions.map((q, i) => (
        <div key={q.question} className="ask-question">
          <div className="q">
            {i === 0 ? <Dot mark="needs" /> : null}
            {q.question}
          </div>
          <div className="why">
            {q.multiSelect ? "Pick any that fit" : "Pick one"}
            {questions.length > 1 ? ` · ${i + 1} of ${questions.length}` : ""}
          </div>
          {(q.options ?? []).map(o => (
            <button
              key={o.label}
              className={`opt ${(picked[q.question] ?? []).includes(o.label) ? "picked" : ""}`}
              onClick={() => toggle(q, o.label)}
            >
              {o.label}
              {o.description ? <small>{o.description}</small> : null}
            </button>
          ))}
          <input
            placeholder="Something else…"
            value={other[q.question] ?? ""}
            onChange={(e) => {
              setOther({ ...other, [q.question]: e.target.value });
              if (!q.multiSelect && e.target.value) setPicked({ ...picked, [q.question]: [] });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && ready) answer();
            }}
          />
        </div>
      ))}
      <div className="btns">
        <button className="btn primary" disabled={!ready} onClick={answer}>
          Answer
        </button>
        <button className="btn" onClick={() => props.onAnswer({ kind: "deny", message: "The user skipped the question." })}>
          Skip
        </button>
        <span className="sp" />
        <TerminalButton onClick={props.onTerminal} />
      </div>
    </div>
  );
};

const PlanCard: React.FC<AskCardProps> = (props) => {
  const [feedback, setFeedback] = React.useState("");
  const acts = React.useContext(FileActsContext);
  return (
    <div className="ask-card">
      <div className="q">
        <Dot mark="needs" />
        Claude has a plan. Go ahead?
      </div>
      <div className="plan">
        <Prose text={string(props.ask.input.plan)} onFile={(path, how) => acts.ask(path, { session: props.ask.session }, how)} />
      </div>
      <textarea
        rows={2}
        placeholder="Or say what to change in the plan…"
        value={feedback}
        onChange={e => setFeedback(e.target.value)}
      />
      <div className="btns">
        {feedback.trim()
          ? (
              <button className="btn primary" onClick={() => props.onAnswer({ kind: "deny", message: feedback })}>
                Keep planning with this
              </button>
            )
          : (
              <>
                <button className="btn primary" onClick={() => props.onAnswer({ kind: "plan", mode: "auto" })}>
                  Yes, auto
                </button>
                <button className="btn" onClick={() => props.onAnswer({ kind: "plan", mode: "acceptEdits" })}>
                  Yes, accept edits
                </button>
                <button className="btn" onClick={() => props.onAnswer({ kind: "plan", mode: "default" })}>
                  Yes, ask before edits
                </button>
              </>
            )}
        <span className="sp" />
        <TerminalButton onClick={props.onTerminal} />
      </div>
    </div>
  );
};

const detailOf = (ask: Ask): string => {
  const input = ask.input;
  if (ask.tool === "Bash") return string(input.command);
  if (ask.tool === "Edit" || ask.tool === "MultiEdit") {
    return `${string(input.file_path)}\n\n- ${string(input.old_string)}\n+ ${string(input.new_string)}`;
  }
  if (ask.tool === "Write") return `${string(input.file_path)}\n\n${string(input.content)}`;
  return JSON.stringify(input, null, 2);
};

/** A key pressed on nothing in particular, or in the composer with nothing typed: it can answer the card. */
const isFree = (target: EventTarget | null): boolean =>
  target === document.body
  || (target instanceof HTMLTextAreaElement && target.closest(".composer") !== null && target.value.trim() === "");

const ToolCard: React.FC<AskCardProps> = (props) => {
  const [denying, setDenying] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const input = props.ask.input as Record<string, unknown>;
  const why = props.ask.tool === "Bash" ? string(input.description) : toolSummary(props.ask.tool, input);
  const detail = detailOf(props.ask);
  const always = alwaysOf(props.ask.suggestions);
  const latest = React.useRef(props.onAnswer);
  latest.current = props.onAnswer;
  const card = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (denying) return;
    const since = Date.now();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.isComposing || e.shiftKey || !isFree(e.target) || isCovered()) return;
      // One Enter answers one question: the first that waits.
      if (document.querySelector("[data-enter-allows]") !== card.current) return;
      if (Date.now() - since < KEY_GUARD_MS) return;
      if (e.metaKey && !always) return;
      e.preventDefault();
      latest.current({ kind: "allow", always: e.metaKey });
    };
    // Before the composer sees the key: a message it is about to send must not also answer the card.
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [denying, always === null, props.ask.id]);

  return (
    <div className="ask-card" ref={card} data-enter-allows="">
      <div className="q">
        <Dot mark="needs" />
        Allow
        {" "}
        {toolTitle(props.ask.tool)}
        ?
      </div>
      {why ? <div className="why">{why}</div> : null}
      {detail ? <pre>{detail.length > DETAIL_LIMIT ? `${detail.slice(0, DETAIL_LIMIT)}\n…` : detail}</pre> : null}
      {denying
        ? (
            <textarea
              rows={2}
              autoFocus
              placeholder="What to do instead (optional)…"
              value={message}
              onChange={e => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  props.onAnswer({ kind: "deny", message });
                }
              }}
            />
          )
        : null}
      <div className="btns">
        {denying
          ? (
              <>
                <button className="btn primary" onClick={() => props.onAnswer({ kind: "deny", message })}>
                  Don&apos;t allow
                  {" "}
                  <small>⏎</small>
                </button>
                <button className="btn" onClick={() => setDenying(false)}>
                  Back
                </button>
              </>
            )
          : (
              <>
                <button className="btn primary" onClick={() => props.onAnswer({ kind: "allow" })}>
                  Yes
                  {" "}
                  <small>⏎</small>
                </button>
                {always
                  ? (
                      <button
                        className="btn"
                        title={always.full ?? "Does what Claude Code suggests, so it need not ask again"}
                        onClick={() => props.onAnswer({ kind: "allow", always: true })}
                      >
                        {always.text}
                        {always.code ? <code>{always.code}</code> : null}
                        {" "}
                        <small>⌘⏎</small>
                      </button>
                    )
                  : null}
                <button className="btn" onClick={() => setDenying(true)}>
                  No…
                </button>
              </>
            )}
        <span className="sp" />
        <TerminalButton onClick={props.onTerminal} />
      </div>
    </div>
  );
};

export const AskCard: React.FC<AskCardProps> = props =>
  props.ask.tool === "AskUserQuestion" && questionsOf(props.ask.input).length > 0
    ? (
        <QuestionsCard {...props} />
      )
    : props.ask.tool === "ExitPlanMode"
      ? (
          <PlanCard {...props} />
        )
      : (
          <ToolCard {...props} />
        );
