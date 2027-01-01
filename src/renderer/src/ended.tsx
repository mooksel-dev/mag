import React from "react";
import { stoppedLine } from "../../shared/closing.ts";
import { endedWords, type Ended } from "../../shared/process-end.ts";
import { isCutByStartingAgain } from "../../shared/status.ts";
import type { Session } from "../../shared/types.ts";
import { Dot } from "./icons.tsx";
import { canTakeOver } from "./sources.tsx";

type EndedCardProps = {
  readonly ended: Ended;
  /** Its last words are on the screen beside it. */
  readonly brief?: boolean;
  /** The one thing to do about it from here, when there is one. */
  readonly action?: { readonly label: string; run(): void };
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

type ClosedCardProps = {
  readonly session: Session;
  onOpenAgain(): void;
  onContinue(kind: "session" | "coordinator"): void;
};

/** At the end of a closed session's chat: the same conversation again, or a new session that goes on from it. */
export const ClosedCard: React.FC<ClosedCardProps> = ({ session, onOpenAgain, onContinue }) => {
  const [coordinates, setCoordinates] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    setCoordinates(false);
    void canTakeOver(session).then(can => alive && setCoordinates(can)).catch(() => undefined);
    return () => void (alive = false);
  }, [session.id]);
  return (
    <div className="stopped closed">
      <div>
        <span>This session is closed. Its conversation is kept.</span>
        <div className="btns">
          <button className="btn" title="The same conversation goes on here" onClick={onOpenAgain}>
            Open again
          </button>
          <button className="btn" title="A new session that starts from the last answer here" onClick={() => onContinue("session")}>
            Continue in a new session
          </button>
          {coordinates
            ? (
                <button className="btn" title="A new session takes its place for the sessions it gave work to" onClick={() => onContinue("coordinator")}>
                  Take over coordination
                </button>
              )
            : null}
        </div>
      </div>
    </div>
  );
};

/** At the end of the chat of a session whose process was ended while it was going: what nobody finished, with the mark the session has for it. */
export const StoppedNote: React.FC<{ readonly session: Session; titleOf(topic: string): string; onGoOn?(): void }> = ({ session, titleOf, onGoOn }) => {
  const line = stoppedLine(session, titleOf);
  if (!line) return null;
  return (
    <div className="note goes-on">
      {isCutByStartingAgain(session) ? <Dot mark="failed" /> : null}
      <span>
        {line}
        {" "}
        {onGoOn ? <button className="link" onClick={onGoOn}>Have it go on</button> : null}
      </span>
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
