import React from "react";
import { api } from "../../preload/api.ts";
import { dayLabel } from "../../shared/time.ts";
import type { Disagreement, DisagreementSide } from "../../shared/types.ts";
import { Dot } from "./icons.tsx";
import { readAgain } from "./read-again.ts";
import { reasonOf } from "./reason.ts";

// Two statements that cannot both hold, for the person to pick from. It stands in the chat of the session that asked,
// where the context is, and stops nothing; the pages of the topics it is about only lead there. What the model would
// keep is shown as its advice, never picked for them.

type Side = 0 | 1;
const PICKS = ["first", "second"] as const;

const whence = (side: DisagreementSide): string => [side.source, side.date ? dayLabel(`${side.date}T12:00:00`) : ""].filter(Boolean).join(" · ");

const cut = (text: string): string => text.replace(/\s+/g, " ").trim();

const settledAs = (question: Disagreement): string => {
  if (question.state === "both") return "Both hold";
  if (question.state === "gone") return "Settled in the files since";
  return `Holds: ${cut(question.sides[question.state === "first" ? 0 : 1].text)}`;
};

export const WhichCard: React.FC<{ readonly question: Disagreement }> = (props) => {
  const { question } = props;
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState("");
  if (question.state !== "open") {
    return (
      <div className="note which-done" title={question.sides.map(s => `${cut(s.text)} (${whence(s)})`).join("\n")}>
        {settledAs(question)}
      </div>
    );
  }
  const answer = async (pick: "first" | "second" | "both") => {
    setBusy(true);
    setFailure("");
    try {
      await api().invoke("question:answer", question.id, pick);
    } catch (e) {
      setFailure(reasonOf(e));
    }
    setBusy(false);
    readAgain();
  };
  const side = (i: Side) => {
    const one = question.sides[i];
    return (
      <button key={i} className="opt" disabled={busy} title="This one holds; the other goes to the history" onClick={() => void answer(PICKS[i])}>
        {cut(one.text)}
        <small>{whence(one)}</small>
      </button>
    );
  };
  return (
    <div className="ask-card which">
      <div className="q">
        <Dot mark="needs" />
        Which of these holds?
      </div>
      <div className="why">{question.why}</div>
      {side(0)}
      {side(1)}
      {question.proposal
        ? (
            <p className="advice">
              Claude would say:
              {" "}
              {question.proposal}
            </p>
          )
        : null}
      <div className="btns">
        <button className="btn quiet" disabled={busy} onClick={() => void answer("both")}>
          Both hold
        </button>
      </div>
      {failure ? <p className="why bad">{failure}</p> : null}
    </div>
  );
};
