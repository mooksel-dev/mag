import { firstLine } from "./status.ts";
import { toolSummary, toolTitle } from "./transcript.ts";
import type { Ask, Session } from "./types.ts";

// What a session asks in its chat, in words: its card there says them, and so does the session's row where the person
// looks over all of them.

export type Question = {
  readonly question: string;
  readonly header?: string;
  readonly multiSelect?: boolean;
  readonly options?: readonly { readonly label: string; readonly description?: string }[];
};

/** The questions of the harness's own form; none when it asks something else. */
export const questionsOf = ({ tool, input }: Ask): readonly Question[] =>
  tool === "AskUserQuestion" && Array.isArray(input.questions)
    ? (input.questions as readonly Question[]).filter(q => typeof q?.question === "string")
    : [];

/** What the card of a plan or of a tool begins with. */
export const askTitle = ({ tool }: Ask): string => (tool === "ExitPlanMode" ? "Claude has a plan. Go ahead?" : `Allow ${toolTitle(tool)}?`);

/** An ask in a line: the first question and how many more there are, or what is to be allowed. */
export const askWords = (ask: Ask): string => {
  const [first, ...more] = questionsOf(ask);
  if (first) return [firstLine(first.question, 200), ...(more.length > 0 ? [`${more.length} more question${more.length === 1 ? "" : "s"}`] : [])].join(" · ");
  const what = ask.tool === "ExitPlanMode" ? "" : toolSummary(ask.tool, ask.input);
  return [askTitle(ask), what].filter(Boolean).join(" ");
};

/** The sessions, each with what it asks now. */
export const withAsks = (sessions: readonly Session[], asks: readonly Ask[]): readonly Session[] =>
  sessions.map((session) => {
    const own = asks.filter(ask => ask.session === session.id);
    return own.length > 0 ? { ...session, asks: own } : session;
  });
