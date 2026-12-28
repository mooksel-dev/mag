import React from "react";
import { api } from "../../preload/api.ts";
import { answerText, isOpen, needWords, openNeeds, pastNeeds } from "../../shared/needs.ts";
import { since } from "../../shared/time.ts";
import type { Need, NeedAnswer, Session } from "../../shared/types.ts";
import { setPick, usePicks, type Picked } from "./drafts.ts";
import { ChevronIcon, CloseIcon, Dot, EditIcon } from "./icons.tsx";
import { reasonOf } from "./reason.ts";

// What a session waits for the person with: at the end of its chat, and on the topic's page. One question is answered
// with a click. Of several each gets its mark first, and what is marked goes as one message: the session would start on
// the first answer while the person still reads the second question.

/** The buttons of mag's own questions: what is done, and what is not. */
const DOES: Readonly<Partial<Record<Need["kind"], readonly [string, string]>>> = {
  start: ["Create", "Not now"],
  close: ["Close it", "Keep it"],
  open: ["Open it", "Not now"],
};

const NOTHING: Picked = { option: "", own: null };

const wordsOf = (pick: Picked | undefined): string => [pick?.option, pick?.own?.trim()].filter(Boolean).join("\n");

type AnswersProps = {
  readonly need: Need;
  readonly pick: Picked;
  readonly busy: boolean;
  /** One of several: a click marks the answer. */
  readonly several: boolean;
  onAnswer(words: string): void;
  onPick(pick: Picked): void;
  /** Enter in the field for their own words. */
  onDone(): void;
};

