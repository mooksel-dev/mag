import React from "react";
import { api } from "../../preload/api.ts";
import { agentMs, agentStates, agentTime, type AgentChat, type AgentState } from "../../shared/agents.ts";
import { modelLabel } from "../../shared/session-info.ts";
import type { Session } from "../../shared/types.ts";
import { AgentsContext, useClock, type AgentRef } from "./agents.tsx";
import { Conversation, PAGE } from "./conversation.tsx";
import type { FileHow } from "./file-acts.ts";
import { CloseIcon, Dot } from "./icons.tsx";

// An agent's conversation, beside the chat of the session that sent it: what it was asked, what it did, what it
// handed back. To read only: writing to an agent and stopping it are the session's to do.

/** An agent's conversation, read again when it or the conversation it was sent from is written to. */
const useAgentChat = (session: string, agent: string, status: string): AgentChat | null => {
  const [kept, setKept] = React.useState<{ readonly key: string; readonly chat: AgentChat } | null>(null);
  const key = `${session}|${agent}`;
  React.useEffect(() => {
    let alive = true;
    let stamp: string | undefined;
    const load = async () => {
      const next = await api().invoke("agent:read", session, agent, stamp).catch(() => null);
      if (!alive || !next) return;
      stamp = next.stamp;
      setKept({ key, chat: next });
    };
    void load();
    const offs = [api().onAgents(changed => changed === session && void load()), api().onChat(changed => changed === session && void load())];
    return () => {
      alive = false;
      for (const off of offs) off();
    };
  }, [key, status]);
  return kept?.key === key ? kept.chat : null;
};

const WORDS: Readonly<Record<AgentState, string>> = { working: "Working", finished: "Finished", failed: "Failed", stopped: "Stopped", cut: "Did not finish", unknown: "" };
const MARKS = { working: "working", finished: "done", failed: "failed", stopped: "quiet", cut: "quiet", unknown: "quiet" } as const;

type AgentPaneProps = {
  readonly session: Session;
  /** The agents down to the one shown: one that another agent sent stands after that one. */
  readonly trail: readonly AgentRef[];
  onTrail(trail: readonly AgentRef[]): void;
  onFile(path: string, how?: FileHow): void;
  onClose(): void;
};

export const AgentPane: React.FC<AgentPaneProps> = (props) => {
  const { session, trail } = props;
  const shown = trail.at(-1);
  const chat = useAgentChat(session.id, shown?.agent ?? "", session.status);
  const [limit, setLimit] = React.useState(PAGE);
  React.useEffect(() => setLimit(PAGE), [shown?.agent]);
  const state = chat?.state ?? "unknown";
  const clock = useClock(state === "working");
  const runs = session.status !== "closed";
  const around = React.useMemo(
    () => ({
      session: session.id,
      states: agentStates(chat?.items ?? [], chat?.now ?? {}, { runs, working: state === "working" }),
      now: chat?.now ?? {},
      onAgent(agent: AgentRef) {
        props.onTrail([...trail, agent]);
      },
    }),
    [chat, runs, state, trail],
  );
  if (!shown) return null;
  const steps = chat?.items.filter(i => i.kind === "tool").length ?? 0;
  const reported = chat?.items.at(-1)?.kind === "assistant";
  const about = [
    WORDS[state],
    chat?.call ? agentTime(agentMs(chat.call, state, clock, chat.self ?? undefined)) : "",
    steps > 0 ? `${steps} step${steps === 1 ? "" : "s"}` : "",
    chat?.type ?? "",
    modelLabel(chat?.model ?? ""),
  ].filter(Boolean);
  return (
    <aside className="sheet viewer agent-pane">
      <div className="head">
        <b title={chat?.name || shown.name}>{chat?.name || shown.name}</b>
        <span className="way">
          <button onClick={props.onClose}>{session.name}</button>
          {trail.slice(0, -1).map((above, i) => (
            <React.Fragment key={above.agent}>
              <i>›</i>
              <button onClick={() => props.onTrail(trail.slice(0, i + 1))}>{above.name}</button>
            </React.Fragment>
          ))}
        </span>
        <button className="iconbtn" title="Close  esc" aria-label="Close" onClick={props.onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="doc agent">
        {chat === null
          ? null
          : chat.gone
            ? (
                <p className="dim">Claude Code no longer has this agent’s conversation: it keeps them for a while only.</p>
              )
            : (
                <>
                  <p className="stands">
                    <Dot mark={MARKS[state]} />
                    <span>{about.join(" · ")}</span>
                  </p>
                  {state === "failed" && chat.call?.agent.end?.why ? <p className="why">{chat.call.agent.end.why}</p> : null}
                  <AgentsContext.Provider value={around}>
                    <Conversation session={session.id} items={chat.items} limit={limit} live={state === "working"} onEarlier={() => setLimit(limit + PAGE)} onFile={props.onFile} />
                  </AgentsContext.Provider>
                  {reported ? null : <p className="dim">{state === "working" ? "It has not reported yet." : state === "unknown" ? "" : "It handed nothing back."}</p>}
                </>
              )}
      </div>
    </aside>
  );
};
