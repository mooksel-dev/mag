import React from "react";
import { api } from "../../preload/api.ts";
import { askedBefore, needWords, openNeeds } from "../../shared/needs.ts";
import type { Need, Session } from "../../shared/types.ts";
import { reasonOf } from "./reason.ts";

// What a session proposed and only the person's word does: a session to start, close or open again. It stands at the
// end of that session's chat, where the answer above it says why. What the agent asks them has no card of mag's: it is
// in its answer, or in the harness's own form (ask-card.tsx).

/** The buttons: what is done, and what is not. */
const DOES: Readonly<Partial<Record<Need["kind"], readonly [string, string]>>> = {
  start: ["Create", "Not now"],
  close: ["Close it", "Keep it"],
  open: ["Open it", "Not now"],
};

export const NeedsCard: React.FC<{ readonly session: Session }> = ({ session }) => {
  const needs = openNeeds(session);
  const [busy, setBusy] = React.useState(false);
  const [told, setTold] = React.useState("");
  const [failure, setFailure] = React.useState("");
  if (needs.length === 0) return null;

  const answer = async (need: string, words: string) => {
    setBusy(true);
    setFailure("");
    await api().invoke("need:answer", session.id, [{ need, words }]).catch((e: unknown) => setFailure(reasonOf(e)));
    setBusy(false);
  };

  return (
    <div className="needs-card" aria-label="Waits for you">
      {needs.map((need) => {
        const [yes, no] = DOES[need.kind] ?? ["", ""];
        return (
          <div key={need.id} className="need">
            <div className="x">
              <span>{needWords(need)}</span>
              {need.about ? <small>{need.about}</small> : null}
              {need.start
                ? (
                    <button className="link" aria-expanded={told === need.id} onClick={() => setTold(told === need.id ? "" : need.id)}>
                      {told === need.id ? "Hide what it is told" : "What it is told"}
                    </button>
                  )
                : null}
              {need.start && told === need.id ? <pre>{need.start.message}</pre> : null}
            </div>
            <button className="btn primary" disabled={busy} onClick={() => void answer(need.id, yes)}>
              {yes}
            </button>
            <button className="btn quiet" disabled={busy} onClick={() => void answer(need.id, "")}>
              {no}
            </button>
          </div>
        );
      })}
      {failure ? <small className="bad">{failure}</small> : null}
    </div>
  );
};

/** What a mag of before kept as questions of the session, apart from its answer: their words, until the person writes there. */
export const AskedBefore: React.FC<{ readonly session: Session }> = ({ session }) => {
  const asked = askedBefore(session);
  if (asked.length === 0) return null;
  return (
    <div className="asked-before">
      Asked with this answer:
      <ul>
        {asked.map(need => (
          <li key={need.id}>
            {need.text}
            {need.options?.length ? <small>{need.options.join(" · ")}</small> : null}
          </li>
        ))}
      </ul>
    </div>
  );
};
