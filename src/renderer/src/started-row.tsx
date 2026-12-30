import React from "react";
import { api } from "../../preload/api.ts";
import { whyItRunsSo } from "../../shared/session-info.ts";
import { markOf } from "../../shared/status.ts";
import type { Row } from "../../shared/turns.ts";
import type { Chat } from "../../shared/types.ts";
import { Around } from "./around.ts";
import { useCatalog } from "./catalog.ts";
import { Dot } from "./icons.tsx";
import { SessionModel } from "./model-chips.tsx";

// A session the agent started, in its chat: a line of its own that opens it, with the model and effort it has now and
// why the agent picked them. Both are changed right here.

type StartedRowProps = {
  readonly row: Extract<Row, { readonly kind: "started" }>;
  /** The session whose chat this is. */
  readonly by: string;
  onSession?(id: string): void;
};

export const StartedRow: React.FC<StartedRowProps> = ({ row, by, onSession }) => {
  const { sessions } = React.useContext(Around);
  const session = sessions.find(s => (row.session ? s.id === row.session : s.by === by && s.proposal === row.proposal));
  // Claude Code is asked for its models once somebody wants the list: a chat may have started work in many folders.
  const [isAsked, setAsked] = React.useState(false);
  const catalog = useCatalog("session", session && isAsked ? session.id : null);
  const [chat, setChat] = React.useState<Pick<Chat, "tokens" | "kept"> | null>(null);
  // What is only proposed stands at the end of the chat, with its buttons.
  if (!session && !row.session) return null;
  if (!session) {
    return (
      <div className="step started" data-item={row.id}>
        <span className="v">Started</span>
        <span className="what words">{row.name}</span>
      </div>
    );
  }
  const why = whyItRunsSo(session);
  return (
    <div className="step started" data-item={row.id}>
      <Dot mark={markOf(session)} />
      <button className="what words" title="Open the session" onClick={() => onSession?.(session.id)}>
        {session.name}
      </button>
      <SessionModel
        session={session}
        catalog={catalog}
        chat={chat}
        onPick={pick => void api().invoke("session:pick", session.id, pick)}
        onOpen={() => {
          setAsked(true);
          void api().invoke("session:read", session.id).then(setChat).catch(() => undefined);
        }}
      />
      <span className="said" title={why || undefined}>{why}</span>
    </div>
  );
};
