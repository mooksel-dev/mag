import React from "react";
import { api } from "../../preload/api.ts";
import { closingWords } from "../../shared/closing.ts";
import { askedBefore, needWords, openNeeds, startsWith } from "../../shared/needs.ts";
import type { Need, Picked, Session } from "../../shared/types.ts";
import { Around } from "./around.ts";
import { useCatalog } from "./catalog.ts";
import { ModelAndEffort } from "./model-chips.tsx";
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

/** What closing the session it proposes to close would stop, and what goes on. */
const closingOf = (need: Need, sessions: readonly Session[], titleOf: (topic: string) => string): readonly string[] => {
  const target = need.kind === "close" ? sessions.find(s => s.id === need.target) : undefined;
  return target ? closingWords(target, sessions, titleOf) : [];
};

type NeedsCardProps = { readonly session: Session; titleOf(topic: string): string };

export const NeedsCard: React.FC<NeedsCardProps> = ({ session, titleOf }) => {
  const { sessions } = React.useContext(Around);
  const needs = openNeeds(session);
  const [busy, setBusy] = React.useState(false);
  const [told, setTold] = React.useState("");
  const [failure, setFailure] = React.useState("");
  /** What the person picked instead of what is proposed, by the moment it was: put again, it is another proposal. */
  const [picks, setPicks] = React.useState<Readonly<Record<string, Picked>>>({});
  const catalog = useCatalog("session", session.id);
  if (needs.length === 0) return null;

  const answer = async (need: Need, words: string) => {
    setBusy(true);
    setFailure("");
    const picked = picks[need.at];
    await api().invoke("need:answer", session.id, [{ need: need.id, words, ...(picked && { picked }) }]).catch((e: unknown) => setFailure(reasonOf(e)));
    setBusy(false);
  };

  return (
    <div className="needs-card" aria-label="Waits for you">
      {needs.map((need) => {
        const [yes, no] = DOES[need.kind] ?? ["", ""];
        const start = need.start && startsWith(need.start, picks[need.at]);
        const pick = (more: Picked) => setPicks({ ...picks, [need.at]: { ...picks[need.at], ...more } });
        return (
          <div key={need.id} className="need">
            <div className="x">
              <span>{needWords(need)}</span>
              {need.about ? <small>{need.about}</small> : null}
              {closingOf(need, sessions, titleOf).map(line => <small key={line}>{line}</small>)}
              {start?.options.model
                ? (
                    <div className="picks">
                      <ModelAndEffort catalog={catalog} model={start.options.model} noModel="" effort={start.options.effort ?? ""} onModel={m => pick({ model: m.value })} onEffort={effort => pick({ effort })} />
                      {start.agentPick ? <small>{start.agentPick.why}</small> : null}
                    </div>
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
            </div>
            <button className="btn primary" disabled={busy} onClick={() => void answer(need, yes)}>
              {yes}
            </button>
            <button className="btn quiet" disabled={busy} onClick={() => void answer(need, "")}>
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
