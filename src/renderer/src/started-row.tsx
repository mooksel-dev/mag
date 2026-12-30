import React from "react";
import { api } from "../../preload/api.ts";
import { whyItRunsSo } from "../../shared/session-info.ts";
import { markOf } from "../../shared/status.ts";
import type { Row } from "../../shared/turns.ts";
import type { Chat } from "../../shared/types.ts";
import { Around } from "./around.ts";
import { useCatalog } from "./conversation.tsx";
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
  const catalog = useCatalog("session", session?.id ?? by);
  const [chat, setChat] = React.useState<Pick<Chat, "tokens" | "kept"> | null>(null);
  if (!session) {
    return (
      <div className="step started" data-item={row.id}>
        <span className="v">{row.session ? "Started" : "Proposed"}</span>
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
        onOpen={() => void api().invoke("session:read", session.id).then(setChat).catch(() => undefined)}
      />
      <span className="said" title={why || undefined}>{why}</span>
    </div>
  );
};
