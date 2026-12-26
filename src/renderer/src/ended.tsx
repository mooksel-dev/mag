import React from "react";
import { endedWords, type Ended } from "../../shared/ended.ts";
import { Dot } from "./icons.tsx";

type EndedCardProps = {
  readonly ended: Ended;
  /** Its last words are on the screen beside it. */
  readonly brief?: boolean;
  /** The one thing to do about it from here, when there is one. */
  readonly action?: { readonly label: string; readonly run: () => void };
};

/** Why the session's process is gone although it was not done: what happened, what it said, what to do. */
export const EndedCard: React.FC<EndedCardProps> = (props) => {
  const words = endedWords(props.ended);
  return (
    <div className="stopped" role="status">
      <Dot mark="failed" />
      <div>
        <b>{words.title}</b>
        {props.ended.said && !props.brief ? <pre>{props.ended.said}</pre> : null}
        <span>{words.hint}</span>
      </div>
      {props.action
        ? (
            <button className="btn" onClick={props.action.run}>
              {props.action.label}
            </button>
          )
        : null}
    </div>
  );
};

/** Its process runs and mag hears nothing of it. */
export const DeafNote: React.FC = () => (
  <div className="stopped" role="status">
    <Dot mark="failed" />
    <div>
      <b>mag does not hear Claude Code</b>
      <span>
        You can talk to it, but it was not told what its topic is, and mag cannot say when it works. Most likely hooks are
        turned off in Claude Code&apos;s settings (disableAllHooks).
      </span>
    </div>
  </div>
);
