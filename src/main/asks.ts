import { randomUUID } from "node:crypto";
import type { Ask, AskAnswer, HookEvent } from "../shared/types.ts";

// What the harness asks the person through its PermissionRequest hook: mag holds the hook's request open, shows the
// ask in the chat, and answers it with the person's choice. Leaving an ask to the terminal (or not answering it in
// time) sends no decision, and the harness asks in its own prompt.

/** The hook's answer for a no. */
const denied = (message: string): unknown => ({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message } } });

/** The hook's answer for a choice; null for none (the harness's own prompt asks). */
export const decisionFor = (ask: Ask, answer: AskAnswer): unknown => {
  const decide = (decision: Record<string, unknown>) => ({
    hookSpecificOutput: { hookEventName: "PermissionRequest", decision },
  });
  switch (answer.kind) {
    case "allow":
      return decide({
        behavior: "allow",
        ...(answer.always && ask.suggestions.length > 0 && { updatedPermissions: ask.suggestions }),
      });
    case "deny":
      return denied(answer.message?.trim() || "The user said no to this.");
    case "answers":
      return decide({ behavior: "allow", updatedInput: { ...ask.input, answers: answer.answers } });
    case "plan":
      return decide({
        behavior: "allow",
        updatedInput: ask.input,
        updatedPermissions: [{ type: "setMode", mode: answer.mode, destination: "session" }],
      });
    case "terminal":
      return null;
  }
};

const TURN_OVER: ReadonlySet<string> = new Set(["Stop", "StopFailure", "Interrupt"]);

type Waiting = {
  readonly ask: Ask;
  answer(body: unknown): void;
};

export const createAsks = (deps: {
  readonly waitMs: number;
  onChange(asks: readonly Ask[]): void;
  /** An ask came or went for the session; `waiting` says whether one is left. */
  onSession(session: string, waiting: boolean): void;
}) => {
  const waiting = new Map<string, Waiting>();

  const list = (): readonly Ask[] => [...waiting.values()].map(w => w.ask);

  /** `inTerminal`: the harness's own prompt asks now, so the session still waits. */
  const settle = (id: string, body: unknown, inTerminal = false) => {
    const entry = waiting.get(id);
    if (!entry) return;
    waiting.delete(id);
    entry.answer(body);
    deps.onChange(list());
    deps.onSession(entry.ask.session, inTerminal || list().some(a => a.session === entry.ask.session));
  };

  return {
    list,

    /** Holds the hook's request until the person answers, the harness stops waiting, or the wait runs out. */
    ask(session: string, event: HookEvent, gone: Promise<void>): Promise<unknown> {
      return new Promise((done) => {
        const ask: Ask = {
          id: randomUUID(),
          session,
          tool: event.tool_name ?? "Tool",
          ...(event.agent_id && { agent: event.agent_id }),
          input: event.tool_input ?? {},
          suggestions: event.permission_suggestions ?? [],
          at: new Date().toISOString(),
        };
        const timer = setTimeout(() => settle(ask.id, null, true), deps.waitMs);
        waiting.set(ask.id, {
          ask,
          answer(body) {
            clearTimeout(timer);
            done(body);
          },
        });
        void gone.then(() => settle(ask.id, null));
        deps.onChange(list());
        deps.onSession(session, true);
      });
    },

    answer(id: string, answer: AskAnswer) {
      const entry = waiting.get(id);
      if (entry) settle(id, decisionFor(entry.ask, answer), answer.kind === "terminal");
    },

    /** Whether the session waits for an answer. */
    pending(session: string): boolean {
      return list().some(a => a.session === session);
    },

    /**
     * What an event says about the asks open for its session: answered in the terminal, or gone with the turn of whoever
     * asked. The session and the agents it sent each have their own: one can go on, or end its turn, while another still
     * waits for an answer, also to the very same question.
     */
    passed(session: string, event: HookEvent) {
      const isTheirs = (ask: Ask): boolean => (ask.agent ?? "") === (event.agent_id ?? "");
      const isTheStep = (ask: Ask): boolean => ask.tool === event.tool_name && JSON.stringify(ask.input) === JSON.stringify(event.tool_input ?? {});
      const over = (ask: Ask): boolean =>
        event.hook_event_name === "SessionEnd"
        || (isTheirs(ask) && (TURN_OVER.has(event.hook_event_name) || (event.hook_event_name === "PostToolUse" && isTheStep(ask))));
      for (const ask of list()) if (ask.session === session && over(ask)) settle(ask.id, null);
    },

    /** The session's process ended: its asks go. */
    drop(session: string) {
      for (const entry of [...waiting.values()]) if (entry.ask.session === session) settle(entry.ask.id, null);
    },
  };
};