const Answers: React.FC<AnswersProps> = (props) => {
  const { need, pick, several } = props;
  // With nothing to pick from there is only this.
  const own = pick.own ?? (need.options.length === 0 ? "" : null);
  if (!several && need.options.length === 0) return null;
  return (
    <>
      <div className="btns">
        {need.options.map(o =>
          several
            ? (
                <button
                  key={o}
                  className={`btn ${pick.option === o ? "picked" : ""}`}
                  aria-pressed={pick.option === o}
                  disabled={props.busy}
                  onClick={() => props.onPick({ ...pick, option: pick.option === o ? "" : o })}
                >
                  {/* It is a choice, not yet an answer: nothing goes before Send. */}
                  <i className="mark" />
                  {o}
                </button>
              )
            : (
                <button key={o} className="btn" disabled={props.busy} onClick={() => props.onAnswer(o)}>
                  {o}
                </button>
              ))}
        {several && own === null
          ? (
              <button
                className="iconbtn"
                disabled={props.busy}
                title="In your own words, instead of these or with one of them"
                aria-label="In your own words"
                onClick={() => props.onPick({ ...pick, own: "" })}
              >
                <EditIcon size={14} />
              </button>
            )
          : null}
      </div>
      {several && own !== null
        ? (
            <textarea
              rows={1}
              autoFocus={pick.own === ""}
              placeholder="In your own words…"
              aria-label={`Your words to: ${need.text}`}
              value={own}
              disabled={props.busy}
              onChange={e => props.onPick({ ...pick, own: e.target.value })}
              onBlur={() => {
                if (pick.own?.trim() === "") props.onPick({ ...pick, own: null });
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  props.onDone();
                }
                // Here it leaves the field; it does not stop the session.
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
            />
          )
        : null}
    </>
  );
};

type NeedsCardProps = {
  readonly session: Session;
  /** Away from the session: what it is called, and the way to it. */
  readonly from?: string;
  onOpen?(): void;
  /** In the chat: shows the answer as a message at once; what it gives back takes that away again. */
  onSaid?(text: string): () => void;
  readonly ref?: React.Ref<HTMLDivElement>;
};

export const NeedsCard: React.FC<NeedsCardProps> = props => <Questions {...props} needs={openNeeds(props.session)} />;

/** What it asked before the talk went on: a line at the end of the chat, which opens to the same questions. */
export const PastNeeds: React.FC<Pick<NeedsCardProps, "session" | "onSaid">> = (props) => {
  const needs = pastNeeds(props.session);
  const [shown, setShown] = React.useState(false);
  if (needs.length === 0) return null;
  return (
    <div className="past-needs">
      <button
        className={shown ? "open" : ""}
        aria-expanded={shown}
        title="The chat went on, or it was settled elsewhere: nothing here waits for you"
        onClick={() => setShown(!shown)}
      >
        <ChevronIcon />
        {needs.length === 1 ? "1 earlier question" : `${needs.length} earlier questions`}
      </button>
      {shown ? <Questions {...props} needs={needs} /> : null}
    </div>
  );
};

const Questions: React.FC<NeedsCardProps & { readonly needs: readonly Need[] }> = (props) => {
  const { session, from, needs } = props;
  const picks = usePicks(session.id);
  const [busy, setBusy] = React.useState(false);
  const [told, setTold] = React.useState("");
  const [failure, setFailure] = React.useState("");
  const send = React.useRef<HTMLButtonElement>(null);
  if (needs.length === 0) return null;

  const asked = needs.filter(n => n.kind === "ask");
  const several = asked.length > 1 || asked.some(n => picks[n.id]);
  const marked = asked.flatMap((n): readonly NeedAnswer[] => (wordsOf(picks[n.id]) ? [{ need: n.id, words: wordsOf(picks[n.id]) }] : []));
  const left = asked.length - marked.length;

  const answer = async (answers: readonly NeedAnswer[]) => {
    const text = answerText(asked, answers);
    const takeBack = text ? props.onSaid?.(text) : undefined;
    setBusy(true);
    setFailure("");
    try {
      await api().invoke("need:answer", session.id, answers);
      for (const { need } of answers) setPick(session.id, need, null);
    } catch (e) {
      takeBack?.();
      setFailure(reasonOf(e));
    }
    setBusy(false);
  };

  return (
    <div className="needs-card" ref={props.ref} aria-label={needs.some(isOpen) ? "Waits for you" : "Earlier questions"}>
      {needs.map((need, i) => {
        const does = DOES[need.kind];
        const say = (words: string) => void answer([{ need: need.id, words }]);
        return (
          <div key={need.id} className="need">
            {isOpen(need) ? <Dot mark="needs" /> : null}
            <div className="x">
              {props.onOpen
                ? (
                    <button className="asked" title="Go to the session" onClick={props.onOpen}>
                      {needWords(need)}
                    </button>
                  )
                : (
              // Right above stand the words that ask it.
                    <span>{need.kind === "seen" ? "Waits for your answer" : needWords(need)}</span>
                  )}
              {need.about ? <small>{need.about}</small> : null}
              {need.past?.settledIn ? <small>{`Settled in “${need.past.settledIn}”`}</small> : null}
              {from && i === 0
                ? (
                    <small>
                      {from}
                      {" "}
                      ·
                      {" "}
                      {since(need.at)}
                    </small>
                  )
                : null}
              {need.start
                ? (
                    <button className="link" aria-expanded={told === need.id} onClick={() => setTold(told === need.id ? "" : need.id)}>
                      {told === need.id ? "Hide what it is told" : "What it is told"}
                    </button>
                  )
                : null}
              {need.start && told === need.id ? <pre>{need.start.message}</pre> : null}
              {need.kind === "ask"
                ? (
                    <Answers
                      need={need}
                      pick={picks[need.id] ?? NOTHING}
                      busy={busy}
                      several={several}
                      onAnswer={say}
                      onPick={pick => setPick(session.id, need.id, pick)}
                      onDone={() => (left === 0 ? void answer(marked) : send.current?.focus())}
                    />
                  )
                : null}
            </div>
            {does
              ? (
                  <>
                    <button className="btn primary" disabled={busy} onClick={() => say(does[0])}>
                      {does[0]}
                    </button>
                    <button className="btn quiet" disabled={busy} onClick={() => say("")}>
                      {does[1]}
                    </button>
                  </>
                )
              : (
                  <button className="iconbtn" disabled={busy} title="Nothing to answer: take it off" aria-label="Take it off" onClick={() => say("")}>
                    <CloseIcon size={12} />
                  </button>
                )}
          </div>
        );
      })}
      {several
        ? (
            <div className="btns answers">
              <button ref={send} className="btn primary" disabled={busy || marked.length === 0} onClick={() => void answer(marked)}>
                {marked.length === 0 ? "Send answers" : `Send ${marked.length} ${marked.length === 1 ? "answer" : "answers"}`}
              </button>
              {marked.length === 0 ? <small>Mark your answers above, then send them together</small> : null}
              {marked.length > 0 && left > 0 ? <small>{left === 1 ? "The other one stays here" : `The other ${left} stay here`}</small> : null}
            </div>
          )
        : null}
      {failure ? <small className="bad">{failure}</small> : null}
    </div>
  );
};
