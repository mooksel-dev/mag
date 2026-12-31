import { isWake } from "../shared/ends.ts";
import { isNothingNeeded } from "../shared/nothing-needed.ts";
import { isBeforeNext } from "../shared/schedule.ts";
import type { ChatItem } from "../shared/transcript.ts";
import { answerIn, itemAt } from "../shared/turns.ts";
import type { Session } from "../shared/types.ts";
import { opens, turnsIn, type Turn } from "./given-work.ts";

// What a run of a schedule came to, for the next one: the answer to its recipe, and not what it said to the person who
// wrote there later.

/** `lost`: its conversation is nowhere any more, and this first line of its last answer is all there is. */
export type CameTo =
  | { readonly kind: "answer" | "lost"; readonly text: string }
  | { readonly kind: "broke-off" | "going" };

/** Something the run had started came back, or mag had it go on: it is still at its recipe. */
const isOfRecipe = (turn: Turn): boolean => {
  const first = turn[0];
  return first?.kind === "note" || (first?.kind === "user" && (first.sent === true || isWake(first.text)));
};

export const cameTo = (run: Session, items: readonly ChatItem[]): CameTo => {
  const turns = turnsIn(items).filter(turn => turn[0] !== undefined && opens(turn[0]));
  if (turns.length === 0 && run.lastMessage !== "") return { kind: "lost", text: run.lastMessage };
  const next = turns.findIndex((turn, i) => i > 0 && !isOfRecipe(turn));
  const own = next < 0 ? turns : turns.slice(0, next);
  // Its last words may be the beginning of a step, when its turn has not come to an end.
  const wasInTurn = run.ended?.was !== undefined && run.ended.was.status !== "your-turn";
  const isOpen = next < 0 && (isBeforeNext(run) || wasInTurn);
  const isCut = (_: Turn, i: number): boolean => {
    const [from, to = "~"] = [itemAt(turns[i]?.[0]), itemAt(turns[i + 1]?.[0]) || undefined];
    return (run.turnsCutAt ?? []).some(at => from <= at && at < to);
  };
  const answers = own.slice(0, isOpen ? -1 : undefined).filter((turn, i) => !isCut(turn, i)).map(answerIn).filter(Boolean);
  const text = answers.filter(answer => !isNothingNeeded(answer)).at(-1) ?? answers.at(-1);
  if (text !== undefined) return { kind: "answer", text };
  return { kind: next < 0 && isBeforeNext(run) ? "going" : "broke-off" };
};
